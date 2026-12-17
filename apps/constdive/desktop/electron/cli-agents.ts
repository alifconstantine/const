import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CliAgentAccountDetail,
  CliAgentDetails,
  CliAgentId,
  CliAgentInfo,
  CliAgentUsageWindow,
  NotchAiUsageProvider,
} from "./constdive/types";

interface CliAgentSpec {
  id: Exclude<CliAgentId, "const-harness">;
  name: string;
  providerBrand: string;
  binary: string;
  installPackage: string;
  installArgs: readonly string[];
  installCommand: string;
  loginCommand: string;
  authHint: string;
  credentialPaths: (homeDir: string) => string[];
  envKeys?: readonly string[];
}

export const CLI_AGENT_SPECS: readonly CliAgentSpec[] = [
  {
    id: "claude",
    name: "Claude Code",
    providerBrand: "claude",
    binary: "claude",
    installPackage: "@anthropic-ai/claude-code",
    installArgs: ["install", "-g", "@anthropic-ai/claude-code"],
    installCommand: "npm install -g @anthropic-ai/claude-code",
    loginCommand: "claude login",
    authHint: "~/.claude/.credentials.json",
    credentialPaths: (home) => [
      path.join(home, ".claude", ".credentials.json"),
      path.join(home, ".claude.json"),
    ],
    envKeys: ["ANTHROPIC_API_KEY", "ANTHROPIC_OAUTH_TOKEN"],
  },
  {
    id: "codex",
    name: "OpenAI Codex",
    providerBrand: "openai",
    binary: "codex",
    installPackage: "@openai/codex",
    installArgs: ["install", "-g", "@openai/codex"],
    installCommand: "npm install -g @openai/codex",
    loginCommand: "codex login",
    authHint: "~/.codex/auth.json",
    credentialPaths: (home) => [path.join(home, ".codex", "auth.json")],
    envKeys: ["OPENAI_API_KEY", "CODEX_API_KEY"],
  },
  {
    id: "omp",
    name: "OMP (Oh-My-Pi)",
    providerBrand: "omp",
    binary: "omp",
    installPackage: "@oh-my-pi/pi-coding-agent",
    installArgs: ["install", "-g", "@oh-my-pi/pi-coding-agent"],
    installCommand: "npm install -g @oh-my-pi/pi-coding-agent",
    loginCommand: "omp login",
    authHint: "~/.omp/agent/agent.db",
    credentialPaths: (home) => [
      path.join(home, ".omp", "agent", "agent.db"),
      path.join(home, ".omp", "agent", "auth.json"),
      path.join(home, ".omp", "auth.json"),
      path.join(home, ".omp", "credentials.json"),
    ],
    envKeys: [
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "GEMINI_API_KEY",
      "OPENROUTER_API_KEY",
      "XAI_API_KEY",
    ],
  },
  {
    id: "opencode",
    name: "OpenCode",
    providerBrand: "opencode",
    binary: "opencode",
    installPackage: "opencode-ai",
    installArgs: ["install", "-g", "opencode-ai"],
    installCommand: "npm install -g opencode-ai",
    loginCommand: "opencode auth login",
    authHint: "~/.local/share/opencode/auth.json",
    credentialPaths: (home) => [
      path.join(home, ".local", "share", "opencode", "auth.json"),
      path.join(home, ".config", "opencode", "auth.json"),
      path.join(
        process.env.APPDATA || path.join(home, "AppData", "Roaming"),
        "opencode",
        "auth.json",
      ),
    ],
    envKeys: [
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "GEMINI_API_KEY",
      "OPENROUTER_API_KEY",
    ],
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    providerBrand: "gemini",
    binary: "gemini",
    installPackage: "@google/gemini-cli",
    installArgs: ["install", "-g", "@google/gemini-cli"],
    installCommand: "npm install -g @google/gemini-cli",
    loginCommand: "gemini",
    authHint: "~/.gemini/oauth_creds.json",
    credentialPaths: (home) => [
      path.join(home, ".gemini", "oauth_creds.json"),
      path.join(home, ".gemini", "google_accounts.json"),
    ],
    envKeys: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  },
] as const;

export type ProbeFn = (
  cmd: string,
  args: string[],
  timeoutMs?: number,
) => Promise<{ ok: boolean; stdout: string }>;

const DETAILS_CACHE_TTL_MS = 60_000;

const PROVIDER_META: Record<string, { label: string; short: string }> = {
  "const-router": { label: "Const Harness", short: "Const" },
  const: { label: "Const Harness", short: "Const" },
  "openai-codex": { label: "OpenAI (Codex)", short: "Codex" },
  openai: { label: "OpenAI", short: "OpenAI" },
  "google-antigravity": { label: "Google Antigravity", short: "Antigravity" },
  "google-gemini-cli": { label: "Gemini CLI", short: "Gemini" },
  google: { label: "Google Gemini", short: "Gemini" },
  anthropic: { label: "Claude (Anthropic)", short: "Claude" },
  "xai-oauth": { label: "xAI (SpaceXAI)", short: "SpaceXAI" },
  "kimi-code": { label: "Kimi", short: "Kimi" },
  zai: { label: "Z.AI (GLM)", short: "GLM" },
  openrouter: { label: "OpenRouter", short: "OpenRouter" },
};

function providerDisplay(id: string): { label: string; short: string } {
  const key = id.trim().toLowerCase();
  if (PROVIDER_META[key]) return PROVIDER_META[key]!;
  const clean = id.trim() || "Provider";
  return { label: clean, short: clean };
}

function defaultProbe(
  cmd: string,
  args: string[],
  timeoutMs = 3500,
): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(cmd),
      },
      (err, stdout) => {
        if (err) {
          resolve({ ok: false, stdout: String(stdout || "").trim() });
          return;
        }
        resolve({ ok: true, stdout: String(stdout || "").trim() });
      },
    );
  });
}

function cleanVersionLine(raw: string): string | undefined {
  const first = raw.split(/\r?\n/)[0]?.trim();
  if (!first) return undefined;
  return first.slice(0, 64);
}

function parseJsonObject(raw: string | null): Record<string, any> | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, any>)
      : null;
  } catch {
    return null;
  }
}

function extractFirstJsonObject(raw: string): Record<string, any> | null {
  const direct = parseJsonObject(raw);
  if (direct) return direct;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return parseJsonObject(raw.slice(start, end + 1));
  }
  return null;
}

/**
 * Decodes only non-secret claims (email, plan, account_id) from a JWT id_token payload.
 * Never returns raw tokens or signatures.
 */
function decodeJwtMetadata(jwtToken: unknown): Record<string, any> | null {
  if (typeof jwtToken !== "string") return null;
  const parts = jwtToken.split(".");
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const decoded = Buffer.from(padded, "base64").toString("utf8");
    return parseJsonObject(decoded);
  } catch {
    return null;
  }
}

function parseIdentityKey(identityKey?: unknown): {
  email?: string;
  orgId?: string;
  label: string;
} {
  const raw = typeof identityKey === "string" ? identityKey.trim() : "";
  if (!raw) return { label: "OAuth Account" };
  let email: string | undefined;
  let orgId: string | undefined;
  for (const part of raw.split("|")) {
    const [k, ...rest] = part.split(":");
    const v = rest.join(":").trim();
    if (!v) continue;
    if (k === "email") email = v;
    else if (k === "org") orgId = v;
  }
  return {
    email,
    orgId,
    label: email || orgId || raw,
  };
}

function shortAccountTag(label: string): string {
  const trimmed = label.trim();
  const at = trimmed.indexOf("@");
  if (at > 0) return trimmed.slice(0, at);
  return trimmed.slice(0, 18);
}

function toPercent(fracOrPct: unknown): number | undefined {
  if (typeof fracOrPct !== "number" || !Number.isFinite(fracOrPct)) return undefined;
  return Math.max(0, Math.min(100, fracOrPct));
}

function mapOmpReportToAccountDetail(report: Record<string, any>): CliAgentAccountDetail {
  const provider = String(report.provider || "unknown");
  const meta = (report.metadata && typeof report.metadata === "object"
    ? report.metadata
    : {}) as Record<string, any>;
  const accountLabel =
    (typeof meta.email === "string" && meta.email.trim()) ||
    (typeof meta.accountId === "string" && meta.accountId.trim()) ||
    (typeof meta.projectId === "string" && meta.projectId.trim()) ||
    "OAuth Account";
  const planType =
    typeof meta.planType === "string" && meta.planType.trim()
      ? meta.planType.trim()
      : undefined;
  const orgName =
    typeof meta.orgName === "string" && meta.orgName.trim()
      ? meta.orgName.trim()
      : undefined;

  const seenShared = new Set<string>();
  const windows: CliAgentUsageWindow[] = [];
  const limits = Array.isArray(report.limits) ? report.limits : [];
  for (const lim of limits) {
    if (!lim || typeof lim !== "object") continue;
    const sharedGroup = lim.scope?.sharedGroup;
    if (typeof sharedGroup === "string" && sharedGroup) {
      if (seenShared.has(sharedGroup)) continue;
      seenShared.add(sharedGroup);
    }

    const amount = lim.amount && typeof lim.amount === "object" ? lim.amount : {};
    let remainingPercent: number | undefined;
    let usedPercent: number | undefined;

    if (typeof amount.remainingFraction === "number" && Number.isFinite(amount.remainingFraction)) {
      remainingPercent = Math.round(amount.remainingFraction * 1000) / 10;
      usedPercent = Math.round((1 - amount.remainingFraction) * 1000) / 10;
    } else if (typeof amount.usedFraction === "number" && Number.isFinite(amount.usedFraction)) {
      usedPercent = Math.round(amount.usedFraction * 1000) / 10;
      remainingPercent = Math.round((1 - amount.usedFraction) * 1000) / 10;
    } else if (amount.unit === "percent") {
      if (typeof amount.remaining === "number") remainingPercent = toPercent(amount.remaining);
      if (typeof amount.used === "number") usedPercent = toPercent(amount.used);
    }

    const winLabel =
      typeof lim.window?.label === "string" && lim.window.label.trim()
        ? lim.window.label.trim()
        : undefined;
    const baseLabel =
      typeof lim.label === "string" && lim.label.trim()
        ? lim.label.trim()
        : winLabel || "Usage";
    const fullLabel =
      winLabel && !baseLabel.toLowerCase().includes(winLabel.toLowerCase())
        ? `${baseLabel} (${winLabel})`
        : baseLabel;

    let detail: string | undefined;
    if (remainingPercent !== undefined) {
      detail = `${Math.round(remainingPercent)}% left`;
    } else if (typeof amount.remaining === "number" && typeof amount.unit === "string") {
      detail = `${amount.remaining} ${amount.unit} left`;
    }

    const status =
      lim.status === "ok" ||
      lim.status === "warning" ||
      lim.status === "exhausted" ||
      lim.status === "unknown"
        ? lim.status
        : undefined;

    windows.push({
      label: fullLabel,
      windowLabel: winLabel,
      usedPercent: usedPercent !== undefined ? Math.max(0, Math.min(100, usedPercent)) : undefined,
      remainingPercent:
        remainingPercent !== undefined
          ? Math.max(0, Math.min(100, remainingPercent))
          : undefined,
      detail,
      resetsAt:
        typeof lim.window?.resetsAt === "number" && Number.isFinite(lim.window.resetsAt)
          ? lim.window.resetsAt
          : undefined,
      status,
    });
  }

  const hasExhausted = windows.some((w) => w.status === "exhausted");
  const hasWarning = windows.some((w) => w.status === "warning");
  const savedResets =
    typeof report.resetCredits?.availableCount === "number"
      ? report.resetCredits.availableCount
      : undefined;

  return {
    provider,
    providerLabel: providerDisplay(provider).label,
    accountLabel,
    authType: "oauth",
    planType,
    orgName,
    status: hasExhausted ? "exhausted" : hasWarning ? "warning" : "active",
    savedResets,
    windows,
  };
}

export class CliAgentsManager {
  private readonly installing = new Set<string>();
  private cachedAgents: CliAgentInfo[] | null = null;
  private inflightDetect: Promise<CliAgentInfo[]> | null = null;
  private readonly binCache = new Map<
    string,
    { installed: boolean; binPath?: string; version?: string; checkedAt: number }
  >();
  private readonly detailsCache = new Map<CliAgentId, { at: number; data: CliAgentDetails }>();

  constructor(
    private readonly deps: {
      homeDir?: string;
      probe?: ProbeFn;
      existsSync?: (p: string) => boolean;
      readFileSync?: (p: string, enc: BufferEncoding) => string;
      statSync?: (p: string) => { size: number };
      env?: NodeJS.ProcessEnv;
    } = {},
  ) {}

  private fileExists(p: string): boolean {
    const fn = this.deps.existsSync ?? fs.existsSync;
    try {
      return fn(p);
    } catch {
      return false;
    }
  }

  private readTextSafe(p: string): string | null {
    if (!this.fileExists(p)) return null;
    const reader = this.deps.readFileSync ?? fs.readFileSync;
    try {
      return reader(p, "utf8");
    } catch {
      return null;
    }
  }

  private readJsonSafe(p: string): Record<string, any> | null {
    return parseJsonObject(this.readTextSafe(p));
  }

  private fileSizeSafe(p: string): number {
    if (!this.fileExists(p)) return 0;
    const statFn = this.deps.statSync ?? fs.statSync;
    try {
      return statFn(p).size || 0;
    } catch {
      return 0;
    }
  }

  public getCachedAgents(): CliAgentInfo[] | null {
    return this.cachedAgents;
  }

  public async detectAll(
    harnessConnected: boolean,
    forceRefresh = false,
  ): Promise<CliAgentInfo[]> {
    if (!forceRefresh && this.inflightDetect) {
      const res = await this.inflightDetect;
      return this.applyHarnessConnection(res, harnessConnected);
    }

    const promise = this.runDetectAll(harnessConnected, forceRefresh);
    this.inflightDetect = promise;
    try {
      const res = await promise;
      this.cachedAgents = res;
      return res;
    } finally {
      if (this.inflightDetect === promise) {
        this.inflightDetect = null;
      }
    }
  }

  private applyHarnessConnection(
    list: CliAgentInfo[],
    harnessConnected: boolean,
  ): CliAgentInfo[] {
    return list.map((a) =>
      a.id === "const-harness"
        ? {
            ...a,
            loggedIn: harnessConnected,
            status: harnessConnected ? "connected" : "offline",
          }
        : a,
    );
  }

  private async resolveBinary(
    spec: CliAgentSpec,
    forceRefresh: boolean,
  ): Promise<{ installed: boolean; binPath?: string; version?: string }> {
    const cached = this.binCache.get(spec.id);
    if (!forceRefresh && cached && Date.now() - cached.checkedAt < 120_000) {
      return cached;
    }
    const probe = this.deps.probe ?? defaultProbe;
    const whichCmd = process.platform === "win32" ? "where" : "which";
    const locate = await probe(whichCmd, [spec.binary], 3500);
    const candidates = locate.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (process.platform === "win32" && candidates.length > 1) {
      const rank = (p: string): number => {
        const lower = p.toLowerCase();
        if (lower.endsWith(".exe") || lower.endsWith(".com")) return 0;
        if (lower.endsWith(".cmd") || lower.endsWith(".bat")) return 2;
        return 1;
      };
      candidates.sort((a, b) => rank(a) - rank(b));
    }
    const binPath = candidates[0];
    const installed = Boolean(locate.ok && binPath);
    let version: string | undefined;

    if (installed) {
      if (!forceRefresh && cached && cached.binPath === binPath && cached.version) {
        version = cached.version;
      } else {
        const verRes = await probe(binPath || spec.binary, ["--version"], 4000);
        if (verRes.ok) {
          version = cleanVersionLine(verRes.stdout);
        }
      }
    }

    const entry = { installed, binPath, version, checkedAt: Date.now() };
    this.binCache.set(spec.id, entry);
    return entry;
  }

  private async runDetectAll(
    harnessConnected: boolean,
    forceRefresh: boolean,
  ): Promise<CliAgentInfo[]> {
    const homeDir = this.deps.homeDir ?? os.homedir();
    const env = this.deps.env ?? process.env;
    const probe = this.deps.probe ?? defaultProbe;

    const harnessEntry: CliAgentInfo = {
      id: "const-harness",
      name: "Const Harness",
      providerBrand: "const-router",
      binary: "const-harness",
      installPackage: "Const Harness Desktop",
      installCommand: "",
      loginCommand: "",
      installed: true,
      loggedIn: harnessConnected,
      status: harnessConnected ? "connected" : "offline",
    };

    const cliEntries = await Promise.all(
      CLI_AGENT_SPECS.map(async (spec): Promise<CliAgentInfo> => {
        const { installed, binPath, version } = await this.resolveBinary(
          spec,
          forceRefresh,
        );

        const auth = await this.detectSpecAuth(spec, {
          installed,
          binPath,
          homeDir,
          env,
          probe,
        });

        const loggedIn = installed && auth.loggedIn;
        const status: CliAgentInfo["status"] = !installed
          ? "not_installed"
          : loggedIn
            ? "ready"
            : "needs_login";

        return {
          id: spec.id,
          name: spec.name,
          providerBrand: spec.providerBrand,
          binary: spec.binary,
          installPackage: spec.installPackage,
          installCommand: spec.installCommand,
          loginCommand: spec.loginCommand,
          installed,
          version,
          loggedIn,
          authHint: spec.authHint,
          status,
          accountCount: loggedIn ? auth.accountCount : 0,
          providers: loggedIn ? auth.providers : [],
        };
      }),
    );

    return [harnessEntry, ...cliEntries];
  }

  private async detectSpecAuth(
    spec: CliAgentSpec,
    ctx: {
      installed: boolean;
      binPath?: string;
      homeDir: string;
      env: NodeJS.ProcessEnv;
      probe: ProbeFn;
    },
  ): Promise<{ loggedIn: boolean; accountCount: number; providers: string[] }> {
    const envMatched = (spec.envKeys ?? []).filter((k) => Boolean(ctx.env[k]?.trim()));

    if (spec.id === "omp") {
      if (ctx.installed) {
        const accRes = await ctx.probe(
          ctx.binPath || spec.binary,
          ["usage", "accounts", "--json"],
          6000,
        );
        const parsed = accRes.ok ? extractFirstJsonObject(accRes.stdout) : null;
        if (parsed && Array.isArray(parsed.accounts)) {
          const accounts = parsed.accounts as { provider?: string }[];
          const providers = Array.from(
            new Set(
              accounts
                .map((a) => (typeof a?.provider === "string" ? a.provider.trim() : ""))
                .filter(Boolean),
            ),
          );
          if (accounts.length > 0) {
            return { loggedIn: true, accountCount: accounts.length, providers };
          }
          // Even if SQLite OAuth has 0 accounts, check env vars or non-empty legacy auth.json
          const hasLegacy = this.checkNonEmptyJsonAuth(
            spec.credentialPaths(ctx.homeDir).filter((p) => p.endsWith(".json")),
          );
          if (hasLegacy || envMatched.length > 0) {
            return {
              loggedIn: true,
              accountCount: envMatched.length + (hasLegacy ? 1 : 0),
              providers: [],
            };
          }
          return { loggedIn: false, accountCount: 0, providers: [] };
        }
      }
      // Fallback if probe failed
      const dbPath = path.join(ctx.homeDir, ".omp", "agent", "agent.db");
      const hasLegacy = this.checkNonEmptyJsonAuth(
        spec.credentialPaths(ctx.homeDir).filter((p) => p.endsWith(".json")),
      );
      const hasDb = this.fileSizeSafe(dbPath) > 0;
      const ok = hasLegacy || envMatched.length > 0 || (ctx.installed && hasDb);
      return { loggedIn: ok, accountCount: ok ? Math.max(1, envMatched.length) : 0, providers: [] };
    }

    if (spec.id === "claude") {
      const credPath = path.join(ctx.homeDir, ".claude", ".credentials.json");
      const cfgPath = path.join(ctx.homeDir, ".claude.json");
      const cred = this.readJsonSafe(credPath);
      const cfg = this.readJsonSafe(cfgPath);
      const hasOauthCred = Boolean(
        cred &&
          (cred.claudeAiOauth?.accessToken ||
            cred.claudeAiOauth?.refreshToken ||
            cred.accessToken ||
            Object.keys(cred).length > 0),
      );
      const hasOauthAccount = Boolean(
        cfg?.oauthAccount &&
          (cfg.oauthAccount.emailAddress || cfg.oauthAccount.accountUuid),
      );
      const count = (hasOauthCred || hasOauthAccount ? 1 : 0) + (envMatched.length > 0 ? 1 : 0);
      return {
        loggedIn: count > 0,
        accountCount: count,
        providers: count > 0 ? ["anthropic"] : [],
      };
    }

    if (spec.id === "codex") {
      const authPath = path.join(ctx.homeDir, ".codex", "auth.json");
      const auth = this.readJsonSafe(authPath);
      const hasFileAuth = Boolean(
        auth &&
          ((typeof auth.OPENAI_API_KEY === "string" && auth.OPENAI_API_KEY.trim()) ||
            auth.tokens?.access_token ||
            auth.tokens?.id_token ||
            auth.tokens?.refresh_token),
      );
      const count = (hasFileAuth ? 1 : 0) + (envMatched.length > 0 ? 1 : 0);
      return {
        loggedIn: count > 0,
        accountCount: count,
        providers: count > 0 ? ["openai-codex"] : [],
      };
    }

    if (spec.id === "opencode") {
      const providers = new Set<string>();
      for (const p of spec.credentialPaths(ctx.homeDir)) {
        const json = this.readJsonSafe(p);
        if (!json) continue;
        for (const [k, v] of Object.entries(json)) {
          if (v && typeof v === "object" && Object.keys(v).length > 0) {
            providers.add(k);
          } else if (typeof v === "string" && v.trim()) {
            providers.add(k);
          }
        }
      }
      const total = providers.size + envMatched.length;
      return {
        loggedIn: total > 0,
        accountCount: total,
        providers: Array.from(providers),
      };
    }

    if (spec.id === "gemini") {
      const oauth = this.readJsonSafe(
        path.join(ctx.homeDir, ".gemini", "oauth_creds.json"),
      );
      const accounts = this.readJsonSafe(
        path.join(ctx.homeDir, ".gemini", "google_accounts.json"),
      );
      const hasOauth = Boolean(oauth && (oauth.access_token || oauth.refresh_token));
      const hasGoogleAcc = Boolean(
        accounts && typeof accounts.active === "string" && accounts.active.trim(),
      );
      const count = (hasOauth || hasGoogleAcc ? 1 : 0) + (envMatched.length > 0 ? 1 : 0);
      return {
        loggedIn: count > 0,
        accountCount: count,
        providers: count > 0 ? ["google-gemini-cli"] : [],
      };
    }

    return { loggedIn: false, accountCount: 0, providers: [] };
  }

  private checkNonEmptyJsonAuth(paths: string[]): boolean {
    for (const p of paths) {
      const json = this.readJsonSafe(p);
      if (json && Object.keys(json).length > 0) return true;
    }
    return false;
  }

  public async inspectAgentDetails(
    id: CliAgentId,
    opts: {
      forceRefresh?: boolean;
      harnessConnected?: boolean;
      harnessProviders?: NotchAiUsageProvider[];
    } = {},
  ): Promise<CliAgentDetails> {
    const cached = this.detailsCache.get(id);
    if (
      !opts.forceRefresh &&
      id !== "const-harness" &&
      cached &&
      Date.now() - cached.at < DETAILS_CACHE_TTL_MS
    ) {
      return cached.data;
    }

    const homeDir = this.deps.homeDir ?? os.homedir();
    const env = this.deps.env ?? process.env;
    const probe = this.deps.probe ?? defaultProbe;
    const now = Date.now();
    let result: CliAgentDetails;

    if (id === "const-harness") {
      const accounts: CliAgentAccountDetail[] = (opts.harnessProviders ?? [])
        .filter((p) => p.connected)
        .map((p) => ({
          provider: p.id,
          providerLabel: p.name,
          accountLabel:
            p.email ||
            (typeof p.availableUsd === "number"
              ? `$${p.availableUsd.toFixed(2)}`
              : "Connected"),
          authType: "oauth",
          planType: p.planType,
          status: "active",
          windows: (p.windows ?? []).map((w) => ({
            label: w.label,
            usedPercent: w.usedPercent,
            remainingPercent:
              w.remainingPercent ??
              (typeof w.usedPercent === "number"
                ? Math.max(0, Math.min(100, Math.round((100 - w.usedPercent) * 10) / 10))
                : undefined),
            detail: w.detail,
            resetsAt: w.resetsAt,
          })),
        }));
      return { id, fetchedAt: now, accounts };
    }

    if (id === "omp") {
      const spec = CLI_AGENT_SPECS.find((s) => s.id === "omp")!;
      const bin = await this.resolveBinary(spec, false);
      const accounts: CliAgentAccountDetail[] = [];
      let errorMsg: string | undefined;

      if (bin.installed) {
        const usageRes = await probe(
          bin.binPath || spec.binary,
          ["usage", "--json"],
          15_000,
        );
        const parsed = usageRes.stdout ? extractFirstJsonObject(usageRes.stdout) : null;
        if (parsed && Array.isArray(parsed.reports)) {
          for (const rep of parsed.reports) {
            if (rep && typeof rep === "object") {
              accounts.push(mapOmpReportToAccountDetail(rep));
            }
          }
          if (Array.isArray(parsed.accountsWithoutUsage)) {
            for (const acc of parsed.accountsWithoutUsage) {
              if (!acc || typeof acc !== "object") continue;
              const provider = String(acc.provider || "unknown");
              const idInfo = parseIdentityKey(acc.identityKey);
              accounts.push({
                provider,
                providerLabel: providerDisplay(provider).label,
                accountLabel: acc.email || idInfo.label,
                authType: "oauth",
                orgName: acc.orgName || undefined,
                status: "active",
                windows: [],
              });
            }
          }
          if (Array.isArray(parsed.disabledCredentials)) {
            for (const dis of parsed.disabledCredentials) {
              if (!dis || typeof dis !== "object") continue;
              const provider = String(dis.provider || "unknown");
              accounts.push({
                provider,
                providerLabel: providerDisplay(provider).label,
                accountLabel: dis.email || dis.accountId || "Disabled account",
                authType: "oauth",
                orgName: dis.orgName || undefined,
                status: "disabled",
                windows: [],
              });
            }
          }
        } else {
          // Fallback to fast account listing when live usage query fails/times out
          const accRes = await probe(
            bin.binPath || spec.binary,
            ["usage", "accounts", "--json"],
            6000,
          );
          const accParsed = accRes.stdout
            ? extractFirstJsonObject(accRes.stdout)
            : null;
          if (accParsed && Array.isArray(accParsed.accounts)) {
            for (const acc of accParsed.accounts) {
              if (!acc || typeof acc !== "object") continue;
              const provider = String(acc.provider || "unknown");
              const idInfo = parseIdentityKey(acc.identityKey);
              accounts.push({
                provider,
                providerLabel: providerDisplay(provider).label,
                accountLabel: idInfo.label,
                authType: "oauth",
                orgName: typeof acc.orgName === "string" ? acc.orgName : undefined,
                status: "active",
                windows: [],
              });
            }
          } else if (!usageRes.ok) {
            errorMsg = "Could not query live OMP usage.";
          }
        }
      }

      for (const envKey of spec.envKeys ?? []) {
        if (env[envKey]?.trim()) {
          accounts.push({
            provider: envKey.split("_")[0]?.toLowerCase() || "env",
            providerLabel: envKey,
            accountLabel: `Environment (${envKey})`,
            authType: "env",
            status: "active",
            windows: [],
          });
        }
      }

      result = { id, fetchedAt: now, accounts, error: errorMsg };
    } else if (id === "opencode") {
      const spec = CLI_AGENT_SPECS.find((s) => s.id === "opencode")!;
      const accounts: CliAgentAccountDetail[] = [];
      const seen = new Set<string>();
      for (const p of spec.credentialPaths(homeDir)) {
        const json = this.readJsonSafe(p);
        if (!json) continue;
        for (const [providerKey, val] of Object.entries(json)) {
          if (seen.has(providerKey)) continue;
          const obj = val && typeof val === "object" ? (val as Record<string, any>) : null;
          const isNonEmpty = obj ? Object.keys(obj).length > 0 : Boolean(String(val || "").trim());
          if (!isNonEmpty) continue;
          seen.add(providerKey);
          const typeStr = String(obj?.type || "").toLowerCase();
          accounts.push({
            provider: providerKey,
            providerLabel: providerDisplay(providerKey).label,
            accountLabel:
              (typeof obj?.email === "string" && obj.email) ||
              (typeof obj?.accountId === "string" && obj.accountId) ||
              providerDisplay(providerKey).label,
            authType: typeStr === "oauth" || obj?.refresh || obj?.access ? "oauth" : "api_key",
            status: "active",
            windows: [],
          });
        }
      }
      for (const envKey of spec.envKeys ?? []) {
        if (env[envKey]?.trim()) {
          accounts.push({
            provider: envKey.split("_")[0]?.toLowerCase() || "env",
            providerLabel: envKey,
            accountLabel: `Environment (${envKey})`,
            authType: "env",
            status: "active",
            windows: [],
          });
        }
      }
      result = { id, fetchedAt: now, accounts };
    } else if (id === "claude") {
      const spec = CLI_AGENT_SPECS.find((s) => s.id === "claude")!;
      const cred = this.readJsonSafe(path.join(homeDir, ".claude", ".credentials.json"));
      const cfg = this.readJsonSafe(path.join(homeDir, ".claude.json"));
      const accounts: CliAgentAccountDetail[] = [];
      const oauth = cred?.claudeAiOauth;
      const acc = cfg?.oauthAccount;
      if (oauth?.accessToken || oauth?.refreshToken || acc?.emailAddress || acc?.accountUuid) {
        const plan =
          typeof oauth?.subscriptionType === "string"
            ? oauth.subscriptionType
            : typeof oauth?.rateLimitTier === "string"
              ? oauth.rateLimitTier
              : undefined;
        accounts.push({
          provider: "anthropic",
          providerLabel: "Claude (Anthropic)",
          accountLabel:
            (typeof acc?.emailAddress === "string" && acc.emailAddress) ||
            (typeof acc?.organizationName === "string" && acc.organizationName) ||
            "Claude OAuth",
          authType: "oauth",
          planType: plan,
          orgName: typeof acc?.organizationName === "string" ? acc.organizationName : undefined,
          status: "active",
          windows: [],
        });
      }
      for (const envKey of spec.envKeys ?? []) {
        if (env[envKey]?.trim()) {
          accounts.push({
            provider: "anthropic",
            providerLabel: "Claude (Anthropic)",
            accountLabel: `Environment (${envKey})`,
            authType: "env",
            status: "active",
            windows: [],
          });
        }
      }
      result = { id, fetchedAt: now, accounts };
    } else if (id === "codex") {
      const spec = CLI_AGENT_SPECS.find((s) => s.id === "codex")!;
      const auth = this.readJsonSafe(path.join(homeDir, ".codex", "auth.json"));
      const accounts: CliAgentAccountDetail[] = [];
      if (auth?.tokens?.access_token || auth?.tokens?.id_token || auth?.tokens?.refresh_token) {
        const claims = decodeJwtMetadata(auth.tokens?.id_token);
        const authClaim =
          claims && typeof claims["https://api.openai.com/auth"] === "object"
            ? (claims["https://api.openai.com/auth"] as Record<string, any>)
            : null;
        accounts.push({
          provider: "openai-codex",
          providerLabel: "OpenAI (Codex)",
          accountLabel:
            (typeof claims?.email === "string" && claims.email) ||
            (typeof authClaim?.chatgpt_account_id === "string" &&
              authClaim.chatgpt_account_id) ||
            "ChatGPT / Codex OAuth",
          authType: "oauth",
          planType:
            typeof authClaim?.chatgpt_plan_type === "string"
              ? authClaim.chatgpt_plan_type
              : undefined,
          status: "active",
          windows: [],
        });
      }
      if (typeof auth?.OPENAI_API_KEY === "string" && auth.OPENAI_API_KEY.trim()) {
        accounts.push({
          provider: "openai",
          providerLabel: "OpenAI API Key",
          accountLabel: "Stored API Key (~/.codex/auth.json)",
          authType: "api_key",
          status: "active",
          windows: [],
        });
      }
      for (const envKey of spec.envKeys ?? []) {
        if (env[envKey]?.trim()) {
          accounts.push({
            provider: "openai",
            providerLabel: "OpenAI",
            accountLabel: `Environment (${envKey})`,
            authType: "env",
            status: "active",
            windows: [],
          });
        }
      }
      result = { id, fetchedAt: now, accounts };
    } else {
      // gemini
      const spec = CLI_AGENT_SPECS.find((s) => s.id === "gemini")!;
      const oauth = this.readJsonSafe(path.join(homeDir, ".gemini", "oauth_creds.json"));
      const gAcc = this.readJsonSafe(path.join(homeDir, ".gemini", "google_accounts.json"));
      const accounts: CliAgentAccountDetail[] = [];
      if (
        oauth?.access_token ||
        oauth?.refresh_token ||
        (typeof gAcc?.active === "string" && gAcc.active.trim())
      ) {
        accounts.push({
          provider: "google-gemini-cli",
          providerLabel: "Gemini CLI",
          accountLabel:
            (typeof gAcc?.active === "string" && gAcc.active.trim()) || "Google OAuth",
          authType: "oauth",
          status: "active",
          windows: [],
        });
      }
      for (const envKey of spec.envKeys ?? []) {
        if (env[envKey]?.trim()) {
          accounts.push({
            provider: "google",
            providerLabel: "Google Gemini",
            accountLabel: `Environment (${envKey})`,
            authType: "env",
            status: "active",
            windows: [],
          });
        }
      }
      result = { id, fetchedAt: now, accounts };
    }

    this.detailsCache.set(id, { at: now, data: result });
    return result;
  }

  /**
   * Builds UsageTab provider entries from connected local coding CLIs (currently OMP),
   * allowing ConstDive to display live AI quotas even when Const Harness is offline.
   */
  public async getStandaloneUsageProviders(
    forceRefresh = false,
  ): Promise<NotchAiUsageProvider[]> {
    const ompSpec = CLI_AGENT_SPECS.find((s) => s.id === "omp")!;
    const ompBin = await this.resolveBinary(ompSpec, false);
    if (!ompBin.installed) return [];

    const details = await this.inspectAgentDetails("omp", { forceRefresh });
    const oauthAccounts = details.accounts.filter((a) => a.authType === "oauth");
    if (oauthAccounts.length === 0) return [];

    const grouped = new Map<string, CliAgentAccountDetail[]>();
    for (const acc of oauthAccounts) {
      const list = grouped.get(acc.provider) ?? [];
      list.push(acc);
      grouped.set(acc.provider, list);
    }

    const providers: NotchAiUsageProvider[] = [];
    for (const [providerId, accList] of grouped.entries()) {
      const meta = providerDisplay(providerId);
      const multi = accList.length > 1;
      const windows = accList.flatMap((acc, idx) => {
        const prefix = multi
          ? `${shortAccountTag(acc.accountLabel || `Acct ${idx + 1}`)} · `
          : "";
        return acc.windows.map((w) => ({
          label: `${prefix}${w.label}`,
          usedPercent: w.usedPercent,
          remainingPercent: w.remainingPercent,
          resetsAt: w.resetsAt,
          detail: w.detail,
        }));
      });
      const emailSummary =
        accList.length === 1
          ? accList[0]!.accountLabel
          : `${accList[0]!.accountLabel} (+${accList.length - 1})`;
      const plan = accList.find((a) => a.planType)?.planType;
      providers.push({
        id: providerId,
        name: meta.label,
        shortName: meta.short,
        connected: true,
        email: emailSummary,
        planType: plan,
        windows,
        updatedAt: details.fetchedAt,
      });
    }

    return providers;
  }

  public async getBinaryPath(
    id: Exclude<CliAgentId, "const-harness">,
  ): Promise<string | null> {
    const spec = CLI_AGENT_SPECS.find((s) => s.id === id);
    if (!spec) return null;
    const resolved = await this.resolveBinary(spec, false);
    if (!resolved.installed) return null;
    return resolved.binPath || spec.binary;
  }

  public installAgent(
    id: CliAgentId,
    onLog: (chunk: string) => void,
  ): Promise<{ success: boolean; error?: string }> {
    if (id === "const-harness") {
      return Promise.resolve({
        success: false,
        error: "Const Harness is managed as a standalone desktop app.",
      });
    }
    const spec = CLI_AGENT_SPECS.find((s) => s.id === id);
    if (!spec) {
      return Promise.resolve({ success: false, error: `Unknown agent: ${id}` });
    }
    if (this.installing.has(spec.id)) {
      return Promise.resolve({
        success: false,
        error: `${spec.name} is already installing.`,
      });
    }

    this.installing.add(spec.id);
    onLog(`> ${spec.installCommand}\n`);

    return new Promise((resolve) => {
      const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
      const child = spawn(npmCmd, [...spec.installArgs], {
        shell: process.platform === "win32",
        windowsHide: true,
        env: process.env,
      });

      child.stdout?.on("data", (d) => onLog(String(d)));
      child.stderr?.on("data", (d) => onLog(String(d)));

      child.once("error", (err) => {
        this.installing.delete(spec.id);
        resolve({ success: false, error: err.message });
      });

      child.once("close", (code) => {
        this.installing.delete(spec.id);
        this.binCache.delete(spec.id);
        if (code === 0) {
          onLog(`\n✓ Installed ${spec.name}\n`);
          resolve({ success: true });
        } else {
          resolve({
            success: false,
            error: `npm exited with code ${code ?? -1}`,
          });
        }
      });
    });
  }

  public openLogin(id: CliAgentId): { success: boolean; error?: string } {
    if (id === "const-harness") {
      return { success: false, error: "Launch Const Harness desktop to connect." };
    }
    const spec = CLI_AGENT_SPECS.find((s) => s.id === id);
    if (!spec) {
      return { success: false, error: `Unknown agent: ${id}` };
    }

    // Invalidate caches so returning from login picks up fresh state immediately
    this.detailsCache.delete(id);
    this.cachedAgents = null;

    try {
      if (process.platform === "win32") {
        const child = spawn(
          "cmd.exe",
          ["/c", "start", `ConstDive Login - ${spec.name}`, "cmd.exe", "/k", spec.loginCommand],
          { detached: true, stdio: "ignore", windowsHide: false },
        );
        child.unref();
        return { success: true };
      }

      if (process.platform === "darwin") {
        const script = `tell application "Terminal" to do script "${spec.loginCommand}"`;
        const child = spawn("osascript", ["-e", script], {
          detached: true,
          stdio: "ignore",
        });
        child.unref();
        return { success: true };
      }

      const candidates = [
        { bin: "x-terminal-emulator", args: ["-e", "sh", "-lc", `${spec.loginCommand}; read -r _`] },
        { bin: "gnome-terminal", args: ["--", "sh", "-lc", `${spec.loginCommand}; read -r _`] },
        { bin: "konsole", args: ["-e", "sh", "-lc", `${spec.loginCommand}; read -r _`] },
        { bin: "xterm", args: ["-e", "sh", "-lc", `${spec.loginCommand}; read -r _`] },
      ];
      for (const term of candidates) {
        try {
          const child = spawn(term.bin, term.args, {
            detached: true,
            stdio: "ignore",
          });
          child.unref();
          return { success: true };
        } catch {}
      }
      return { success: false, error: `Run manually: ${spec.loginCommand}` };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
