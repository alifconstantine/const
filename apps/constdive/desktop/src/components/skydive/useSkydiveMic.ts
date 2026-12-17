import { useCallback, useEffect, useRef, useState } from "react";
import type { SkydiveAiPath, SkydiveVoiceActivation } from "../../../electron/skydive/types";

const TARGET_SAMPLE_RATE = 16_000;
const MIN_SPEECH_DB = -45;
const VAD_OFFSET_DB = 12;
const VAD_HOLD_OFFSET_DB = 7;
const NOISE_EMA_ALPHA = 0.05;
const PRE_ROLL_FRAMES = 12;
const DEFAULT_TRAILING_SILENCE_MS = 1200;
const MIN_TRAILING_SILENCE_MS = 400;
const MAX_TRAILING_SILENCE_MS = 5000;
const MIN_VALID_SPEECH_MS = 160;
const MAX_UTTERANCE_SECS = 30;

function resampleLinear(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate || fromRate <= 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0]! * (1 - frac) + input[i1]! * frac;
  }
  return out;
}

function concatChunks(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

function floatToPcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    view.setInt16(i * 2, s < 0 ? s * 32768 : s * 32767, true);
  }
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

export interface UseSkydiveMicOptions {
  aiPath: SkydiveAiPath;
  voiceActivation: SkydiveVoiceActivation;
  deviceId?: string;
  continuous?: boolean;
  trailingSilenceMs?: number;
  pausedForPlayback?: boolean;
  onError?: (message: string) => void;
}

export interface SkydiveMicController {
  listening: boolean;
  level: number;
  micError: string | null;
  clearError: () => void;
  start: () => Promise<void>;
  stop: (submitBuffered?: boolean) => Promise<void>;
  toggle: () => Promise<void>;
}

/**
 * Low-overhead 16kHz static-worklet microphone controller with adaptive noise-floor VAD,
 * 200ms pre-roll buffering, Continuous Voice Mode, and TTS Echo Guard.
 */
export function useSkydiveMic(options: UseSkydiveMicOptions): SkydiveMicController {
  const [listening, setListening] = useState(false);
  const [level, setLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const preRollRef = useRef<Float32Array[]>([]);
  const chunksRef = useRef<Float32Array[]>([]);
  const speechSeenRef = useRef(false);
  const speechMsRef = useRef(0);
  const silenceMsRef = useRef(0);
  const totalSamplesRef = useRef(0);
  const noiseFloorDbRef = useRef(-55);
  const activeRef = useRef(false);
  const flushingRef = useRef(false);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const pausedRef = useRef(Boolean(options.pausedForPlayback));
  useEffect(() => {
    pausedRef.current = Boolean(options.pausedForPlayback);
    if (options.pausedForPlayback) {
      preRollRef.current = [];
      chunksRef.current = [];
      speechSeenRef.current = false;
      speechMsRef.current = 0;
      silenceMsRef.current = 0;
      totalSamplesRef.current = 0;
      setLevel(0);
    }
  }, [options.pausedForPlayback]);

  const releaseHardware = useCallback(() => {
    activeRef.current = false;
    preRollRef.current = [];
    if (ctxRef.current) {
      void ctxRef.current.close().catch(() => {});
      ctxRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setLevel(0);
    setListening(false);
    void window.electron?.skydive?.setListening?.(false);
  }, []);

  const flushUtterance = useCallback(async () => {
    const chunks = chunksRef.current;
    const accumulatedSpeechMs = speechMsRef.current;
    chunksRef.current = [];
    preRollRef.current = [];
    speechSeenRef.current = false;
    speechMsRef.current = 0;
    silenceMsRef.current = 0;
    totalSamplesRef.current = 0;

    if (chunks.length === 0 || flushingRef.current) return;
    if (
      optionsRef.current.voiceActivation === "toggle" &&
      accumulatedSpeechMs < MIN_VALID_SPEECH_MS
    ) {
      return;
    }
    const merged = concatChunks(chunks);
    if (merged.length < TARGET_SAMPLE_RATE * 0.25) return;

    flushingRef.current = true;
    try {
      await window.electron?.skydive?.transcribeAudio?.(
        Array.from(merged),
        TARGET_SAMPLE_RATE,
      );
    } finally {
      flushingRef.current = false;
    }
  }, []);

  const stop = useCallback(
    async (submitBuffered = true) => {
      const wasActive = activeRef.current;
      releaseHardware();
      if (wasActive && submitBuffered && optionsRef.current.aiPath !== "live") {
        await flushUtterance();
      } else {
        chunksRef.current = [];
        preRollRef.current = [];
        speechSeenRef.current = false;
        speechMsRef.current = 0;
        silenceMsRef.current = 0;
        totalSamplesRef.current = 0;
      }
    },
    [flushUtterance, releaseHardware],
  );

  const start = useCallback(async () => {
    if (activeRef.current) return;
    setMicError(null);
    preRollRef.current = [];
    chunksRef.current = [];
    speechSeenRef.current = false;
    speechMsRef.current = 0;
    silenceMsRef.current = 0;
    totalSamplesRef.current = 0;
    noiseFloorDbRef.current = -55;

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Microphone API is unavailable in this environment");
      }

      const preferredDevice = optionsRef.current.deviceId?.trim();
      const baseAudioConstraints: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: preferredDevice
            ? { ...baseAudioConstraints, deviceId: { exact: preferredDevice } }
            : baseAudioConstraints,
        });
      } catch (err) {
        if (preferredDevice) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudioConstraints });
        } else {
          throw err;
        }
      }
      streamRef.current = stream;

      const ctx = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
      ctxRef.current = ctx;
      // Same-origin static worklet file (CSP script-src 'self' safe; never Blob URL!)
      await ctx.audioWorklet.addModule("./dive-mic-worklet.js");

      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, "dive-mic");
      // Keep node graph ticking without routing mic audio back to speakers
      const zeroGain = ctx.createGain();
      zeroGain.gain.value = 0;
      source.connect(node);
      node.connect(zeroGain);
      zeroGain.connect(ctx.destination);

      activeRef.current = true;
      setListening(true);
      void window.electron?.skydive?.setListening?.(true);

      node.port.onmessage = ({ data }) => {
        if (!activeRef.current || !(data instanceof Float32Array)) return;
        if (pausedRef.current) {
          setLevel(0);
          return;
        }

        const samples = resampleLinear(data, ctx.sampleRate, TARGET_SAMPLE_RATE);

        let sumSq = 0;
        for (let i = 0; i < samples.length; i++) {
          const v = samples[i]!;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
        const db = 20 * Math.log10(Math.max(rms, 1e-6));
        setLevel(Math.min(1, Math.max(0, (db + 55) / 40)));

        if (optionsRef.current.aiPath === "live") {
          void window.electron?.skydive?.sendLiveAudio?.(
            floatToPcm16Base64(samples),
            TARGET_SAMPLE_RATE,
          );
          return;
        }

        const frameMs = (samples.length / TARGET_SAMPLE_RATE) * 1000;
        const rawSil = optionsRef.current.trailingSilenceMs;
        const trailingSilenceMs =
          typeof rawSil === "number" && Number.isFinite(rawSil)
            ? Math.max(MIN_TRAILING_SILENCE_MS, Math.min(MAX_TRAILING_SILENCE_MS, Math.round(rawSil)))
            : DEFAULT_TRAILING_SILENCE_MS;

        const onsetThresholdDb = Math.max(MIN_SPEECH_DB, noiseFloorDbRef.current + VAD_OFFSET_DB);
        const holdThresholdDb = Math.max(MIN_SPEECH_DB - 3, noiseFloorDbRef.current + VAD_HOLD_OFFSET_DB);
        const isSpeech = speechSeenRef.current ? db >= holdThresholdDb : db >= onsetThresholdDb;

        if (isSpeech) {
          if (!speechSeenRef.current) {
            speechSeenRef.current = true;
            // Prepend 240ms pre-roll so the first syllable is preserved
            for (const pre of preRollRef.current) {
              chunksRef.current.push(pre);
              totalSamplesRef.current += pre.length;
            }
            preRollRef.current = [];
          }
          silenceMsRef.current = 0;
          speechMsRef.current += frameMs;
          chunksRef.current.push(samples);
          totalSamplesRef.current += samples.length;
        } else {
          // Adaptive noise floor tracking on ambient/silent frames
          if (db < noiseFloorDbRef.current + 18) {
            noiseFloorDbRef.current =
              noiseFloorDbRef.current * (1 - NOISE_EMA_ALPHA) + db * NOISE_EMA_ALPHA;
          }
          if (speechSeenRef.current) {
            silenceMsRef.current += frameMs;
            chunksRef.current.push(samples);
            totalSamplesRef.current += samples.length;

            // Discard transient clicks/pops once silence elapses without reaching min speech
            if (
              optionsRef.current.voiceActivation === "toggle" &&
              speechMsRef.current < MIN_VALID_SPEECH_MS &&
              silenceMsRef.current >= trailingSilenceMs
            ) {
              chunksRef.current = [];
              preRollRef.current = [];
              speechSeenRef.current = false;
              speechMsRef.current = 0;
              silenceMsRef.current = 0;
              totalSamplesRef.current = 0;
              return;
            }
          } else {
            preRollRef.current.push(samples);
            if (preRollRef.current.length > PRE_ROLL_FRAMES) {
              preRollRef.current.shift();
            }
            if (optionsRef.current.voiceActivation === "push_to_talk") {
              chunksRef.current.push(samples);
              totalSamplesRef.current += samples.length;
            }
          }
        }

        const hitEnd =
          optionsRef.current.voiceActivation === "toggle" &&
          speechSeenRef.current &&
          speechMsRef.current >= MIN_VALID_SPEECH_MS &&
          silenceMsRef.current >= trailingSilenceMs;
        const hitCap = totalSamplesRef.current >= TARGET_SAMPLE_RATE * MAX_UTTERANCE_SECS;

        if (hitEnd || hitCap) {
          if (optionsRef.current.continuous && optionsRef.current.voiceActivation === "toggle") {
            // Keep mic hardware alive across turns in Continuous Voice Mode!
            void flushUtterance();
          } else {
            void stop(true);
          }
        }
      };

      await ctx.resume();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setMicError(msg);
      optionsRef.current.onError?.(msg);
      releaseHardware();
    }
  }, [flushUtterance, releaseHardware, stop]);

  const toggle = useCallback(async () => {
    if (activeRef.current) {
      await stop(true);
    } else {
      await start();
    }
  }, [start, stop]);

  const clearError = useCallback(() => {
    setMicError(null);
  }, []);

  useEffect(() => {
    return () => {
      releaseHardware();
    };
  }, [releaseHardware]);

  return {
    listening,
    level,
    micError,
    clearError,
    start,
    stop,
    toggle,
  };
}
