import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import type { ProviderDialect } from "@const/agent/const";

export type SubscriptionProviderId =
  | "openai-codex"
  | "google-gemini-cli"
  | "anthropic"
  | "xai-oauth"
  | "kimi-code"
  | "zai"
  | "openrouter";

export interface SubscriptionModelPreset {
  id: string;
  name: string;
  contextWindow?: string;
  maxOutput?: string;
  supportsThinking?: boolean;
  thinkingLevels?: string[];
  inputTypes?: string[];
}

export interface SubscriptionProviderMeta {
  id: SubscriptionProviderId;
  name: string;
  shortName: string;
  description: string;
  protocol: ProviderDialect;
  baseUrl: string;
  authFlow: "oauth-pkce" | "device-code";
  supportsManualCode?: boolean;
  warning?: string;
  models: SubscriptionModelPreset[];
}

export interface RateLimitWindow {
  label: string;
  usedPercent?: number;
  remainingPercent?: number;
  resetsAt?: number;
  detail?: string;
}

export interface ProviderQuotaSnapshot {
  provider: SubscriptionProviderId | string;
  windows: RateLimitWindow[];
  planType?: string;
  source: "api" | "headers";
  updatedAt: number;
}

export interface StoredOAuthCredential {
  provider: SubscriptionProviderId;
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms when accessToken expires. */
  expiresAt: number;
  email?: string;
  accountId?: string;
  orgId?: string;
  orgName?: string;
  planType?: string;
  projectId?: string;
  /** Granted OAuth scope string reported by provider. */
  scope?: string;
  /** Google auth mode ("ai-studio-key" API key vs legacy custom-client "cloudcode-pa"). */
  authMode?: "ai-studio-key" | "cloudcode-pa";
  /** Dynamic or regional API base URL saved at login time (e.g. Kimi global vs China). */
  apiBaseUrl?: string;
  /** Models fetched live from the provider after connecting. */
  discoveredModels?: SubscriptionModelPreset[];
  /** Epoch ms when discoveredModels was last fetched. */
  discoveredAt?: number;
  /** Latest captured or fetched rate-limit / quota windows for this account. */
  quota?: ProviderQuotaSnapshot;
  connectedAt: number;
  updatedAt: number;
}

export interface PublicSubscriptionStatus {
  provider: SubscriptionProviderId;
  connected: boolean;
  email?: string;
  accountId?: string;
  orgName?: string;
  planType?: string;
  projectId?: string;
  expiresAt?: number;
  discoveredAt?: number;
  quota?: ProviderQuotaSnapshot;
  connectedAt?: number;
}

export interface SubscriptionLoginProgress {
  provider: SubscriptionProviderId;
  status:
    | "starting"
    | "awaiting_browser"
    | "awaiting_device_code"
    | "exchanging"
    | "connected"
    | "error"
    | "cancelled";
  authUrl?: string;
  userCode?: string;
  verificationUri?: string;
  message?: string;
  error?: string;
}

export const SUBSCRIPTION_PROVIDERS: Record<SubscriptionProviderId, SubscriptionProviderMeta> = {
  "openai-codex": {
    id: "openai-codex",
    name: "OpenAI (Codex)",
    shortName: "Codex",
    description: "Sign in with your ChatGPT / OpenAI Codex account.",
    protocol: "openai-codex",
    baseUrl: "https://chatgpt.com/backend-api/codex/responses",
    authFlow: "oauth-pkce",
    supportsManualCode: true,
    models: [],
  },
  "google-gemini-cli": {
    id: "google-gemini-cli",
    name: "Gemini",
    shortName: "Gemini",
    description: "Connect with a Gemini API key from Google AI Studio (free tier or paid).",
    protocol: "google-gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    authFlow: "oauth-pkce",
    supportsManualCode: true,
    models: [],
  },
  anthropic: {
    id: "anthropic",
    name: "Claude (Anthropic)",
    shortName: "Claude",
    description: "Sign in with your Claude Pro / Max account.",
    protocol: "anthropic-messages",
    baseUrl: "https://api.anthropic.com/v1",
    authFlow: "oauth-pkce",
    supportsManualCode: true,
    models: [],
  },
  "xai-oauth": {
    id: "xai-oauth",
    name: "xAI (SpaceXAI)",
    shortName: "SpaceXAI",
    description: "Sign in with your SuperGrok / xAI account.",
    protocol: "openai-responses",
    baseUrl: "https://api.x.ai/v1",
    authFlow: "device-code",
    models: [],
  },
  "kimi-code": {
    id: "kimi-code",
    name: "Kimi",
    shortName: "Kimi",
    description: "Sign in with your Kimi Code account.",
    protocol: "openai-completions",
    baseUrl: "https://api.kimi.ai/coding/v1",
    authFlow: "device-code",
    models: [],
  },
  zai: {
    id: "zai",
    name: "Z.AI (GLM)",
    shortName: "GLM",
    description: "Sign in with your Z.AI GLM Coding Plan account or id.secret key.",
    protocol: "openai-completions",
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    authFlow: "oauth-pkce",
    supportsManualCode: true,
    models: [],
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    shortName: "OpenRouter",
    description: "Sign in with your OpenRouter account.",
    protocol: "openai-completions",
    baseUrl: "https://openrouter.ai/api/v1",
    authFlow: "oauth-pkce",
    supportsManualCode: true,
    models: [],
  },
};

export interface SecretCipher {
  encrypt: (plain: string) => Buffer;
  decrypt: (encrypted: Buffer) => string;
}

export interface OAuthManagerOptions {
  storePath?: string;
  cipher?: SecretCipher;
  openExternalUrl?: (url: string) => Promise<void> | void;
  fetchImpl?: typeof fetch;
}

// Public OAuth client constants aligned with OMP (`D:\Code\Clone\oh-my-pi`)
const OPENAI_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const OPENAI_AUTH_URL = "https://auth.openai.com/oauth/authorize";
const OPENAI_TOKEN_URL = "https://auth.openai.com/oauth/token";
const OPENAI_CALLBACK_PORT = 1455;
const OPENAI_FALLBACK_CALLBACK_PORT = 1457;
const OPENAI_CALLBACK_PATH = "/auth/callback";
const CODEX_CLIENT_VERSION = "0.172.0";

const ANTHROPIC_CLIENT_ID = Buffer.from(
  "OWQxYzI1MGEtZTYxYi00NGQ5LTg4ZWQtNTk0NGQxOTYyZjVl",
  "base64",
).toString("utf8");
const ANTHROPIC_AUTH_URL = "https://claude.ai/oauth/authorize";
const ANTHROPIC_TOKEN_URL = "https://api.anthropic.com/v1/oauth/token";
const ANTHROPIC_REFRESH_TOKEN_URL = "https://platform.claude.com/v1/oauth/token";
const ANTHROPIC_BOOTSTRAP_URL = "https://api.anthropic.com/api/claude_cli/bootstrap";
const ANTHROPIC_CALLBACK_PORT = 54545;
const ANTHROPIC_CALLBACK_PATH = "/callback";
const CLAUDE_CODE_VERSION = "2.1.336";
const CLAUDE_CLI_USER_AGENT = `claude-cli/${CLAUDE_CODE_VERSION} (external, cli)`;
const CLAUDE_CODE_BOOTSTRAP_UA = `claude-code/${CLAUDE_CODE_VERSION}`;
const CLAUDE_AXIOS_UA = "axios/1.15.2";
const ANTHROPIC_REFRESH_SCOPE =
  "user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload user:plugins";

function getGoogleCliOAuthCredentials(): { clientId: string; clientSecret: string } {
  const clientId = (
    process.env.CONST_GOOGLE_GEMINI_CLI_CLIENT_ID ||
    process.env.GOOGLE_GEMINI_CLI_CLIENT_ID ||
    ""
  ).trim();
  const clientSecret = (
    process.env.CONST_GOOGLE_GEMINI_CLI_CLIENT_SECRET ||
    process.env.GOOGLE_GEMINI_CLI_CLIENT_SECRET ||
    ""
  ).trim();
  return { clientId, clientSecret };
}
const GOOGLE_AI_STUDIO_KEY_URL = "https://aistudio.google.com/apikey";
const GOOGLE_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v1/userinfo?alt=json";
const GOOGLE_CODE_ASSIST_ENDPOINT = "https://cloudcode-pa.googleapis.com";
const GOOGLE_CALLBACK_PORT = 8085;
const GOOGLE_CALLBACK_PATH = "/oauth2callback";

const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth";
const OPENROUTER_TOKEN_URL = "https://openrouter.ai/api/v1/auth/keys";
const OPENROUTER_CALLBACK_PORT = 54549;

const XAI_OAUTH_CLIENT_ID = "b1a00492-073a-47ea-816f-4c329264a828";
const XAI_DEVICE_CODE_URL = "https://auth.x.ai/oauth2/device/code";
const XAI_TOKEN_URL = "https://auth.x.ai/oauth2/token";
const XAI_OIDC_DISCOVERY_URL = "https://auth.x.ai/.well-known/openid-configuration";
const XAI_USERINFO_URL = "https://auth.x.ai/oauth2/userinfo";
const XAI_CLI_BILLING_URL = "https://cli-chat-proxy.grok.com/v1/billing";

const XAI_CURATED_MODELS: SubscriptionModelPreset[] = [
  { id: "grok-4.6", name: "Grok 4.6", contextWindow: "500K", maxOutput: "64K", supportsThinking: true, inputTypes: ["text", "image"] },
  { id: "grok-4.7", name: "Grok 4.7", contextWindow: "500K", maxOutput: "64K", supportsThinking: true, inputTypes: ["text", "image"] },
  { id: "grok-4.5", name: "Grok 4.5", contextWindow: "500K", maxOutput: "64K", supportsThinking: true, inputTypes: ["text", "image"] },
  { id: "grok-build", name: "Grok Build", contextWindow: "512K", maxOutput: "64K", supportsThinking: true, inputTypes: ["text", "image"] },
  { id: "grok-4.20-0309-reasoning", name: "Grok 4.20 (Reasoning)", contextWindow: "1M", maxOutput: "64K", supportsThinking: true, inputTypes: ["text", "image"] },
  { id: "grok-composer-2.5-fast", name: "Grok Composer 2.5 Fast", contextWindow: "200K", maxOutput: "64K", supportsThinking: true, thinkingLevels: ["minimal", "low", "medium", "high", "xhigh"], inputTypes: ["text"] },
];

const KIMI_OAUTH_CLIENT_ID = "17e5f671-d194-4dfb-9706-5516cb48c098";
const KIMI_CLI_VERSION = "1.3.0";

function resolveKimiEndpoints(): { authBase: string; apiBase: string } {
  const envAuth = (
    process.env.KIMI_GLOBAL_OAUTH_HOST ||
    process.env.KIMI_GLOBAL_AUTH_HOST ||
    process.env.KIMI_CODE_OAUTH_HOST ||
    process.env.KIMI_OAUTH_HOST ||
    "https://auth.kimi.ai"
  )
    .trim()
    .replace(/\/+$/, "");
  const envApi = process.env.KIMI_CODE_BASE_URL?.trim().replace(/\/+$/, "");
  const inferredApi = envAuth.includes("kimi.com")
    ? "https://api.kimi.com/coding/v1"
    : "https://api.kimi.ai/coding/v1";
  return {
    authBase: envAuth || "https://auth.kimi.ai",
    apiBase: envApi || inferredApi,
  };
}

let cachedKimiDeviceId: string | null = null;
function sanitizeHeaderAscii(value: string, fallback: string): string {
  const cleaned = value.replace(/[^\x20-\x7E]/g, "").trim();
  return cleaned || fallback;
}

function resolveKimiDeviceId(harnessHomeDir?: string): string {
  if (cachedKimiDeviceId) return cachedKimiDeviceId;
  const dir = harnessHomeDir || path.join(os.homedir(), ".const", "harness");
  const file = path.join(dir, "kimi-device-id");
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (existing) {
      cachedKimiDeviceId = existing;
      return existing;
    }
  } catch {}
  const generated = crypto.randomUUID().replace(/-/g, "");
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, `${generated}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {}
  cachedKimiDeviceId = generated;
  return generated;
}

/** Lazily resolved Kimi CLI fingerprint headers matching OMP `packages/ai/src/registry/oauth/kimi.ts`. */
export function getKimiCommonHeaders(harnessHomeDir?: string): Record<string, string> {
  const plat = os.platform();
  const platformLabel =
    plat === "darwin" ? "macOS" : plat === "win32" ? "Windows" : plat === "linux" ? "Linux" : plat;
  return {
    "User-Agent": `KimiCLI/${KIMI_CLI_VERSION}`,
    "X-Msh-Platform": "kimi_cli",
    "X-Msh-Version": KIMI_CLI_VERSION,
    "X-Msh-Device-Name": sanitizeHeaderAscii(os.hostname(), "unknown"),
    "X-Msh-Device-Model": sanitizeHeaderAscii(
      [platformLabel, os.release(), os.arch()].filter(Boolean).join(" "),
      "unknown",
    ),
    "X-Msh-Os-Version": sanitizeHeaderAscii(os.version(), "unknown"),
    "X-Msh-Device-Id": sanitizeHeaderAscii(resolveKimiDeviceId(harnessHomeDir), "unknown"),
  };
}

const ZAI_CLIENT_ID = (process.env.ZAI_OAUTH_CLIENT_ID || "client_P8X5CMWmlaRO9gyO-KSqtg").trim();
const ZAI_AUTHORIZE_URL = (process.env.ZAI_OAUTH_AUTHORIZE_URL || "https://chat.z.ai/api/oauth/authorize").trim();
const ZAI_REDIRECT_URI = (process.env.ZAI_OAUTH_REDIRECT_URI || "zcode://zai-auth/callback").trim();
const ZAI_TOKEN_URL = (process.env.ZAI_OAUTH_TOKEN_URL || "https://zcode.z.ai/api/v1/oauth/token").trim();
const ZAI_BIZ_BASE = (process.env.ZAI_BIZ_BASE || "https://api.z.ai").replace(/\/+$/, "");
const ZAI_BUSINESS_LOGIN_URL = (
  process.env.ZAI_BUSINESS_LOGIN_URL || `${ZAI_BIZ_BASE}/api/auth/z/login`
).trim();
const ZAI_KEY_NAME = "const-harness";
const ZAI_CURATED_MODELS: SubscriptionModelPreset[] = [
  { id: "glm-5.3", name: "GLM-5.3", contextWindow: "1M", maxOutput: "128K", supportsThinking: true, thinkingLevels: ["low", "medium", "high"], inputTypes: ["text"] },
  { id: "glm-5.3-flash", name: "GLM-5.3-Flash", contextWindow: "1M", maxOutput: "128K", supportsThinking: true, thinkingLevels: ["minimal", "low", "medium", "high"], inputTypes: ["text", "image"] },
  { id: "glm-5.2", name: "GLM-5.2", contextWindow: "200K", maxOutput: "128K", supportsThinking: true, thinkingLevels: ["high", "max"], inputTypes: ["text"] },
];

function generatePkce(): { verifier: string; challenge: string; state: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const state = crypto.randomBytes(16).toString("hex");
  return { verifier, challenge, state };
}

export function decodeJwtPayload(token: string): Record<string, any> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return null;
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

export function extractOpenAiAccountProfile(accessToken: string, idToken?: string): {
  accountId?: string;
  email?: string;
  planType?: string;
} {
  const accessClaims = decodeJwtPayload(accessToken);
  const idClaims = idToken ? decodeJwtPayload(idToken) : null;
  const authA = accessClaims?.["https://api.openai.com/auth"];
  const authI = idClaims?.["https://api.openai.com/auth"];
  const profileA = accessClaims?.["https://api.openai.com/profile"];
  const profileI = idClaims?.["https://api.openai.com/profile"];
  const accountId =
    authA?.chatgpt_account_id ||
    authI?.chatgpt_account_id ||
    idClaims?.chatgpt_account_id ||
    idClaims?.organizations?.[0]?.id;
  const email = profileA?.email || profileI?.email || idClaims?.email;
  const planType = authA?.chatgpt_plan_type || authI?.chatgpt_plan_type;
  return {
    accountId: typeof accountId === "string" && accountId ? accountId : undefined,
    email: typeof email === "string" && email ? email.trim().toLowerCase() : undefined,
    planType: typeof planType === "string" && planType ? planType.trim().toLowerCase() : undefined,
  };
}

function callbackSuccessHtml(providerName: string): string {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Const Harness</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #121212; color: #ededed; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
  .card { background: #1d1d1d; border: 1px solid #2e2e2e; border-radius: 16px; padding: 32px 36px; text-align: center; max-width: 420px; box-shadow: 0 20px 50px rgba(0,0,0,.45); }
  h1 { font-size: 18px; margin: 0 0 8px; font-weight: 600; }
  p { font-size: 13px; color: #9a9a9a; margin: 0; line-height: 1.5; }
  .dot { width: 10px; height: 10px; border-radius: 999px; background: #22c55e; display: inline-block; margin-right: 8px; }
</style>
</head>
<body>
  <div class="card">
    <h1><span class="dot"></span>Connected to ${providerName}</h1>
    <p>Authentication succeeded. You can close this browser tab and return to Const Harness.</p>
  </div>
</body>
</html>`;
}

function parseAuthorizationCodeInput(raw: string): { code?: string; state?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      return {
        code: url.searchParams.get("code") || undefined,
        state: url.searchParams.get("state") || undefined,
      };
    } catch {
      return {};
    }
  }
  if (trimmed.includes("#")) {
    const [code, state] = trimmed.split("#", 2);
    return { code: code?.trim() || undefined, state: state?.trim() || undefined };
  }
  return { code: trimmed };
}

interface PendingLogin {
  provider: SubscriptionProviderId;
  abort: AbortController;
  submitManualCode?: (raw: string) => void;
}

/**
 * Manages OAuth subscription logins, encrypted token persistence (Electron safeStorage),
 * automatic background token refresh, and usage/quota telemetry across Const Harness's
 * 7 supported subscription providers (aligned with `D:\Code\Clone\oh-my-pi`).
 */
export class OAuthSubscriptionManager {
  private readonly storePath: string;
  private readonly cipher?: SecretCipher;
  private readonly openExternalUrl?: (url: string) => Promise<void> | void;
  private readonly fetchImpl: typeof fetch;
  private cache: Partial<Record<SubscriptionProviderId, StoredOAuthCredential>> = {};
  private loaded = false;
  private activeLogins = new Map<SubscriptionProviderId, PendingLogin>();
  private refreshLocks = new Map<SubscriptionProviderId, Promise<StoredOAuthCredential>>();
  private modelFetchLocks = new Map<SubscriptionProviderId, Promise<SubscriptionModelPreset[]>>();
  private quotaFetchLocks = new Map<SubscriptionProviderId, Promise<ProviderQuotaSnapshot | null>>();
  private xaiTokenEndpointCache: string | null = null;

  constructor(options: OAuthManagerOptions = {}) {
    this.storePath =
      options.storePath ??
      path.join(os.homedir(), ".const", "harness", "oauth-subscriptions.enc");
    this.cipher = options.cipher;
    this.openExternalUrl = options.openExternalUrl;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(this.storePath)) return;
      const rawBuf = fs.readFileSync(this.storePath);
      if (!rawBuf.length) return;
      let text: string;
      if (this.cipher) {
        try {
          text = this.cipher.decrypt(rawBuf);
        } catch {
          text = rawBuf.toString("utf8");
        }
      } else {
        text = rawBuf.toString("utf8");
      }
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") {
        const clean: Partial<Record<SubscriptionProviderId, StoredOAuthCredential>> = {};
        for (const id of Object.keys(SUBSCRIPTION_PROVIDERS) as SubscriptionProviderId[]) {
          const entry = (parsed as Record<string, any>)[id];
          if (entry && typeof entry === "object" && typeof entry.accessToken === "string") {
            clean[id] = { ...entry, provider: id };
          }
        }
        this.cache = clean;
      }
    } catch {
      this.cache = {};
    }
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const json = JSON.stringify(this.cache);
      const tmp = `${this.storePath}.${process.pid}.tmp`;
      if (this.cipher) {
        try {
          fs.writeFileSync(tmp, this.cipher.encrypt(json), { mode: 0o600 });
          fs.renameSync(tmp, this.storePath);
          return;
        } catch {
          // Fallback to restricted-permission JSON if OS keychain is unavailable
        }
      }
      fs.writeFileSync(tmp, json, { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmp, this.storePath);
    } catch (err) {
      console.error("[OAuthSubscriptionManager] Failed to persist credentials:", err);
    }
  }

  public listProviders(): Array<SubscriptionProviderMeta & { status: PublicSubscriptionStatus }> {
    this.ensureLoaded();
    return (Object.keys(SUBSCRIPTION_PROVIDERS) as SubscriptionProviderId[]).map((id) => ({
      ...SUBSCRIPTION_PROVIDERS[id],
      models: this.cache[id]?.discoveredModels ?? [],
      status: this.getPublicStatus(id),
    }));
  }

  public getCachedModels(provider: SubscriptionProviderId): SubscriptionModelPreset[] {
    this.ensureLoaded();
    return this.cache[provider]?.discoveredModels ?? [];
  }

  public getPublicStatus(provider: SubscriptionProviderId): PublicSubscriptionStatus {
    this.ensureLoaded();
    const cred = this.cache[provider];
    if (!cred || !cred.accessToken) {
      return { provider, connected: false };
    }
    return {
      provider,
      connected: true,
      email: cred.email,
      accountId: cred.accountId,
      orgName: cred.orgName,
      planType: cred.planType,
      projectId: cred.projectId,
      expiresAt: cred.expiresAt,
      discoveredAt: cred.discoveredAt,
      quota: cred.quota,
      connectedAt: cred.connectedAt,
    };
  }

  public disconnect(provider: SubscriptionProviderId): void {
    this.ensureLoaded();
    this.cancelLogin(provider);
    delete this.cache[provider];
    this.persist();
  }

  public cancelLogin(provider: SubscriptionProviderId): void {
    const pending = this.activeLogins.get(provider);
    if (pending) {
      pending.abort.abort();
      this.activeLogins.delete(provider);
    }
  }

  public submitManualCode(provider: SubscriptionProviderId, rawCodeOrUrl: string): boolean {
    const pending = this.activeLogins.get(provider);
    if (!pending?.submitManualCode) return false;
    pending.submitManualCode(rawCodeOrUrl);
    return true;
  }

  public async getValidCredential(provider: SubscriptionProviderId): Promise<StoredOAuthCredential | null> {
    this.ensureLoaded();
    const cred = this.cache[provider];
    if (!cred) return null;

    // Refresh 3 minutes before expiry
    const needsRefresh = Date.now() >= cred.expiresAt - 180_000;
    if (!needsRefresh) return cred;

    if (!cred.refreshToken) {
      return cred;
    }

    const existing = this.refreshLocks.get(provider);
    if (existing) return existing;

    const task = this.refreshCredential(provider, cred)
      .then((updated) => {
        this.cache[provider] = updated;
        this.persist();
        return updated;
      })
      .finally(() => {
        this.refreshLocks.delete(provider);
      });
    this.refreshLocks.set(provider, task);
    return task;
  }

  public async startLogin(
    provider: SubscriptionProviderId,
    onProgress?: (progress: SubscriptionLoginProgress) => void,
  ): Promise<PublicSubscriptionStatus> {
    this.ensureLoaded();
    this.cancelLogin(provider);

    const abort = new AbortController();
    const pending: PendingLogin = { provider, abort };
    this.activeLogins.set(provider, pending);
    onProgress?.({
      provider,
      status: "starting",
      message: `Starting ${SUBSCRIPTION_PROVIDERS[provider].name} sign-in...`,
    });

    try {
      let cred: StoredOAuthCredential;
      if (provider === "openai-codex") {
        cred = await this.loginOpenAiCodex(pending, onProgress);
      } else if (provider === "anthropic") {
        cred = await this.loginAnthropic(pending, onProgress);
      } else if (provider === "google-gemini-cli") {
        cred = await this.loginGoogleGeminiCli(pending, onProgress);
      } else if (provider === "xai-oauth") {
        cred = await this.loginXaiOAuth(pending, onProgress);
      } else if (provider === "kimi-code") {
        cred = await this.loginKimiCode(pending, onProgress);
      } else if (provider === "zai") {
        cred = await this.loginZai(pending, onProgress);
      } else if (provider === "openrouter") {
        cred = await this.loginOpenRouter(pending, onProgress);
      } else {
        throw new Error(`Unsupported subscription provider: ${provider}`);
      }

      this.cache[provider] = cred;
      this.persist();
      await this.fetchModels(provider).catch((err) => {
        console.warn(`[OAuthSubscriptionManager] Initial model discovery failed for ${provider}:`, err?.message || err);
      });
      onProgress?.({
        provider,
        status: "connected",
        message: `Connected${cred.email ? ` as ${cred.email}` : ""}.`,
      });
      return this.getPublicStatus(provider);
    } catch (err: any) {
      const cancelled = abort.signal.aborted;
      onProgress?.({
        provider,
        status: cancelled ? "cancelled" : "error",
        error: cancelled ? "Sign-in cancelled." : err?.message || String(err),
      });
      throw err;
    } finally {
      if (this.activeLogins.get(provider) === pending) {
        this.activeLogins.delete(provider);
      }
    }
  }

  private waitForLoopbackOrManualCode(opts: {
    provider: SubscriptionProviderId;
    pending: PendingLogin;
    host: string;
    port: number;
    fallbackPort?: number;
    allowRandomFallback?: boolean;
    useLocalhostHostname?: boolean;
    callbackPath: string;
    expectedState: string;
    providerDisplayName: string;
    strictPort?: boolean;
    skipStateCheck?: boolean;
    directApiKeyPrefix?: string;
    onListening?: (redirectUri: string) => void;
  }): Promise<{ code: string; redirectUri: string; directApiKey?: string }> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let server: http.Server | null = null;
      let ipv6Server: http.Server | null = null;
      let timeout: ReturnType<typeof setTimeout> | null = null;
      let triedFallback = false;
      let triedRandom = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        opts.pending.submitManualCode = undefined;
        opts.pending.abort.signal.removeEventListener("abort", onAbort);
        if (server) {
          try {
            server.close();
          } catch {}
        }
        if (ipv6Server) {
          try {
            ipv6Server.close();
          } catch {}
        }
        fn();
      };

      const onAbort = () => finish(() => reject(new Error("Sign-in cancelled.")));
      opts.pending.abort.signal.addEventListener("abort", onAbort, { once: true });

      const redirectHost =
        opts.useLocalhostHostname ?? (opts.host === "127.0.0.1" && opts.provider === "openai-codex")
          ? "localhost"
          : opts.host;
      let activePort = opts.port;
      let activeRedirectUri = `http://${redirectHost}:${activePort}${opts.callbackPath}`;

      opts.pending.submitManualCode = (rawInput: string) => {
        const trimmed = rawInput.trim();
        if (opts.directApiKeyPrefix && trimmed.toLowerCase().startsWith(opts.directApiKeyPrefix.toLowerCase())) {
          finish(() => resolve({ code: "", redirectUri: activeRedirectUri, directApiKey: trimmed }));
          return;
        }
        const parsed = parseAuthorizationCodeInput(trimmed);
        if (!parsed.code) return;
        if (!opts.skipStateCheck && parsed.state && parsed.state !== opts.expectedState) {
          finish(() => reject(new Error("OAuth state mismatch in pasted redirect URL.")));
          return;
        }
        finish(() => resolve({ code: parsed.code!, redirectUri: activeRedirectUri }));
      };

      timeout = setTimeout(() => {
        finish(() => reject(new Error("OAuth sign-in timed out after 5 minutes.")));
      }, 5 * 60 * 1000);

      const handleRequest: http.RequestListener = (req, res) => {
        try {
          const reqUrl = new URL(req.url || "/", `http://${opts.host}:${activePort}`);
          if (reqUrl.pathname !== opts.callbackPath) {
            res.writeHead(404);
            res.end("Not found");
            return;
          }
          const errorParam = reqUrl.searchParams.get("error");
          if (errorParam) {
            const desc = reqUrl.searchParams.get("error_description") || errorParam;
            res.writeHead(400, { "Content-Type": "text/plain" });
            res.end(`Authentication failed: ${desc}`);
            finish(() => reject(new Error(`OAuth denied: ${desc}`)));
            return;
          }
          const code = reqUrl.searchParams.get("code");
          const state = reqUrl.searchParams.get("state");
          if (!code) {
            res.writeHead(400, { "Content-Type": "text/plain" });
            res.end("Missing authorization code.");
            return;
          }
          if (!opts.skipStateCheck && state && state !== opts.expectedState) {
            res.writeHead(400, { "Content-Type": "text/plain" });
            res.end("OAuth state mismatch.");
            finish(() => reject(new Error("OAuth state mismatch.")));
            return;
          }
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(callbackSuccessHtml(opts.providerDisplayName));
          finish(() => resolve({ code, redirectUri: activeRedirectUri }));
        } catch (err: any) {
          res.writeHead(500);
          res.end("Internal callback error");
          finish(() => reject(err));
        }
      };

      const startListen = (portToTry: number) => {
        activePort = portToTry;
        server = http.createServer(handleRequest);
        server.on("error", (err: any) => {
          if (err?.code === "EADDRINUSE" && opts.fallbackPort && !triedFallback) {
            triedFallback = true;
            try {
              server?.close();
            } catch {}
            startListen(opts.fallbackPort);
            return;
          }
          if (err?.code === "EADDRINUSE" && opts.allowRandomFallback && !triedRandom && portToTry !== 0) {
            triedRandom = true;
            try {
              server?.close();
            } catch {}
            startListen(0);
            return;
          }
          if (opts.strictPort) {
            finish(() =>
              reject(
                new Error(
                  `OAuth callback port ${portToTry} is already in use (${err.code || err.message}). Close any other app using that port and retry.`,
                ),
              ),
            );
          } else {
            opts.onListening?.(activeRedirectUri);
          }
        });

        server.listen(portToTry, opts.host, () => {
          const addr = server?.address();
          if (addr && typeof addr === "object") {
            activePort = addr.port;
            activeRedirectUri = `http://${redirectHost}:${addr.port}${opts.callbackPath}`;
          }
          if (redirectHost === "localhost" && activePort > 0) {
            let emitted = false;
            const notifyOnce = () => {
              if (emitted) return;
              emitted = true;
              opts.onListening?.(activeRedirectUri);
            };
            const v6 = http.createServer(handleRequest);
            ipv6Server = v6;
            v6.once("error", () => {
              try {
                v6.close();
              } catch {}
              if (ipv6Server === v6) ipv6Server = null;
              notifyOnce();
            });
            v6.listen(activePort, "::1", notifyOnce);
          } else {
            opts.onListening?.(activeRedirectUri);
          }
        });
      };

      startListen(opts.port);
    });
  }

  private async loginOpenAiCodex(
    pending: PendingLogin,
    onProgress?: (progress: SubscriptionLoginProgress) => void,
  ): Promise<StoredOAuthCredential> {
    const pkce = generatePkce();
    let resolveBoundUri: ((uri: string) => void) | null = null;
    const boundUriPromise = new Promise<string>((resolve) => {
      resolveBoundUri = resolve;
    });

    const codePromise = this.waitForLoopbackOrManualCode({
      provider: "openai-codex",
      pending,
      host: "127.0.0.1",
      port: OPENAI_CALLBACK_PORT,
      fallbackPort: OPENAI_FALLBACK_CALLBACK_PORT,
      useLocalhostHostname: true,
      callbackPath: OPENAI_CALLBACK_PATH,
      expectedState: pkce.state,
      providerDisplayName: "OpenAI Codex",
      strictPort: true,
      onListening: (uri) => resolveBoundUri?.(uri),
    });

    // Wait for server bind (1455 or fallback 1457) or error if both are in use
    const redirectUri = await Promise.race([
      boundUriPromise,
      codePromise.then((r) => r.redirectUri),
    ]);

    const params = new URLSearchParams({
      response_type: "code",
      client_id: OPENAI_CLIENT_ID,
      redirect_uri: redirectUri,
      scope: "openid profile email offline_access api.connectors.read api.connectors.invoke",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
      id_token_add_organizations: "true",
      codex_cli_simplified_flow: "true",
      state: pkce.state,
      originator: "codex_cli_rs",
    });
    const authUrl = `${OPENAI_AUTH_URL}?${params.toString()}`;

    onProgress?.({
      provider: "openai-codex",
      status: "awaiting_browser",
      authUrl,
      message: "Complete ChatGPT sign-in in your browser.",
    });
    await this.openExternalUrl?.(authUrl);

    const { code, redirectUri: finalRedirectUri } = await codePromise;
    onProgress?.({ provider: "openai-codex", status: "exchanging", message: "Exchanging authorization code..." });

    const tokenRes = await this.fetchImpl(OPENAI_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: finalRedirectUri,
        client_id: OPENAI_CLIENT_ID,
        code_verifier: pkce.verifier,
      }).toString(),
      signal: pending.abort.signal,
    });
    if (!tokenRes.ok) {
      const txt = await tokenRes.text().catch(() => "");
      throw new Error(`OpenAI token exchange failed (${tokenRes.status}): ${txt.slice(0, 300)}`);
    }
    const tokens: any = await tokenRes.json();
    const profile = extractOpenAiAccountProfile(tokens.access_token, tokens.id_token);
    const now = Date.now();
    return {
      provider: "openai-codex",
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: now + (Number(tokens.expires_in) || 3600) * 1000,
      email: profile.email,
      accountId: profile.accountId,
      planType: profile.planType,
      connectedAt: now,
      updatedAt: now,
    };
  }

  private async loginAnthropic(
    pending: PendingLogin,
    onProgress?: (progress: SubscriptionLoginProgress) => void,
  ): Promise<StoredOAuthCredential> {
    const pkce = generatePkce();
    let resolveBoundUri: ((uri: string) => void) | null = null;
    const boundUriPromise = new Promise<string>((resolve) => {
      resolveBoundUri = resolve;
    });

    const codePromise = this.waitForLoopbackOrManualCode({
      provider: "anthropic",
      pending,
      host: "127.0.0.1",
      port: ANTHROPIC_CALLBACK_PORT,
      allowRandomFallback: true,
      useLocalhostHostname: true,
      callbackPath: ANTHROPIC_CALLBACK_PATH,
      expectedState: pkce.state,
      providerDisplayName: "Anthropic Claude",
      onListening: (uri) => resolveBoundUri?.(uri),
    });

    const redirectUri = await Promise.race([
      boundUriPromise,
      codePromise.then((r) => r.redirectUri),
    ]);

    const params = new URLSearchParams({
      code: "true",
      client_id: ANTHROPIC_CLIENT_ID,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
      state: pkce.state,
    });
    const authUrl = `${ANTHROPIC_AUTH_URL}?${params.toString()}`;

    onProgress?.({
      provider: "anthropic",
      status: "awaiting_browser",
      authUrl,
      message: "Complete Claude sign-in in your browser (or paste the callback code/URL if redirected manually).",
    });
    await this.openExternalUrl?.(authUrl);

    const { code, redirectUri: finalRedirectUri } = await codePromise;
    onProgress?.({ provider: "anthropic", status: "exchanging", message: "Exchanging Claude OAuth code..." });

    const tokenRes = await this.fetchImpl(ANTHROPIC_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/plain, */*",
        "User-Agent": CLAUDE_AXIOS_UA,
      },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: ANTHROPIC_CLIENT_ID,
        code,
        state: pkce.state,
        redirect_uri: finalRedirectUri,
        code_verifier: pkce.verifier,
      }),
      signal: pending.abort.signal,
    });
    if (!tokenRes.ok) {
      const txt = await tokenRes.text().catch(() => "");
      throw new Error(`Anthropic token exchange failed (${tokenRes.status}): ${txt.slice(0, 300)}`);
    }
    const tokens: any = await tokenRes.json();
    let accountId: string | undefined = tokens.account?.uuid;
    let email: string | undefined = tokens.account?.email_address;
    let orgId: string | undefined = tokens.organization?.uuid;
    let orgName: string | undefined = tokens.organization?.name;

    if (!email || !orgName) {
      try {
        const bootRes = await this.fetchImpl(
          `${ANTHROPIC_BOOTSTRAP_URL}?entrypoint=cli&model=claude-opus-4-8`,
          {
            method: "GET",
            headers: {
              Accept: "application/json, text/plain, */*",
              Authorization: `Bearer ${tokens.access_token}`,
              "Content-Type": "application/json",
              "anthropic-beta": "oauth-2025-04-20",
              "User-Agent": CLAUDE_CODE_BOOTSTRAP_UA,
            },
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (bootRes.ok) {
          const boot: any = await bootRes.json();
          accountId = accountId ?? boot.oauth_account?.account_uuid;
          email = email ?? boot.oauth_account?.account_email;
          orgId = orgId ?? boot.oauth_account?.organization_uuid;
          orgName = orgName ?? boot.oauth_account?.organization_name;
        }
      } catch {}
    }

    const now = Date.now();
    return {
      provider: "anthropic",
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: now + (Number(tokens.expires_in) || 3600) * 1000 - 300_000,
      email,
      accountId,
      orgId,
      orgName,
      connectedAt: now,
      updatedAt: now,
    };
  }

  private async discoverGoogleCodeAssistProject(
    accessToken: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      "User-Agent": "google-cloud-sdk vscode_cloudshelleditor/0.1",
      "X-Goog-Api-Client": "gl-node/22.17.0",
    };
    const envProject = process.env.GOOGLE_CLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT_ID;
    const loadRes = await this.fetchImpl(`${GOOGLE_CODE_ASSIST_ENDPOINT}/v1internal:loadCodeAssist`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...(envProject ? { cloudaicompanionProject: envProject } : {}),
        metadata: {
          ideType: "IDE_UNSPECIFIED",
          platform: "PLATFORM_UNSPECIFIED",
          pluginType: "GEMINI",
          ...(envProject ? { duetProject: envProject } : {}),
        },
      }),
      signal,
    });
    if (!loadRes.ok) return envProject || undefined;
    const payload: any = await loadRes.json().catch(() => ({}));
    if (typeof payload.cloudaicompanionProject === "string" && payload.cloudaicompanionProject) {
      return payload.cloudaicompanionProject;
    }
    const defaultTier =
      (Array.isArray(payload.allowedTiers) ? payload.allowedTiers.find((t: any) => t?.isDefault)?.id : undefined) ||
      "free-tier";
    const onboardRes = await this.fetchImpl(`${GOOGLE_CODE_ASSIST_ENDPOINT}/v1internal:onboardUser`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        tierId: defaultTier,
        metadata: { ideType: "IDE_UNSPECIFIED", platform: "PLATFORM_UNSPECIFIED", pluginType: "GEMINI" },
      }),
      signal,
    });
    if (!onboardRes.ok) return envProject || undefined;
    let op: any = await onboardRes.json().catch(() => ({}));
    for (let attempt = 0; attempt < 10 && !op.done && op.name; attempt++) {
      await new Promise((r) => setTimeout(r, 2000));
      const poll = await this.fetchImpl(`${GOOGLE_CODE_ASSIST_ENDPOINT}/v1internal/${op.name}`, {
        method: "GET",
        headers,
        signal,
      });
      if (!poll.ok) break;
      op = await poll.json().catch(() => ({}));
    }
    return op?.response?.cloudaicompanionProject?.id || envProject || undefined;
  }

  private async loginGoogleGeminiCli(
    pending: PendingLogin,
    onProgress?: (progress: SubscriptionLoginProgress) => void,
  ): Promise<StoredOAuthCredential> {
    const customCreds = getGoogleCliOAuthCredentials();
    const useCustomCloudCode = Boolean(customCreds.clientId && customCreds.clientSecret);
    if (!useCustomCloudCode) {
      return this.loginGoogleAiStudioKey(pending, onProgress);
    }

    const pkce = generatePkce();
    let resolveBoundUri: ((uri: string) => void) | null = null;
    const boundUriPromise = new Promise<string>((resolve) => {
      resolveBoundUri = resolve;
    });

    const codePromise = this.waitForLoopbackOrManualCode({
      provider: "google-gemini-cli",
      pending,
      host: "127.0.0.1",
      port: GOOGLE_CALLBACK_PORT,
      allowRandomFallback: true,
      callbackPath: GOOGLE_CALLBACK_PATH,
      expectedState: pkce.state,
      providerDisplayName: "Google Gemini",
      onListening: (uri) => resolveBoundUri?.(uri),
    });

    const redirectUri = await Promise.race([
      boundUriPromise,
      codePromise.then((r) => r.redirectUri),
    ]);

    const params = new URLSearchParams({
      client_id: customCreds.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile",
      access_type: "offline",
      prompt: "consent",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
      state: pkce.state,
    });
    const authUrl = `${GOOGLE_AUTH_URL}?${params.toString()}`;

    onProgress?.({
      provider: "google-gemini-cli",
      status: "awaiting_browser",
      authUrl,
      message: "Complete Google sign-in in your browser.",
    });
    await this.openExternalUrl?.(authUrl);

    const { code, redirectUri: finalRedirectUri } = await codePromise;
    onProgress?.({
      provider: "google-gemini-cli",
      status: "exchanging",
      message: "Exchanging Google OAuth code & provisioning Gemini project...",
    });

    const tokenRes = await this.fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: finalRedirectUri,
        client_id: customCreds.clientId,
        client_secret: customCreds.clientSecret,
        code_verifier: pkce.verifier,
      }).toString(),
      signal: pending.abort.signal,
    });
    if (!tokenRes.ok) {
      const txt = await tokenRes.text().catch(() => "");
      throw new Error(`Google token exchange failed (${tokenRes.status}): ${txt.slice(0, 300)}`);
    }
    const tokens: any = await tokenRes.json();

    let email: string | undefined;
    try {
      const userRes = await this.fetchImpl(GOOGLE_USERINFO_URL, {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (userRes.ok) {
        const u: any = await userRes.json();
        email = u.email;
      }
    } catch {}

    const projectId = await this.discoverGoogleCodeAssistProject(
      tokens.access_token,
      pending.abort.signal,
    ).catch(() => undefined);

    const now = Date.now();
    return {
      provider: "google-gemini-cli",
      authMode: "cloudcode-pa",
      apiBaseUrl: GOOGLE_CODE_ASSIST_ENDPOINT,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: now + (Number(tokens.expires_in) || 3600) * 1000 - 300_000,
      email,
      projectId,
      connectedAt: now,
      updatedAt: now,
    };
  }

  private parseGoogleAiStudioModels(data: any): SubscriptionModelPreset[] {
    const rawList: any[] = Array.isArray(data?.models) ? data.models : [];
    const filtered = rawList
      .filter((m) => {
        const name = String(m?.name || "");
        const methods: string[] = Array.isArray(m?.supportedGenerationMethods)
          ? m.supportedGenerationMethods
          : [];
        if (!methods.includes("generateContent")) return false;
        if (/embedding|aqa|imagen|veo|tts|robotics|lyria/i.test(name)) return false;
        return /gemini/i.test(name);
      })
      .map((m) => {
        const id = String(m.name || "").replace(/^models\//, "").trim();
        const supportsThinking = Boolean(m.thinking) || /2\.5|3\.|4\.|thinking/i.test(id);
        return {
          id,
          name: String(m.displayName || id).trim(),
          contextWindow: this.formatTokenCount(Number(m.inputTokenLimit ?? 1_048_576)),
          maxOutput: this.formatTokenCount(Number(m.outputTokenLimit ?? 65_536)),
          supportsThinking,
          ...(supportsThinking ? { thinkingLevels: ["low", "medium", "high"] } : {}),
          inputTypes: ["text", "image"],
        };
      });
    const scoreModel = (id: string): number => {
      if (id.includes("gemini-4")) return 400;
      if (id.includes("gemini-3")) return 300;
      if (id.includes("gemini-2.5")) return 250;
      if (id.includes("gemini-2.0")) return 200;
      return 100;
    };
    return filtered.sort((a, b) => scoreModel(b.id) - scoreModel(a.id));
  }

  private async loginGoogleAiStudioKey(
    pending: PendingLogin,
    onProgress?: (progress: SubscriptionLoginProgress) => void,
  ): Promise<StoredOAuthCredential> {
    const authUrl = GOOGLE_AI_STUDIO_KEY_URL;
    const inputPromise = new Promise<string>((resolve, reject) => {
      let settled = false;
      let timeout: ReturnType<typeof setTimeout> | null = null;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        pending.submitManualCode = undefined;
        pending.abort.signal.removeEventListener("abort", onAbort);
        fn();
      };
      const onAbort = () => finish(() => reject(new Error("Sign-in cancelled.")));
      pending.abort.signal.addEventListener("abort", onAbort, { once: true });

      timeout = setTimeout(() => {
        finish(() => reject(new Error("Gemini setup timed out after 10 minutes.")));
      }, 10 * 60 * 1000);

      pending.submitManualCode = (rawInput: string) => {
        const trimmed = rawInput.trim();
        if (!trimmed || /\s/.test(trimmed)) return;
        finish(() => resolve(trimmed));
      };
    });

    onProgress?.({
      provider: "google-gemini-cli",
      status: "awaiting_browser",
      authUrl,
      message: "Create or copy your Gemini API key from Google AI Studio and paste it below.",
    });
    await this.openExternalUrl?.(authUrl);

    const apiKey = await inputPromise;
    onProgress?.({
      provider: "google-gemini-cli",
      status: "exchanging",
      message: "Validating Gemini API key with Google AI Studio...",
    });

    const base = GOOGLE_GEMINI_BASE_URL;
    const res = await this.fetchImpl(`${base}/models?pageSize=100`, {
      method: "GET",
      headers: {
        "x-goog-api-key": apiKey,
        Accept: "application/json",
      },
      signal: pending.abort.signal,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Google AI Studio rejected this API key (${res.status}): ${txt.slice(0, 220)}`);
    }
    const payload: any = await res.json().catch(() => ({}));
    const discoveredModels = this.parseGoogleAiStudioModels(payload);
    const now = Date.now();
    return {
      provider: "google-gemini-cli",
      authMode: "ai-studio-key",
      apiBaseUrl: base,
      accessToken: apiKey,
      expiresAt: now + 10 * 365 * 24 * 60 * 60 * 1000,
      planType: "AI Studio",
      ...(discoveredModels.length > 0 ? { discoveredModels, discoveredAt: now } : {}),
      connectedAt: now,
      updatedAt: now,
    };
  }

  private async resolveXaiTokenEndpoint(signal?: AbortSignal): Promise<string> {
    if (this.xaiTokenEndpointCache) return this.xaiTokenEndpointCache;
    try {
      const res = await this.fetchImpl(XAI_OIDC_DISCOVERY_URL, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: signal ?? AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const doc: any = await res.json().catch(() => ({}));
        const endpoint = typeof doc?.token_endpoint === "string" ? doc.token_endpoint.trim() : "";
        if (endpoint) {
          const parsed = new URL(endpoint);
          const host = parsed.hostname.toLowerCase();
          if (parsed.protocol === "https:" && (host === "x.ai" || host.endsWith(".x.ai"))) {
            this.xaiTokenEndpointCache = endpoint;
            return endpoint;
          }
        }
      }
    } catch {}
    return XAI_TOKEN_URL;
  }

  private async loginXaiOAuth(
    pending: PendingLogin,
    onProgress?: (p: SubscriptionLoginProgress) => void,
  ): Promise<StoredOAuthCredential> {
    const deviceRes = await this.fetchImpl(XAI_DEVICE_CODE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        client_id: XAI_OAUTH_CLIENT_ID,
        scope: "openid profile email offline_access grok-cli:access api:access",
      }).toString(),
      signal: pending.abort.signal,
    });
    if (!deviceRes.ok) throw new Error(`xAI device code request failed (${deviceRes.status})`);
    const dc: any = await deviceRes.json();
    const verificationUri = dc.verification_uri_complete || dc.verification_uri || "https://auth.x.ai/activate";
    const userCode = String(dc.user_code || "");
    const deviceCode = String(dc.device_code || "");
    let intervalMs = Math.max(3, Number(dc.interval) || 5) * 1000;
    const deadline = Date.now() + (Number(dc.expires_in) || 600) * 1000;

    onProgress?.({
      provider: "xai-oauth",
      status: "awaiting_device_code",
      userCode,
      verificationUri,
      message: `Enter code ${userCode} on xAI to authorize.`,
    });
    await this.openExternalUrl?.(verificationUri);

    const tokenEndpoint = await this.resolveXaiTokenEndpoint(pending.abort.signal);

    while (Date.now() < deadline) {
      if (pending.abort.signal.aborted) throw new Error("Sign-in cancelled.");
      await new Promise((r) => setTimeout(r, intervalMs));
      if (pending.abort.signal.aborted) throw new Error("Sign-in cancelled.");

      const pollRes = await this.fetchImpl(tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: deviceCode,
          client_id: XAI_OAUTH_CLIENT_ID,
        }).toString(),
        signal: pending.abort.signal,
      });
      const pollData: any = await pollRes.json().catch(() => ({}));
      if (pollData?.access_token) {
        const claims = decodeJwtPayload(pollData.access_token);
        let email: string | undefined;
        let accountId: string | undefined = typeof claims?.sub === "string" ? claims.sub : undefined;
        try {
          const uiRes = await this.fetchImpl(XAI_USERINFO_URL, {
            headers: { Authorization: `Bearer ${pollData.access_token}`, Accept: "application/json" },
          });
          if (uiRes.ok) {
            const ui: any = await uiRes.json();
            email = typeof ui?.email === "string" ? ui.email.trim().toLowerCase() : undefined;
            accountId = (typeof ui?.sub === "string" && ui.sub.trim()) || accountId;
          }
        } catch {}
        const now = Date.now();
        return {
          provider: "xai-oauth",
          accessToken: pollData.access_token,
          refreshToken: pollData.refresh_token,
          expiresAt: now + (Number(pollData.expires_in) || 3600) * 1000 - 300_000,
          email,
          accountId,
          connectedAt: now,
          updatedAt: now,
        };
      }
      if (pollData?.error === "authorization_pending") continue;
      if (pollData?.error === "slow_down") {
        intervalMs += 5000;
        continue;
      }
      if (pollData?.error) throw new Error(pollData.error_description || pollData.error);
    }
    throw new Error("xAI sign-in timed out.");
  }

  private async loginKimiCode(
    pending: PendingLogin,
    onProgress?: (p: SubscriptionLoginProgress) => void,
  ): Promise<StoredOAuthCredential> {
    const { authBase, apiBase } = resolveKimiEndpoints();
    const kimiHeaders = getKimiCommonHeaders(path.dirname(this.storePath));

    const deviceRes = await this.fetchImpl(`${authBase}/api/oauth/device_authorization`, {
      method: "POST",
      headers: {
        ...kimiHeaders,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({ client_id: KIMI_OAUTH_CLIENT_ID }).toString(),
      signal: pending.abort.signal,
    });
    if (!deviceRes.ok) throw new Error(`Kimi Code device code request failed (${deviceRes.status})`);
    const dc: any = await deviceRes.json();
    const verificationUri = dc.verification_uri_complete || dc.verification_uri || authBase;
    const userCode = String(dc.user_code || "");
    const deviceCode = String(dc.device_code || "");
    let intervalMs = Math.max(3, Number(dc.interval) || 5) * 1000;
    const deadline = Date.now() + (Number(dc.expires_in) || 600) * 1000;

    onProgress?.({
      provider: "kimi-code",
      status: "awaiting_device_code",
      userCode,
      verificationUri,
      message: `Enter code ${userCode} on Kimi to authorize.`,
    });
    await this.openExternalUrl?.(verificationUri);

    while (Date.now() < deadline) {
      if (pending.abort.signal.aborted) throw new Error("Sign-in cancelled.");
      await new Promise((r) => setTimeout(r, intervalMs));
      if (pending.abort.signal.aborted) throw new Error("Sign-in cancelled.");

      const pollRes = await this.fetchImpl(`${authBase}/api/oauth/token`, {
        method: "POST",
        headers: {
          ...kimiHeaders,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: deviceCode,
          client_id: KIMI_OAUTH_CLIENT_ID,
        }).toString(),
        signal: pending.abort.signal,
      });
      const pollData: any = await pollRes.json().catch(() => ({}));
      if (pollData?.access_token) {
        const claims = decodeJwtPayload(pollData.access_token);
        const now = Date.now();
        return {
          provider: "kimi-code",
          accessToken: pollData.access_token,
          refreshToken: pollData.refresh_token,
          expiresAt: now + (Number(pollData.expires_in) || 3600) * 1000 - 300_000,
          accountId: claims?.user_id || claims?.sub,
          apiBaseUrl: apiBase,
          connectedAt: now,
          updatedAt: now,
        };
      }
      if (pollData?.error === "authorization_pending") continue;
      if (pollData?.error === "slow_down") {
        intervalMs += 5000;
        continue;
      }
      if (pollData?.error) throw new Error(pollData.error_description || pollData.error);
    }
    throw new Error("Kimi Code sign-in timed out.");
  }

  private unwrapZaiEnvelope(body: unknown, operation: string): any {
    if (body && typeof body === "object" && ("code" in body || "success" in body)) {
      const env = body as { code?: unknown; msg?: string; data?: unknown; success?: unknown };
      const codeOk =
        env.code == null ||
        env.code === 0 ||
        env.code === 200 ||
        env.code === "0" ||
        env.code === "200";
      if (env.success === false || !codeOk) {
        throw new Error(`Z.ai ${operation} failed: ${env.msg || `code ${String(env.code)}`}`);
      }
      return "data" in env ? env.data : env;
    }
    return body;
  }

  private async mintZaiApiKey(oauthAccessToken: string, signal?: AbortSignal): Promise<string> {
    const postJson = async (url: string, body: Record<string, unknown>, headers: Record<string, string> = {}) => {
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
        signal: signal ?? AbortSignal.timeout(20_000),
      });
      const text = await res.text().catch(() => "");
      if (!res.ok) throw new Error(`Z.ai request failed (${res.status}): ${text.slice(0, 200)}`);
      return text ? JSON.parse(text) : undefined;
    };
    const getJson = async (url: string, headers: Record<string, string>) => {
      const res = await this.fetchImpl(url, {
        method: "GET",
        headers: { ...headers, Accept: "application/json" },
        signal: signal ?? AbortSignal.timeout(20_000),
      });
      const text = await res.text().catch(() => "");
      if (!res.ok) throw new Error(`Z.ai request failed (${res.status}): ${text.slice(0, 200)}`);
      return text ? JSON.parse(text) : undefined;
    };

    const bizData = this.unwrapZaiEnvelope(
      await postJson(ZAI_BUSINESS_LOGIN_URL, { token: oauthAccessToken }),
      "business login",
    );
    const bizToken = String(bizData?.access_token || bizData?.accessToken || "").trim();
    if (!bizToken) throw new Error("Z.ai business login returned no access token.");

    const auth = { Authorization: `Bearer ${bizToken}` };
    const customer = this.unwrapZaiEnvelope(
      await getJson(`${ZAI_BIZ_BASE}/api/biz/customer/getCustomerInfo`, auth),
      "customer lookup",
    );
    const orgs: any[] = Array.isArray(customer?.organizations) ? customer.organizations : [];
    const org = orgs.find((o) => o?.isDefault) ?? orgs[0];
    const projects: any[] = Array.isArray(org?.projects) ? org.projects : [];
    const project = projects.find((p) => p?.isDefault) ?? projects[0];
    const organizationId = typeof org?.organizationId === "string" ? org.organizationId.trim() : "";
    const projectId = typeof project?.projectId === "string" ? project.projectId.trim() : "";
    if (!organizationId || !projectId) {
      throw new Error("Z.ai key provisioning failed: no organization or project on account.");
    }

    const keysUrl = `${ZAI_BIZ_BASE}/api/biz/v1/organization/${organizationId}/projects/${projectId}/api_keys`;
    const listRaw = this.unwrapZaiEnvelope(await getJson(keysUrl, auth), "api key list");
    const keysList: any[] = Array.isArray(listRaw)
      ? listRaw
      : Array.isArray(listRaw?.list)
        ? listRaw.list
        : Array.isArray(listRaw?.keys)
          ? listRaw.keys
          : Array.isArray(listRaw?.apiKeys)
            ? listRaw.apiKeys
            : [];
    const existing = keysList.find((k) => k?.name === ZAI_KEY_NAME);
    const keyRecord =
      existing ??
      this.unwrapZaiEnvelope(await postJson(keysUrl, { name: ZAI_KEY_NAME }, auth), "api key create");
    const apiKey = typeof keyRecord?.apiKey === "string" ? keyRecord.apiKey.trim() : "";
    if (!apiKey) throw new Error("Z.ai key provisioning returned no apiKey.");

    const copied = this.unwrapZaiEnvelope(
      await getJson(`${keysUrl}/copy/${encodeURIComponent(apiKey)}`, auth),
      "api key copy",
    );
    const secretKey = typeof copied?.secretKey === "string" ? copied.secretKey.trim() : "";
    if (!secretKey) throw new Error("Z.ai key provisioning returned no secretKey.");
    return `${apiKey}.${secretKey}`;
  }

  private async loginZai(
    pending: PendingLogin,
    onProgress?: (p: SubscriptionLoginProgress) => void,
  ): Promise<StoredOAuthCredential> {
    const state = crypto.randomBytes(16).toString("hex");
    const params = new URLSearchParams({
      client_id: ZAI_CLIENT_ID,
      redirect_uri: ZAI_REDIRECT_URI,
      response_type: "code",
      state,
    });
    const authUrl = `${ZAI_AUTHORIZE_URL}?${params.toString()}`;

    const inputPromise = new Promise<{ mode: "code"; code: string } | { mode: "apikey"; apiKey: string }>(
      (resolve, reject) => {
        let settled = false;
        let timeout: ReturnType<typeof setTimeout> | null = null;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          if (timeout) clearTimeout(timeout);
          pending.submitManualCode = undefined;
          pending.abort.signal.removeEventListener("abort", onAbort);
          fn();
        };
        const onAbort = () => finish(() => reject(new Error("Sign-in cancelled.")));
        pending.abort.signal.addEventListener("abort", onAbort, { once: true });

        timeout = setTimeout(() => {
          finish(() => reject(new Error("Z.AI sign-in timed out after 10 minutes.")));
        }, 10 * 60 * 1000);

        pending.submitManualCode = (rawInput: string) => {
          const trimmed = rawInput.trim();
          if (!trimmed) return;
          // Check direct durable id.secret key BEFORE parseAuthorizationCodeInput (which treats plain text as a code)
          if (/^[a-f0-9]{16,}\.[A-Za-z0-9_-]{8,}$/i.test(trimmed)) {
            finish(() => resolve({ mode: "apikey", apiKey: trimmed }));
            return;
          }
          const parsed = parseAuthorizationCodeInput(trimmed);
          if (parsed.code) {
            if (parsed.state && parsed.state !== state) {
              finish(() => reject(new Error("OAuth state mismatch in pasted Z.AI callback URL.")));
              return;
            }
            finish(() => resolve({ mode: "code", code: parsed.code! }));
          }
        };
      },
    );

    onProgress?.({
      provider: "zai",
      status: "awaiting_browser",
      authUrl,
      message:
        "Sign in with Z.AI in your browser, then paste the zcode:// callback URL, authorization code, or your id.secret API key.",
    });
    await this.openExternalUrl?.(authUrl);

    const submitted = await inputPromise;
    const now = Date.now();
    if (submitted.mode === "apikey") {
      return {
        provider: "zai",
        accessToken: submitted.apiKey,
        expiresAt: now + 10 * 365 * 24 * 60 * 60 * 1000,
        connectedAt: now,
        updatedAt: now,
      };
    }

    onProgress?.({ provider: "zai", status: "exchanging", message: "Provisioning Z.AI GLM Coding key..." });
    const tokenRes = await this.fetchImpl(ZAI_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        provider: "zai",
        code: submitted.code,
        redirect_uri: ZAI_REDIRECT_URI,
        state,
      }),
      signal: pending.abort.signal,
    });
    if (!tokenRes.ok) {
      const txt = await tokenRes.text().catch(() => "");
      throw new Error(`Z.AI token exchange failed (${tokenRes.status}): ${txt.slice(0, 250)}`);
    }
    const tokenBody = this.unwrapZaiEnvelope(await tokenRes.json(), "token exchange");
    const oauthToken = String(tokenBody?.zai?.access_token || "").trim();
    if (!oauthToken) throw new Error("Z.AI token exchange returned no access token.");
    const email = typeof tokenBody?.user?.email === "string" ? tokenBody.user.email.trim().toLowerCase() : undefined;
    const accountId = typeof tokenBody?.user?.id === "string" ? tokenBody.user.id.trim() : undefined;
    const mintedKey = await this.mintZaiApiKey(oauthToken, pending.abort.signal);

    return {
      provider: "zai",
      accessToken: mintedKey,
      expiresAt: now + 10 * 365 * 24 * 60 * 60 * 1000,
      email,
      accountId,
      connectedAt: now,
      updatedAt: now,
    };
  }

  private async loginOpenRouter(
    pending: PendingLogin,
    onProgress?: (p: SubscriptionLoginProgress) => void,
  ): Promise<StoredOAuthCredential> {
    const pkce = generatePkce();
    let resolveBoundUri: ((uri: string) => void) | null = null;
    const boundUriPromise = new Promise<string>((resolve) => {
      resolveBoundUri = resolve;
    });

    const codePromise = this.waitForLoopbackOrManualCode({
      provider: "openrouter",
      pending,
      host: "127.0.0.1",
      port: OPENROUTER_CALLBACK_PORT,
      allowRandomFallback: true,
      callbackPath: "/callback",
      expectedState: pkce.state,
      providerDisplayName: "OpenRouter",
      skipStateCheck: true,
      directApiKeyPrefix: "sk-or-",
      onListening: (uri) => resolveBoundUri?.(uri),
    });

    const redirectUri = await Promise.race([
      boundUriPromise,
      codePromise.then((r) => r.redirectUri),
    ]);
    const params = new URLSearchParams({
      callback_url: redirectUri,
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    });
    const authUrl = `${OPENROUTER_AUTH_URL}?${params.toString()}`;

    onProgress?.({
      provider: "openrouter",
      status: "awaiting_browser",
      authUrl,
      message: "Complete OpenRouter sign-in in your browser (or paste an sk-or-... API key).",
    });
    await this.openExternalUrl?.(authUrl);

    const { code, directApiKey } = await codePromise;

    const now = Date.now();
    if (directApiKey) {
      onProgress?.({ provider: "openrouter", status: "exchanging", message: "Validating OpenRouter API key..." });
      const checkRes = await this.fetchImpl("https://openrouter.ai/api/v1/auth/key", {
        method: "GET",
        headers: { Authorization: `Bearer ${directApiKey}`, Accept: "application/json" },
        signal: pending.abort.signal,
      });
      if (!checkRes.ok) {
        const txt = await checkRes.text().catch(() => "");
        throw new Error(`OpenRouter key validation failed (${checkRes.status}): ${txt.slice(0, 200)}`);
      }
      return {
        provider: "openrouter",
        accessToken: directApiKey,
        expiresAt: now + 10 * 365 * 24 * 60 * 60 * 1000,
        connectedAt: now,
        updatedAt: now,
      };
    }

    onProgress?.({ provider: "openrouter", status: "exchanging", message: "Exchanging OpenRouter PKCE code..." });

    const tokenRes = await this.fetchImpl(OPENROUTER_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        code,
        code_verifier: pkce.verifier,
        code_challenge_method: "S256",
      }),
      signal: pending.abort.signal,
    });
    if (!tokenRes.ok) {
      const errText = await tokenRes.text().catch(() => "");
      throw new Error(`OpenRouter token exchange failed (${tokenRes.status}): ${errText.slice(0, 200)}`);
    }
    const tokens: any = await tokenRes.json();
    if (!tokens?.key) throw new Error("OpenRouter did not return an API key.");
    return {
      provider: "openrouter",
      accessToken: tokens.key,
      expiresAt: now + 10 * 365 * 24 * 60 * 60 * 1000,
      connectedAt: now,
      updatedAt: now,
    };
  }

  private async refreshCredential(
    provider: SubscriptionProviderId,
    cred: StoredOAuthCredential,
  ): Promise<StoredOAuthCredential> {
    const now = Date.now();

    if (provider === "openai-codex" && cred.refreshToken) {
      const res = await this.fetchImpl(OPENAI_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: cred.refreshToken,
          client_id: OPENAI_CLIENT_ID,
          refresh_reason: "expired",
        }).toString(),
      });
      if (!res.ok) throw new Error(`OpenAI token refresh failed (${res.status}). Please sign in again.`);
      const tokens: any = await res.json();
      const profile = extractOpenAiAccountProfile(tokens.access_token, tokens.id_token);
      return {
        ...cred,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token || cred.refreshToken,
        expiresAt: now + (Number(tokens.expires_in) || 3600) * 1000,
        accountId: profile.accountId ?? cred.accountId,
        email: profile.email ?? cred.email,
        planType: profile.planType ?? cred.planType,
        updatedAt: now,
      };
    }

    if (provider === "anthropic" && cred.refreshToken) {
      const res = await this.fetchImpl(ANTHROPIC_REFRESH_TOKEN_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/plain, */*",
          "User-Agent": CLAUDE_AXIOS_UA,
        },
        body: JSON.stringify({
          grant_type: "refresh_token",
          refresh_token: cred.refreshToken,
          client_id: ANTHROPIC_CLIENT_ID,
          scope: ANTHROPIC_REFRESH_SCOPE,
        }),
      });
      if (!res.ok) throw new Error(`Anthropic token refresh failed (${res.status}). Please sign in again.`);
      const tokens: any = await res.json();
      return {
        ...cred,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token || cred.refreshToken,
        expiresAt: now + (Number(tokens.expires_in) || 3600) * 1000 - 300_000,
        updatedAt: now,
      };
    }

    if (provider === "google-gemini-cli" && cred.refreshToken && cred.authMode === "cloudcode-pa") {
      const customCreds = getGoogleCliOAuthCredentials();
      const res = await this.fetchImpl(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: cred.refreshToken,
          client_id: customCreds.clientId,
          client_secret: customCreds.clientSecret,
        }).toString(),
      });
      if (!res.ok) throw new Error(`Google token refresh failed (${res.status}). Please sign in again.`);
      const tokens: any = await res.json();
      return {
        ...cred,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token || cred.refreshToken,
        expiresAt: now + (Number(tokens.expires_in) || 3600) * 1000 - 300_000,
        updatedAt: now,
      };
    }

    if (provider === "xai-oauth" && cred.refreshToken) {
      const tokenEndpoint = await this.resolveXaiTokenEndpoint();
      const res = await this.fetchImpl(tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: cred.refreshToken,
          client_id: XAI_OAUTH_CLIENT_ID,
        }).toString(),
      });
      if (!res.ok) throw new Error(`xAI token refresh failed (${res.status}). Please sign in again.`);
      const tokens: any = await res.json();
      let email = cred.email;
      let accountId = cred.accountId;
      if (!email || !accountId) {
        try {
          const uiRes = await this.fetchImpl(XAI_USERINFO_URL, {
            headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: "application/json" },
          });
          if (uiRes.ok) {
            const ui: any = await uiRes.json();
            email = email ?? (typeof ui?.email === "string" ? ui.email.trim().toLowerCase() : undefined);
            accountId = accountId ?? (typeof ui?.sub === "string" && ui.sub.trim() ? ui.sub.trim() : undefined);
          }
        } catch {}
      }
      return {
        ...cred,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token || cred.refreshToken,
        expiresAt: now + (Number(tokens.expires_in) || 3600) * 1000 - 300_000,
        email,
        accountId,
        updatedAt: now,
      };
    }

    if (provider === "kimi-code" && cred.refreshToken) {
      const { authBase } = resolveKimiEndpoints();
      const kimiHeaders = getKimiCommonHeaders(path.dirname(this.storePath));
      const res = await this.fetchImpl(`${authBase}/api/oauth/token`, {
        method: "POST",
        headers: {
          ...kimiHeaders,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: cred.refreshToken,
          client_id: KIMI_OAUTH_CLIENT_ID,
        }).toString(),
      });
      if (!res.ok) throw new Error(`Kimi Code token refresh failed (${res.status}). Please sign in again.`);
      const tokens: any = await res.json();
      return {
        ...cred,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token || cred.refreshToken,
        expiresAt: now + (Number(tokens.expires_in) || 3600) * 1000 - 300_000,
        updatedAt: now,
      };
    }

    return cred;
  }

  private formatTokenCount(count?: number): string | undefined {
    if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) return undefined;
    if (count >= 1_000_000) {
      const m = Math.round((count / 1_000_000) * 10) / 10;
      return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
    }
    if (count >= 1_000) {
      return `${Math.round(count / 1_000)}K`;
    }
    return String(Math.round(count));
  }

  private dedupeModels(models: SubscriptionModelPreset[]): SubscriptionModelPreset[] {
    const seen = new Set<string>();
    const result: SubscriptionModelPreset[] = [];
    for (const m of models) {
      const id = String(m?.id || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      result.push({ ...m, id, name: (m.name || id).trim() });
    }
    return result;
  }

  public async getModels(provider: SubscriptionProviderId): Promise<SubscriptionModelPreset[]> {
    this.ensureLoaded();
    const cred = this.cache[provider];
    if (!cred?.accessToken) return [];
    const now = Date.now();
    if (
      Array.isArray(cred.discoveredModels) &&
      cred.discoveredModels.length > 0 &&
      typeof cred.discoveredAt === "number" &&
      now - cred.discoveredAt < 10 * 60 * 1000
    ) {
      return cred.discoveredModels;
    }
    try {
      return await this.fetchModels(provider);
    } catch {
      return cred.discoveredModels ?? [];
    }
  }

  public async fetchModels(provider: SubscriptionProviderId): Promise<SubscriptionModelPreset[]> {
    this.ensureLoaded();
    const existingLock = this.modelFetchLocks.get(provider);
    if (existingLock) return existingLock;

    const task = (async (): Promise<SubscriptionModelPreset[]> => {
      const cred = await this.getValidCredential(provider);
      if (!cred) {
        throw new Error(`${SUBSCRIPTION_PROVIDERS[provider].name} is not connected.`);
      }

      let discovered: SubscriptionModelPreset[] = [];
      if (provider === "openai-codex") {
        discovered = await this.fetchOpenAiCodexModels(cred);
      } else if (provider === "anthropic") {
        discovered = await this.fetchAnthropicModels(cred);
      } else if (provider === "google-gemini-cli") {
        discovered = await this.fetchGoogleGeminiModels(cred);
      } else if (provider === "zai") {
        discovered = await this.fetchZaiModels(cred);
      } else {
        discovered = await this.fetchOpenAiCompatibleOAuthModels(provider, cred);
      }

      const cleaned = this.dedupeModels(discovered);
      const latest = this.cache[provider];
      if (latest) {
        this.cache[provider] = {
          ...latest,
          projectId: cred.projectId || latest.projectId,
          discoveredModels: cleaned,
          discoveredAt: Date.now(),
          updatedAt: Date.now(),
        };
        this.persist();
      }
      return cleaned;
    })().finally(() => {
      this.modelFetchLocks.delete(provider);
    });

    this.modelFetchLocks.set(provider, task);
    return task;
  }

  private async fetchOpenAiCodexModels(cred: StoredOAuthCredential): Promise<SubscriptionModelPreset[]> {
    const endpoints = [
      `https://chatgpt.com/backend-api/codex/models?client_version=${CODEX_CLIENT_VERSION}`,
      `https://chatgpt.com/backend-api/models?client_version=${CODEX_CLIENT_VERSION}`,
    ];
    let lastError = "Failed to fetch OpenAI Codex models.";
    for (const url of endpoints) {
      const res = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${cred.accessToken}`,
          Accept: "application/json",
          originator: "codex_cli_rs",
          version: CODEX_CLIENT_VERSION,
          ...(cred.accountId ? { "chatgpt-account-id": cred.accountId } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        lastError = `OpenAI models fetch failed (${res.status}): ${txt.slice(0, 200)}`;
        continue;
      }
      const data: any = await res.json().catch(() => ({}));
      const rawModels: any[] = Array.isArray(data?.models)
        ? data.models
        : Array.isArray(data?.data)
          ? data.data
          : [];
      const mapped: SubscriptionModelPreset[] = rawModels
        .filter((m) => m && (m.slug || m.id) && m.visibility !== "hidden" && m.supported_in_api !== false)
        .map((m) => {
          const id = String(m.slug || m.id).trim();
          const name = String(m.display_name || m.title || m.name || id).trim();
          const rawLevels: any[] = Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : [];
          const thinkingLevels = rawLevels
            .map((lvl) => (typeof lvl === "string" ? lvl : lvl?.effort || lvl?.level))
            .filter((s): s is string => typeof s === "string" && s.length > 0);
          const supportsThinking =
            thinkingLevels.length > 0 || Boolean(m.default_reasoning_level || m.supports_reasoning_summaries);
          const inputModalities: string[] = Array.isArray(m.input_modalities)
            ? m.input_modalities.filter((x: unknown): x is string => typeof x === "string")
            : ["text"];
          return {
            id,
            name,
            contextWindow: this.formatTokenCount(Number(m.context_window ?? m.max_context_tokens ?? m.limits?.context_window)),
            maxOutput: this.formatTokenCount(Number(m.max_output_tokens ?? m.limits?.max_output_tokens)),
            supportsThinking,
            ...(thinkingLevels.length > 0 ? { thinkingLevels } : {}),
            inputTypes: inputModalities.length > 0 ? inputModalities : ["text"],
          };
        });
      if (mapped.length > 0) return mapped;
    }
    throw new Error(lastError);
  }

  private async fetchAnthropicModels(cred: StoredOAuthCredential): Promise<SubscriptionModelPreset[]> {
    const res = await this.fetchImpl("https://api.anthropic.com/v1/models?limit=100", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${cred.accessToken}`,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "oauth-2025-04-20",
        "User-Agent": CLAUDE_CLI_USER_AGENT,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Anthropic models fetch failed (${res.status}): ${txt.slice(0, 200)}`);
    }
    const data: any = await res.json().catch(() => ({}));
    const rawList: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    return rawList
      .filter((m) => m && m.id)
      .map((m) => {
        const id = String(m.id).trim();
        const isReasoning =
          /claude-(?:3-7|sonnet-4|opus-4|haiku-4|sonnet-5|opus-5|haiku-5|fable|mythos)/i.test(id) ||
          Boolean(m.supports_thinking);
        return {
          id,
          name: String(m.display_name || m.name || id).trim(),
          contextWindow: this.formatTokenCount(Number(m.max_input_tokens ?? m.context_window ?? 200_000)),
          maxOutput: this.formatTokenCount(Number(m.max_tokens ?? m.max_output_tokens ?? 64_000)),
          supportsThinking: isReasoning,
          ...(isReasoning ? { thinkingLevels: ["low", "medium", "high"] } : {}),
          inputTypes: ["text", "image"],
        };
      });
  }

  private async fetchGoogleGeminiModels(cred: StoredOAuthCredential): Promise<SubscriptionModelPreset[]> {
    if (cred.authMode !== "cloudcode-pa" && !cred.projectId) {
      const base = (cred.apiBaseUrl || GOOGLE_GEMINI_BASE_URL).replace(/\/+$/, "");
      const res = await this.fetchImpl(`${base}/models?pageSize=100`, {
        method: "GET",
        headers: {
          "x-goog-api-key": cred.accessToken,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(`Google AI Studio models fetch failed (${res.status}): ${txt.slice(0, 200)}`);
      }
      const data: any = await res.json().catch(() => ({}));
      return this.parseGoogleAiStudioModels(data);
    }
    if (!cred.projectId) {
      cred.projectId = await this.discoverGoogleCodeAssistProject(
        cred.accessToken,
        AbortSignal.timeout(12_000),
      ).catch(() => undefined);
    }
    const headers = {
      Authorization: `Bearer ${cred.accessToken}`,
      "Content-Type": "application/json",
      "User-Agent": "google-cloud-sdk vscode_cloudshelleditor/0.1",
      "X-Goog-Api-Client": "gl-node/22.17.0",
    };

    const metaMap = new Map<string, any>();
    try {
      const availRes = await this.fetchImpl(`${GOOGLE_CODE_ASSIST_ENDPOINT}/v1internal:fetchAvailableModels`, {
        method: "POST",
        headers,
        body: JSON.stringify(cred.projectId ? { project: cred.projectId } : {}),
        signal: AbortSignal.timeout(12_000),
      });
      if (availRes.ok) {
        const availData: any = await availRes.json().catch(() => ({}));
        if (availData?.models && typeof availData.models === "object" && !Array.isArray(availData.models)) {
          for (const [k, v] of Object.entries(availData.models)) {
            metaMap.set(k.replace(/^models\//, ""), v);
          }
        } else if (Array.isArray(availData?.models)) {
          for (const m of availData.models) {
            const mid = String(m?.id || m?.modelId || m?.name || "").replace(/^models\//, "");
            if (mid) metaMap.set(mid, m);
          }
        }
      }
    } catch {}

    const quotaRes = await this.fetchImpl(`${GOOGLE_CODE_ASSIST_ENDPOINT}/v1internal:retrieveUserQuota`, {
      method: "POST",
      headers,
      body: JSON.stringify(cred.projectId ? { project: cred.projectId } : {}),
      signal: AbortSignal.timeout(15_000),
    });

    const quotaIds: string[] = [];
    if (quotaRes.ok) {
      const quotaData: any = await quotaRes.json().catch(() => ({}));
      const buckets: any[] = Array.isArray(quotaData?.buckets) ? quotaData.buckets : [];
      const parsedWindows: RateLimitWindow[] = [];
      let minRemainingPct: number | undefined;
      let earliestResetMs: number | undefined;
      for (const b of buckets) {
        const mid = typeof b?.modelId === "string" ? b.modelId.replace(/^models\//, "").trim() : "";
        if (mid && !/embedding/i.test(mid) && !quotaIds.includes(mid)) {
          quotaIds.push(mid);
        }
        const frac = typeof b?.remainingFraction === "number" ? b.remainingFraction : Number(b?.remainingFraction);
        if (Number.isFinite(frac) && frac >= 0 && frac <= 1) {
          const pctLeft = Math.round(frac * 100);
          if (minRemainingPct === undefined || pctLeft < minRemainingPct) {
            minRemainingPct = pctLeft;
          }
        }
        if (typeof b?.resetTime === "string" && b.resetTime) {
          const ms = Date.parse(b.resetTime);
          if (Number.isFinite(ms) && (earliestResetMs === undefined || ms < earliestResetMs)) {
            earliestResetMs = ms;
          }
        }
      }
      if (minRemainingPct !== undefined) {
        parsedWindows.push({
          label: "Daily Quota",
          usedPercent: Math.max(0, Math.min(100, 100 - minRemainingPct)),
          remainingPercent: minRemainingPct,
          resetsAt: earliestResetMs,
        });
        const latestGoogle = this.cache["google-gemini-cli"];
        if (latestGoogle) {
          this.cache["google-gemini-cli"] = {
            ...latestGoogle,
            quota: {
              provider: "google-gemini-cli",
              windows: parsedWindows,
              planType: latestGoogle.planType,
              source: "api",
              updatedAt: Date.now(),
            },
            updatedAt: Date.now(),
          };
          this.persist();
        }
      }
    } else if (metaMap.size === 0) {
      const txt = await quotaRes.text().catch(() => "");
      throw new Error(`Google models fetch failed (${quotaRes.status}): ${txt.slice(0, 200)}`);
    }

    const ids = quotaIds.length > 0 ? quotaIds : Array.from(metaMap.keys()).filter((id) => !/embedding/i.test(id));
    return ids.map((id) => {
      const m = metaMap.get(id) || {};
      const displayName =
        (typeof m.displayName === "string" && m.displayName.trim()) ||
        id
          .split("-")
          .map((p) => (p.length > 0 ? p[0]!.toUpperCase() + p.slice(1) : p))
          .join(" ");
      const supportsThinking = Boolean(m.supportsThinking || /2\.5|3-|4-/i.test(id));
      return {
        id,
        name: displayName,
        contextWindow: this.formatTokenCount(Number(m.maxTokens ?? m.inputTokenLimit ?? 1_048_576)),
        maxOutput: this.formatTokenCount(Number(m.maxOutputTokens ?? m.outputTokenLimit ?? 65_536)),
        supportsThinking,
        ...(supportsThinking ? { thinkingLevels: ["low", "medium", "high"] } : {}),
        inputTypes: ["text", "image"],
      };
    });
  }

  private async fetchZaiModels(cred: StoredOAuthCredential): Promise<SubscriptionModelPreset[]> {
    const base = (cred.apiBaseUrl || SUBSCRIPTION_PROVIDERS.zai.baseUrl).replace(/\/+$/, "");
    let remote: SubscriptionModelPreset[] = [];
    try {
      const res = await this.fetchImpl(`${base}/models`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${cred.accessToken}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const data: any = await res.json().catch(() => ({}));
        const rawList: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
        remote = rawList
          .filter((m) => m && m.id)
          .map((m) => {
            const id = String(m.id).trim();
            return {
              id,
              name: String(m.name || m.display_name || id).trim(),
              contextWindow: this.formatTokenCount(Number(m.context_length ?? m.context_window ?? 200_000)),
              maxOutput: this.formatTokenCount(Number(m.max_tokens ?? m.max_output_tokens ?? 131_072)),
              supportsThinking: /glm-(?:4\.[5-9]|5)/i.test(id),
              thinkingLevels: ["low", "medium", "high"],
              inputTypes: ["text", ...(id.includes("v") || id.includes("5.3-flash") || id.includes("5.4") ? ["image"] : [])],
            };
          });
      }
    } catch {}
    return [...ZAI_CURATED_MODELS, ...remote];
  }

  private async fetchOpenAiCompatibleOAuthModels(
    provider: SubscriptionProviderId,
    cred: StoredOAuthCredential,
  ): Promise<SubscriptionModelPreset[]> {
    const meta = SUBSCRIPTION_PROVIDERS[provider];
    const base = (cred.apiBaseUrl || meta.baseUrl).replace(/\/+$/, "");
    const headers: Record<string, string> = {
      Authorization: `Bearer ${cred.accessToken}`,
      Accept: "application/json",
      ...(provider === "kimi-code" ? getKimiCommonHeaders(path.dirname(this.storePath)) : {}),
    };
    const res = await this.fetchImpl(`${base}/models`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      if (provider === "xai-oauth") {
        return XAI_CURATED_MODELS;
      }
      const txt = await res.text().catch(() => "");
      throw new Error(`${meta.name} models fetch failed (${res.status}): ${txt.slice(0, 200)}`);
    }
    const data: any = await res.json().catch(() => ({}));
    const rawList: any[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.models)
          ? data.models
          : [];
    const mapped = rawList
      .filter((m) => m && (m.id || m.name))
      .slice(0, 200)
      .map((m) => {
        const id = String(m.id || m.name).trim();
        const inputModalities: string[] = Array.isArray(m.architecture?.input_modalities)
          ? [...m.architecture.input_modalities]
          : ["text"];
        if (
          provider === "kimi-code" &&
          (/k2\.5|kimi-for-coding|k3/i.test(id) || Boolean(m.supports_image_in)) &&
          !inputModalities.includes("image")
        ) {
          inputModalities.push("image");
        }
        return {
          id,
          name: String(m.name || m.display_name || id).trim(),
          contextWindow: this.formatTokenCount(Number(m.context_length ?? m.context_window ?? (provider === "kimi-code" ? 262_144 : undefined))),
          maxOutput: this.formatTokenCount(Number(m.top_provider?.max_completion_tokens ?? m.max_output_tokens ?? (provider === "kimi-code" ? 65_536 : undefined))),
          supportsThinking: Boolean(m.supports_reasoning || /reasoning|think|r1|opus|sonnet|gpt-5|grok-4|kimi/i.test(id)),
          inputTypes: inputModalities.length > 0 ? inputModalities : ["text"],
        };
      });
    if (provider === "xai-oauth") {
      return this.dedupeModels([...XAI_CURATED_MODELS, ...mapped]);
    }
    if (provider === "kimi-code" && mapped.length === 0) {
      return [
        {
          id: "kimi-for-coding",
          name: "Kimi for Coding",
          contextWindow: "262K",
          maxOutput: "64K",
          supportsThinking: true,
          thinkingLevels: ["minimal", "low", "medium", "high"],
          inputTypes: ["text", "image"],
        },
      ];
    }
    return mapped;
  }

  private clampPercent(val: unknown): number | undefined {
    const num = typeof val === "number" ? val : Number(val);
    if (!Number.isFinite(num)) return undefined;
    return Math.max(0, Math.min(100, Math.round(num)));
  }

  private parseResetEpochMs(raw: unknown): number | undefined {
    if (raw === undefined || raw === null || raw === "") return undefined;
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : Date.now() + raw * 1000;
    }
    if (typeof raw === "string") {
      const num = Number(raw);
      if (Number.isFinite(num) && num > 0) {
        return num > 1e12 ? num : num > 1e9 ? num * 1000 : Date.now() + num * 1000;
      }
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) return parsed;
    }
    return undefined;
  }

  private formatWindowMinutesLabel(minutes?: number): string {
    if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return "Rate Limit";
    if (minutes <= 360) return `${Math.round(minutes / 60)}h Limit`;
    if (minutes >= 9600) return "Weekly";
    if (minutes >= 1440) return `${Math.round(minutes / 1440)}d Limit`;
    return `${Math.round(minutes)}m Limit`;
  }

  private parseClaudeProfilePlan(profile: any): string | undefined {
    const org = profile?.organization;
    if (!org || typeof org !== "object") return undefined;
    const map: Record<string, string> = {
      claude_max: "Max",
      claude_pro: "Pro",
      claude_team: "Team",
      claude_enterprise: "Enterprise",
    };
    const typeKey = typeof org.organization_type === "string" ? org.organization_type.toLowerCase() : "";
    const tier = typeof org.rate_limit_tier === "string" ? org.rate_limit_tier : "";
    const mult = /max_(\d+x)/i.exec(tier)?.[1]?.toLowerCase();
    const base = map[typeKey] ?? (mult ? "Max" : undefined);
    if (!base) return undefined;
    return mult ? `${base} ${mult}` : base;
  }

  public recordRateLimitHeaders(
    provider: SubscriptionProviderId,
    rawHeaders: Record<string, string>,
  ): ProviderQuotaSnapshot | null {
    this.ensureLoaded();
    const cred = this.cache[provider];
    if (!cred) return null;

    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawHeaders)) {
      headers[k.toLowerCase()] = v;
    }

    const windows: RateLimitWindow[] = [];

    if (provider === "openai-codex") {
      const pUsed = this.clampPercent(headers["x-codex-primary-used-percent"]);
      const pMins = Number(headers["x-codex-primary-window-minutes"]);
      const pReset =
        this.parseResetEpochMs(headers["x-codex-primary-reset-at"]) ??
        this.parseResetEpochMs(headers["x-codex-primary-reset-after-seconds"]);
      if (pUsed !== undefined) {
        windows.push({
          label: Number.isFinite(pMins) && pMins > 0 ? this.formatWindowMinutesLabel(pMins) : "5h Limit",
          usedPercent: pUsed,
          remainingPercent: 100 - pUsed,
          resetsAt: pReset,
        });
      }

      const sUsed = this.clampPercent(headers["x-codex-secondary-used-percent"]);
      const sMins = Number(headers["x-codex-secondary-window-minutes"]);
      const sReset =
        this.parseResetEpochMs(headers["x-codex-secondary-reset-at"]) ??
        this.parseResetEpochMs(headers["x-codex-secondary-reset-after-seconds"]);
      if (sUsed !== undefined) {
        windows.push({
          label: Number.isFinite(sMins) && sMins > 0 ? this.formatWindowMinutesLabel(sMins) : "Weekly",
          usedPercent: sUsed,
          remainingPercent: 100 - sUsed,
          resetsAt: sReset,
        });
      }
    }

    if (provider === "anthropic") {
      const h5Frac = Number(headers["anthropic-ratelimit-unified-5h-utilization"]);
      if (Number.isFinite(h5Frac) && h5Frac >= 0) {
        const used = this.clampPercent(h5Frac <= 1.0 ? h5Frac * 100 : h5Frac)!;
        windows.push({
          label: "5h Limit",
          usedPercent: used,
          remainingPercent: 100 - used,
          resetsAt: this.parseResetEpochMs(headers["anthropic-ratelimit-unified-5h-reset"]),
        });
      }
      const d7Frac = Number(headers["anthropic-ratelimit-unified-7d-utilization"]);
      if (Number.isFinite(d7Frac) && d7Frac >= 0) {
        const used = this.clampPercent(d7Frac <= 1.0 ? d7Frac * 100 : d7Frac)!;
        windows.push({
          label: "Weekly",
          usedPercent: used,
          remainingPercent: 100 - used,
          resetsAt: this.parseResetEpochMs(headers["anthropic-ratelimit-unified-7d-reset"]),
        });
      }
    }

    if (windows.length === 0) return null;
    const snapshot: ProviderQuotaSnapshot = {
      provider,
      windows,
      planType: cred.planType,
      source: "headers",
      updatedAt: Date.now(),
    };
    this.cache[provider] = { ...cred, quota: snapshot, updatedAt: Date.now() };
    this.persist();
    return snapshot;
  }

  public async getRateLimits(
    provider: SubscriptionProviderId,
    forceRefresh = false,
  ): Promise<ProviderQuotaSnapshot | null> {
    this.ensureLoaded();
    const cred = this.cache[provider];
    if (!cred?.accessToken) return null;
    const now = Date.now();
    if (!forceRefresh && cred.quota && now - cred.quota.updatedAt < 2 * 60 * 1000) {
      return cred.quota;
    }

    const existing = this.quotaFetchLocks.get(provider);
    if (existing) return existing;

    const task = this.fetchRateLimitsFromApi(provider)
      .catch(() => cred.quota ?? null)
      .finally(() => {
        this.quotaFetchLocks.delete(provider);
      });
    this.quotaFetchLocks.set(provider, task);
    return task;
  }

  private async fetchRateLimitsFromApi(
    provider: SubscriptionProviderId,
  ): Promise<ProviderQuotaSnapshot | null> {
    const cred = await this.getValidCredential(provider);
    if (!cred) return null;

    let windows: RateLimitWindow[] = [];
    let planType = cred.planType;

    if (provider === "openai-codex") {
      const res = await this.fetchImpl("https://chatgpt.com/backend-api/wham/usage", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${cred.accessToken}`,
          Accept: "application/json",
          originator: "codex_cli_rs",
          ...(cred.accountId ? { "chatgpt-account-id": cred.accountId } : {}),
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return cred.quota ?? null;
      const data: any = await res.json().catch(() => ({}));
      if (typeof data?.plan_type === "string" && data.plan_type) {
        planType = data.plan_type.toLowerCase();
      }
      const rl = data?.rate_limit;
      if (rl?.primary_window) {
        const used = this.clampPercent(rl.primary_window.used_percent);
        if (used !== undefined) {
          const mins =
            typeof rl.primary_window.limit_window_seconds === "number"
              ? rl.primary_window.limit_window_seconds / 60
              : 300;
          windows.push({
            label: this.formatWindowMinutesLabel(mins),
            usedPercent: used,
            remainingPercent: 100 - used,
            resetsAt:
              this.parseResetEpochMs(rl.primary_window.reset_at) ??
              this.parseResetEpochMs(rl.primary_window.reset_after_seconds),
          });
        }
      }
      if (rl?.secondary_window) {
        const used = this.clampPercent(rl.secondary_window.used_percent);
        if (used !== undefined) {
          const mins =
            typeof rl.secondary_window.limit_window_seconds === "number"
              ? rl.secondary_window.limit_window_seconds / 60
              : 10080;
          windows.push({
            label: this.formatWindowMinutesLabel(mins),
            usedPercent: used,
            remainingPercent: 100 - used,
            resetsAt:
              this.parseResetEpochMs(rl.secondary_window.reset_at) ??
              this.parseResetEpochMs(rl.secondary_window.reset_after_seconds),
          });
        }
      }
      if (Array.isArray(data?.additional_rate_limits)) {
        for (const extra of data.additional_rate_limits) {
          const pw = extra?.rate_limit?.primary_window;
          const used = this.clampPercent(pw?.used_percent);
          if (used === undefined) continue;
          const name = String(extra?.limit_name || extra?.metered_feature || "Extra").trim();
          const mins = typeof pw?.limit_window_seconds === "number" ? pw.limit_window_seconds / 60 : 300;
          windows.push({
            label: `${this.formatWindowMinutesLabel(mins)} (${name})`,
            usedPercent: used,
            remainingPercent: 100 - used,
            resetsAt: this.parseResetEpochMs(pw.reset_at) ?? this.parseResetEpochMs(pw.reset_after_seconds),
          });
        }
      }
      const cap = data?.spend_control?.individual_limit;
      if (cap && typeof cap === "object") {
        const limitNum = Number(cap.limit);
        const usedNum = Number(cap.used);
        const usedPct =
          Number.isFinite(limitNum) && limitNum > 0 && Number.isFinite(usedNum)
            ? this.clampPercent((usedNum / limitNum) * 100)
            : this.clampPercent(cap.used_percent);
        if (usedPct !== undefined) {
          windows.push({
            label: "Spend Cap",
            usedPercent: usedPct,
            remainingPercent: 100 - usedPct,
            resetsAt: this.parseResetEpochMs(cap.reset_at) ?? this.parseResetEpochMs(cap.reset_after_seconds),
            detail:
              Number.isFinite(usedNum) && Number.isFinite(limitNum)
                ? `${usedNum.toFixed(2)} / ${limitNum.toFixed(2)} credits`
                : undefined,
          });
        }
      }
      if (data?.credits?.has_credits && data.credits.balance !== undefined) {
        const bal = Number(data.credits.balance);
        if (Number.isFinite(bal)) {
          windows.push({
            label: "Credits",
            detail: `$${bal.toFixed(2)} remaining`,
          });
        }
      }
    } else if (provider === "anthropic") {
      const headers = {
        Authorization: `Bearer ${cred.accessToken}`,
        "anthropic-beta": "oauth-2025-04-20",
        "User-Agent": CLAUDE_CLI_USER_AGENT,
        Accept: "application/json, text/plain, */*",
      };
      const [res, profileRes] = await Promise.all([
        this.fetchImpl("https://api.anthropic.com/api/oauth/usage", {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(10_000),
        }),
        !planType
          ? this.fetchImpl("https://api.anthropic.com/api/oauth/profile", {
              method: "GET",
              headers,
              signal: AbortSignal.timeout(8_000),
            }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (profileRes?.ok) {
        const prof: any = await profileRes.json().catch(() => null);
        planType = this.parseClaudeProfilePlan(prof) ?? planType;
      }
      if (!res.ok) return cred.quota ?? null;
      const data: any = await res.json().catch(() => ({}));
      if (data?.five_hour) {
        const used = this.clampPercent(data.five_hour.utilization);
        if (used !== undefined) {
          windows.push({
            label: "5h Limit",
            usedPercent: used,
            remainingPercent: 100 - used,
            resetsAt: this.parseResetEpochMs(data.five_hour.resets_at),
          });
        }
      }
      if (data?.seven_day) {
        const used = this.clampPercent(data.seven_day.utilization);
        if (used !== undefined) {
          windows.push({
            label: "Weekly",
            usedPercent: used,
            remainingPercent: 100 - used,
            resetsAt: this.parseResetEpochMs(data.seven_day.resets_at),
          });
        }
      }
      if (Array.isArray(data?.limits)) {
        for (const entry of data.limits) {
          if (entry?.kind !== "weekly_scoped") continue;
          const display = entry?.scope?.model?.display_name;
          const used = this.clampPercent(entry?.percent);
          if (!display || used === undefined) continue;
          windows.push({
            label: `Weekly (${String(display).trim()})`,
            usedPercent: used,
            remainingPercent: 100 - used,
            resetsAt: this.parseResetEpochMs(entry.resets_at),
          });
        }
      }
      if (data?.spend?.enabled === true && data.spend.used && typeof data.spend.used.amount_minor === "number") {
        const exp = typeof data.spend.used.exponent === "number" ? data.spend.used.exponent : 2;
        const usedUsd = data.spend.used.amount_minor / 10 ** exp;
        const limMinor = data.spend.limit?.amount_minor;
        const limExp = typeof data.spend.limit?.exponent === "number" ? data.spend.limit.exponent : exp;
        const limUsd = typeof limMinor === "number" ? limMinor / 10 ** limExp : undefined;
        const usedPct = limUsd && limUsd > 0 ? this.clampPercent((usedUsd / limUsd) * 100) : undefined;
        windows.push({
          label: "Extra Usage",
          ...(usedPct !== undefined ? { usedPercent: usedPct, remainingPercent: 100 - usedPct } : {}),
          detail: limUsd !== undefined ? `$${usedUsd.toFixed(2)} / $${limUsd.toFixed(2)}` : `$${usedUsd.toFixed(2)} used`,
        });
      } else if (data?.extra_usage?.is_enabled === true && typeof data.extra_usage.used_credits === "number") {
        const dec = typeof data.extra_usage.decimal_places === "number" ? data.extra_usage.decimal_places : 2;
        const usedUsd = data.extra_usage.used_credits / 10 ** dec;
        const limUsd =
          typeof data.extra_usage.monthly_limit === "number"
            ? data.extra_usage.monthly_limit / 10 ** dec
            : undefined;
        const usedPct = limUsd && limUsd > 0 ? this.clampPercent((usedUsd / limUsd) * 100) : undefined;
        windows.push({
          label: "Extra Usage",
          ...(usedPct !== undefined ? { usedPercent: usedPct, remainingPercent: 100 - usedPct } : {}),
          detail: limUsd !== undefined ? `$${usedUsd.toFixed(2)} / $${limUsd.toFixed(2)}` : `$${usedUsd.toFixed(2)} used`,
        });
      }
    } else if (provider === "google-gemini-cli") {
      if (cred.authMode === "cloudcode-pa" || cred.projectId) {
        await this.fetchGoogleGeminiModels(cred).catch(() => {});
      }
      return this.cache["google-gemini-cli"]?.quota ?? null;
    } else if (provider === "xai-oauth") {
      const headers = {
        Authorization: `Bearer ${cred.accessToken}`,
        Accept: "application/json",
        "X-XAI-Token-Auth": "xai-grok-cli",
      };
      const creditsRes = await this.fetchImpl(`${XAI_CLI_BILLING_URL}?format=credits`, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      const creditsData: any = creditsRes.ok ? await creditsRes.json().catch(() => null) : null;
      const cfg = creditsData?.config;
      let addedPrimary = false;
      if (cfg?.currentPeriod && String(cfg.currentPeriod.type || "").toUpperCase().includes("WEEK")) {
        const endMs = this.parseResetEpochMs(cfg.currentPeriod.end);
        const rawPct = cfg.creditUsagePercent;
        const usedPct =
          rawPct === undefined || rawPct === null
            ? endMs && endMs > Date.now()
              ? 0
              : undefined
            : this.clampPercent(rawPct);
        if (usedPct !== undefined) {
          windows.push({
            label: "Weekly Credits",
            usedPercent: usedPct,
            remainingPercent: 100 - usedPct,
            resetsAt: endMs,
          });
          addedPrimary = true;
        }
      }
      if (!addedPrimary || cfg?.isUnifiedBillingUser === true) {
        const monthlyRes = await this.fetchImpl(XAI_CLI_BILLING_URL, {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(10_000),
        }).catch(() => null);
        const mData: any = monthlyRes?.ok ? await monthlyRes.json().catch(() => null) : null;
        const mCfg = mData?.config;
        const lim = Number(mCfg?.monthlyLimit?.val);
        const usedVal = Number(mCfg?.used?.val);
        if (Number.isFinite(lim) && lim > 0 && Number.isFinite(usedVal) && usedVal >= 0) {
          const usedPct = this.clampPercent((usedVal / lim) * 100)!;
          windows = [
            {
              label: "Monthly Included",
              usedPercent: usedPct,
              remainingPercent: 100 - usedPct,
              resetsAt: this.parseResetEpochMs(mCfg?.billingPeriodEnd),
              detail: `${Math.round(usedVal)} / ${Math.round(lim)} used`,
            },
          ];
        }
      }
      const onCap = Number(cfg?.onDemandCap?.val);
      const onUsed = Number(cfg?.onDemandUsed?.val);
      if (Number.isFinite(onCap) && onCap > 0 && Number.isFinite(onUsed)) {
        const usedPct = this.clampPercent((onUsed / onCap) * 100)!;
        windows.push({
          label: "On-demand",
          usedPercent: usedPct,
          remainingPercent: 100 - usedPct,
          detail: `${onUsed} / ${onCap}`,
        });
      }
    } else if (provider === "kimi-code") {
      const base = (cred.apiBaseUrl || resolveKimiEndpoints().apiBase).replace(/\/+$/, "");
      const res = await this.fetchImpl(`${base}/usages`, {
        method: "GET",
        headers: {
          ...getKimiCommonHeaders(path.dirname(this.storePath)),
          Authorization: `Bearer ${cred.accessToken}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return cred.quota ?? null;
      const data: any = await res.json().catch(() => ({}));
      const parseRowPct = (row: any): { usedPct?: number; detail?: string } => {
        const lim = Number(row?.limit);
        let used = Number(row?.used);
        const rem = Number(row?.remaining);
        if (!Number.isFinite(used) && Number.isFinite(rem) && Number.isFinite(lim)) {
          used = lim - rem;
        }
        if (Number.isFinite(lim) && lim > 0 && Number.isFinite(used)) {
          return {
            usedPct: this.clampPercent((used / lim) * 100),
            detail: `${Math.round(used)} / ${Math.round(lim)}`,
          };
        }
        return {};
      };
      if (data?.usage && typeof data.usage === "object") {
        const parsed = parseRowPct(data.usage);
        if (parsed.usedPct !== undefined) {
          windows.push({
            label: "Weekly",
            usedPercent: parsed.usedPct,
            remainingPercent: 100 - parsed.usedPct,
            resetsAt: this.parseResetEpochMs(data.usage.resetTime ?? data.usage.reset_at),
            detail: parsed.detail,
          });
        }
      }
      if (Array.isArray(data?.limits)) {
        for (const item of data.limits) {
          const detail = item?.detail || item;
          const win = item?.window || {};
          const parsed = parseRowPct(detail);
          if (parsed.usedPct === undefined) continue;
          const dur = Number(win.duration);
          const unit = String(win.timeUnit || "").toUpperCase();
          let label = String(item?.name || item?.title || detail?.name || "Rate Limit").trim();
          if (Number.isFinite(dur) && dur > 0) {
            if (unit.includes("MINUTE") && dur >= 60 && dur % 60 === 0) label = `${dur / 60}h Limit`;
            else if (unit.includes("HOUR")) label = `${dur}h Limit`;
            else if (unit.includes("DAY")) label = `${dur}d Limit`;
          }
          windows.push({
            label,
            usedPercent: parsed.usedPct,
            remainingPercent: 100 - parsed.usedPct,
            resetsAt: this.parseResetEpochMs(detail?.resetTime ?? detail?.reset_at ?? win?.resetTime),
            detail: parsed.detail,
          });
        }
      }
      if (data?.usages && typeof data.usages === "object") {
        for (const [k, v] of Object.entries<any>(data.usages)) {
          if (k === "limit_5h" || !v || typeof v !== "object") continue;
          const ratio = Number(v.used_ratio);
          if (!Number.isFinite(ratio)) continue;
          const usedPct = this.clampPercent(ratio * 100)!;
          windows.push({
            label: k === "limit_month_total" ? "Monthly Total" : k === "limit_month_code" ? "Monthly Code" : k,
            usedPercent: usedPct,
            remainingPercent: 100 - usedPct,
            resetsAt: this.parseResetEpochMs(v.reset_at ?? v.resetTime),
          });
        }
      }
    } else if (provider === "zai") {
      // OMP: Z.AI monitor/usage/quota/limit takes raw `id.secret` key in Authorization (NO Bearer prefix)
      const res = await this.fetchImpl(`${ZAI_BIZ_BASE}/api/monitor/usage/quota/limit`, {
        method: "GET",
        headers: {
          Authorization: cred.accessToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return cred.quota ?? null;
      const payload: any = await res.json().catch(() => ({}));
      if (payload?.success !== true) return cred.quota ?? null;
      if (typeof payload.data?.level === "string" && payload.data.level) {
        planType = payload.data.level;
      }
      const items: any[] = Array.isArray(payload.data?.limits) ? payload.data.limits : [];
      for (const item of items) {
        if (!item?.type) continue;
        const count = typeof item.number === "number" && item.number > 0 ? item.number : 1;
        const unitLabel =
          item.unit === 3
            ? `${count}h`
            : item.unit === 4
              ? `${count}d`
              : item.unit === 5
                ? count === 1
                  ? "Monthly"
                  : `${count}mo`
                : item.unit === 6
                  ? "Weekly"
                  : "Quota";
        const currentVal = Number(item.currentValue);
        const totalLimit = Number(item.usage);
        const pct = Number(item.percentage);
        const usedPct =
          Number.isFinite(currentVal) && Number.isFinite(totalLimit) && totalLimit > 0
            ? this.clampPercent((currentVal / totalLimit) * 100)
            : this.clampPercent(pct);
        if (usedPct === undefined) continue;
        const kindLabel =
          item.type === "CREDIT_LIMIT"
            ? `${unitLabel} Credits`
            : item.type === "TOKENS_LIMIT"
              ? `${unitLabel} Tokens`
              : `${unitLabel} Requests`;
        windows.push({
          label: kindLabel,
          usedPercent: usedPct,
          remainingPercent: 100 - usedPct,
          resetsAt: this.parseResetEpochMs(item.nextResetTime),
          detail:
            Number.isFinite(currentVal) && Number.isFinite(totalLimit) && totalLimit > 0
              ? `${Math.round(currentVal).toLocaleString()} / ${Math.round(totalLimit).toLocaleString()}`
              : undefined,
        });
      }
    } else if (provider === "openrouter") {
      const headers = { Authorization: `Bearer ${cred.accessToken}`, Accept: "application/json" };
      const res = await this.fetchImpl("https://openrouter.ai/api/v1/auth/key", {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return cred.quota ?? null;
      const payload: any = await res.json().catch(() => ({}));
      const d = payload?.data;
      if (d && typeof d.limit === "number" && d.limit > 0) {
        const remUsd =
          typeof d.limit_remaining === "number" ? d.limit_remaining : Math.max(0, d.limit - (d.usage || 0));
        const usedPct = this.clampPercent(((d.limit - remUsd) / d.limit) * 100)!;
        windows.push({
          label: "Credit Limit",
          usedPercent: usedPct,
          remainingPercent: 100 - usedPct,
          detail: `$${remUsd.toFixed(2)} / $${d.limit.toFixed(2)} left`,
        });
      } else {
        const creditsRes = await this.fetchImpl("https://openrouter.ai/api/v1/credits", {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(10_000),
        }).catch(() => null);
        const creditsJson: any = creditsRes?.ok ? await creditsRes.json().catch(() => null) : null;
        const total = Number(creditsJson?.data?.total_credits);
        const totalUsage = Number(creditsJson?.data?.total_usage);
        if (Number.isFinite(total) && total > 0 && Number.isFinite(totalUsage)) {
          const rem = Math.max(0, total - totalUsage);
          const usedPct = this.clampPercent((totalUsage / total) * 100)!;
          windows.push({
            label: "Credits",
            usedPercent: usedPct,
            remainingPercent: 100 - usedPct,
            detail: `$${rem.toFixed(2)} / $${total.toFixed(2)} left`,
          });
        } else if (d && typeof d.usage === "number") {
          windows.push({
            label: "Usage",
            detail: `$${d.usage.toFixed(4)} used`,
          });
        }
      }
    }

    if (windows.length === 0) return cred.quota ?? null;
    const snapshot: ProviderQuotaSnapshot = {
      provider,
      windows,
      planType,
      source: "api",
      updatedAt: Date.now(),
    };
    const latest = this.cache[provider];
    if (latest) {
      this.cache[provider] = {
        ...latest,
        planType: planType || latest.planType,
        quota: snapshot,
        updatedAt: Date.now(),
      };
      this.persist();
    }
    return snapshot;
  }
}
