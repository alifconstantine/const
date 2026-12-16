/// <reference types="vite/client" />

export type AuthStatus = "unauthenticated" | "authenticated";

export interface SessionSnapshot {
  status: AuthStatus;
  user: {
    name: string;
    email: string | null;
    image: string | null;
    tokenHint: string | null;
  } | null;
  encryptionAvailable: boolean;
}

export type ProviderId =
  | "const-router"
  | "openai"
  | "gemini"
  | "anthropic"
  | "grok"
  | "openrouter"
  | "groq"
  | "deepseek"
  | "mistral"
  | "elevenlabs"
  | "custom";

export type ProviderProtocol =
  | "openai-completions"
  | "google-gemini"
  | "anthropic-messages"
  | "elevenlabs-tts";

export type ProviderCategory = "translation" | "speech";
export type TranslationLayout = "side-by-side" | "stacked";
export type TranslationTone = "natural" | "formal" | "casual" | "technical";
export type TtsEngine = "system" | "openai" | "elevenlabs";

export interface GlossaryEntry {
  id: string;
  source: string;
  target: string;
  note?: string;
}

export interface TranslationPreferences {
  layout: TranslationLayout;
  defaultSourceLang: string;
  defaultTargetLang: string;
  defaultTone: TranslationTone;
  autoTranslate: boolean;
  ttsEngine: TtsEngine;
  ttsVoice: string;
  ttsSpeed: number;
}

export interface PublicProviderStatus {
  id: ProviderId;
  name: string;
  category: ProviderCategory;
  protocol: ProviderProtocol;
  baseUrl: string;
  defaultBaseUrl: string;
  selectedModel: string;
  models: string[];
  usesConstAccount: boolean;
  configured: boolean;
  authSource: "const-account" | "api-key" | "none";
  keyHint: string | null;
}

export interface ProvidersStateSnapshot {
  activeProviderId: ProviderId;
  activeModel: string;
  providers: PublicProviderStatus[];
  glossary: GlossaryEntry[];
  preferences: TranslationPreferences;
}

export interface StreamTranslationRequest {
  requestId: string;
  text: string;
  sourceLang: string;
  targetLang: string;
  tone: TranslationTone;
  useGlossary: boolean;
  providerId?: ProviderId;
  model?: string;
}

export type TranslateStreamEvent =
  | { requestId: string; type: "delta"; delta: string }
  | {
      requestId: string;
      type: "done";
      fullText: string;
      providerId: ProviderId;
      model: string;
      latencyMs: number;
    }
  | { requestId: string; type: "error"; error: string }
  | { requestId: string; type: "aborted" };

export type SpeakResult =
  | { ok: true; mode: "system" }
  | { ok: true; mode: "audio"; dataUrl: string }
  | { ok: false; error: string };

export interface TranslationHistoryEntry {
  id: string;
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  tone: TranslationTone;
  providerId: ProviderId;
  model: string;
  latencyMs: number;
  createdAt: number;
}

export interface SaveHistoryInput {
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  tone: TranslationTone;
  providerId: ProviderId;
  model: string;
  latencyMs: number;
}

export type ProviderMutationResult =
  | { ok: true; state: ProvidersStateSnapshot }
  | { ok: false; error: string };

export interface TranslationsDesktopBridge {
  platform: string;
  minimizeWindow: () => Promise<void>;
  maximizeWindow: () => Promise<boolean>;
  closeWindow: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
  setThemeMode: (mode: "system" | "light" | "dark") => Promise<void>;
  setZoomFactor: (factor: number) => void;
  getSession: () => Promise<SessionSnapshot>;
  startLogin: (options?: { action?: "switch_account" }) => Promise<{ ok: boolean; error?: string }>;
  cancelLogin: () => Promise<{ ok: boolean }>;
  submitManualToken: (token: string) => Promise<{ ok: boolean; error?: string; session?: SessionSnapshot }>;
  signOut: () => Promise<SessionSnapshot>;
  switchAccount: () => Promise<{ ok: boolean; error?: string }>;
  onAuthStateChanged: (cb: (snapshot: SessionSnapshot) => void) => () => void;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  getProvidersState: () => Promise<ProvidersStateSnapshot>;
  setProviderKey: (providerId: ProviderId, apiKey: string) => Promise<ProviderMutationResult>;
  clearProviderKey: (providerId: ProviderId) => Promise<ProviderMutationResult>;
  updateProviderConfig: (
    providerId: ProviderId,
    patch: { baseUrl?: string; selectedModel?: string },
  ) => Promise<ProviderMutationResult>;
  setActiveProvider: (providerId: ProviderId, model?: string) => Promise<ProviderMutationResult>;
  updateProviderPreferences: (
    patch: Partial<TranslationPreferences>,
  ) => Promise<ProviderMutationResult>;
  updateGlossary: (entries: GlossaryEntry[]) => Promise<ProviderMutationResult>;
  fetchProviderModels: (
    providerId: ProviderId,
  ) => Promise<
    | { ok: true; models: string[]; latencyMs: number; state: ProvidersStateSnapshot }
    | { ok: false; error: string }
  >;
  testProviderConnection: (
    providerId: ProviderId,
  ) => Promise<
    | { ok: true; latencyMs: number; modelCount: number }
    | { ok: false; error: string }
  >;
  startTranslation: (req: StreamTranslationRequest) => Promise<{ ok: boolean; error?: string }>;
  abortTranslation: (requestId?: string) => Promise<{ ok: boolean }>;
  onTranslateEvent: (cb: (event: TranslateStreamEvent) => void) => () => void;
  speakTranslation: (params: {
    text: string;
    speed?: number;
    engine?: TtsEngine;
  }) => Promise<SpeakResult>;
  listHistory: (query?: string) => Promise<TranslationHistoryEntry[]>;
  saveHistory: (entry: SaveHistoryInput) => Promise<{ ok: boolean; entry?: TranslationHistoryEntry; error?: string }>;
  deleteHistory: (id: string) => Promise<{ ok: boolean }>;
  clearHistory: () => Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    translationsDesktop?: TranslationsDesktopBridge;
  }
}
