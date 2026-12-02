import fs from "node:fs";
import path from "node:path";

export interface HubStatusAccount {
  name?: string;
  email?: string;
}

export interface HubStatusCredits {
  availableUsd: number;
  updatedAt: number;
}

export interface HubStatusQuotaWindow {
  label: string;
  usedPercent?: number;
  remainingPercent?: number;
  resetsAt?: number;
  detail?: string;
}

export interface HubStatusQuota {
  provider: string;
  planType?: string;
  source: "api" | "headers";
  updatedAt: number;
  windows: HubStatusQuotaWindow[];
}

export interface HubStatusModelOption {
  id: string;
  name: string;
  providerId: string;
  providerName: string;
}

export interface HubStatusSnapshot {
  schemaVersion: 1;
  appVersion: string;
  updatedAt: number;
  loggedIn: boolean;
  account?: HubStatusAccount;
  credits?: HubStatusCredits;
  quotas: HubStatusQuota[];
  activeProvider: string;
  activeModel: string;
  availableModels: HubStatusModelOption[];
  enableComputerUse: boolean;
  enableBrowserUse: boolean;
}

export interface HubConfigView {
  activeModel?: string;
  activeProvider?: string;
  hubModelUpdatedAt?: number;
  enableComputerUse?: boolean;
  enableBrowserUse?: boolean;
  llmProviders?: Array<{
    id: string;
    name: string;
    models?: Array<{ id: string; name?: string }>;
  }>;
  customModels?: Array<{
    id: string;
    displayName?: string;
    provider?: string;
  }>;
}

export interface HubAccountUpdate {
  loggedIn: boolean;
  name?: string;
  email?: string;
  availableUsd?: number;
}

export interface HubStatusBridgeOptions {
  harnessHomeDir: string;
  configFile: string;
  appVersion: string;
  defaultModels: ReadonlyArray<{ id: string; displayName: string }>;
  readConfig: () => HubConfigView;
  onExternalConfigChange?: (config: HubConfigView) => void;
}

function sanitizeShortString(value: unknown, maxLen = 160): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, maxLen);
}

function buildAvailableModels(
  config: HubConfigView,
  defaultModels: ReadonlyArray<{ id: string; displayName: string }>,
): HubStatusModelOption[] {
  const seen = new Set<string>();
  const out: HubStatusModelOption[] = [];

  const pushUnique = (item: HubStatusModelOption) => {
    const key = `${item.providerId}::${item.id}`;
    if (!item.id || seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };

  for (const m of defaultModels) {
    pushUnique({
      id: m.id,
      name: m.displayName || m.id,
      providerId: "const",
      providerName: "Const Router",
    });
  }

  for (const provider of config.llmProviders || []) {
    if (!provider || typeof provider.id !== "string") continue;
    const providerId = provider.id === "const-router" ? "const" : provider.id;
    const providerName = sanitizeShortString(provider.name, 80) || providerId;
    for (const model of provider.models || []) {
      if (!model || typeof model.id !== "string" || !model.id.trim()) continue;
      pushUnique({
        id: model.id.trim(),
        name: sanitizeShortString(model.name, 120) || model.id.trim(),
        providerId,
        providerName,
      });
    }
  }

  for (const custom of config.customModels || []) {
    if (!custom || typeof custom.id !== "string" || !custom.id.trim()) continue;
    const providerId = sanitizeShortString(custom.provider, 80) || "custom";
    pushUnique({
      id: custom.id.trim(),
      name: sanitizeShortString(custom.displayName, 120) || custom.id.trim(),
      providerId,
      providerName: providerId === "const" ? "Const Router" : providerId,
    });
  }

  return out;
}

function configSignature(config: HubConfigView): string {
  return JSON.stringify({
    activeModel: config.activeModel || "",
    activeProvider: config.activeProvider || "const",
    hubModelUpdatedAt: Number(config.hubModelUpdatedAt || 0),
    enableComputerUse: config.enableComputerUse !== false,
    enableBrowserUse: config.enableBrowserUse !== false,
  });
}

/**
 * Maintains a non-secret, atomic status snapshot at `~/.const/harness/hub-status.json`
 * for desktop shell integrations (such as Tsukuyomi Hub) and watches `config.json`
 * for external model/automation changes.
 */
export class HubStatusBridge {
  private readonly statusFile: string;
  private readonly configFile: string;
  private readonly appVersion: string;
  private readonly defaultModels: ReadonlyArray<{ id: string; displayName: string }>;
  private readonly readConfig: () => HubConfigView;
  private readonly onExternalConfigChange?: (config: HubConfigView) => void;

  private snapshot: HubStatusSnapshot;
  private lastKnownConfigSig = "";
  private watcher: fs.FSWatcher | null = null;
  private watchTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: HubStatusBridgeOptions) {
    this.statusFile = path.join(options.harnessHomeDir, "hub-status.json");
    this.configFile = options.configFile;
    this.appVersion = options.appVersion;
    this.defaultModels = options.defaultModels;
    this.readConfig = options.readConfig;
    this.onExternalConfigChange = options.onExternalConfigChange;

    const initialConfig = this.safeReadConfig();
    this.lastKnownConfigSig = configSignature(initialConfig);
    this.snapshot = this.loadExistingSnapshot(initialConfig);
    this.applyConfigToSnapshot(initialConfig);
    this.flush();
  }

  public getStatusFilePath(): string {
    return this.statusFile;
  }

  public getSnapshot(): HubStatusSnapshot {
    return structuredClone(this.snapshot);
  }

  public startWatching(): void {
    if (this.watcher || this.disposed) return;
    const dir = path.dirname(this.configFile);
    const targetBase = path.basename(this.configFile);
    try {
      fs.mkdirSync(dir, { recursive: true });
      this.watcher = fs.watch(dir, (_eventType, filename) => {
        if (filename && filename.toString() !== targetBase) return;
        this.scheduleConfigReload();
      });
      this.watcher.on("error", () => {
        // Ignore transient watch errors on exotic filesystems.
      });
    } catch {
      // Non-fatal: snapshot writing still works without directory watch.
    }
  }

  public syncFromConfig(config: HubConfigView): void {
    this.lastKnownConfigSig = configSignature(config);
    this.applyConfigToSnapshot(config);
    this.flush();
  }

  public syncAccount(update: HubAccountUpdate): HubStatusSnapshot {
    const loggedIn = Boolean(update.loggedIn);
    this.snapshot.loggedIn = loggedIn;
    if (!loggedIn) {
      delete this.snapshot.account;
      delete this.snapshot.credits;
    } else {
      const name = sanitizeShortString(update.name, 120);
      const email = sanitizeShortString(update.email, 160);
      if (name || email) {
        this.snapshot.account = {
          ...(name ? { name } : {}),
          ...(email ? { email } : {}),
        };
      }
      if (typeof update.availableUsd === "number" && Number.isFinite(update.availableUsd)) {
        this.snapshot.credits = {
          availableUsd: Math.max(0, update.availableUsd),
          updatedAt: Date.now(),
        };
      }
    }
    this.snapshot.updatedAt = Date.now();
    this.flush();
    return this.getSnapshot();
  }

  public recordQuota(quota: HubStatusQuota | null | undefined): void {
    if (!quota || typeof quota.provider !== "string" || !quota.provider.trim()) return;
    const sanitized: HubStatusQuota = {
      provider: quota.provider.trim().slice(0, 64),
      ...(sanitizeShortString(quota.planType, 64) ? { planType: sanitizeShortString(quota.planType, 64) } : {}),
      source: quota.source === "api" ? "api" : "headers",
      updatedAt: Number.isFinite(quota.updatedAt) ? quota.updatedAt : Date.now(),
      windows: Array.isArray(quota.windows)
        ? quota.windows
            .filter((w) => w && typeof w.label === "string" && w.label.trim())
            .slice(0, 8)
            .map((w) => ({
              label: w.label.trim().slice(0, 80),
              ...(typeof w.usedPercent === "number" && Number.isFinite(w.usedPercent)
                ? { usedPercent: Math.max(0, Math.min(100, Math.round(w.usedPercent))) }
                : {}),
              ...(typeof w.remainingPercent === "number" && Number.isFinite(w.remainingPercent)
                ? { remainingPercent: Math.max(0, Math.min(100, Math.round(w.remainingPercent))) }
                : {}),
              ...(typeof w.resetsAt === "number" && Number.isFinite(w.resetsAt) ? { resetsAt: w.resetsAt } : {}),
              ...(sanitizeShortString(w.detail, 120) ? { detail: sanitizeShortString(w.detail, 120) } : {}),
            }))
        : [],
    };
    const next = this.snapshot.quotas.filter((q) => q.provider !== sanitized.provider);
    if (sanitized.windows.length > 0) {
      next.push(sanitized);
    }
    next.sort((a, b) => a.provider.localeCompare(b.provider));
    this.snapshot.quotas = next;
    this.snapshot.updatedAt = Date.now();
    this.flush();
  }

  public dispose(): void {
    this.disposed = true;
    if (this.watchTimer) {
      clearTimeout(this.watchTimer);
      this.watchTimer = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
  }

  private scheduleConfigReload(): void {
    if (this.disposed) return;
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null;
      if (this.disposed) return;
      const latest = this.safeReadConfig();
      const sig = configSignature(latest);
      if (sig === this.lastKnownConfigSig) return;
      this.lastKnownConfigSig = sig;
      this.applyConfigToSnapshot(latest);
      this.flush();
      this.onExternalConfigChange?.(latest);
    }, 200);
    this.watchTimer.unref?.();
  }

  private safeReadConfig(): HubConfigView {
    try {
      return this.readConfig() || {};
    } catch {
      return {};
    }
  }

  private loadExistingSnapshot(config: HubConfigView): HubStatusSnapshot {
    const base: HubStatusSnapshot = {
      schemaVersion: 1,
      appVersion: this.appVersion,
      updatedAt: Date.now(),
      loggedIn: false,
      quotas: [],
      activeProvider: config.activeProvider || "const",
      activeModel: config.activeModel || this.defaultModels[0]?.id || "",
      availableModels: buildAvailableModels(config, this.defaultModels),
      enableComputerUse: config.enableComputerUse !== false,
      enableBrowserUse: config.enableBrowserUse !== false,
    };
    try {
      if (!fs.existsSync(this.statusFile)) return base;
      const parsed = JSON.parse(fs.readFileSync(this.statusFile, "utf-8"));
      if (!parsed || typeof parsed !== "object") return base;
      return {
        ...base,
        loggedIn: Boolean(parsed.loggedIn),
        ...(parsed.account && typeof parsed.account === "object"
          ? {
              account: {
                ...(sanitizeShortString(parsed.account.name, 120)
                  ? { name: sanitizeShortString(parsed.account.name, 120) }
                  : {}),
                ...(sanitizeShortString(parsed.account.email, 160)
                  ? { email: sanitizeShortString(parsed.account.email, 160) }
                  : {}),
              },
            }
          : {}),
        ...(parsed.credits &&
        typeof parsed.credits.availableUsd === "number" &&
        Number.isFinite(parsed.credits.availableUsd)
          ? {
              credits: {
                availableUsd: Math.max(0, parsed.credits.availableUsd),
                updatedAt: Number(parsed.credits.updatedAt) || Date.now(),
              },
            }
          : {}),
        quotas: Array.isArray(parsed.quotas) ? parsed.quotas : [],
      };
    } catch {
      return base;
    }
  }

  private applyConfigToSnapshot(config: HubConfigView): void {
    this.snapshot.appVersion = this.appVersion;
    this.snapshot.activeProvider = sanitizeShortString(config.activeProvider, 80) || "const";
    this.snapshot.activeModel =
      sanitizeShortString(config.activeModel, 160) || this.defaultModels[0]?.id || "";
    this.snapshot.availableModels = buildAvailableModels(config, this.defaultModels);
    this.snapshot.enableComputerUse = config.enableComputerUse !== false;
    this.snapshot.enableBrowserUse = config.enableBrowserUse !== false;
    this.snapshot.updatedAt = Date.now();
  }

  private flush(): void {
    try {
      const dir = path.dirname(this.statusFile);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.statusFile}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.snapshot, null, 2) + "\n", {
        encoding: "utf-8",
        mode: 0o600,
      });
      fs.renameSync(tmp, this.statusFile);
    } catch {
      // Non-fatal: never block Electron main process if status snapshot write fails.
    }
  }
}
