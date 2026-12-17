export type SkydiveMode = "guide" | "background" | "drive" | "dry_run";
export type SkydiveAiPath = "live" | "modular";
export type SkydiveSttEngine = "sherpa-onnx" | "cloud-api";
export type SkydiveTtsEngine = "off" | "sapi" | "local" | "cloud-api";
export type SkydiveConfirmationPolicy = "risky_only" | "every_click" | "never";
export type SkydiveVoiceActivation = "toggle" | "push_to_talk";

export type SkydiveSecretSlot =
  | "liveApiKey"
  | "plannerApiKey"
  | "decisionApiKey"
  | "sttApiKey"
  | "ttsApiKey";

export type SkydiveSecretsStatus = Record<SkydiveSecretSlot, boolean>;

export interface SkydiveConfig {
  enabled: boolean;
  defaultMode: SkydiveMode;
  aiPath: SkydiveAiPath;
  hotkey: string;
  voiceActivation: SkydiveVoiceActivation;
  confirmationPolicy: SkydiveConfirmationPolicy;

  // Free-text model & endpoint identifiers (never locked to rigid presets)
  liveProvider: string;
  liveModel: string;
  liveEndpoint: string;
  plannerProvider: string;
  plannerModel: string;
  plannerEndpoint: string;
  grounderModel: string;

  // Optional Decision AI (Path B only; skipped cleanly when disabled)
  decisionAiEnabled: boolean;
  decisionProvider: string;
  decisionModel: string;
  decisionEndpoint: string;

  // Voice Input (STT)
  sttEngine: SkydiveSttEngine;
  sttModel: string;
  cloudSttModel: string;
  sttEndpoint: string;
  sttLanguage: string;
  micDeviceId: string;
  continuousVoice: boolean;
  vadSilenceMs: number;
  maxBrainTurns: number;

  // Voice Output (TTS — default off to keep assistant quiet)
  ttsEngine: SkydiveTtsEngine;
  ttsModel: string;
  cloudTtsModel: string;
  ttsEndpoint: string;
  ttsVoice: string;
  ttsLanguage: string;
  ttsSpeed: number;
  ttsNumSteps: number;
  completionSound: boolean;

  // Safety & Privacy
  speakReplies: boolean;
  privateAppPid: number | null;
  takeoverOnMouseMove: boolean;
  escTwiceKill: boolean;
  requireConfirmRisky: boolean;
}

export function createDefaultSkydiveConfig(): SkydiveConfig {
  return {
    enabled: false,
    defaultMode: "guide",
    aiPath: "modular",
    hotkey: "CommandOrControl+Alt+Space",
    voiceActivation: "toggle",
    confirmationPolicy: "risky_only",
    liveProvider: "gemini-live",
    liveModel: "",
    liveEndpoint: "",
    plannerProvider: "openrouter",
    plannerModel: "",
    plannerEndpoint: "",
    grounderModel: "",
    decisionAiEnabled: false,
    decisionProvider: "openai",
    decisionModel: "",
    decisionEndpoint: "",
    sttEngine: "sherpa-onnx",
    sttModel: "parakeet-tdt-0.6b-v2-int8",
    cloudSttModel: "",
    sttEndpoint: "",
    sttLanguage: "auto",
    micDeviceId: "",
    continuousVoice: true,
    vadSilenceMs: 1200,
    maxBrainTurns: 15,
    ttsEngine: "off",
    ttsModel: "",
    cloudTtsModel: "",
    ttsEndpoint: "",
    ttsVoice: "",
    ttsLanguage: "auto",
    ttsSpeed: 1.0,
    ttsNumSteps: 5,
    completionSound: true,
    speakReplies: false,
    privateAppPid: null,
    takeoverOnMouseMove: true,
    escTwiceKill: true,
    requireConfirmRisky: true,
  };
}

export type SkydiveModelArchitecture =
  | "whisper"
  | "zipformer"
  | "sensevoice"
  | "nemo-transducer"
  | "moonshine"
  | "canary"
  | "supertonic"
  | "piper"
  | "kokoro"
  | "kitten";

export interface SkydiveLocalModelCatalogItem {
  id: string;
  kind: "stt" | "tts";
  architecture: SkydiveModelArchitecture;
  name: string;
  languages: readonly string[];
  approxSizeMb: number;
  streaming: boolean;
  requiresVad?: boolean;
  recommended?: boolean;
  archiveUrl: string;
  extractDir: string;
  notes: string;
}

export const SILERO_VAD_ASSET = {
  id: "silero-vad",
  filename: "silero_vad.onnx",
  url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx",
  approxSizeMb: 1,
} as const;

export const SKYDIVE_LOCAL_MODEL_CATALOG: readonly SkydiveLocalModelCatalogItem[] = [
  {
    id: "parakeet-tdt-0.6b-v2-int8",
    kind: "stt",
    architecture: "nemo-transducer",
    name: "NVIDIA Parakeet TDT 0.6B v2 INT8 (English)",
    languages: ["en"],
    approxSizeMb: 460,
    streaming: false,
    requiresVad: true,
    recommended: true,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2",
    extractDir: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8",
    notes: "Top Open ASR Leaderboard English model (~6.05% WER), fast CPU inference with punctuation (+ Silero VAD)",
  },
  {
    id: "moonshine-base-en",
    kind: "stt",
    architecture: "moonshine",
    name: "Moonshine Base v2 Quantized (English)",
    languages: ["en"],
    approxSizeMb: 106,
    streaming: false,
    requiresVad: true,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-moonshine-base-en-quantized-2026-02-27.tar.bz2",
    extractDir: "sherpa-onnx-moonshine-base-en-quantized-2026-02-27",
    notes: "Compact 106 MB high-accuracy English edge ASR (~6.6% WER), snappy CPU speed (+ Silero VAD)",
  },
  {
    id: "canary-180m-flash-int8",
    kind: "stt",
    architecture: "canary",
    name: "NVIDIA Canary 180M Flash INT8 (EN / ES / DE / FR)",
    languages: ["en", "es"],
    approxSizeMb: 147,
    streaming: false,
    requiresVad: true,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8.tar.bz2",
    extractDir: "sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8",
    notes: "Lightweight 147 MB English & European ASR with punctuation (~6.7% EN WER, + Silero VAD)",
  },
  {
    id: "parakeet-tdt-0.6b-v3-int8",
    kind: "stt",
    architecture: "nemo-transducer",
    name: "NVIDIA Parakeet TDT 0.6B v3 INT8 (EN + 25 Langs)",
    languages: ["en", "es", "multi"],
    approxSizeMb: 466,
    streaming: false,
    requiresVad: true,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2",
    extractDir: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8",
    notes: "High-accuracy English (~6.3% WER) + 25 European languages with punctuation (+ Silero VAD)",
  },
  {
    id: "whisper-turbo",
    kind: "stt",
    architecture: "whisper",
    name: "Whisper Large v3 Turbo Multilingual (+ Silero VAD)",
    languages: ["en", "id", "multi"],
    approxSizeMb: 538,
    streaming: false,
    requiresVad: true,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-turbo.tar.bz2",
    extractDir: "sherpa-onnx-whisper-turbo",
    notes: "Minimum Whisper tier (~5.65% EN WER) supporting 99 languages including Indonesian + English (+ Silero VAD)",
  },
  {
    id: "zipformer-160ms-en-zh",
    kind: "stt",
    architecture: "zipformer",
    name: "Zipformer 160ms Streaming (EN + ZH + Punct)",
    languages: ["en", "zh"],
    approxSizeMb: 128,
    streaming: true,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-160ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2",
    extractDir:
      "sherpa-onnx-x-asr-160ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05",
    notes: "Low-latency 160ms true streaming transducer with punctuation",
  },
  {
    id: "sensevoice-int8",
    kind: "stt",
    architecture: "sensevoice",
    name: "SenseVoice INT8 (EN / ZH / JA / KO)",
    languages: ["en", "zh", "ja", "ko"],
    approxSizeMb: 158,
    streaming: false,
    requiresVad: true,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2",
    extractDir: "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09",
    notes: "Very fast non-autoregressive multi-language encoder (+ Silero VAD)",
  },
  {
    id: "supertonic-3-int8",
    kind: "tts",
    architecture: "supertonic",
    name: "Supertonic 3 Multilingual INT8",
    languages: ["id", "en", "multi"],
    approxSizeMb: 123,
    streaming: false,
    recommended: true,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2",
    extractDir: "sherpa-onnx-supertonic-3-tts-int8-2026-05-11",
    notes: "Fast 31-language ONNX TTS including Indonesian + English in a single bundle",
  },
  {
    id: "piper-id-int8",
    kind: "tts",
    architecture: "piper",
    name: "Piper Indonesian News INT8",
    languages: ["id"],
    approxSizeMb: 20,
    streaming: false,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-id_ID-news_tts-medium-int8.tar.bz2",
    extractDir: "vits-piper-id_ID-news_tts-medium-int8",
    notes: "Ultra-small 20 MB dedicated Indonesian CPU VITS voice",
  },
  {
    id: "piper-en-int8",
    kind: "tts",
    architecture: "piper",
    name: "Piper English Lessac INT8",
    languages: ["en"],
    approxSizeMb: 20,
    streaming: false,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-lessac-medium-int8.tar.bz2",
    extractDir: "vits-piper-en_US-lessac-medium-int8",
    notes: "Ultra-small 20 MB clean US English CPU VITS voice",
  },
  {
    id: "kokoro-int8-en",
    kind: "tts",
    architecture: "kokoro",
    name: "Kokoro 82M English INT8 (v0.19)",
    languages: ["en"],
    approxSizeMb: 98,
    streaming: false,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-en-v0_19.tar.bz2",
    extractDir: "kokoro-int8-en-v0_19",
    notes: "High-naturalness 82M English voice quantized for CPU",
  },
  {
    id: "kokoro-int8-multi",
    kind: "tts",
    architecture: "kokoro",
    name: "Kokoro 82M Multilingual INT8 (v1.1)",
    languages: ["en", "zh"],
    approxSizeMb: 140,
    streaming: false,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2",
    extractDir: "kokoro-int8-multi-lang-v1_1",
    notes: "Kokoro v1.1 INT8 supporting English & Chinese with 103 voices",
  },
  {
    id: "kitten-nano-en",
    kind: "tts",
    architecture: "kitten",
    name: "KittenTTS Nano English INT8 (v0.8)",
    languages: ["en"],
    approxSizeMb: 30,
    streaming: false,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kitten-nano-en-v0_8-int8.tar.bz2",
    extractDir: "kitten-nano-en-v0_8-int8",
    notes: "Compact 30 MB English edge TTS with minimal RAM usage",
  },
  {
    id: "kitten-mini-en",
    kind: "tts",
    architecture: "kitten",
    name: "KittenTTS Mini English (v0.8)",
    languages: ["en"],
    approxSizeMb: 64,
    streaming: false,
    archiveUrl:
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kitten-mini-en-v0_8.tar.bz2",
    extractDir: "kitten-mini-en-v0_8",
    notes: "Expressive compact English KittenTTS v0.8 model",
  },
] as const;

export interface SkydiveTtsVoiceOption {
  id: string;
  label: string;
  sid?: number;
  gender?: "female" | "male" | "neutral";
  lang?: string;
}

export const CLOUD_TTS_VOICE_PRESETS: readonly SkydiveTtsVoiceOption[] = [
  { id: "alloy", label: "Alloy (Balanced)", gender: "neutral" },
  { id: "ash", label: "Ash (Warm)", gender: "male" },
  { id: "ballad", label: "Ballad (Expressive)", gender: "female" },
  { id: "coral", label: "Coral (Clear)", gender: "female" },
  { id: "echo", label: "Echo (Neutral Male)", gender: "male" },
  { id: "fable", label: "Fable (Storyteller)", gender: "neutral" },
  { id: "nova", label: "Nova (Bright Female)", gender: "female" },
  { id: "onyx", label: "Onyx (Deep Male)", gender: "male" },
  { id: "sage", label: "Sage (Calm Female)", gender: "female" },
  { id: "shimmer", label: "Shimmer (Soft Female)", gender: "female" },
  { id: "verse", label: "Verse (Dynamic)", gender: "male" },
];

export const SUPERTONIC_TTS_LANGUAGES: readonly { code: string; label: string }[] = [
  { code: "auto", label: "Auto-detect" },
  { code: "en", label: "English" },
  { code: "id", label: "Bahasa Indonesia" },
  { code: "ja", label: "日本語 (Japanese)" },
  { code: "ko", label: "한국어 (Korean)" },
  { code: "es", label: "Español" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "pt", label: "Português" },
  { code: "it", label: "Italiano" },
  { code: "nl", label: "Nederlands" },
  { code: "ru", label: "Русский" },
  { code: "vi", label: "Tiếng Việt" },
  { code: "ar", label: "العربية" },
  { code: "hi", label: "हिन्दी" },
  { code: "pl", label: "Polski" },
  { code: "tr", label: "Türkçe" },
  { code: "sv", label: "Svenska" },
  { code: "da", label: "Dansk" },
  { code: "fi", label: "Suomi" },
  { code: "cs", label: "Čeština" },
  { code: "el", label: "Ελληνικά" },
  { code: "hu", label: "Magyar" },
  { code: "ro", label: "Română" },
  { code: "uk", label: "Українська" },
];

const SUPERTONIC_VOICES: readonly SkydiveTtsVoiceOption[] = [
  { id: "0", sid: 0, label: "F1 · Female 1", gender: "female" },
  { id: "1", sid: 1, label: "F2 · Female 2", gender: "female" },
  { id: "2", sid: 2, label: "F3 · Female 3", gender: "female" },
  { id: "3", sid: 3, label: "F4 · Female 4", gender: "female" },
  { id: "4", sid: 4, label: "F5 · Female 5", gender: "female" },
  { id: "5", sid: 5, label: "M1 · Male 1", gender: "male" },
  { id: "6", sid: 6, label: "M2 · Male 2", gender: "male" },
  { id: "7", sid: 7, label: "M3 · Male 3", gender: "male" },
  { id: "8", sid: 8, label: "M4 · Male 4", gender: "male" },
  { id: "9", sid: 9, label: "M5 · Male 5", gender: "male" },
];

const KOKORO_EN_VOICES: readonly SkydiveTtsVoiceOption[] = [
  { id: "0", sid: 0, label: "af · US Female", gender: "female", lang: "en-US" },
  { id: "1", sid: 1, label: "af_bella · US Female", gender: "female", lang: "en-US" },
  { id: "2", sid: 2, label: "af_nicole · US Female", gender: "female", lang: "en-US" },
  { id: "3", sid: 3, label: "af_sarah · US Female", gender: "female", lang: "en-US" },
  { id: "4", sid: 4, label: "af_sky · US Female", gender: "female", lang: "en-US" },
  { id: "5", sid: 5, label: "am_adam · US Male", gender: "male", lang: "en-US" },
  { id: "6", sid: 6, label: "am_michael · US Male", gender: "male", lang: "en-US" },
  { id: "7", sid: 7, label: "bf_emma · UK Female", gender: "female", lang: "en-GB" },
  { id: "8", sid: 8, label: "bf_isabella · UK Female", gender: "female", lang: "en-GB" },
  { id: "9", sid: 9, label: "bm_george · UK Male", gender: "male", lang: "en-GB" },
  { id: "10", sid: 10, label: "bm_lewis · UK Male", gender: "male", lang: "en-GB" },
];

const KOKORO_MULTI_VOICES: readonly SkydiveTtsVoiceOption[] = (() => {
  const list: SkydiveTtsVoiceOption[] = [
    { id: "0", sid: 0, label: "af_maple · US Female", gender: "female", lang: "en-US" },
    { id: "1", sid: 1, label: "af_sol · US Female", gender: "female", lang: "en-US" },
    { id: "2", sid: 2, label: "bf_vale · UK Female", gender: "female", lang: "en-GB" },
  ];
  for (let i = 3; i <= 57; i++) {
    list.push({
      id: String(i),
      sid: i,
      label: `zf_${String(i - 2).padStart(2, "0")} · Chinese Female`,
      gender: "female",
      lang: "zh",
    });
  }
  for (let i = 58; i <= 102; i++) {
    list.push({
      id: String(i),
      sid: i,
      label: `zm_${String(i - 57).padStart(2, "0")} · Chinese Male`,
      gender: "male",
      lang: "zh",
    });
  }
  return list;
})();

const KITTEN_V08_VOICES: readonly SkydiveTtsVoiceOption[] = [
  { id: "0", sid: 0, label: "Bella · Female", gender: "female", lang: "en" },
  { id: "1", sid: 1, label: "Jasper · Male", gender: "male", lang: "en" },
  { id: "2", sid: 2, label: "Luna · Female", gender: "female", lang: "en" },
  { id: "3", sid: 3, label: "Bruno · Male", gender: "male", lang: "en" },
  { id: "4", sid: 4, label: "Rosie · Female", gender: "female", lang: "en" },
  { id: "5", sid: 5, label: "Hugo · Male", gender: "male", lang: "en" },
  { id: "6", sid: 6, label: "Kiki · Female", gender: "female", lang: "en" },
  { id: "7", sid: 7, label: "Leo · Male", gender: "male", lang: "en" },
];

export function getBuiltInTtsVoices(modelId: string): SkydiveTtsVoiceOption[] {
  if (modelId === "supertonic-3-int8") return [...SUPERTONIC_VOICES];
  if (modelId === "kokoro-int8-en") return [...KOKORO_EN_VOICES];
  if (modelId === "kokoro-int8-multi") return [...KOKORO_MULTI_VOICES];
  if (modelId === "kitten-nano-en" || modelId === "kitten-mini-en") {
    return [...KITTEN_V08_VOICES];
  }
  if (modelId === "piper-id-int8") {
    return [{ id: "0", sid: 0, label: "Default · Indonesian News", lang: "id" }];
  }
  if (modelId === "piper-en-int8") {
    return [{ id: "0", sid: 0, label: "Default · US English Lessac", lang: "en-US" }];
  }
  return [];
}

export interface SkydiveModelInstallState extends SkydiveLocalModelCatalogItem {
  installed: boolean;
  installPath?: string;
  installedBytes?: number;
  downloading: boolean;
  extracting: boolean;
  percent: number;
  bytesDownloaded: number;
  totalBytes: number;
  error?: string;
}

export interface SkydiveOverlayAnnotation {
  id: string;
  kind: "circle" | "box" | "arrow" | "line" | "step" | "label" | "cursor";
  x: number;
  y: number;
  width?: number;
  height?: number;
  x2?: number;
  y2?: number;
  radius?: number;
  stepNumber?: number;
  label?: string;
  expiresAt?: number;
}

export interface SkydivePendingApproval {
  id: string;
  title: string;
  reason: string;
  detail: string;
  risk: "confirm" | "hard_deny";
  createdAt: number;
}

export interface SkydiveStepLog {
  id: string;
  text: string;
  kind: "info" | "action" | "guide" | "error";
  at: number;
  durationMs?: number;
}

export interface SkydiveChatTurn {
  id: string;
  role: "user" | "assistant";
  source?: "text" | "voice";
  text: string;
  steps?: SkydiveStepLog[];
  timestamp: number;
  status?: "running" | "done" | "error" | "stopped" | "needs_input";
  missingConfig?: "ai" | "stt" | null;
}

export interface SkydivePlayAudioEvent {
  id: string;
  dataUrl: string;
}

export interface SkydiveCompletionNotice {
  id: string;
  kind: "done" | "approval" | "error";
  title: string;
  summary: string;
  at: number;
}

export interface SkydiveActionLogEntry {
  ts: string;
  event: string;
  mode?: SkydiveMode;
  detail?: string;
  durationMs?: number;
  ok?: boolean;
  meta?: Record<string, unknown>;
}

export interface SkydiveTargetApp {
  hwnd: number;
  pid: number;
  title: string;
  processName: string;
  rect: [number, number, number, number];
}

export interface SkydiveSessionState {
  active: boolean;
  paused: boolean;
  working: boolean;
  listening: boolean;
  continuousVoice: boolean;
  mode: SkydiveMode;
  statusText: string;
  liveActionLabel: string;
  lastCommand: string;
  answerText: string;
  steps: SkydiveStepLog[];
  turns: SkydiveChatTurn[];
  targetApp: SkydiveTargetApp | null;
  pinnedTargetHwnd: number | null;
  missingConfig: "ai" | "stt" | null;
  ttsAudioUrl: string | null;
  completionNotice: SkydiveCompletionNotice | null;
  displayOrigin: [number, number];
  scaleFactor: number;
  lastEvent?: string;
  showNumbers: boolean;
  uiaElements: SkydiveUiaElement[];
  annotations: SkydiveOverlayAnnotation[];
  pendingApproval: SkydivePendingApproval | null;
  engineConnected: boolean;
  theme: "dark" | "light";
  language: string;
}

export interface SkydiveMonitorInfo {
  id: number;
  primary: boolean;
  rect: [number, number, number, number];
}

export interface SkydiveWindowEntry {
  hwnd: number;
  pid: number;
  start_time: number;
  title: string;
  class_name: string;
  process_name: string;
  rect: [number, number, number, number];
}

export interface SkydiveCaptureOutput {
  changed: boolean;
  width: number;
  height: number;
  mad: number;
  changed_rect?: [number, number, number, number];
  jpeg_base64?: string;
  capture_ms: number;
}

export interface SkydiveUiaElement {
  handle: number;
  role: string;
  name: string;
  automation_id: string;
  rect: [number, number, number, number];
  enabled: boolean;
  value?: string;
  patterns: string[];
}

export type SkydiveInputStep =
  | { type: "move"; x: number; y: number }
  | { type: "click"; x: number; y: number; button?: "left" | "right" | "middle"; count?: number }
  | { type: "drag"; x1: number; y1: number; x2: number; y2: number }
  | {
      type: "stroke";
      points: [number, number][];
      button?: "left" | "right" | "middle";
      step_px?: number;
      step_ms?: number;
    }
  | { type: "scroll"; x: number; y: number; dx?: number; dy?: number }
  | { type: "type"; text: string; pacing_ms?: number }
  | { type: "key"; key: string; modifiers?: string[] }
  | { type: "focus_window"; hwnd: number }
  | { type: "wait"; ms: number };

export interface SkydiveHookEvent {
  kind: "interrupt" | "kill_all" | "hooks_lost";
  reason: string;
}
