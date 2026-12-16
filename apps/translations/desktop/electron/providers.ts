import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AuthSecretsVault } from "./secrets";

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

export interface ProviderDefinition {
  id: ProviderId;
  name: string;
  baseUrl: string;
  protocol: ProviderProtocol;
  category: ProviderCategory;
  usesConstAccount?: boolean;
  defaultModel: string;
  models: string[];
}

export interface ProviderOverrideConfig {
  baseUrl?: string;
  selectedModel?: string;
  fetchedModels?: string[];
}

export interface PersistedProviderSettings {
  activeProviderId: ProviderId;
  activeModel: string;
  overrides: Partial<Record<ProviderId, ProviderOverrideConfig>>;
  glossary: GlossaryEntry[];
  preferences: TranslationPreferences;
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

export const PROVIDER_CATALOG: readonly ProviderDefinition[] = [
  {
    id: "const-router",
    name: "Const Router",
    baseUrl: "https://router.const.web.id/v1",
    protocol: "openai-completions",
    category: "translation",
    usesConstAccount: true,
    defaultModel: "gemini-3.8-flash",
    models: [
      "gemini-3.8-flash",
      "deepseek-v4.1-flash",
      "glm-5.3-flash",
      "minimax-m3.1-flash",
      "claude-haiku-5.5",
      "gpt-6-luna",
      "qwen4-max",
      "glm-5.3",
    ],
  },
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    protocol: "openai-completions",
    category: "translation",
    defaultModel: "gpt-4.1-mini",
    models: ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini", "gpt-4o"],
  },
  {
    id: "gemini",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    protocol: "google-gemini",
    category: "translation",
    defaultModel: "gemini-2.5-flash",
    models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    protocol: "anthropic-messages",
    category: "translation",
    defaultModel: "claude-3-5-haiku-latest",
    models: ["claude-3-5-haiku-latest", "claude-sonnet-4-20250514"],
  },
  {
    id: "grok",
    name: "Grok (xAI)",
    baseUrl: "https://api.x.ai/v1",
    protocol: "openai-completions",
    category: "translation",
    defaultModel: "grok-3-mini",
    models: ["grok-3-mini", "grok-3"],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    protocol: "openai-completions",
    category: "translation",
    defaultModel: "google/gemini-2.5-flash",
    models: [
      "google/gemini-2.5-flash",
      "openai/gpt-4.1-mini",
      "anthropic/claude-3.5-haiku",
      "deepseek/deepseek-chat-v3-0324",
    ],
  },
  {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    protocol: "openai-completions",
    category: "translation",
    defaultModel: "llama-3.3-70b-versatile",
    models: [
      "llama-3.3-70b-versatile",
      "meta-llama/llama-4-scout-17b-16e-instruct",
    ],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    protocol: "openai-completions",
    category: "translation",
    defaultModel: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "mistral",
    name: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    protocol: "openai-completions",
    category: "translation",
    defaultModel: "mistral-small-latest",
    models: ["mistral-small-latest", "mistral-large-latest"],
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    baseUrl: "https://api.elevenlabs.io/v1",
    protocol: "elevenlabs-tts",
    category: "speech",
    defaultModel: "eleven_multilingual_v2",
    models: ["eleven_multilingual_v2", "eleven_flash_v2_5"],
  },
  {
    id: "custom",
    name: "Custom HTTPS Endpoint",
    baseUrl: "",
    protocol: "openai-completions",
    category: "translation",
    defaultModel: "",
    models: [],
  },
] as const;

const PROVIDER_BY_ID = new Map<ProviderId, ProviderDefinition>(
  PROVIDER_CATALOG.map((item) => [item.id, item]),
);

export const DEFAULT_TRANSLATION_PREFERENCES: TranslationPreferences = {
  layout: "side-by-side",
  defaultSourceLang: "auto",
  defaultTargetLang: "id",
  defaultTone: "natural",
  autoTranslate: true,
  ttsEngine: "system",
  ttsVoice: "JBFqnCBsd6RMkjVDRZzb",
  ttsSpeed: 1,
};

export function isValidProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && PROVIDER_BY_ID.has(value as ProviderId);
}

export function getProviderDefinition(id: ProviderId): ProviderDefinition {
  const def = PROVIDER_BY_ID.get(id);
  if (!def) {
    throw new Error(`Unknown provider: ${id}`);
  }
  return def;
}

function isBlockedHostname(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host === "metadata.google.internal"
  ) {
    return true;
  }

  // IPv4 literals
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // IPv6 ULA (fc00::/7), link-local (fe80::/10), IPv4-mapped loopback/private
  if (host.includes(":")) {
    if (
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe8") ||
      host.startsWith("fe9") ||
      host.startsWith("fea") ||
      host.startsWith("feb") ||
      host.startsWith("::ffff:127.") ||
      host.startsWith("::ffff:10.") ||
      host.startsWith("::ffff:169.254.") ||
      host.startsWith("::ffff:192.168.")
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Validates that an API endpoint uses HTTPS with a public routable hostname and no embedded credentials.
 */
export function validateSecureEndpoint(
  rawUrl: string,
): { ok: true; normalizedUrl: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "Endpoint URL is required." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid endpoint URL syntax." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Only HTTPS endpoints are permitted." };
  }

  if (!parsed.hostname || isBlockedHostname(parsed.hostname)) {
    return { ok: false, error: "Private, loopback, or metadata endpoints are blocked." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "Embedded URL credentials are not permitted." };
  }

  const normalizedUrl = parsed.toString().replace(/\/+$/, "");
  return { ok: true, normalizedUrl };
}

export function resolveProviderAuth(
  providerId: ProviderId,
  vault: AuthSecretsVault,
): { secret: string | null; source: "const-account" | "api-key" | "none" } {
  if (providerId === "const-router") {
    const overrideKey = vault.getProviderKey("const-router");
    if (overrideKey) {
      return { secret: overrideKey, source: "api-key" };
    }
    const constToken = vault.getConstToken();
    if (constToken) {
      return { secret: constToken, source: "const-account" };
    }
    return { secret: null, source: "none" };
  }

  const key = vault.getProviderKey(providerId);
  return key
    ? { secret: key, source: "api-key" }
    : { secret: null, source: "none" };
}

function mergeUniqueStrings(primary: string[], secondary: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...primary, ...secondary]) {
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function sanitizeGlossary(raw: unknown): GlossaryEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: GlossaryEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const source = typeof rec.source === "string" ? rec.source.trim() : "";
    const target = typeof rec.target === "string" ? rec.target.trim() : "";
    if (!source || !target) continue;
    const id =
      typeof rec.id === "string" && rec.id.trim()
        ? rec.id.trim()
        : `${source.toLowerCase()}::${entries.length}`;
    const note =
      typeof rec.note === "string" && rec.note.trim() ? rec.note.trim() : undefined;
    entries.push(note ? { id, source, target, note } : { id, source, target });
    if (entries.length >= 200) break;
  }
  return entries;
}

function sanitizePreferences(raw: unknown): TranslationPreferences {
  const defaults = { ...DEFAULT_TRANSLATION_PREFERENCES };
  if (!raw || typeof raw !== "object") return defaults;
  const rec = raw as Record<string, unknown>;

  if (rec.layout === "side-by-side" || rec.layout === "stacked") {
    defaults.layout = rec.layout;
  }
  if (typeof rec.defaultSourceLang === "string" && rec.defaultSourceLang.trim()) {
    defaults.defaultSourceLang = rec.defaultSourceLang.trim();
  }
  if (typeof rec.defaultTargetLang === "string" && rec.defaultTargetLang.trim()) {
    defaults.defaultTargetLang = rec.defaultTargetLang.trim();
  }
  if (
    rec.defaultTone === "natural" ||
    rec.defaultTone === "formal" ||
    rec.defaultTone === "casual" ||
    rec.defaultTone === "technical"
  ) {
    defaults.defaultTone = rec.defaultTone;
  }
  if (typeof rec.autoTranslate === "boolean") {
    defaults.autoTranslate = rec.autoTranslate;
  }
  if (rec.ttsEngine === "system" || rec.ttsEngine === "openai" || rec.ttsEngine === "elevenlabs") {
    defaults.ttsEngine = rec.ttsEngine;
  }
  if (typeof rec.ttsVoice === "string" && rec.ttsVoice.trim()) {
    defaults.ttsVoice = rec.ttsVoice.trim();
  }
  if (typeof rec.ttsSpeed === "number" && Number.isFinite(rec.ttsSpeed)) {
    defaults.ttsSpeed = Math.min(1.5, Math.max(0.75, rec.ttsSpeed));
  }
  return defaults;
}

export class ProviderSettingsStore {
  private readonly storePath: string;
  private loaded = false;
  private state: PersistedProviderSettings = {
    activeProviderId: "const-router",
    activeModel: "gemini-3.8-flash",
    overrides: {},
    glossary: [],
    preferences: { ...DEFAULT_TRANSLATION_PREFERENCES },
  };

  constructor(storePath?: string) {
    this.storePath =
      storePath ??
      path.join(os.homedir(), ".const", "translations", "provider-settings.json");
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.storePath, "utf8")) as Record<string, unknown>;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;

      const activeProviderId = isValidProviderId(raw.activeProviderId)
        ? raw.activeProviderId
        : "const-router";
      const fallbackDef = getProviderDefinition(activeProviderId);
      const activeModel =
        typeof raw.activeModel === "string" && raw.activeModel.trim()
          ? raw.activeModel.trim()
          : fallbackDef.defaultModel;

      const overrides: PersistedProviderSettings["overrides"] = {};
      if (raw.overrides && typeof raw.overrides === "object" && !Array.isArray(raw.overrides)) {
        for (const [key, val] of Object.entries(raw.overrides as Record<string, unknown>)) {
          if (!isValidProviderId(key) || !val || typeof val !== "object") continue;
          const v = val as Record<string, unknown>;
          const cleanOverride: ProviderOverrideConfig = {};
          if (typeof v.baseUrl === "string" && v.baseUrl.trim()) {
            const checked = validateSecureEndpoint(v.baseUrl);
            if (checked.ok) {
              cleanOverride.baseUrl = checked.normalizedUrl;
            }
          }
          if (typeof v.selectedModel === "string" && v.selectedModel.trim()) {
            cleanOverride.selectedModel = v.selectedModel.trim();
          }
          if (Array.isArray(v.fetchedModels)) {
            cleanOverride.fetchedModels = mergeUniqueStrings(
              v.fetchedModels.filter((m): m is string => typeof m === "string"),
              [],
            ).slice(0, 120);
          }
          overrides[key] = cleanOverride;
        }
      }

      this.state = {
        activeProviderId,
        activeModel,
        overrides,
        glossary: sanitizeGlossary(raw.glossary),
        preferences: sanitizePreferences(raw.preferences),
      };
    } catch {
      // Fall back to defaults on corrupt file
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.renameSync(tmp, this.storePath);
  }

  public getEffectiveProviderConfig(providerId: ProviderId): {
    definition: ProviderDefinition;
    baseUrl: string;
    selectedModel: string;
    models: string[];
  } {
    this.ensureLoaded();
    const definition = getProviderDefinition(providerId);
    const override = this.state.overrides[providerId];
    const baseUrl = override?.baseUrl ?? definition.baseUrl;
    const selectedModel = override?.selectedModel ?? definition.defaultModel;
    const models = mergeUniqueStrings(
      override?.fetchedModels ?? [],
      selectedModel ? [selectedModel, ...definition.models] : definition.models,
    );
    return { definition, baseUrl, selectedModel, models };
  }

  public getActiveTarget(): {
    providerId: ProviderId;
    model: string;
    protocol: ProviderProtocol;
    baseUrl: string;
  } {
    this.ensureLoaded();
    const cfg = this.getEffectiveProviderConfig(this.state.activeProviderId);
    return {
      providerId: this.state.activeProviderId,
      model: this.state.activeModel || cfg.selectedModel,
      protocol: cfg.definition.protocol,
      baseUrl: cfg.baseUrl,
    };
  }

  public setActiveProvider(providerId: ProviderId, model?: string): void {
    this.ensureLoaded();
    const def = getProviderDefinition(providerId);
    if (def.category !== "translation") {
      throw new Error(`Provider ${providerId} cannot be selected as the translation LLM.`);
    }
    const cfg = this.getEffectiveProviderConfig(providerId);
    const chosenModel = model?.trim() || cfg.selectedModel || def.defaultModel;
    this.state.activeProviderId = providerId;
    this.state.activeModel = chosenModel;
    if (chosenModel) {
      this.state.overrides[providerId] = {
        ...this.state.overrides[providerId],
        selectedModel: chosenModel,
      };
    }
    this.persist();
  }

  public updateProviderConfig(
    providerId: ProviderId,
    patch: { baseUrl?: string; selectedModel?: string; fetchedModels?: string[] },
  ): void {
    this.ensureLoaded();
    const def = getProviderDefinition(providerId);
    const prev = this.state.overrides[providerId] ?? {};
    const next: ProviderOverrideConfig = { ...prev };

    if (patch.baseUrl !== undefined) {
      const cleanUrl = patch.baseUrl.trim();
      if (!cleanUrl && def.baseUrl) {
        delete next.baseUrl;
      } else if (cleanUrl) {
        const validated = validateSecureEndpoint(cleanUrl);
        if (!validated.ok) {
          throw new Error(validated.error);
        }
        next.baseUrl = validated.normalizedUrl;
      } else {
        delete next.baseUrl;
      }
    }

    if (patch.selectedModel !== undefined) {
      const cleanModel = patch.selectedModel.trim();
      if (cleanModel) {
        next.selectedModel = cleanModel;
        if (this.state.activeProviderId === providerId) {
          this.state.activeModel = cleanModel;
        }
      } else {
        delete next.selectedModel;
      }
    }

    if (patch.fetchedModels !== undefined) {
      next.fetchedModels = mergeUniqueStrings(patch.fetchedModels, []).slice(0, 120);
    }

    this.state.overrides[providerId] = next;
    this.persist();
  }

  public updatePreferences(patch: Partial<TranslationPreferences>): TranslationPreferences {
    this.ensureLoaded();
    this.state.preferences = sanitizePreferences({
      ...this.state.preferences,
      ...patch,
    });
    this.persist();
    return this.state.preferences;
  }

  public updateGlossary(entries: GlossaryEntry[]): GlossaryEntry[] {
    this.ensureLoaded();
    this.state.glossary = sanitizeGlossary(entries);
    this.persist();
    return this.state.glossary;
  }

  public getGlossary(): GlossaryEntry[] {
    this.ensureLoaded();
    return [...this.state.glossary];
  }

  public getPreferences(): TranslationPreferences {
    this.ensureLoaded();
    return { ...this.state.preferences };
  }

  public buildPublicState(vault: AuthSecretsVault): ProvidersStateSnapshot {
    this.ensureLoaded();
    const providers: PublicProviderStatus[] = PROVIDER_CATALOG.map((def) => {
      const cfg = this.getEffectiveProviderConfig(def.id);
      const auth = resolveProviderAuth(def.id, vault);
      const hasUrl = Boolean(cfg.baseUrl);
      const configured = Boolean(auth.secret) && (def.id !== "custom" || hasUrl);
      const keyHint =
        auth.source === "api-key"
          ? vault.getProviderKeyHint(def.id)
          : auth.source === "const-account"
            ? vault.getTokenHint()
            : null;

      return {
        id: def.id,
        name: def.name,
        category: def.category,
        protocol: def.protocol,
        baseUrl: cfg.baseUrl,
        defaultBaseUrl: def.baseUrl,
        selectedModel: cfg.selectedModel,
        models: cfg.models,
        usesConstAccount: Boolean(def.usesConstAccount),
        configured,
        authSource: auth.source,
        keyHint,
      };
    });

    return {
      activeProviderId: this.state.activeProviderId,
      activeModel: this.state.activeModel,
      providers,
      glossary: [...this.state.glossary],
      preferences: { ...this.state.preferences },
    };
  }
}

export function buildProviderHeaders(
  providerId: ProviderId,
  protocol: ProviderProtocol,
  secret: string,
): Record<string, string> {
  if (protocol === "google-gemini") {
    return { "x-goog-api-key": secret };
  }
  if (protocol === "anthropic-messages") {
    return {
      "x-api-key": secret,
      "anthropic-version": "2023-06-01",
    };
  }
  if (protocol === "elevenlabs-tts") {
    return { "xi-api-key": secret };
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secret}`,
  };
  if (providerId === "openrouter") {
    headers["HTTP-Referer"] = "https://const.web.id";
    headers["X-Title"] = "Const Translations";
  }
  return headers;
}

function parseModelListPayload(protocol: ProviderProtocol, payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;

  if (protocol === "google-gemini") {
    const models = Array.isArray(record.models) ? record.models : [];
    const out: string[] = [];
    for (const item of models) {
      if (!item || typeof item !== "object") continue;
      const m = item as Record<string, unknown>;
      const methods = Array.isArray(m.supportedGenerationMethods)
        ? m.supportedGenerationMethods
        : [];
      if (methods.length > 0 && !methods.includes("generateContent")) continue;
      if (typeof m.name === "string" && m.name.trim()) {
        out.push(m.name.trim().replace(/^models\//, ""));
      }
    }
    return mergeUniqueStrings(out, []);
  }

  if (protocol === "elevenlabs-tts") {
    return ["eleven_multilingual_v2", "eleven_flash_v2_5", "eleven_turbo_v2_5"];
  }

  const data = Array.isArray(record.data) ? record.data : [];
  const out: string[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    if (typeof m.id === "string" && m.id.trim()) {
      out.push(m.id.trim());
    }
  }
  return mergeUniqueStrings(out, []);
}

export async function fetchProviderModels(
  providerId: ProviderId,
  vault: AuthSecretsVault,
  settingsStore: ProviderSettingsStore,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; models: string[]; latencyMs: number } | { ok: false; error: string }> {
  const cfg = settingsStore.getEffectiveProviderConfig(providerId);
  const endpointCheck = validateSecureEndpoint(cfg.baseUrl);
  if (!endpointCheck.ok) {
    return { ok: false, error: endpointCheck.error };
  }

  const auth = resolveProviderAuth(providerId, vault);
  if (!auth.secret) {
    return {
      ok: false,
      error:
        providerId === "const-router"
          ? "Sign in with Const Accounts or add a Const API key."
          : `No API key configured for ${cfg.definition.name}.`,
    };
  }

  const headers = buildProviderHeaders(providerId, cfg.definition.protocol, auth.secret);
  const url =
    providerId === "const-router"
      ? `${endpointCheck.normalizedUrl}/models?type=chat`
      : cfg.definition.protocol === "elevenlabs-tts"
        ? `${endpointCheck.normalizedUrl}/voices`
        : `${endpointCheck.normalizedUrl}/models`;

  const startedAt = Date.now();
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - startedAt;

    if (!response.ok) {
      return {
        ok: false,
        error: `${cfg.definition.name} returned HTTP ${response.status}. Check credentials or endpoint.`,
      };
    }

    const payload = (await response.json()) as unknown;
    const fetched = parseModelListPayload(cfg.definition.protocol, payload);
    const merged = fetched.length > 0 ? fetched : cfg.models;
    if (fetched.length > 0) {
      settingsStore.updateProviderConfig(providerId, { fetchedModels: fetched });
    }
    return { ok: true, models: merged, latencyMs };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === "TimeoutError"
          ? `${cfg.definition.name} connection timed out.`
          : `Unable to reach ${cfg.definition.name}.`,
    };
  }
}

export async function testProviderConnection(
  providerId: ProviderId,
  vault: AuthSecretsVault,
  settingsStore: ProviderSettingsStore,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; latencyMs: number; modelCount: number } | { ok: false; error: string }> {
  const result = await fetchProviderModels(providerId, vault, settingsStore, fetchImpl);
  if (!result.ok) return result;
  return { ok: true, latencyMs: result.latencyMs, modelCount: result.models.length };
}
