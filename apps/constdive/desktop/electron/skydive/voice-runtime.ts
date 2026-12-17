import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SkydiveConfigStore } from "./config-store";
import type { SkydiveModelManager } from "./model-manager";
import {
  CLOUD_TTS_VOICE_PRESETS,
  getBuiltInTtsVoices,
  SKYDIVE_LOCAL_MODEL_CATALOG,
  SUPERTONIC_TTS_LANGUAGES,
  type SkydiveConfig,
  type SkydiveLocalModelCatalogItem,
  type SkydiveTtsVoiceOption,
} from "./types";

const IDLE_DISPOSE_MS = 60_000;

export interface VoiceRuntimeStatus {
  sherpaAvailable: boolean;
  sherpaVersion?: string;
  loadedSttModel: string | null;
  loadedTtsModel: string | null;
}

export interface TtsSynthesisResult {
  ok: boolean;
  skipped?: boolean;
  engine: SkydiveConfig["ttsEngine"];
  audioDataUrl?: string;
  durationMs?: number;
  error?: string;
}

export interface SttTranscribeResult {
  ok: boolean;
  text: string;
  language?: string;
  error?: string;
}

function collectFiles(rootDir: string, maxDepth = 3): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth || !fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isFile()) {
        out.push(full);
      } else if (entry.isDirectory()) {
        walk(full, depth + 1);
      }
    }
  };
  walk(rootDir, 0);
  return out;
}

function findDirNamed(rootDir: string, targetName: string, maxDepth = 2): string | null {
  if (!fs.existsSync(rootDir)) return null;
  const queue: { dir: string; depth: number }[] = [{ dir: rootDir, depth: 0 }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const direct = path.join(cur.dir, targetName);
    if (fs.existsSync(direct) && fs.statSync(direct).isDirectory()) {
      return direct;
    }
    if (cur.depth < maxDepth) {
      for (const entry of fs.readdirSync(cur.dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          queue.push({ dir: path.join(cur.dir, entry.name), depth: cur.depth + 1 });
        }
      }
    }
  }
  return null;
}

function pickFile(files: string[], matcher: (name: string) => boolean): string | undefined {
  const int8Match = files.find((f) => {
    const name = path.basename(f).toLowerCase();
    return (name.includes("int8") || name.includes("quant")) && matcher(name);
  });
  if (int8Match) return int8Match;
  return files.find((f) => matcher(path.basename(f).toLowerCase()));
}

function getCpuThreads(): number {
  try {
    return Math.max(2, Math.min(6, Math.floor((os.cpus()?.length || 4) / 2)));
  } catch {
    return 2;
  }
}

function cleanSttTranscript(raw: unknown): string {
  const text = String(raw || "").trim();
  if (!text) return "";
  if (/^(?:\[[^\]]+\]|\([^)]+\))$/.test(text)) {
    const inner = text.slice(1, -1).trim().toLowerCase();
    if (/(blank_audio|silence|music|applause|inaudible|noise|laughter)/.test(inner)) {
      return "";
    }
  }
  return text;
}

function encodeWavFromFloat32(samples: Float32Array, sampleRate: number): Buffer {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] || 0));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    buf.writeInt16LE(int16, 44 + i * 2);
  }
  return buf;
}

const SUPERTONIC_VALID_LANGS = new Set(
  SUPERTONIC_TTS_LANGUAGES.map((l) => l.code).filter((c) => c !== "auto"),
);

function resolveSupertonicLang(
  ttsLanguage: string | undefined,
  text: string,
  sttLanguage: string | undefined,
): string {
  const explicit = (ttsLanguage || "").trim().toLowerCase();
  if (explicit && explicit !== "auto" && SUPERTONIC_VALID_LANGS.has(explicit)) {
    return explicit;
  }
  if (/[\u3040-\u30ff]/.test(text)) return "ja";
  if (/[\uac00-\ud7af\u1100-\u11ff]/.test(text)) return "ko";
  if (/[\u0600-\u06ff]/.test(text)) return "ar";
  if (/[\u0400-\u04ff]/.test(text)) return "ru";
  if (
    /\b(yang|dengan|sudah|belum|tidak|bisa|untuk|selesai|halo|terima|kasih|silakan|sedang|membuka|klik|layar|tolong|saya|kamu|ini|itu)\b/i.test(
      text,
    )
  ) {
    return "id";
  }
  const stt = (sttLanguage || "").trim().toLowerCase();
  if (stt && stt !== "auto" && SUPERTONIC_VALID_LANGS.has(stt)) {
    return stt;
  }
  return "en";
}

function loadSherpaModule(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("sherpa-onnx-node");
  } catch {
    return null;
  }
}

/**
 * Lazy-loaded local ONNX (sherpa-onnx-node), Windows SAPI, and Cloud voice runtime.
 * Automatically frees cached recognizers/synthesizers after 60s of inactivity.
 */
export class SkydiveVoiceRuntime {
  private loadedSttId: string | null = null;
  private loadedSttRecognizer: any = null;
  private loadedSttIsStreaming = false;
  private loadedVadPath: string | null = null;
  private loadedVad: any = null;
  private loadedTtsId: string | null = null;
  private loadedTtsEngine: any = null;
  private cachedSapiVoices: SkydiveTtsVoiceOption[] | null = null;
  private activeSapiProc: ChildProcess | null = null;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly modelManager: SkydiveModelManager,
    private readonly configStore: SkydiveConfigStore,
  ) {}

  public getRuntimeStatus(): VoiceRuntimeStatus {
    const sherpa = loadSherpaModule();
    return {
      sherpaAvailable: Boolean(sherpa),
      sherpaVersion: sherpa?.version ? String(sherpa.version) : undefined,
      loadedSttModel: this.loadedSttId,
      loadedTtsModel: this.loadedTtsId,
    };
  }

  public async listTtsVoices(
    config: SkydiveConfig,
    override?: { engine?: SkydiveConfig["ttsEngine"]; model?: string },
  ): Promise<SkydiveTtsVoiceOption[]> {
    const engine = override?.engine ?? config.ttsEngine;
    if (engine === "off") return [];
    if (engine === "cloud-api") return [...CLOUD_TTS_VOICE_PRESETS];
    if (engine === "sapi") {
      return await this.listSapiVoices();
    }

    // Local ONNX
    const modelId = override?.model ?? config.ttsModel;
    if (!modelId) return [];
    const builtIn = getBuiltInTtsVoices(modelId);
    const maxSid =
      this.loadedTtsId === modelId && typeof this.loadedTtsEngine?.numSpeakers === "number"
        ? Number(this.loadedTtsEngine.numSpeakers)
        : 0;
    if (maxSid > builtIn.length) {
      const padded = [...builtIn];
      for (let i = builtIn.length; i < maxSid; i++) {
        padded.push({ id: String(i), sid: i, label: `Speaker ${i + 1}` });
      }
      return padded;
    }
    return builtIn;
  }

  private async listSapiVoices(): Promise<SkydiveTtsVoiceOption[]> {
    if (this.cachedSapiVoices) return this.cachedSapiVoices;
    if (process.platform !== "win32") return [];
    try {
      const psScript = [
        "Add-Type -AssemblyName System.Speech;",
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;",
        "$list = @($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { @{ name = $_.VoiceInfo.Name; lang = $_.VoiceInfo.Culture.Name; gender = [string]$_.VoiceInfo.Gender } });",
        "$s.Dispose();",
        "ConvertTo-Json -InputObject $list -Compress",
      ].join(" ");
      const out = await new Promise<string>((resolve) => {
        const proc = spawn(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", psScript],
          { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
        );
        let stdout = "";
        const timer = setTimeout(() => {
          try {
            proc.kill();
          } catch {}
          resolve("");
        }, 4000);
        proc.stdout?.on("data", (d) => {
          stdout += String(d);
        });
        proc.once("close", () => {
          clearTimeout(timer);
          resolve(stdout.trim());
        });
        proc.once("error", () => {
          clearTimeout(timer);
          resolve("");
        });
      });
      if (!out) return [];
      const parsed = JSON.parse(out);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const mapped: SkydiveTtsVoiceOption[] = arr
        .filter((v) => v && typeof v.name === "string" && v.name.trim())
        .map((v) => {
          const g = String(v.gender || "").toLowerCase();
          return {
            id: String(v.name),
            label: v.lang ? `${v.name} (${v.lang})` : String(v.name),
            lang: typeof v.lang === "string" ? v.lang : undefined,
            gender: g === "female" ? "female" : g === "male" ? "male" : "neutral",
          };
        });
      this.cachedSapiVoices = mapped;
      return mapped;
    } catch {
      return [];
    }
  }

  public async transcribePcm16(
    samples: Float32Array,
    sampleRate: number,
    config: SkydiveConfig,
  ): Promise<SttTranscribeResult> {
    if (samples.length === 0) {
      return { ok: true, text: "" };
    }
    this.touchIdle();

    if (config.sttEngine === "cloud-api") {
      const sherpaForVad = loadSherpaModule();
      const trimmedCloud =
        sherpaForVad && sampleRate === 16000
          ? this.trimWithSileroVad(sherpaForVad, samples, sampleRate)
          : samples;
      if (trimmedCloud.length === 0) {
        return { ok: true, text: "" };
      }
      return await this.transcribeCloudApi(trimmedCloud, sampleRate, config);
    }

    const sherpa = loadSherpaModule();
    if (!sherpa) {
      return { ok: false, text: "", error: "sherpa-onnx-node native module unavailable" };
    }

    const item = SKYDIVE_LOCAL_MODEL_CATALOG.find(
      (m) => m.kind === "stt" && m.id === config.sttModel,
    );
    if (!item) {
      return { ok: false, text: "", error: `Unknown local STT model: ${config.sttModel}` };
    }
    const modelDir = this.modelManager.getInstalledModelDir(item.id);
    if (!modelDir) {
      return {
        ok: false,
        text: "",
        error: `STT model "${item.name}" is not downloaded yet`,
      };
    }

    try {
      const trimmedSamples =
        item.requiresVad && sampleRate === 16000
          ? this.trimWithSileroVad(sherpa, samples, sampleRate)
          : samples;
      if (trimmedSamples.length === 0) {
        return { ok: true, text: "" };
      }

      const { recognizer, streaming } = this.ensureSttRecognizer(sherpa, item, modelDir, config);
      if (streaming) {
        const stream = recognizer.createStream();
        stream.acceptWaveform({ samples: trimmedSamples, sampleRate });
        stream.inputFinished();
        while (recognizer.isReady(stream)) {
          recognizer.decode(stream);
        }
        const res = recognizer.getResult(stream);
        return { ok: true, text: cleanSttTranscript(res?.text) };
      }

      const stream = recognizer.createStream();
      stream.acceptWaveform({ samples: trimmedSamples, sampleRate });
      const res =
        typeof recognizer.decodeAsync === "function"
          ? await recognizer.decodeAsync(stream)
          : (recognizer.decode(stream), recognizer.getResult(stream));
      return {
        ok: true,
        text: cleanSttTranscript(res?.text),
        language: res?.lang ? String(res.lang) : undefined,
      };
    } catch (err) {
      return {
        ok: false,
        text: "",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async synthesizeText(
    text: string,
    config: SkydiveConfig,
  ): Promise<TtsSynthesisResult> {
    const clean = text.trim();
    if (!clean) {
      return { ok: true, skipped: true, engine: config.ttsEngine };
    }
    if (config.ttsEngine === "off") {
      return { ok: true, skipped: true, engine: "off" };
    }

    this.touchIdle();

    if (config.ttsEngine === "sapi") {
      try {
        await this.speakWithSapi(clean, config);
        return { ok: true, engine: "sapi" };
      } catch (err) {
        return {
          ok: false,
          engine: "sapi",
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    if (config.ttsEngine === "cloud-api") {
      return await this.synthesizeCloudApi(clean, config);
    }

    // Local ONNX via sherpa-onnx-node
    const sherpa = loadSherpaModule();
    if (!sherpa) {
      return {
        ok: false,
        engine: "local",
        error: "sherpa-onnx-node native module unavailable",
      };
    }

    const item = SKYDIVE_LOCAL_MODEL_CATALOG.find(
      (m) => m.kind === "tts" && m.id === config.ttsModel,
    );
    if (!item) {
      return {
        ok: false,
        engine: "local",
        error: "Select a downloaded local TTS model first",
      };
    }
    const modelDir = this.modelManager.getInstalledModelDir(item.id);
    if (!modelDir) {
      return {
        ok: false,
        engine: "local",
        error: `TTS model "${item.name}" is not downloaded yet`,
      };
    }

    try {
      const tts = this.ensureTtsEngine(sherpa, item, modelDir);
      const maxSpeakers = Math.max(1, Number(tts.numSpeakers || 1));
      const parsedSid = Number.parseInt((config.ttsVoice || "0").trim(), 10);
      const sid =
        Number.isFinite(parsedSid) && parsedSid >= 0
          ? Math.min(maxSpeakers - 1, parsedSid)
          : 0;
      const speed = Math.max(
        0.6,
        Math.min(1.6, Number.isFinite(config.ttsSpeed) ? config.ttsSpeed : 1.0),
      );

      const req: Record<string, unknown> = {
        text: clean,
        sid,
        speed,
        enableExternalBuffer: false,
      };
      if (item.architecture === "supertonic") {
        const lang = resolveSupertonicLang(
          config.ttsLanguage,
          clean,
          config.sttLanguage,
        );
        const numSteps = Math.max(
          2,
          Math.min(16, Math.round(config.ttsNumSteps || 5)),
        );
        req.generationConfig = {
          sid,
          speed,
          numSteps,
          extra: { lang },
        };
      }

      const generated =
        typeof tts.generateAsync === "function"
          ? await tts.generateAsync(req)
          : tts.generate(req);
      const sampleRate = Number(generated.sampleRate || tts.sampleRate || 22050);
      const wavBuf = encodeWavFromFloat32(
        generated.samples instanceof Float32Array
          ? generated.samples
          : new Float32Array(generated.samples || []),
        sampleRate,
      );
      return {
        ok: true,
        engine: "local",
        audioDataUrl: `data:audio/wav;base64,${wavBuf.toString("base64")}`,
        durationMs: Math.round(((generated.samples?.length || 0) / sampleRate) * 1000),
      };
    } catch (err) {
      return {
        ok: false,
        engine: "local",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public stopSpeaking(): void {
    const proc = this.activeSapiProc;
    this.activeSapiProc = null;
    if (proc && !proc.killed) {
      try {
        proc.kill();
      } catch {}
    }
  }

  public dispose(): void {
    this.stopSpeaking();
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.loadedSttId = null;
    this.loadedSttRecognizer = null;
    this.loadedVadPath = null;
    this.loadedVad = null;
    this.loadedTtsId = null;
    this.loadedTtsEngine = null;
  }

  private async speakWithSapi(text: string, config: SkydiveConfig): Promise<void> {
    if (process.platform !== "win32") {
      throw new Error("Windows SAPI is only available on Windows");
    }
    const clean = text.trim();
    if (!clean) return;
    this.stopSpeaking();

    const speed = Math.max(
      0.6,
      Math.min(1.6, Number.isFinite(config.ttsSpeed) ? config.ttsSpeed : 1.0),
    );
    const rate = Math.max(-4, Math.min(4, Math.round((speed - 1.0) * 10)));
    const voiceName = (config.ttsVoice || "").trim();

    await new Promise<void>((resolve, reject) => {
      const psScript = [
        "Add-Type -AssemblyName System.Speech;",
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;",
        "$voice = [Environment]::GetEnvironmentVariable('CONST_TTS_VOICE');",
        "if ($voice) { try { $s.SelectVoice($voice) } catch {} }",
        "$s.Rate = [int]([Environment]::GetEnvironmentVariable('CONST_TTS_RATE'));",
        "$txt = [Environment]::GetEnvironmentVariable('CONST_TTS_TEXT');",
        "if ($txt) { $s.Speak($txt); }",
        "$s.Dispose();",
      ].join(" ");
      const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psScript], {
        windowsHide: true,
        env: {
          ...process.env,
          CONST_TTS_TEXT: clean,
          CONST_TTS_VOICE: voiceName,
          CONST_TTS_RATE: String(rate),
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      this.activeSapiProc = proc;
      let stderr = "";
      proc.stderr?.on("data", (d) => {
        stderr += String(d);
      });
      proc.once("error", (err) => {
        if (this.activeSapiProc === proc) this.activeSapiProc = null;
        reject(err);
      });
      proc.once("close", (code, signal) => {
        if (this.activeSapiProc === proc) this.activeSapiProc = null;
        if (code === 0 || signal === "SIGTERM" || signal === "SIGKILL") {
          resolve();
        } else {
          reject(new Error(stderr.trim() || `SAPI exited with code ${code}`));
        }
      });
    });
  }

  private touchIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.dispose();
    }, IDLE_DISPOSE_MS);
  }

  private ensureVad(sherpa: any, sampleRate: number): any | null {
    const vadPath = this.modelManager.getVadPath();
    if (!vadPath || typeof sherpa?.Vad !== "function") return null;
    if (this.loadedVad && this.loadedVadPath === vadPath) {
      return this.loadedVad;
    }
    try {
      const vad = new sherpa.Vad(
        {
          sileroVad: {
            model: vadPath,
            threshold: 0.42,
            minSilenceDuration: 0.35,
            minSpeechDuration: 0.12,
            windowSize: 512,
            maxSpeechDuration: 30,
          },
          sampleRate,
          numThreads: 1,
          provider: "cpu",
          debug: 0,
        },
        35,
      );
      this.loadedVadPath = vadPath;
      this.loadedVad = vad;
      return vad;
    } catch {
      return null;
    }
  }

  private trimWithSileroVad(
    sherpa: any,
    samples: Float32Array,
    sampleRate: number,
  ): Float32Array {
    if (sampleRate !== 16000 || samples.length < 512) {
      return samples;
    }
    const vad = this.ensureVad(sherpa, sampleRate);
    if (!vad) {
      return samples;
    }

    try {
      vad.reset();
      const windowSize = 512;
      for (let i = 0; i < samples.length; i += windowSize) {
        const end = Math.min(i + windowSize, samples.length);
        let chunk = samples.subarray(i, end);
        if (chunk.length < windowSize) {
          const padded = new Float32Array(windowSize);
          padded.set(chunk);
          chunk = padded;
        }
        vad.acceptWaveform(chunk);
      }
      vad.flush();

      const segments: Float32Array[] = [];
      let totalLen = 0;
      while (!vad.isEmpty()) {
        const seg = vad.front(false);
        vad.pop();
        if (seg?.samples && seg.samples.length > 0) {
          const copy =
            seg.samples instanceof Float32Array
              ? seg.samples
              : new Float32Array(seg.samples);
          segments.push(copy);
          totalLen += copy.length;
        }
      }

      if (segments.length > 0) {
        // Keep 120ms silent margins so edge syllables are never clipped
        const padSamples = Math.round(sampleRate * 0.12);
        const gapSamples = Math.round(sampleRate * 0.08);
        const gapCount = Math.max(0, segments.length - 1);
        const out = new Float32Array(padSamples * 2 + totalLen + gapCount * gapSamples);
        let offset = padSamples;
        for (let i = 0; i < segments.length; i++) {
          const seg = segments[i]!;
          out.set(seg, offset);
          offset += seg.length + (i < segments.length - 1 ? gapSamples : 0);
        }
        return out;
      }

      // If VAD saw zero speech segments, suppress ambient room noise to stop hallucinations
      let peak = 0;
      for (let i = 0; i < samples.length; i++) {
        const a = Math.abs(samples[i]!);
        if (a > peak) peak = a;
      }
      return peak < 0.025 ? new Float32Array(0) : samples;
    } catch {
      return samples;
    }
  }

  private ensureSttRecognizer(
    sherpa: any,
    item: SkydiveLocalModelCatalogItem,
    modelDir: string,
    config: SkydiveConfig,
  ): { recognizer: any; streaming: boolean } {
    const cacheKey = `${item.id}:${config.sttLanguage || "auto"}`;
    if (this.loadedSttId === cacheKey && this.loadedSttRecognizer) {
      return { recognizer: this.loadedSttRecognizer, streaming: this.loadedSttIsStreaming };
    }

    const files = collectFiles(modelDir);
    const tokens = pickFile(files, (n) => n === "tokens.txt" || n.endsWith("tokens.txt"));
    if (!tokens) {
      throw new Error(`tokens.txt not found inside ${modelDir}`);
    }

    let recognizer: any;
    let streaming = false;
    const cpuThreads = getCpuThreads();
    const lang = config.sttLanguage && config.sttLanguage !== "auto" ? config.sttLanguage : "";
    const isModelFile = (n: string) => n.endsWith(".onnx") || n.endsWith(".ort");

    if (item.architecture === "zipformer") {
      const encoder = pickFile(files, (n) => n.includes("encoder") && isModelFile(n));
      const decoder = pickFile(files, (n) => n.includes("decoder") && isModelFile(n));
      const joiner = pickFile(files, (n) => n.includes("joiner") && isModelFile(n));
      if (!encoder || !decoder || !joiner) {
        throw new Error(`Incomplete Zipformer files in ${modelDir}`);
      }
      recognizer = new sherpa.OnlineRecognizer({
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: {
          transducer: { encoder, decoder, joiner },
          tokens,
          numThreads: cpuThreads,
          provider: "cpu",
          debug: 0,
        },
        decodingMethod: "greedy_search",
      });
      streaming = true;
    } else if (item.architecture === "nemo-transducer") {
      const encoder = pickFile(files, (n) => n.includes("encoder") && isModelFile(n));
      const decoder = pickFile(files, (n) => n.includes("decoder") && isModelFile(n));
      const joiner = pickFile(files, (n) => n.includes("joiner") && isModelFile(n));
      if (!encoder || !decoder || !joiner) {
        throw new Error(`Incomplete NeMo transducer files in ${modelDir}`);
      }
      recognizer = new sherpa.OfflineRecognizer({
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: {
          transducer: { encoder, decoder, joiner },
          tokens,
          modelType: "nemo_transducer",
          numThreads: cpuThreads,
          provider: "cpu",
          debug: 0,
        },
        decodingMethod: "greedy_search",
      });
    } else if (item.architecture === "moonshine") {
      const encoder = pickFile(files, (n) => n.includes("encoder") && isModelFile(n));
      const mergedDecoder = pickFile(files, (n) => n.includes("merged") && isModelFile(n));
      if (encoder && mergedDecoder) {
        recognizer = new sherpa.OfflineRecognizer({
          featConfig: { sampleRate: 16000, featureDim: 80 },
          modelConfig: {
            moonshine: { encoder, mergedDecoder },
            tokens,
            numThreads: cpuThreads,
            provider: "cpu",
            debug: 0,
          },
        });
      } else {
        const preprocessor = pickFile(files, (n) => n.includes("preprocess") && isModelFile(n));
        const uncachedDecoder = pickFile(
          files,
          (n) => n.includes("uncached") && n.includes("decoder") && isModelFile(n),
        );
        const cachedDecoder = pickFile(
          files,
          (n) => n.includes("cached") && !n.includes("uncached") && n.includes("decoder") && isModelFile(n),
        );
        if (!preprocessor || !encoder || !uncachedDecoder || !cachedDecoder) {
          throw new Error(`Incomplete Moonshine files in ${modelDir}`);
        }
        recognizer = new sherpa.OfflineRecognizer({
          featConfig: { sampleRate: 16000, featureDim: 80 },
          modelConfig: {
            moonshine: { preprocessor, encoder, uncachedDecoder, cachedDecoder },
            tokens,
            numThreads: cpuThreads,
            provider: "cpu",
            debug: 0,
          },
        });
      }
    } else if (item.architecture === "canary") {
      const encoder = pickFile(files, (n) => n.includes("encoder") && isModelFile(n));
      const decoder = pickFile(files, (n) => n.includes("decoder") && isModelFile(n));
      if (!encoder || !decoder) {
        throw new Error(`Incomplete Canary files in ${modelDir}`);
      }
      const canaryLang = lang === "es" || lang === "de" || lang === "fr" ? lang : "en";
      recognizer = new sherpa.OfflineRecognizer({
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: {
          canary: {
            encoder,
            decoder,
            srcLang: canaryLang,
            tgtLang: canaryLang,
            usePnc: 1,
          },
          tokens,
          numThreads: cpuThreads,
          provider: "cpu",
          debug: 0,
        },
      });
    } else if (item.architecture === "whisper") {
      const encoder = pickFile(files, (n) => n.includes("encoder") && isModelFile(n));
      const decoder = pickFile(files, (n) => n.includes("decoder") && isModelFile(n));
      if (!encoder || !decoder) {
        throw new Error(`Incomplete Whisper ONNX files in ${modelDir}`);
      }
      recognizer = new sherpa.OfflineRecognizer({
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: {
          whisper: { encoder, decoder, language: lang, task: "transcribe" },
          tokens,
          numThreads: cpuThreads,
          provider: "cpu",
          debug: 0,
        },
      });
    } else if (item.architecture === "sensevoice") {
      const model = pickFile(files, (n) => isModelFile(n));
      if (!model) {
        throw new Error(`SenseVoice model.onnx not found in ${modelDir}`);
      }
      recognizer = new sherpa.OfflineRecognizer({
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: {
          senseVoice: { model, language: lang || "auto", useInverseTextNormalization: 1 },
          tokens,
          numThreads: cpuThreads,
          provider: "cpu",
          debug: 0,
        },
      });
    } else {
      throw new Error(`Unsupported STT architecture: ${item.architecture}`);
    }

    this.loadedSttId = cacheKey;
    this.loadedSttRecognizer = recognizer;
    this.loadedSttIsStreaming = streaming;
    return { recognizer, streaming };
  }

  private ensureTtsEngine(
    sherpa: any,
    item: SkydiveLocalModelCatalogItem,
    modelDir: string,
  ): any {
    if (this.loadedTtsId === item.id && this.loadedTtsEngine) {
      return this.loadedTtsEngine;
    }

    const files = collectFiles(modelDir);
    const tokens = pickFile(files, (n) => n === "tokens.txt" || n.endsWith("tokens.txt"));
    const dataDir = findDirNamed(modelDir, "espeak-ng-data") || "";
    const lexicon = pickFile(files, (n) => n.includes("lexicon") && n.endsWith(".txt")) || "";

    let modelConfig: Record<string, unknown>;
    if (item.architecture === "supertonic") {
      const durationPredictor = pickFile(
        files,
        (n) => n.includes("duration_predictor") && n.endsWith(".onnx"),
      );
      const textEncoder = pickFile(
        files,
        (n) => n.includes("text_encoder") && n.endsWith(".onnx"),
      );
      const vectorEstimator = pickFile(
        files,
        (n) => n.includes("vector_estimator") && n.endsWith(".onnx"),
      );
      const vocoder = pickFile(
        files,
        (n) => n.includes("vocoder") && n.endsWith(".onnx"),
      );
      const ttsJson = pickFile(files, (n) => n === "tts.json" || n.endsWith("tts.json"));
      const unicodeIndexer = pickFile(
        files,
        (n) =>
          n.includes("unicode_indexer") &&
          (n.endsWith(".json") || n.endsWith(".bin")),
      );
      const voiceStyle =
        pickFile(files, (n) => n.includes("voice_style") && !n.includes("unicode_indexer")) ||
        pickFile(
          files,
          (n) => n.endsWith(".bin") && !n.includes("unicode_indexer"),
        ) ||
        pickFile(
          files,
          (n) => n.endsWith(".json") && n !== "tts.json" && !n.includes("unicode_indexer"),
        );
      if (
        !durationPredictor ||
        !textEncoder ||
        !vectorEstimator ||
        !vocoder ||
        !ttsJson ||
        !unicodeIndexer
      ) {
        throw new Error(`Incomplete Supertonic 3 model files in ${modelDir}`);
      }
      modelConfig = {
        supertonic: {
          durationPredictor,
          textEncoder,
          vectorEstimator,
          vocoder,
          ttsJson,
          unicodeIndexer,
          voiceStyle: voiceStyle || "",
        },
        numThreads: 2,
        provider: "cpu",
        debug: 0,
      };
    } else if (item.architecture === "piper") {
      const model = pickFile(files, (n) => n.endsWith(".onnx"));
      if (!model || !tokens) {
        throw new Error(`Incomplete Piper VITS files in ${modelDir}`);
      }
      modelConfig = {
        vits: { model, tokens, lexicon, dataDir },
        numThreads: 2,
        provider: "cpu",
        debug: 0,
      };
    } else if (item.architecture === "kokoro") {
      const model = pickFile(files, (n) => n.endsWith(".onnx"));
      const voices = pickFile(files, (n) => n.includes("voices") && n.endsWith(".bin"));
      if (!model || !voices || !tokens) {
        throw new Error(`Incomplete Kokoro files in ${modelDir}`);
      }
      modelConfig = {
        kokoro: { model, voices, tokens, lexicon, dataDir },
        numThreads: 2,
        provider: "cpu",
        debug: 0,
      };
    } else if (item.architecture === "kitten") {
      const model = pickFile(files, (n) => n.endsWith(".onnx"));
      const voices = pickFile(files, (n) => n.includes("voices") && n.endsWith(".bin"));
      if (!model || !voices || !tokens) {
        throw new Error(`Incomplete KittenTTS files in ${modelDir}`);
      }
      modelConfig = {
        kitten: { model, voices, tokens, lexicon, dataDir },
        numThreads: 2,
        provider: "cpu",
        debug: 0,
      };
    } else {
      throw new Error(`Unsupported TTS architecture: ${item.architecture}`);
    }

    const tts = new sherpa.OfflineTts({
      model: modelConfig,
      maxNumSentences: 1,
    });
    this.loadedTtsId = item.id;
    this.loadedTtsEngine = tts;
    return tts;
  }

  private async transcribeCloudApi(
    samples: Float32Array,
    sampleRate: number,
    config: SkydiveConfig,
  ): Promise<SttTranscribeResult> {
    const apiKey = this.configStore.getSecret("sttApiKey");
    const endpoint = config.sttEndpoint.trim() || "https://api.openai.com/v1/audio/transcriptions";
    const cloudModel = (config.cloudSttModel || config.sttModel).trim();
    if (!apiKey) {
      return { ok: false, text: "", error: "STT API key is not configured" };
    }
    if (!cloudModel) {
      return { ok: false, text: "", error: "Cloud STT model name is required" };
    }
    try {
      const wav = encodeWavFromFloat32(samples, sampleRate);
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "audio.wav");
      form.append("model", cloudModel);
      if (config.sttLanguage && config.sttLanguage !== "auto") {
        form.append("language", config.sttLanguage);
      }
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      });
      if (!res.ok) {
        return { ok: false, text: "", error: `Cloud STT error (${res.status})` };
      }
      const data = (await res.json()) as { text?: string };
      return { ok: true, text: cleanSttTranscript(data?.text) };
    } catch (err) {
      return {
        ok: false,
        text: "",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async synthesizeCloudApi(
    text: string,
    config: SkydiveConfig,
  ): Promise<TtsSynthesisResult> {
    const apiKey = this.configStore.getSecret("ttsApiKey");
    const endpoint = config.ttsEndpoint.trim() || "https://api.openai.com/v1/audio/speech";
    const cloudModel = (config.cloudTtsModel || config.ttsModel).trim();
    if (!apiKey) {
      return { ok: false, engine: "cloud-api", error: "TTS API key is not configured" };
    }
    if (!cloudModel) {
      return {
        ok: false,
        engine: "cloud-api",
        error: "Cloud TTS model name is required",
      };
    }
    const voice = (config.ttsVoice || "alloy").trim();
    const speed = Math.max(
      0.6,
      Math.min(1.6, Number.isFinite(config.ttsSpeed) ? config.ttsSpeed : 1.0),
    );
    try {
      const payload: Record<string, unknown> = {
        model: cloudModel,
        input: text,
        voice,
        response_format: "wav",
      };
      if (speed !== 1.0) payload.speed = speed;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        return { ok: false, engine: "cloud-api", error: `Cloud TTS error (${res.status})` };
      }
      const arr = Buffer.from(await res.arrayBuffer());
      const contentType = res.headers.get("content-type") || "audio/wav";
      return {
        ok: true,
        engine: "cloud-api",
        audioDataUrl: `data:${contentType.split(";")[0]};base64,${arr.toString("base64")}`,
      };
    } catch (err) {
      return {
        ok: false,
        engine: "cloud-api",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
