import { getModelContextLimit } from "../src/lib/model-context";
import { isTelemetryEvent, summarizeTelemetry } from "../src/lib/chat-telemetry";
import { app, BrowserWindow, shell, ipcMain, dialog, nativeTheme, powerSaveBlocker, Notification, protocol, net, safeStorage } from "electron";
import { pathToFileURL } from "node:url";

// Register custom protocol scheme for safe local file serving (images/attachments in brain)
protocol.registerSchemesAsPrivileged([
  {
    scheme: "const-file",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { TerminalSessions } from "./terminal-sessions";
import { resolveTerminalDirectory } from "./terminal-directory";
import {
  createPiHarnessAgent,
  type PiHarnessAgent,
} from "@const/harness-engine";
import {
  rollbackFileMutation,
  getMutationHistory,
  killProcessTree,
  globalTaskManager,
  globalSubAgentManager,
  registerGlobalBrowserToolHandler,
  registerGlobalComputerToolHandler,
  listMemoryFiles,
  readMemoryFile,
  saveMemoryFile,
  deleteMemoryFile,
  type MemoryFileInfo,
  type ConstAgentMessage as AgentMessage,
  type FileMutationRecord,
  type GoalState,
  COMPACTION_SYSTEM_PROMPT,
  COMPACTION_SUMMARY_PROMPT,
  COMPACTION_UPDATE_SUMMARY_PROMPT,
  extractPdfText,
  extractDocumentText,
} from "@const/agent";
import { WorkingDirectories, workingDirectoryInstructions } from "./working-directories";
import { requireConversationId, updateSessionMode } from "./session-ownership";
import { ConversationDatabase, type ConversationRecord } from "./database";
import {
  startLoopbackAuthServer,
  stopLoopbackAuthServer,
  registerLinuxProtocolHandler,
  isValidAuthToken,
} from "./auth-server";
import {
  ScheduledTasksManager,
  type ScheduledTaskItem,
  type ScheduledTaskSchedule,
} from "./scheduled-tasks";
import {
  agentBrowserController as browserController,
  type ControlState,
} from "./browser/agent-browser-controller";
import { agentDesktopController as computerController } from "./computer/agent-desktop-controller";
import {
  OAuthSubscriptionManager,
  SUBSCRIPTION_PROVIDERS,
  getKimiCommonHeaders,
  type SubscriptionProviderId,
  type ProviderQuotaSnapshot,
  type RateLimitWindow,
} from "./auth/oauth-subscription-manager";
import { ByokSecretStore } from "./auth/byok-secrets";
import {
  buildDialectRequest,
  consumeDialectStream,
  resolveProviderDialect,
} from "@const/harness-engine";
import { compactHistoryForContext, type ProviderDialect } from "@const/agent/const";
import { marketplaceService } from "./marketplace-service";
import { McpStore } from "./mcp/store";
import { McpService } from "./mcp/service";
import type { McpSaveInput } from "../src/lib/mcp/types";
import { fetchSkillsCatalog } from "../src/lib/skills/skills-sh-service";
import { WINDOWS_APP_ID, loadWindowBranding, applyWindowBranding } from "./window-branding";
import { createStreamBatcher } from "../src/lib/stream-batcher";
import { ROUTER_DEFAULT_MODELS as DEFAULT_MODELS, DEFAULT_ROUTER_MODEL_ID } from "../src/lib/router-models";
import { modelDisplayName, uniqueModelsById, resolveModelId } from "../src/lib/model-identity";
import { createAgentEventForwarder } from "../src/lib/agent-errors";
import { AgentSessionRegistry } from "./agent-sessions";
import { mergeCanonicalTodoState, selectAgentAutosaveMessages } from "./agent-history";
import { SideSteeringReceipts } from "./side-steering-receipts";
import { remoteDaemon } from "./remote-daemon";
import { extractRemoteErrorCode } from "./remote-relay";
import { handleDesktopIpc, invokeRemoteDesktop, sendDesktopEvent } from "./desktop-ipc";
import { dispatchRemoteDesktop } from "./remote-desktop-controller";
import { createRemoteSessionState, updateRemoteSessionState, type RemoteSessionState } from "./remote-session-state";
import { DEFAULT_CONVEX_URL, DEFAULT_REMOTE_ORIGIN } from "@const/remote/config";
import { matchesAuthState } from "./auth-state";
import { DesktopAppUpdates } from "./app-updates";
import { updateStrings } from "../../shared/updates/strings";
import { normalizeModelImage } from "./model-image";
import type { AgentSessionEnded } from "../src/lib/agent-outcomes";
import { monitorMainRenderer } from "./renderer-health";
import { rendererHealthStrings } from "../../shared/renderer-health-strings";
import { HubStatusBridge, type HubAccountUpdate } from "./hub-status-bridge";
import { ConstHarnessBridgeServer } from "./constdive-bridge";

// Native Browser Use is powered by `agent-browser` (Phase 1).
// Native Computer Use is powered by `agent-desktop` (Phase 2).
const NATIVE_BROWSER_ENABLED = process.env.CONST_DISABLE_NATIVE_BROWSER !== "1";
const NATIVE_COMPUTER_ENABLED = process.env.CONST_DISABLE_NATIVE_COMPUTER !== "1";

registerGlobalBrowserToolHandler(async (toolName, args, context) => {
  const config = loadUserConfig();
  if (!NATIVE_BROWSER_ENABLED || config.enableBrowserUse === false) {
    return {
      result: "Browser Use is disabled in settings.",
      isError: true,
    };
  }
  return browserController.executeTool(toolName, args, context);
});

registerGlobalComputerToolHandler(async (toolName, args, context) => {
  const config = loadUserConfig();
  if (!NATIVE_COMPUTER_ENABLED || config.enableComputerUse === false) {
    return {
      result: "Computer Use is disabled in settings.",
      isError: true,
    };
  }
  return computerController.executeTool(toolName, args, context);
});

app.on("before-quit", () => {
  constDiveBridge?.stop();
  void browserController.shutdown();
  computerController.shutdown();
});
app.on("before-quit", () => { void remoteDaemon.stop(false); });

// Initialize ~/.const/harness directory hierarchy (.gemini/antigravity aligned)
const constHomeDir = path.join(os.homedir(), ".const");
const harnessHomeDir = path.join(constHomeDir, "harness");
const workingDirectories = new WorkingDirectories(harnessHomeDir);
const constProjectsDir = path.join(harnessHomeDir, "projects");
const constBrainDir = path.join(harnessHomeDir, "brain");
let rendererBatchIntervalMs = 1000 / 30;
const constConversationsDir = path.join(harnessHomeDir, "conversations");
const constConfigFile = path.join(harnessHomeDir, "config.json");
const remoteStateFile = path.join(harnessHomeDir, "remote-session.bin");
function clearRemoteState() {
  try { fs.unlinkSync(remoteStateFile); } catch {}
}
function saveRemoteState(authToken: string) {
  const state = remoteDaemon.exportRelaySession();
  if (!state || !safeStorage.isEncryptionAvailable() ||
      (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) return;
  const temporary = remoteStateFile + ".tmp";
  fs.writeFileSync(temporary, safeStorage.encryptString(JSON.stringify({ authToken, state })), { mode: 0o600 });
  fs.renameSync(temporary, remoteStateFile);
}
const mcpService = new McpService(new McpStore(harnessHomeDir, {
  encrypt: (value) => {
    if (!safeStorage.isEncryptionAvailable() || (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) throw new Error("storage");
    return safeStorage.encryptString(value);
  },
  decrypt: (value) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("storage");
    return safeStorage.decryptString(value);
  },
}), () => {
  for (const window of BrowserWindow.getAllWindows()) sendDesktopEvent(window.webContents, "mcp:changed");
}, (url) => shell.openExternal(url));

const oauthSubscriptionManager = new OAuthSubscriptionManager({
  storePath: path.join(harnessHomeDir, "oauth-subscriptions.enc"),
  cipher: {
    encrypt: (value) => {
      if (!safeStorage.isEncryptionAvailable() || (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) {
        throw new Error("storage");
      }
      return safeStorage.encryptString(value);
    },
    decrypt: (value) => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("storage");
      return safeStorage.decryptString(value);
    },
  },
  openExternalUrl: (url) => shell.openExternal(url),
});

const byokSecretStore = new ByokSecretStore({
  storePath: path.join(harnessHomeDir, "byok-secrets.enc"),
  cipher: {
    encrypt: (value) => {
      if (!safeStorage.isEncryptionAvailable() || (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) {
        throw new Error("storage");
      }
      return safeStorage.encryptString(value);
    },
    decrypt: (value) => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("storage");
      return safeStorage.decryptString(value);
    },
  },
});

let constRouterQuotaSnapshot: ProviderQuotaSnapshot | null = null;

function recordConstRouterRateLimitHeaders(rawHeaders: Record<string, string>): void {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    headers[k.toLowerCase()] = v;
  }
  const windows: RateLimitWindow[] = [];
  const parsePct = (remStr?: string, limStr?: string) => {
    const rem = Number(remStr);
    const lim = Number(limStr);
    if (!Number.isFinite(rem) || !Number.isFinite(lim) || lim <= 0) return undefined;
    const remPct = Math.max(0, Math.min(100, Math.round((rem / lim) * 100)));
    return { remPct, usedPct: 100 - remPct, rem, lim };
  };
  const reqWin = parsePct(headers["x-ratelimit-remaining-requests"], headers["x-ratelimit-limit-requests"]);
  if (reqWin) {
    windows.push({
      label: "Requests Limit",
      usedPercent: reqWin.usedPct,
      remainingPercent: reqWin.remPct,
      detail: `${reqWin.rem} / ${reqWin.lim} left`,
    });
  }
  const tokWin = parsePct(headers["x-ratelimit-remaining-tokens"], headers["x-ratelimit-limit-tokens"]);
  if (tokWin) {
    windows.push({
      label: "Token Limit",
      usedPercent: tokWin.usedPct,
      remainingPercent: tokWin.remPct,
      detail: `${tokWin.rem.toLocaleString()} / ${tokWin.lim.toLocaleString()} left`,
    });
  }
  if (windows.length > 0) {
    constRouterQuotaSnapshot = {
      provider: "const-router",
      windows,
      source: "headers",
      updatedAt: Date.now(),
    };
    hubStatusBridge?.recordQuota(constRouterQuotaSnapshot);
    constDiveBridge?.broadcast("constdive:ai-usage-updated", true);
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) {
        sendDesktopEvent(w.webContents, "oauth:rate-limits-updated", constRouterQuotaSnapshot);
      }
    }
  }
}
let mcpShuttingDown = false;
let mcpShutdownComplete = false;
app.on("before-quit", (event) => {
  if (mcpShutdownComplete) return;
  event.preventDefault();
  if (mcpShuttingDown) return;
  mcpShuttingDown = true;
  // Disconnecting integrations can produce final events. Seal and drain the
  // logger afterwards so no accepted batch is left behind during shutdown.
  void mcpService.invalidate()
    .catch(error => console.warn("[Electron Main] MCP shutdown failed:", error))
    .then(() => {
      hubStatusBridge?.dispose();
      return conversationDb.closeTranscriptEvents();
    })
    .finally(() => { mcpShutdownComplete = true; app.quit(); });
});

// Legacy root config fallback / migration
const rootConfigFile = path.join(constHomeDir, "config.json");
if (!fs.existsSync(constConfigFile) && fs.existsSync(rootConfigFile)) {
  try {
    if (!fs.existsSync(harnessHomeDir)) fs.mkdirSync(harnessHomeDir, { recursive: true });
    fs.copyFileSync(rootConfigFile, constConfigFile);
  } catch {}
}

const conversationDb = new ConversationDatabase(harnessHomeDir);
const scheduledTasksDir = path.join(harnessHomeDir, "automations");
let scheduledTasksManager: ScheduledTasksManager | null = null;

export interface ProviderConfig {
  name: string;
  baseUrl: string;
  apiKey: string;
  hasApiKey?: boolean;
  apiKeyHint?: string;
  protocol?: ProviderDialect;
}

export interface StoredLlmProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  hasApiKey?: boolean;
  apiKeyHint?: string;
  protocol?: ProviderDialect;
  language?: string;
  authType?: "router" | "oauth" | "api_key";
  subscriptionProviderId?: SubscriptionProviderId;
  isDefault?: boolean;
  isCustom?: boolean;
  models: Array<{
    id: string;
    name: string;
    contextWindow?: string | number;
    maxOutput?: string | number;
    maxOutputTokens?: string | number;
    supportsThinking?: boolean;
    thinkingLevels?: string[];
    inputTypes?: string[];
  }>;
}

export interface UserConfig {
  activeModel: string;
  activeProvider: string;
  providers: Record<string, ProviderConfig>;
  llmProviders?: StoredLlmProvider[];
  sttProviders?: StoredLlmProvider[];
  activeSttProvider?: string;
  activeSttModel?: string;
  activeSttLanguage?: string;
  speechProviders?: StoredLlmProvider[];
  activeSpeechModel?: string;
  activeSpeechVoice?: string;
  imageProviders?: StoredLlmProvider[];
  activeImageModel?: string;
  activeImageProvider?: string;
  videoProviders?: StoredLlmProvider[];
  activeVideoModel?: string;
  activeVideoProvider?: string;
  customModels?: Array<{
    id: string;
    displayName: string;
    provider: string;
    baseUrl?: string;
    supportsThinking?: boolean;
    supportsTools?: boolean;
    inputTypes?: string[];
    contextWindow?: number;
  }>;
  workspaceMemoryEnabled?: boolean;
  enableComputerUse?: boolean;
  enableBrowserUse?: boolean;
  defaultProjectLocation?: string;
  language?: string;
  defaultPermission?: "ask_before_changes" | "full_access" | "request_review";
  queueMode?: "queue" | "steer";
  taskNotifications?: boolean;
  autoCheckUpdates?: boolean;
  autoDownloadUpdates?: boolean;
  launchOnStartup?: boolean;
  soundAlerts?: boolean;
  personalizationWorkRole?: string;
  personalizationCustomInstructions?: string;
  hubModelUpdatedAt?: number;
}

const defaultUserConfig: UserConfig = {
  activeModel: DEFAULT_ROUTER_MODEL_ID,
  activeProvider: "const",
  workspaceMemoryEnabled: true,
  enableComputerUse: false,
  enableBrowserUse: false,
  defaultProjectLocation: "",
  language: "en",
  defaultPermission: "ask_before_changes",
  queueMode: "queue",
  taskNotifications: true,
  autoCheckUpdates: true,
  launchOnStartup: false,
  soundAlerts: true,
  personalizationWorkRole: "",
  personalizationCustomInstructions: "",
  providers: {
    const: {
      name: "Const",
      baseUrl: process.env.CONST_ROUTER_BASE_URL || "https://router.const.web.id/v1",
      apiKey: process.env.CONST_ROUTER_API_KEY || "",
    },
    "const-engine": {
      name: "Const",
      baseUrl: process.env.CONST_ROUTER_BASE_URL || "https://router.const.web.id/v1",
      apiKey: process.env.CONST_ENGINE_API_KEY || "",
    },
    openai: {
      name: "OpenAI",
      baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
      apiKey: process.env.OPENAI_API_KEY || "",
    },
    deepseek: {
      name: "DeepSeek",
      baseUrl: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com/v1",
      apiKey: process.env.DEEPSEEK_API_KEY || "",
    },
    ollama: {
      name: "Ollama (Local)",
      baseUrl: process.env.OLLAMA_BASE_URL || "http://localhost:11434/v1",
      apiKey: "ollama",
    },
    custom: {
      name: "Custom (OpenAI-compatible)",
      baseUrl: "",
      apiKey: "",
    },
  },
  customModels: [],
};

function loadUserConfig(): UserConfig {
  try {
    if (fs.existsSync(constConfigFile)) {
      const raw = fs.readFileSync(constConfigFile, "utf-8");
      const parsed = JSON.parse(raw);
      const merged: UserConfig = {
        ...defaultUserConfig,
        ...parsed,
        providers: {
          ...defaultUserConfig.providers,
          ...(parsed.providers || {}),
        },
      };

      // Seamlessly normalize legacy "Const" / "const-engine" to native Const Router
      if (merged.activeProvider === "const-engine" || !merged.activeProvider) {
        merged.activeProvider = "const";
      }
      if (
        merged.activeModel === "Const" ||
        merged.activeModel.includes("(Const Router)") ||
        merged.activeModel.includes("(Native)") ||
        merged.activeModel === "gemini-3.6-flash" ||
        !merged.activeModel
      ) {
        merged.activeModel = "gemini-3.8-flash";
      } else if (
        merged.activeModel === "qwen-3.8-omni-flash" ||
        merged.activeModel === "Qwen 3.8 Omni Flash"
      ) {
        merged.activeModel = "qwen-3.8-27b";
      } else if (merged.activeModel === "minimax-m3") {
        merged.activeModel = "minimax-m3.1-flash";
      } else if (merged.activeModel === "claude-sonnet-4.6") {
        merged.activeModel = "claude-sonnet-5.5";
      } else if (merged.activeModel === "claude-opus-4.7") {
        merged.activeModel = "claude-opus-5.5";
      } else if (merged.activeModel === "kimi-k2.8-preview") {
        merged.activeModel = "kimi-k3.1-pro";
      }

      // Ensure native Const provider points to router.const.web.id
      if (!merged.providers.const) {
        merged.providers.const = {
          name: "Const Router",
          baseUrl: process.env.CONST_ROUTER_BASE_URL || "https://router.const.web.id/v1",
          apiKey: "",
        };
      } else {
        merged.providers.const.baseUrl = process.env.CONST_ROUTER_BASE_URL || "https://router.const.web.id/v1";
      }

      // Scrub and migrate any legacy plaintext BYOK API keys into Electron safeStorage vault
      const hadPlaintextKey = Boolean(
        Object.values(merged.providers || {}).some((p) => p?.apiKey && p.apiKey.trim()) ||
          [
            ...(merged.llmProviders || []),
            ...(merged.sttProviders || []),
            ...(merged.speechProviders || []),
            ...(merged.imageProviders || []),
            ...(merged.videoProviders || []),
          ].some((p) => p?.apiKey && p.apiKey.trim()),
      );
      merged.providers = (byokSecretStore.redactProviderRecord(merged.providers) || merged.providers) as Record<string, ProviderConfig>;
      if (merged.llmProviders) merged.llmProviders = byokSecretStore.scrubProviderList(merged.llmProviders, "llm:");
      if (merged.sttProviders) merged.sttProviders = byokSecretStore.scrubProviderList(merged.sttProviders, "stt:");
      if (merged.speechProviders) merged.speechProviders = byokSecretStore.scrubProviderList(merged.speechProviders, "speech:");
      if (merged.imageProviders) merged.imageProviders = byokSecretStore.scrubProviderList(merged.imageProviders, "image:");
      if (merged.videoProviders) merged.videoProviders = byokSecretStore.scrubProviderList(merged.videoProviders, "video:");

      if (hadPlaintextKey) {
        try {
          fs.writeFileSync(constConfigFile, JSON.stringify(merged, null, 2), "utf-8");
        } catch {}
      }

      computerController.setEnabled(NATIVE_COMPUTER_ENABLED && merged.enableComputerUse !== false);
      return merged;
    }
  } catch (err) {
    console.error("[Electron Main] Failed to read config.json, using default:", err);
  }
  try {
    fs.writeFileSync(constConfigFile, JSON.stringify(defaultUserConfig, null, 2), "utf-8");
  } catch {}
  return defaultUserConfig;
}

function saveUserConfig(config: Partial<UserConfig>): UserConfig {
  const current = loadUserConfig();
  const nextProviders = byokSecretStore.redactProviderRecord({
    ...current.providers,
    ...(config.providers || {}),
  }) as Record<string, ProviderConfig>;
  const merged: UserConfig = {
    ...current,
    ...config,
    providers: nextProviders,
    ...(config.llmProviders !== undefined
      ? { llmProviders: byokSecretStore.scrubProviderList(config.llmProviders, "llm:") }
      : {}),
    ...(config.sttProviders !== undefined
      ? { sttProviders: byokSecretStore.scrubProviderList(config.sttProviders, "stt:") }
      : {}),
    ...(config.speechProviders !== undefined
      ? { speechProviders: byokSecretStore.scrubProviderList(config.speechProviders, "speech:") }
      : {}),
    ...(config.imageProviders !== undefined
      ? { imageProviders: byokSecretStore.scrubProviderList(config.imageProviders, "image:") }
      : {}),
    ...(config.videoProviders !== undefined
      ? { videoProviders: byokSecretStore.scrubProviderList(config.videoProviders, "video:") }
      : {}),
  };
  if (config.enableComputerUse !== undefined) {
    computerController.setEnabled(NATIVE_COMPUTER_ENABLED && config.enableComputerUse);
  }
  for (const [name, enabled] of [["browser-use", config.enableBrowserUse], ["computer-use", config.enableComputerUse]] as const) {
    if (enabled === undefined) continue;
    const installed = marketplaceService.listPlugins().installed.find((plugin) => plugin.name === name && plugin.scope === "user");
    if (installed) marketplaceService.setEnabled(installed.id, enabled);
    for (const window of BrowserWindow.getAllWindows()) sendDesktopEvent(window.webContents, "marketplace:changed");
  }
  if (config.launchOnStartup !== undefined) {
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(config.launchOnStartup),
      });
    } catch (err) {
      console.warn("[Electron Main] Could not set login item settings:", err);
    }
  }
  try {
    fs.writeFileSync(constConfigFile, JSON.stringify(merged, null, 2), "utf-8");
  } catch (err) {
    console.error("[Electron Main] Failed to write config.json:", err);
  }
  hubStatusBridge?.syncFromConfig(merged);
  return merged;
}

let hubStatusBridge: HubStatusBridge | null = null;

try {
  for (const dir of [constProjectsDir, constBrainDir, constConversationsDir]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  // Ensure config.json exists
  loadUserConfig();

  hubStatusBridge = new HubStatusBridge({
    harnessHomeDir,
    configFile: constConfigFile,
    appVersion: app.getVersion(),
    defaultModels: DEFAULT_MODELS,
    readConfig: () => loadUserConfig(),
    onExternalConfigChange: (updated) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) {
          sendDesktopEvent(w.webContents, "config:external-updated", updated);
        }
      }
    },
  });
  hubStatusBridge.startWatching();

  const outsideProjectPath = path.join(constProjectsDir, "outside-of-project.json");
  if (!fs.existsSync(outsideProjectPath)) {
    fs.writeFileSync(
      outsideProjectPath,
      JSON.stringify(
        {
          id: "outside-of-project",
          name: "Outside of Project",
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      "utf-8"
    );
  }
} catch {
  // Ignore filesystem initialization errors
}

// Load environment variables if present (.env.local, .env)
try {
  const envCandidates = [
    path.resolve(__dirname, "../.env.local"),
    path.resolve(__dirname, "../.env"),
    path.resolve(__dirname, "../../.env.local"),
    path.resolve(__dirname, "../../.env"),
    path.resolve(process.cwd(), ".env.local"),
    path.resolve(process.cwd(), ".env"),
  ];
  for (const envFile of app.isPackaged ? [] : envCandidates) {
    if (fs.existsSync(envFile)) {
      if ((process as any).loadEnvFile) {
        try { (process as any).loadEnvFile(envFile); } catch {}
      }
      try {
        const raw = fs.readFileSync(envFile, "utf-8");
        for (const line of raw.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          const eqIdx = trimmed.indexOf("=");
          if (eqIdx > 0) {
            const key = trimmed.slice(0, eqIdx).trim();
            let val = trimmed.slice(eqIdx + 1).trim();
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
              val = val.slice(1, -1);
            }
            if (process.env[key] === undefined) {
              process.env[key] = val;
            }
          }
        }
      } catch {}
    }
  }
} catch {
  // Ignore env loading errors
}

// Explicitly set app name, AUMID and userData
app.setName("Const Harness");
// Windows identifies taskbar/pinned/jump-list entries by AppUserModelID, not by the
// window icon. Unpackaged Electron inherits its identity from electron.exe, so the
// taskbar resolves whatever icon Windows cached for electron.exe (the generic
// Electron logo). Use a stable identity here and explicit taskbar/relaunch
// properties on each window below.
if (process.platform === "win32") {
  app.setAppUserModelId(WINDOWS_APP_ID);
}
const userDataPath = path.join(app.getPath("appData"), "Const Harness");
app.setPath("userData", userDataPath);

// Request Single Instance Lock FIRST
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

// Register custom protocol scheme: const-harness://
const PROTOCOL_NAME = "const-harness";

if (!app.isPackaged) {
  const mainScriptPath = path.resolve(__dirname, "main.js");
  app.setAsDefaultProtocolClient(PROTOCOL_NAME, process.execPath, [
    mainScriptPath,
  ]);
  registerLinuxProtocolHandler(process.execPath, mainScriptPath);
} else {
  app.setAsDefaultProtocolClient(PROTOCOL_NAME);
  registerLinuxProtocolHandler(process.execPath);
}

let win: BrowserWindow | null = null;
let constDiveBridge: ConstHarnessBridgeServer | null = null;
let pendingDeepLink: string | null = null;
let activeLoginSessionState: string | null = null;
let lastAuthToken: string | null = null;

function restoreSavedRemoteSession() {
  // Closing the app releases all processes. Reopening resumes the same paired
  // session using an OS-encrypted host grant, while the backend grant is valid.
  try {
    if (fs.existsSync(remoteStateFile) && safeStorage.isEncryptionAvailable()) {
      const saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(remoteStateFile)));
      if (isValidAuthToken(saved.authToken) && saved.state?.expiresAt > Date.now()) {
        const convexUrl = process.env.VITE_CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || DEFAULT_CONVEX_URL;
        const webOrigin = process.env.HARNESS_REMOTE_WEB_ORIGIN || DEFAULT_REMOTE_ORIGIN;
        lastAuthToken = saved.authToken;
        void remoteDaemon.startRelay({ authToken: saved.authToken, convexUrl, webOrigin }, saved.state)
          .catch((error) => {
            const code = extractRemoteErrorCode(error);
            if (code === "REMOTE_SESSION_EXPIRED" || code === "REMOTE_UNAUTHORIZED" || code === "REMOTE_DEVICE_REVOKED") {
              clearRemoteState();
            }
          });
      } else clearRemoteState();
    }
  } catch { clearRemoteState(); }
}

const terminalSessions = new TerminalSessions({
  data: (payload) => { if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "terminal:data", payload); },
  exit: (payload) => { if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "terminal:exit", payload); },
}, undefined, terminal => {
  // Unix shells must release their whole job group; ConPTY owns Windows tree cleanup.
  try { if (process.platform !== "win32") killProcessTree(terminal.pid); }
  finally { terminal.kill(); }
});

function resolveConversationProject(options?: { project?: string; conversationId?: string }) {
  const owner = requireConversationId(options?.conversationId);
  const conversation = conversationDb.getConversation(owner);
  const project = options?.project || conversation?.project;
  if (conversation?.project && options?.project) {
    const canonical = (value: string) => value === "Outside Project" ? value : fs.realpathSync(value);
    if (canonical(conversation.project) !== canonical(options.project)) throw new Error("Workspace project does not match this conversation");
  }
  return { project: project && project !== "Outside Project" ? project : undefined, owner };
}

async function resolveConversationWorkspace(options?: { project?: string; conversationId?: string }) {
  const { project, owner } = resolveConversationProject(options);
  const root = await workingDirectories.resolve(project, owner, loadUserConfig().defaultProjectLocation);
  return { root, project, owner };
}

async function terminalWorkingDirectory(options: { project?: string; conversationId?: string; cwd?: string }) {
  const { project, owner } = resolveConversationProject(options);
  // Outside Project is a manual shell in the user's home. Saved cwd hints
  // from older tabs may still point at per-conversation agent directories.
  if (!project) return fs.promises.realpath(os.homedir());
  return resolveTerminalDirectory({
    workspaceRoot: await workingDirectories.resolve(project, owner), project, cwd: options.cwd,
    legacyWorkspace: options.cwd ? await workingDirectories.legacy(project, owner) : undefined,
  });
}

function extractTokenFromUrl(rawUrl: string): string | undefined {
  try {
    const cleaned = rawUrl.replace(/["']/g, "").trim();
    const parsed = new URL(cleaned);
    let token = parsed.searchParams.get("token");
    if (token) {
      token = decodeURIComponent(token).trim().replace(/\/+$/, "");
      if (isValidAuthToken(token)) return token;
    }
  } catch {
    // ignore
  }
  const match = rawUrl.match(/[?&]token=([^&"'\s]+)/);
  const matchedToken = match?.[1];
  if (matchedToken) {
    const decoded = decodeURIComponent(matchedToken).trim().replace(/\/+$/, "");
    if (isValidAuthToken(decoded)) return decoded;
  }
  return undefined;
}

function extractStateFromUrl(rawUrl: string): string | undefined {
  try {
    const cleaned = rawUrl.replace(/["']/g, "").trim();
    const parsed = new URL(cleaned);
    const state = parsed.searchParams.get("state");
    if (state) return decodeURIComponent(state).trim().replace(/\/+$/, "");
  } catch {
    // ignore
  }
  const match = rawUrl.match(/[?&]state=([^&"'\s]+)/);
  return match?.[1] ? decodeURIComponent(match[1]).trim().replace(/\/+$/, "") : undefined;
}

function sendDeepLinkToRenderer(url: string) {
  if (!win || !win.webContents) {
    pendingDeepLink = url;
    return;
  }
  const token = extractTokenFromUrl(url);
  const returnedState = extractStateFromUrl(url);

  console.log("[Electron Main] Processing auth callback. Active session:", activeLoginSessionState ? "ACTIVE" : "NONE", "Token present:", Boolean(token));

  // A token alone is not proof that this callback belongs to our login attempt.
  if (token) {
    if (!matchesAuthState(activeLoginSessionState, returnedState)) {
      console.warn("[Electron Main] Rejected authentication callback: invalid state.");
      return;
    }
    // Consume session state upon valid token delivery
    activeLoginSessionState = null;
    lastAuthToken = token;
    sendDesktopEvent(win.webContents, "auth:deep-link", { url, token, cancelled: false });
    return;
  }

  // If no token was found and no session is active, reject
  if (!activeLoginSessionState) {
    console.warn("[Electron Main] Rejected callback: no token and no active login session.");
    sendDesktopEvent(win.webContents, "auth:deep-link", {
      url,
      token: undefined,
      cancelled: true,
      error: "Authentication request was cancelled.",
    });
    return;
  }

  // If returnedState mismatch on empty token callback
  if (returnedState && activeLoginSessionState) {
    const cleanReturned = returnedState.replace(/\/+$/, "").trim();
    const cleanActive = activeLoginSessionState.replace(/\/+$/, "").trim();
    if (cleanReturned !== cleanActive) {
      console.warn("[Electron Main] Rejected callback: state mismatch on empty callback.");
      sendDesktopEvent(win.webContents, "auth:deep-link", {
        url,
        token: undefined,
        cancelled: true,
        error: "Invalid authentication state.",
      });
      return;
    }
  }
}

// PRIMARY INSTANCE: Listen for second instance launches from deep links
app.on("second-instance", (_event, commandLine) => {
  console.log("[Electron Main] Second instance triggered with args:", commandLine);
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  const rawArg = commandLine.find((arg) =>
    arg.includes(`${PROTOCOL_NAME}://`)
  );
  if (rawArg) {
    const match = rawArg.match(/const-harness:\/\/[^\s"']+/);
    const deepLinkUrl = match ? match[0] : rawArg;
    sendDeepLinkToRenderer(deepLinkUrl);
  }
});

app.on("open-url", (event, url) => {
  event.preventDefault();
  sendDeepLinkToRenderer(url);
});

function createWindow() {
  const isDark = nativeTheme.shouldUseDarkColors;
  const branding = loadWindowBranding();

  win = new BrowserWindow({
    title: "Const Harness",
    icon: branding.windowIcon || branding.shellIconPath,
    width: 1280,
    height: 800,
    minWidth: 480,
    minHeight: 400,
    frame: false,
    backgroundColor: isDark ? "#0c0c0c" : "#ffffff",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  applyWindowBranding(win, branding);
  // Publish the taskbar button only after its branding has been configured.
  win.show();

  browserController.setParentWindow(win);
  win.on("closed", () => {
    void remoteDaemon.stop(false);
    browserController.setParentWindow(null);
    win = null;
  });

  // Intercept and prevent in-app navigation that would replace the Harness UI with full-screen websites.
  // Instead, route external web links to the sidepanel browser tab.
  win.webContents.on("will-navigate", (event, navigationUrl) => {
    if (
      process.env.VITE_DEV_SERVER_URL &&
      navigationUrl.startsWith(process.env.VITE_DEV_SERVER_URL)
    ) {
      return;
    }
    if (navigationUrl.startsWith("file://")) {
      return;
    }

    event.preventDefault();
    if (navigationUrl.startsWith("http://") || navigationUrl.startsWith("https://")) {
      win && sendDesktopEvent(win.webContents, "browser:open-tab-request", { url: navigationUrl, newTab: true });
    }
  });

  // Intercept target="_blank" and window.open to open in the sidepanel browser tab instead of a full new window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      win && sendDesktopEvent(win.webContents, "browser:open-tab-request", { url, newTab: true });
    }
    return { action: "deny" };
  });

  win.on("maximize", () => {
    win && sendDesktopEvent(win.webContents, "window:maximized-change", true);
  });
  win.on("unmaximize", () => {
    win && sendDesktopEvent(win.webContents, "window:maximized-change", false);
  });

  nativeTheme.on("updated", () => {
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#0c0c0c" : "#ffffff");
      sendDesktopEvent(win.webContents, "theme:system-changed", nativeTheme.shouldUseDarkColors ? "dark" : "light");
    }
  });

  // Enable F12/Ctrl+Shift+I for DevTools, F5/Ctrl+R for reload
  win.webContents.on("before-input-event", (event, input) => {
    if (
      (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i")) &&
      input.type === "keyDown"
    ) {
      win?.webContents.toggleDevTools();
      event.preventDefault();
    }
    if (
      (input.key === "F5" || (input.control && input.key.toLowerCase() === "r")) &&
      input.type === "keyDown"
    ) {
      win?.webContents.reload();
      event.preventDefault();
    }
  });

  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`[Electron Main] Failed to load URL: ${validatedURL} (${errorCode}: ${errorDescription})`);
    if (process.env.VITE_DEV_SERVER_URL && validatedURL.includes(process.env.VITE_DEV_SERVER_URL)) {
      console.log("[Electron Main] Retrying dev server load in 1000ms...");
      setTimeout(() => {
        if (win && !win.isDestroyed()) {
          win.loadURL(process.env.VITE_DEV_SERVER_URL!);
        }
      }, 1000);
    }
  });

  const monitoredWindow = win;
  const health = monitorMainRenderer(monitoredWindow, {
    logFile: path.join(harnessHomeDir, "logs", "renderer-health.jsonl"),
    metrics: () => app.getAppMetrics().filter(metric => metric.pid === monitoredWindow.webContents.getOSProcessId() || metric.pid === process.pid)
      .map(metric => ({ pid: metric.pid, type: metric.type, memory: metric.memory, cpu: metric.cpu.percentCPUUsage })),
    recover: async (_reason, signal) => {
      const text = rendererHealthStrings(loadUserConfig().language || "en");
      const result = await dialog.showMessageBox(monitoredWindow, {
        type: "warning", title: "Const Harness", message: text.title, detail: text.detail,
        buttons: [text.reload, text.wait], defaultId: 1, cancelId: 1, noLink: true, signal,
      });
      if (!signal.aborted && result.response === 0 && !monitoredWindow.isDestroyed()) monitoredWindow.reload();
    },
  });
  const healthChannel = "renderer:health";
  ipcMain.removeHandler(healthChannel);
  ipcMain.handle(healthChannel, (event, sample: unknown) => {
    if (event.sender !== monitoredWindow.webContents || event.senderFrame !== monitoredWindow.webContents.mainFrame) return;
    const current = health.heartbeat(sample);
    if (current) rendererBatchIntervalMs = Math.max(1000 / 30, Math.min(200, current.longestTaskMs / 2));
  });
  monitoredWindow.once("closed", () => ipcMain.removeHandler(healthChannel));

  win.webContents.on("did-finish-load", () => {
    if (pendingDeepLink) {
      sendDeepLinkToRenderer(pendingDeepLink);
      pendingDeepLink = null;
    }
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}

app.on("web-contents-created", (_event, contents) => {
  // Embedded browsing runs in the isolated agent-browser daemon; block <webview> attachment in renderer.
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
});

app.whenReady().then(() => {

  // Register const-file:// protocol handler for rendering local media & brain attachments safely
  protocol.handle("const-file", (request) => {
    try {
      let rawPath = decodeURIComponent(request.url.replace(/^const-file:\/\//i, ""));
      // Support explicit host form: const-file://local/C:/... or const-file://local/Users/...
      if (/^local\//i.test(rawPath)) {
        rawPath = rawPath.slice("local".length);
      }
      if (process.platform === "win32") {
        // Strip leading slash before Windows drive letter: /C:/... -> C:/...
        if (/^\/[a-zA-Z]:/.test(rawPath)) {
          rawPath = rawPath.slice(1);
        } else if (/^\/?[a-zA-Z]\//.test(rawPath)) {
          // Chromium strips ':' from standard-scheme URLs like const-file://C:/Users/... -> const-file://c/Users/...
          const cleaned = rawPath.replace(/^\//, "");
          rawPath = `${cleaned[0]!.toUpperCase()}:${cleaned.slice(1)}`;
        }
      }
      if (fs.existsSync(rawPath)) {
        return net.fetch(pathToFileURL(rawPath).toString());
      }
      return new Response("File not found", { status: 404 });
    } catch (err: any) {
      return new Response(err?.message || "Failed to load file", { status: 500 });
    }
  });

  // Window control handlers
  ipcMain.on("window:minimize", () => {
    win?.minimize();
  });
  ipcMain.on("window:maximize", () => {
    if (!win) return;
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  });
  ipcMain.on("window:close", () => {
    win?.close();
  });
  handleDesktopIpc("system:runtime", () => ({ platform: process.platform, defaultDirectory: loadUserConfig().defaultProjectLocation || app.getPath("home"), versions: { node: process.versions.node, chrome: process.versions.chrome, electron: process.versions.electron } }));
  handleDesktopIpc("workspace:select-directory", (_event, directory: string) => {
    if (typeof directory !== "string" || directory.length > 4096 || !fs.statSync(directory).isDirectory()) throw new Error("invalid");
    return path.resolve(directory);
  });
  handleDesktopIpc("window:is-maximized", () => {
    return win?.isMaximized() ?? false;
  });
  handleDesktopIpc("window:set-zoom-factor", (_event, factor: number) => {
    if (win && !win.isDestroyed() && typeof factor === "number" && factor > 0) {
      win.webContents.setZoomFactor(factor);
    }
  });
  handleDesktopIpc("window:get-zoom-factor", () => {
    if (win && !win.isDestroyed()) {
      return win.webContents.getZoomFactor();
    }
    return 1.0;
  });
  handleDesktopIpc("window:set-theme-mode", (_event, mode: "system" | "light" | "dark") => {
    try {
      if (mode === "system") {
        nativeTheme.themeSource = "system";
      } else if (mode === "dark") {
        nativeTheme.themeSource = "dark";
      } else if (mode === "light") {
        nativeTheme.themeSource = "light";
      }

      if (win && !win.isDestroyed()) {
        const dark = nativeTheme.shouldUseDarkColors;
        win.setBackgroundColor(dark ? "#0c0c0c" : "#ffffff");
      }
      return { isDark: nativeTheme.shouldUseDarkColors, themeSource: nativeTheme.themeSource };
    } catch (err) {
      console.error("[Electron Main] Failed to setThemeMode:", err);
      return { error: String(err) };
    }
  });

  // Dialog handler
  handleDesktopIpc("dialog:open-directory", async () => {
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, {
      title: "Select Project Folder",
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  });

  // Open external URL handler
  handleDesktopIpc("auth:open-external", async (_event, url: string) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  // Dedicated Loopback Auth Login Handlers
  handleDesktopIpc("auth:start-login", async (_event, options?: { accountsUrl?: string; action?: string }) => {
    try {
      const serverRes = await startLoopbackAuthServer((token, _refreshToken) => {
        sendDeepLinkToRenderer(`const-harness://callback?token=${encodeURIComponent(token)}&state=${encodeURIComponent(serverRes.state)}`);
      });

      // Bind active session state for strict cancellation and anti-replay
      activeLoginSessionState = serverRes.state;

      const accountsBase = (options?.accountsUrl || process.env.VITE_ACCOUNTS_URL || "https://accounts.const.web.id").replace(/\/+$/, "");
      const actionParam = options?.action ? `&action=${encodeURIComponent(options.action)}` : "&prompt=select_account";
      const continueTarget = "const-harness://callback";
      const targetUrl = `${accountsBase}/?continue=${encodeURIComponent(continueTarget)}${actionParam}&app=harness&port=${serverRes.port}&state=${encodeURIComponent(serverRes.state)}`;

      console.log("[Electron Main] Starting auth, opening external browser:", targetUrl);
      await shell.openExternal(targetUrl);

      return {
        success: true,
        port: serverRes.port,
        state: serverRes.state,
        callbackUrl: serverRes.callbackUrl,
        authUrl: targetUrl,
      };
    } catch (err: any) {
      activeLoginSessionState = null;
      console.error("[Electron Main] Failed to start loopback auth server:", err);
      return {
        success: false,
        error: err.message || "Failed to initialize authentication server",
      };
    }
  });

  handleDesktopIpc("auth:cancel-login", async () => {
    activeLoginSessionState = null;
    stopLoopbackAuthServer();
    console.log("[Electron Main] Authentication session cancelled by user");
    return { success: true };
  });

function parseNumericTokenSpec(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  if (typeof raw !== "string") return undefined;
  const clean = raw.trim().toUpperCase().replace(/,/g, "");
  if (!clean) return undefined;
  const m = clean.match(/^(\d+(?:\.\d+)?)\s*([KM])?$/);
  if (!m) return undefined;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  if (m[2] === "M") return Math.round(num * 1_000_000);
  if (m[2] === "K") return Math.round(num * 1_000);
  return Math.round(num);
}

interface ResolvedLlmRoute {
  wireModel: string;
  displayModelId: string;
  baseUrl: string;
  apiKey: string;
  protocol: ProviderDialect;
  authType: "router" | "oauth" | "api_key";
  providerId: string;
  subscriptionProviderId?: SubscriptionProviderId;
  providerHeaders?: Record<string, string>;
  accountId?: string;
  projectId?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  inputTypes?: string[];
}

async function resolveLlmExecutionRoute(
  config: UserConfig,
  opts: { model?: string; providerId?: string; authToken?: string },
): Promise<ResolvedLlmRoute> {
  if (opts.authToken && isValidAuthToken(opts.authToken)) {
    lastAuthToken = opts.authToken;
  }

  const rawRequested = (opts.model || config.activeModel || DEFAULT_ROUTER_MODEL_ID).trim();

  // 1. Explicit Subscription OAuth prefix: `sub:<subscriptionProviderId>/<modelId>`
  const subMatch = /^sub:([^/]+)\/(.+)$/.exec(rawRequested);
  const directSubId = (subMatch?.[1] || opts.providerId || "") as SubscriptionProviderId;
  if (
    subMatch ||
    (directSubId && directSubId in SUBSCRIPTION_PROVIDERS && (opts.providerId === directSubId || config.activeProvider === directSubId))
  ) {
    const subId = (subMatch ? subMatch[1] : directSubId) as SubscriptionProviderId;
    const wireModel = subMatch ? subMatch[2]! : rawRequested;
    const meta = SUBSCRIPTION_PROVIDERS[subId];
    const cred = await oauthSubscriptionManager.getValidCredential(subId);
    if (!cred) {
      throw new Error(
        `${meta.name} subscription is not signed in. Open Settings → Models and sign in with ${meta.shortName} first.`,
      );
    }
    const preset = oauthSubscriptionManager.getCachedModels(subId).find((m) => m.id === wireModel);
    const isGoogleGemini = subId === "google-gemini-cli";
    const isLegacyGoogleCli = isGoogleGemini && (cred.authMode === "cloudcode-pa" || Boolean(cred.projectId));
    const isGoogleAiStudioKey = isGoogleGemini && !isLegacyGoogleCli;
    return {
      wireModel,
      displayModelId: `sub:${subId}/${wireModel}`,
      baseUrl: isLegacyGoogleCli
        ? "https://cloudcode-pa.googleapis.com"
        : isGoogleAiStudioKey
          ? cred.apiBaseUrl || "https://generativelanguage.googleapis.com/v1beta"
          : cred.apiBaseUrl || meta.baseUrl,
      apiKey: cred.accessToken,
      protocol: isLegacyGoogleCli ? "google-gemini-cli" : isGoogleAiStudioKey ? "google-gemini" : meta.protocol,
      authType: isGoogleAiStudioKey ? "api_key" : "oauth",
      providerId: subId,
      subscriptionProviderId: subId,
      providerHeaders: subId === "kimi-code" ? getKimiCommonHeaders(harnessHomeDir) : undefined,
      accountId: cred.accountId,
      projectId: cred.projectId,
      contextWindow: parseNumericTokenSpec(preset?.contextWindow),
      maxOutputTokens: parseNumericTokenSpec(preset?.maxOutput),
      inputTypes: preset?.inputTypes,
    };
  }

  // 2. Configured BYOK / Custom API Key providers from Settings → Models (`config.llmProviders`)
  const byokProviders = (config.llmProviders || []).filter(
    (p) => p && p.id && p.id !== "const-router" && p.id !== "const",
  );
  // Support `byok:<providerId>/<modelId>` unambiguous prefix OR direct model ID match
  const byokPrefix = /^byok:([^/]+)\/(.+)$/.exec(rawRequested);
  for (const prov of byokProviders) {
    if (byokPrefix && byokPrefix[1] !== prov.id) continue;
    if (!byokPrefix && opts.providerId && opts.providerId !== prov.id && opts.providerId !== "const") continue;
    const targetModelId = byokPrefix ? byokPrefix[2]! : rawRequested;
    const matched = (prov.models || []).find(
      (m) => m.id === targetModelId || m.name === targetModelId,
    );
    if (matched || (byokPrefix && byokPrefix[1] === prov.id)) {
      const protocol = resolveProviderDialect(prov.protocol, prov.baseUrl, "api_key");
      const fallbackKey =
        byokSecretStore.getKey(`llm:${prov.id}`) ||
        byokSecretStore.getKey(`provider:${prov.id}`) ||
        prov.apiKey?.trim() ||
        config.providers[prov.id]?.apiKey?.trim() ||
        "";
      return {
        wireModel: matched?.id || targetModelId,
        displayModelId: rawRequested,
        baseUrl: (prov.baseUrl || config.providers[prov.id]?.baseUrl || "").replace(/\/+$/, ""),
        apiKey: fallbackKey,
        protocol,
        authType: "api_key",
        providerId: prov.id,
        contextWindow: parseNumericTokenSpec(matched?.contextWindow),
        maxOutputTokens: parseNumericTokenSpec(matched?.maxOutputTokens ?? matched?.maxOutput),
        inputTypes: matched?.inputTypes,
      };
    }
  }

  // 3. Fallback: Native Const Router + legacy `config.customModels` / `config.providers`
  const allModels = [...DEFAULT_MODELS, ...(config.customModels || [])];
  const resolvedId = resolveModelId(rawRequested, allModels);
  const modelDef = allModels.find((m) => m.id === resolvedId || m.displayName === resolvedId);
  const providerKey = modelDef?.provider || (opts.providerId && opts.providerId !== "const-router" ? opts.providerId : config.activeProvider) || "const";
  const providerCfg = config.providers[providerKey] || config.providers["const"] || config.providers["const-engine"];
  const isConstRouter = providerKey === "const" || providerKey === "const-engine" || providerKey === "const-router";

  const baseUrl = (modelDef?.baseUrl || providerCfg?.baseUrl || "https://router.const.web.id/v1").replace(/\/+$/, "");
  let apiKey =
    byokSecretStore.getKey(`provider:${providerKey}`) ||
    (isConstRouter ? byokSecretStore.getKey("llm:const-router") || byokSecretStore.getKey("provider:const") : "") ||
    providerCfg?.apiKey ||
    "";
  if (!apiKey && isConstRouter) {
    apiKey =
      opts.authToken ||
      lastAuthToken ||
      process.env.CONST_ROUTER_API_KEY ||
      process.env.CONST_ENGINE_API_KEY ||
      "const-local-dev-key";
  }
  const protocol = resolveProviderDialect(providerCfg?.protocol, baseUrl, isConstRouter ? "router" : "api_key");
  return {
    wireModel: resolvedId,
    displayModelId: resolvedId,
    baseUrl,
    apiKey,
    protocol,
    authType: isConstRouter ? "router" : "api_key",
    providerId: isConstRouter ? "const" : providerKey,
    contextWindow: modelDef?.contextWindow,
    maxOutputTokens: (modelDef as any)?.maxOutputTokens,
    inputTypes: modelDef?.inputTypes,
  };
}

  // ---------------------------------------------------------------------------
  // Config & Model Management IPC Handlers
  // ---------------------------------------------------------------------------
  // ---------------------------------------------------------------------------
  // OAuth Subscription Providers IPC Handlers (Phase 4)
  // ---------------------------------------------------------------------------
  handleDesktopIpc("oauth:list-providers", async () => {
    return oauthSubscriptionManager.listProviders();
  });

  handleDesktopIpc("oauth:start-login", async (_event, provider: SubscriptionProviderId) => {
    try {
      const status = await oauthSubscriptionManager.startLogin(provider, (progress) => {
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w.isDestroyed()) {
            sendDesktopEvent(w.webContents, "oauth:login-progress", progress);
          }
        }
      });
      return { success: true, status };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  handleDesktopIpc("oauth:cancel-login", async (_event, provider: SubscriptionProviderId) => {
    oauthSubscriptionManager.cancelLogin(provider);
    return { success: true };
  });

  handleDesktopIpc("oauth:submit-code", async (_event, provider: SubscriptionProviderId, codeOrUrl: string) => {
    const accepted = oauthSubscriptionManager.submitManualCode(provider, codeOrUrl);
    return { success: accepted };
  });

  handleDesktopIpc("oauth:disconnect", async (_event, provider: SubscriptionProviderId) => {
    oauthSubscriptionManager.disconnect(provider);
    return { success: true };
  });

  handleDesktopIpc("oauth:fetch-models", async (_event, provider?: SubscriptionProviderId) => {
    try {
      if (provider) {
        const models = await oauthSubscriptionManager.fetchModels(provider);
        return { success: true, models };
      }
      const results: Record<string, any[]> = {};
      for (const p of oauthSubscriptionManager.listProviders()) {
        if (!p.status.connected) continue;
        results[p.id] = await oauthSubscriptionManager.getModels(p.id);
      }
      return { success: true, providers: results };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  handleDesktopIpc("oauth:get-rate-limits", async (_event, provider?: string, forceRefresh = false) => {
    try {
      if (provider === "const-router" || provider === "const") {
        return { success: true, quota: constRouterQuotaSnapshot };
      }
      if (provider) {
        const quota = await oauthSubscriptionManager.getRateLimits(provider as SubscriptionProviderId, Boolean(forceRefresh));
        hubStatusBridge?.recordQuota(quota);
        return { success: true, quota };
      }
      const quotas: Record<string, ProviderQuotaSnapshot | null> = {
        "const-router": constRouterQuotaSnapshot,
      };
      for (const p of oauthSubscriptionManager.listProviders()) {
        if (!p.status.connected) continue;
        const quota = await oauthSubscriptionManager.getRateLimits(p.id, Boolean(forceRefresh));
        quotas[p.id] = quota;
        hubStatusBridge?.recordQuota(quota);
      }
      return { success: true, quotas };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  const resolveEndpointSecret = (providerId?: string, category?: string, rawApiKey?: string): string => {
    if (rawApiKey && rawApiKey.trim()) return rawApiKey.trim();
    const pid = (providerId || "").trim();
    const cat = (category || "llm").trim();
    const fromStore =
      (pid ? byokSecretStore.getKey(`${cat}:${pid}`) : "") ||
      (pid ? byokSecretStore.getKey(`llm:${pid}`) : "") ||
      (pid ? byokSecretStore.getKey(`stt:${pid}`) : "") ||
      (pid ? byokSecretStore.getKey(`provider:${pid}`) : "");
    if (fromStore) return fromStore;
    if (pid === "const-router" || pid === "const" || !pid) {
      return (
        lastAuthToken ||
        process.env.CONST_ROUTER_API_KEY ||
        process.env.CONST_ENGINE_API_KEY ||
        ""
      );
    }
    return "";
  };

  handleDesktopIpc(
    "models:test-connection",
    async (
      _event,
      payload: { baseUrl: string; apiKey?: string; protocol?: string; providerId?: string; category?: string },
    ) => {
      const cleanUrl = (payload.baseUrl || "").trim().replace(/\/+$/, "");
      if (!cleanUrl) return { success: false, error: "Base URL is required." };
      const resolvedKey = resolveEndpointSecret(payload.providerId, payload.category, payload.apiKey);
      const startTime = performance.now();
      try {
        const probeUrl = cleanUrl.endsWith("/models") ? cleanUrl : `${cleanUrl}/models`;
        const headers: Record<string, string> = {};
        if (resolvedKey) {
          if (payload.protocol === "anthropic-messages" || cleanUrl.includes("api.anthropic.com")) {
            headers["x-api-key"] = resolvedKey;
            headers["anthropic-version"] = "2023-06-01";
          } else if (payload.protocol === "google-gemini" || cleanUrl.includes("generativelanguage.googleapis.com")) {
            headers["x-goog-api-key"] = resolvedKey;
          } else {
            headers["Authorization"] = resolvedKey.startsWith("Bearer ") ? resolvedKey : `Bearer ${resolvedKey}`;
          }
        }
        const res = await fetch(probeUrl, { method: "GET", headers, signal: AbortSignal.timeout(7000) });
        const latencyMs = Math.round(performance.now() - startTime);
        if (res.ok || res.status === 401 || res.status === 403 || res.status === 404) {
          return { success: true, latencyMs };
        }
        return { success: false, error: `Server responded with HTTP ${res.status}` };
      } catch (err: any) {
        return { success: false, error: err?.message || "Connection failed." };
      }
    },
  );

  handleDesktopIpc(
    "models:fetch-remote",
    async (
      _event,
      payload: { baseUrl: string; apiKey?: string; protocol?: string; providerId?: string; category?: string },
    ) => {
      const cleanUrl = (payload.baseUrl || "").trim().replace(/\/+$/, "");
      if (!cleanUrl) return { success: false, error: "Base URL is required." };
      const resolvedKey = resolveEndpointSecret(payload.providerId, payload.category, payload.apiKey);
      const isAnthropic = payload.protocol === "anthropic-messages" || cleanUrl.includes("api.anthropic.com");
      const isGoogle = payload.protocol === "google-gemini" || cleanUrl.includes("generativelanguage.googleapis.com");
      const modelsUrl = cleanUrl.endsWith("/models") ? cleanUrl : `${cleanUrl}/models`;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (resolvedKey) {
        if (isAnthropic) {
          headers["x-api-key"] = resolvedKey;
          headers["anthropic-version"] = "2023-06-01";
        } else if (isGoogle) {
          headers["x-goog-api-key"] = resolvedKey;
        } else {
          headers["Authorization"] = resolvedKey.startsWith("Bearer ") ? resolvedKey : `Bearer ${resolvedKey}`;
        }
      }
      try {
        const res = await fetch(modelsUrl, { method: "GET", headers, signal: AbortSignal.timeout(12000) });
        if (!res.ok) {
          return { success: false, error: `HTTP ${res.status}: Failed to fetch models.` };
        }
        const data: any = await res.json();
        const rawList: any[] = Array.isArray(data)
          ? data
          : Array.isArray(data?.data)
            ? data.data
            : Array.isArray(data?.models)
              ? data.models
              : [];
        const isConstRouterUrl = /^https:\/\/router\.const\.web\.id(?:\/|$)/i.test(cleanUrl);
        const models = rawList
          .filter((m) => m && (m.id || m.name))
          .filter((m) => {
            const id = String(m.id || m.name);
            if (isConstRouterUrl && id.endsWith(":free")) return false;
            if (payload.category === "stt") {
              return m.category === "stt" || /whisper|transcribe|stt/i.test(id);
            }
            return true;
          })
          .map((m) => {
            const rawId = String(m.id || m.name).replace(/^models\//, "");
            return {
              id: rawId,
              name: modelDisplayName(rawId, String(m.displayName || m.display_name || m.name || rawId)),
            };
          })
          .slice(0, 80);
        return { success: true, models };
      } catch (err: any) {
        return { success: false, error: err?.message || "Failed to fetch remote models." };
      }
    },
  );

  handleDesktopIpc(
    "stt:transcribe",
    async (
      _event,
      payload: {
        audioBase64?: string;
        filePath?: string;
        mimeType?: string;
        filename?: string;
        language?: string;
        prompt?: string;
        providerId?: string;
        model?: string;
        authToken?: string;
      },
    ) => {
      if (payload.authToken && isValidAuthToken(payload.authToken)) {
        lastAuthToken = payload.authToken;
      }
      const config = loadUserConfig();
      const activeProvId = payload.providerId || config.activeSttProvider || "const-router";
      const sttProv =
        (config.sttProviders || []).find((p) => p && p.id === activeProvId) ||
        (config.sttProviders || []).find((p) => p && (p.id === "const-router" || p.id === "const"));
      const baseUrl = (sttProv?.baseUrl || process.env.CONST_ROUTER_BASE_URL || "https://router.const.web.id/v1")
        .trim()
        .replace(/\/+$/, "");
      const modelId = payload.model || config.activeSttModel || sttProv?.models?.[0]?.id || "whisper-large-v3-turbo";
      const language = (payload.language || config.activeSttLanguage || sttProv?.language || "").trim();

      let audioBuffer: Buffer | null = null;
      let resolvedName = payload.filename || "voice.wav";
      if (payload.audioBase64) {
        const cleaned = payload.audioBase64.replace(/^data:[^;]+;base64,/, "");
        audioBuffer = Buffer.from(cleaned, "base64");
      } else if (payload.filePath && fs.existsSync(payload.filePath)) {
        audioBuffer = fs.readFileSync(payload.filePath);
        resolvedName = path.basename(payload.filePath);
      }
      if (!audioBuffer || audioBuffer.length === 0) {
        return { success: false, error: "Empty audio payload." };
      }

      const ext = path.extname(resolvedName).toLowerCase();
      const inferredMime =
        ext === ".mp3"
          ? "audio/mpeg"
          : ext === ".m4a"
            ? "audio/mp4"
            : ext === ".ogg"
              ? "audio/ogg"
              : ext === ".webm"
                ? "audio/webm"
                : ext === ".flac"
                  ? "audio/flac"
                  : "audio/wav";
      const rawMime = (payload.mimeType || "").split(";")[0]!.trim();
      const mimeType = rawMime.startsWith("audio/") || rawMime.startsWith("video/") ? rawMime : inferredMime;

      const isConstStt = activeProvId === "const-router" || activeProvId === "const" || /router\.const\.web\.id/i.test(baseUrl);
      let apiKey =
        byokSecretStore.getKey(`stt:${activeProvId}`) ||
        (isConstStt ? byokSecretStore.getKey("llm:const-router") || byokSecretStore.getKey("provider:const") : "") ||
        sttProv?.apiKey?.trim() ||
        "";
      if (!apiKey && isConstStt) {
        apiKey =
          payload.authToken ||
          lastAuthToken ||
          process.env.CONST_ROUTER_API_KEY ||
          process.env.CONST_ENGINE_API_KEY ||
          "";
      }

      const endpoint = baseUrl.endsWith("/audio/transcriptions")
        ? baseUrl
        : baseUrl.endsWith("/v1")
          ? `${baseUrl}/audio/transcriptions`
          : `${baseUrl}/v1/audio/transcriptions`;

      const form = new FormData();
      form.append("file", new File([new Uint8Array(audioBuffer)], resolvedName, { type: mimeType }));
      form.append("model", modelId);
      form.append("response_format", "json");
      if (language && language !== "auto") {
        form.append("language", language);
      }
      if (payload.prompt && payload.prompt.trim()) {
        form.append("prompt", payload.prompt.trim());
      }

      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: apiKey ? { Authorization: apiKey.startsWith("Bearer ") ? apiKey : `Bearer ${apiKey}` } : {},
          body: form,
          signal: AbortSignal.timeout(45_000),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          return { success: false, error: errText.slice(0, 200) || `STT request failed (${res.status})` };
        }
        const json: any = await res.json().catch(async () => ({ text: await res.text() }));
        const text = typeof json?.text === "string" ? json.text.trim() : "";
        return { success: true, text, model: modelId, providerId: activeProvId };
      } catch (err: any) {
        return { success: false, error: err?.message || "Transcription failed." };
      }
    },
  );

  // ---------------------------------------------------------------------------
  // Manual Conversation Compaction IPC (`/compact` — OMP-aligned algorithm)
  // ---------------------------------------------------------------------------
  handleDesktopIpc(
    "agent:compact-conversation",
    async (
      _event,
      payload: {
        conversationId: string;
        messages: AgentMessage[];
        model?: string;
        providerId?: string;
        authToken?: string;
        focus?: string;
        previousSummary?: string;
        keepRecentTokens?: number;
      },
    ) => {
      try {
        const config = loadUserConfig();
        const msgs = Array.isArray(payload.messages) ? payload.messages : [];
        if (msgs.length < 2) {
          return { success: false, error: "Not enough messages in this conversation to compact." };
        }
        const estimateMsgTokens = (m: AgentMessage): number => {
          const contentLen = typeof m.content === "string" ? m.content.length : JSON.stringify(m.content ?? "").length;
          const tcLen = Array.isArray(m.tool_calls) ? JSON.stringify(m.tool_calls).length : 0;
          return Math.max(1, Math.ceil((contentLen + tcLen) / 4));
        };
        const beforeTokens = msgs.reduce((sum, m) => sum + estimateMsgTokens(m), 0);

        // 1. OMP-style cut-point selection: keep recent tail up to keepRecentTokens (when history is long enough)
        const keepRecentTokens = typeof payload.keepRecentTokens === "number" && payload.keepRecentTokens >= 0
          ? payload.keepRecentTokens
          : 6000;
        let cutIndex = msgs.length;
        if (keepRecentTokens > 0 && msgs.length >= 6) {
          let accTokens = 0;
          for (let i = msgs.length - 1; i >= 2; i--) {
            accTokens += estimateMsgTokens(msgs[i]!);
            if (msgs[i]?.role === "user" && accTokens >= Math.min(keepRecentTokens, Math.floor(beforeTokens * 0.35))) {
              cutIndex = i;
              break;
            }
          }
          if (cutIndex === msgs.length && msgs.length >= 6) {
            // Keep at least the last user+assistant exchange if under token budget
            for (let i = msgs.length - 2; i >= 2; i--) {
              if (msgs[i]?.role === "user") {
                cutIndex = i;
                break;
              }
            }
          }
        }
        const toSummarize = msgs.slice(0, cutIndex);
        const keptMessages = msgs.slice(cutIndex);
        const keptTokens = keptMessages.reduce((sum, m) => sum + estimateMsgTokens(m), 0);

        // 2. Deterministic file-activity extraction from tool calls (OMP extractFileOpsFromMessage)
        const readSet = new Set<string>();
        const modifiedSet = new Set<string>();
        const recordFileOp = (toolName: string, rawArgs: any) => {
          let argsObj = rawArgs;
          if (typeof rawArgs === "string") {
            try { argsObj = JSON.parse(rawArgs); } catch { argsObj = {}; }
          }
          if (!argsObj || typeof argsObj !== "object") return;
          const p =
            (typeof argsObj.path === "string" && argsObj.path) ||
            (typeof argsObj.filePath === "string" && argsObj.filePath) ||
            (typeof argsObj.file_path === "string" && argsObj.file_path) ||
            (typeof argsObj.TargetFile === "string" && argsObj.TargetFile) ||
            "";
          const clean = p.trim();
          if (!clean || /^[a-z]+:\/\//i.test(clean)) return;
          const norm = toolName.toLowerCase().replace(/[-_]/g, "");
          if (norm === "read" || norm === "readfile") readSet.add(clean);
          else if (norm === "write" || norm === "writefile" || norm === "edit" || norm === "editfile" || norm === "replaceinfile" || norm === "astedit") {
            modifiedSet.add(clean);
          }
        };

        const escapeBoundary = (s: string) =>
          s.replace(/<\s*\/?\s*(?:conversation|previous-summary)\s*>/gi, (tag) => `&lt;${tag.slice(1)}`);

        const transcriptLines: string[] = [];
        for (const m of toSummarize.slice(-80)) {
          if (Array.isArray(m.tool_calls)) {
            for (const tc of m.tool_calls) {
              recordFileOp(tc.function?.name || "", tc.function?.arguments);
            }
          }
          const text =
            typeof m.content === "string"
              ? m.content
              : Array.isArray(m.content)
                ? m.content.filter((p: any) => p?.type === "text").map((p: any) => p.text).join("\n")
                : "";
          const toolCallDesc = Array.isArray(m.tool_calls) && m.tool_calls.length > 0
            ? m.tool_calls.map((tc) => `${tc.function?.name}(${String(tc.function?.arguments || "").slice(0, 160)})`).join(", ")
            : "";
          if (!text.trim() && !toolCallDesc) continue;
          const limit = m.role === "tool" ? 2000 : 3000;
          const clipped = text.length > limit
            ? `${text.slice(0, limit)}\n[... ${text.length - limit} chars truncated]`
            : text;
          const label = m.role === "tool" ? `[Tool Result${m.name ? `: ${m.name}` : ""}]` : `[${m.role.toUpperCase()}]`;
          transcriptLines.push(
            `${label}: ${clipped}${toolCallDesc ? `\n[Tool Calls]: ${toolCallDesc}` : ""}`,
          );
        }
        const transcript = escapeBoundary(transcriptLines.join("\n\n").slice(0, 72_000));
        const previousSummary = payload.previousSummary?.trim() ? escapeBoundary(payload.previousSummary.trim()) : "";
        const focusLine = payload.focus?.trim() ? `\nAdditional focus requested by user: ${payload.focus.trim()}` : "";

        const userPrompt = previousSummary
          ? `<conversation>\n${transcript}\n</conversation>\n\n<previous-summary>\n${previousSummary}\n</previous-summary>\n\n${COMPACTION_UPDATE_SUMMARY_PROMPT}${focusLine}`
          : `<conversation>\n${transcript}\n</conversation>\n\n${COMPACTION_SUMMARY_PROMPT}${focusLine}`;

        let summary = "";
        try {
          const route = await resolveLlmExecutionRoute(config, {
            model: payload.model,
            providerId: payload.providerId,
            authToken: payload.authToken,
          });
          const dialectReq = buildDialectRequest({
            dialect: route.protocol,
            baseUrl: route.baseUrl,
            apiKey: route.apiKey,
            model: route.wireModel,
            systemPrompt: COMPACTION_SYSTEM_PROMPT,
            messages: [{ role: "user", content: userPrompt }],
            tools: [],
            maxTokens: 2500,
            providerHeaders: route.providerHeaders,
            providerAccountId: route.accountId,
            providerProjectId: route.projectId,
            providerAuthType: route.authType,
          });
          const res = await fetch(dialectReq.url, {
            method: "POST",
            headers: dialectReq.headers,
            body: JSON.stringify(dialectReq.bodyObj),
            signal: AbortSignal.timeout(45_000),
          });
          if (res.ok && res.body) {
            await consumeDialectStream(
              route.protocol,
              res.body,
              (chunk) => {
                const delta = chunk?.choices?.[0]?.delta?.content;
                if (typeof delta === "string") summary += delta;
              },
              AbortSignal.timeout(45_000),
            );
          }
        } catch (err) {
          console.warn("[Compact] LLM compaction fell back to deterministic compaction:", err);
        }

        if (!summary.trim()) {
          const compacted = compactHistoryForContext(toSummarize, 0, true);
          summary =
            "## Goal\nContinue the active engineering session.\n\n## Progress\n" +
            compacted
              .slice(-10)
              .map((m) => `- **${m.role}**: ${String(typeof m.content === "string" ? m.content : "").slice(0, 400)}`)
              .join("\n");
        }

        // Append deterministic OMP-style file activity summary (Read / Write / RW)
        const allFiles = Array.from(new Set([...readSet, ...modifiedSet])).sort();
        const readFiles = Array.from(readSet).filter((f) => !modifiedSet.has(f)).sort();
        const modifiedFiles = Array.from(modifiedSet).sort();
        let finalSummary = summary.trim().replace(/<(?:read-files|modified-files|files)>[\s\S]*?<\/(?:read-files|modified-files|files)>/gi, "").trim();
        if (allFiles.length > 0) {
          const fileLines = allFiles.slice(0, 60).map((f) => {
            const r = readSet.has(f);
            const w = modifiedSet.has(f);
            const tag = r && w ? "(RW)" : w ? "(Write)" : "(Read)";
            return `- \`${f}\` ${tag}`;
          });
          finalSummary += `\n\n## Tracked Files\n${fileLines.join("\n")}`;
        }

        const afterTokens = Math.max(1, Math.round(finalSummary.length / 4) + keptTokens);
        return {
          success: true,
          summary: finalSummary,
          beforeTokens,
          afterTokens,
          keptCount: keptMessages.length,
          readFiles,
          modifiedFiles,
        };
      } catch (err: any) {
        return { success: false, error: err?.message || String(err) };
      }
    },
  );

  handleDesktopIpc("computer:get-capabilities", async () => {
    try {
      return await computerController.getCapabilities();
    } catch (err: any) {
      return { error: err.message || String(err) };
    }
  });

  handleDesktopIpc("computer:list-apps", async () => {
    try {
      const apps = await computerController.listApps();
      return Array.isArray(apps) ? apps : [];
    } catch (err: any) {
      console.warn("[Computer] Failed to list apps:", err);
      return [];
    }
  });

  handleDesktopIpc("config:get", async () => {
    return loadUserConfig();
  });

  handleDesktopIpc("config:save", async (_event, newConfig: Partial<UserConfig>) => {
    return saveUserConfig(newConfig);
  });

  handleDesktopIpc("hub:sync-account", async (_event, update: HubAccountUpdate) => {
    hubStatusBridge?.syncAccount(update);
    constDiveBridge?.broadcast("constdive:ai-usage-updated", true);
    return true;
  });

  // ---------------------------------------------------------------------------
  // Memory Management IPC Handlers
  // ---------------------------------------------------------------------------
  handleDesktopIpc(
    "memory:list",
    async (
      _event,
      options?: { scope?: "project" | "global" | "all"; workspacePath?: string }
    ) => {
      const scope = options?.scope || "all";
      return await listMemoryFiles(options?.workspacePath, scope);
    }
  );

  handleDesktopIpc("memory:read", async (_event, filePath: string) => {
    return await readMemoryFile(filePath);
  });

  handleDesktopIpc("memory:save", async (_event, filePath: string, content: string) => {
    let target = filePath;
    if (filePath.startsWith(".const") || !path.isAbsolute(filePath)) {
      target = path.join(os.homedir(), filePath);
    } else if (filePath.startsWith("C:\\Users\\.const") || filePath.startsWith("/home/.const")) {
      const parts = filePath.split(".const");
      target = path.join(os.homedir(), ".const", parts[1] || "");
    }
    await saveMemoryFile(target, content);
    return true;
  });

  handleDesktopIpc("memory:delete", async (_event, filePath: string) => {
    return await deleteMemoryFile(filePath);
  });

  handleDesktopIpc("memory:open-in-folder", async (_event, filePath: string) => {
    if (fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return true;
    }
    return false;
  });

  handleDesktopIpc("memory:get-config", async () => {
    const config = loadUserConfig();
    return {
      workspaceMemoryEnabled: config.workspaceMemoryEnabled ?? true,
    };
  });

  handleDesktopIpc(
    "memory:save-config",
    async (_event, memoryConfig: { workspaceMemoryEnabled?: boolean }) => {
      const current = loadUserConfig();
      const updated = saveUserConfig({
        ...current,
        workspaceMemoryEnabled:
          memoryConfig.workspaceMemoryEnabled !== undefined
            ? memoryConfig.workspaceMemoryEnabled
            : current.workspaceMemoryEnabled ?? true,
      });
      return {
        workspaceMemoryEnabled: updated.workspaceMemoryEnabled ?? true,
      };
    }
  );

  // ---------------------------------------------------------------------------
  // Marketplace & Skills Management IPC Handlers
  const capabilitiesChanged = () => {
    void mcpService.invalidate();
    for (const window of BrowserWindow.getAllWindows()) sendDesktopEvent(window.webContents, "marketplace:changed");
  };
  const handleMcp = (channel: string, handler: (...args: any[]) => unknown) => {
    handleDesktopIpc(channel, async (event, ...args) => {
      const ownWindow = BrowserWindow.getAllWindows().some((window) => window.webContents === event.sender);
      if (!ownWindow || event.senderFrame !== event.sender.mainFrame) throw new Error("invalid");
      try { return await handler(...args); }
      catch (error) {
        const code = error instanceof Error && ["auth", "storage", "busy", "connection", "setup", "vault", "runtime", "editor_setup", "editor_project", "editor_wait", "editor_cancelled"].includes(error.message) ? error.message : "invalid";
        throw new Error(code);
      }
    });
  };
  handleMcp("mcp:list", (workspace?: string) => mcpService.list(workspace));
  handleMcp("mcp:configure-editor", (id: string, action: import("../src/lib/mcp/editors").EditorAction, workspace?: string, language?: string) => {
    return mcpService.configureEditor(id, action, workspace, async (app) => {
      const { mcpTranslations } = await import("../src/locales/mcp");
      const labels = mcpTranslations[language as keyof typeof mcpTranslations] ?? mcpTranslations.en;
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      if (!window) throw new Error("connection");
      const result = await dialog.showOpenDialog(window, {
        title: labels.editorChooseProject,
        defaultPath: workspace,
        properties: app === "blender" || app === "unreal" ? ["openFile"] : ["openDirectory"],
        ...(app === "blender" || app === "unreal" ? { filters: [{ name: app === "blender" ? "Blender" : "Unreal Engine", extensions: [app === "blender" ? "blend" : "uproject"] }] } : {}),
      });
      return result.canceled ? null : result.filePaths[0] ?? null;
    }, (file) => shell.showItemInFolder(file));
  });
  handleMcp("mcp:configure-artcraft", (id: string, action: string, workspace?: string, language?: string) => {
    if (action !== "detect" && action !== "browse") throw new Error("invalid");
    return mcpService.configureArtcraft(id, workspace, action === "browse" ? async () => {
      const { mcpTranslations } = await import("../src/locales/mcp");
      const labels = mcpTranslations[language as keyof typeof mcpTranslations] ?? mcpTranslations.en;
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      if (!window) throw new Error("connection");
      const result = await dialog.showOpenDialog(window, { title: labels.artcraftBrowse, properties: ["openFile"] });
      return result.canceled ? null : result.filePaths[0] ?? null;
    } : undefined);
  });
  handleMcp("mcp:choose-vault", (id: string, workspace?: string, language?: string) => mcpService.chooseVault(id, workspace, async () => {
    const { mcpTranslations } = await import("../src/locales/mcp");
    const labels = mcpTranslations[language as keyof typeof mcpTranslations] ?? mcpTranslations.en;
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    if (!window) throw new Error("connection");
    const result = await dialog.showOpenDialog(window, { title: labels.chooseVault, properties: ["openDirectory"] });
    return result.canceled ? null : result.filePaths[0] ?? null;
  }));
  handleMcp("mcp:app-view", (id: string) => mcpService.appView(id));
  handleMcp("mcp:app-call", (id: string, name: string, args: Record<string, unknown>, approved?: boolean) => mcpService.appCall(id, name, args, approved));
  handleMcp("mcp:app-context", (id: string, text: string) => mcpService.appContext(id, text));
  handleMcp("mcp:diagram-save", (id: string, scene: any) => mcpService.saveDiagram(id, scene));
  handleMcp("mcp:diagram-read", (filePath: string) => mcpService.readDiagram(filePath));
  handleMcp("mcp:save", (input: McpSaveInput) => mcpService.save(input));
  handleMcp("mcp:remove", (id: string, workspace?: string) => mcpService.remove(id, workspace));
  handleMcp("mcp:override", (id: string, workspace: string) => mcpService.override(id, workspace));
  handleMcp("mcp:connect", async (id: string, workspace?: string) => { await mcpService.connect(id, workspace); });
  handleMcp("mcp:authenticate", async (id: string, workspace?: string, language?: string) => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    await mcpService.authenticate(id, workspace, language);
    if (window && !window.isDestroyed()) { window.show(); window.focus(); }
  });
  handleMcp("mcp:disconnect", (id: string, workspace?: string) => mcpService.disconnectAccount(id, workspace));
  handleDesktopIpc("marketplace:list-plugins", (_event, workspacePath?: string) => marketplaceService.listPlugins(workspacePath));
  handleDesktopIpc("marketplace:install-plugin", (_event, payload: { name: string; scope?: "user" | "workspace"; workspacePath?: string }) => {
    marketplaceService.installPlugin(payload.name, "user", payload.workspacePath);
    capabilitiesChanged();
  });
  handleDesktopIpc("marketplace:uninstall-plugin", (_event, payload: { id: string; workspacePath?: string }) => {
    marketplaceService.uninstallPlugin(payload.id, payload.workspacePath);
    capabilitiesChanged();
  });
  handleDesktopIpc("marketplace:set-enabled", (_event, payload: { id: string; enabled: boolean; workspacePath?: string }) => {
    const plugin = marketplaceService.listPlugins(payload.workspacePath).installed.find((item) => item.id === payload.id);
    marketplaceService.setEnabled(payload.id, payload.enabled, payload.workspacePath);
    if (plugin?.scope === "user" && plugin.name === "browser-use") saveUserConfig({ enableBrowserUse: payload.enabled });
    if (plugin?.scope === "user" && plugin.name === "computer-use") saveUserConfig({ enableComputerUse: payload.enabled });
    capabilitiesChanged();
  });
  // ---------------------------------------------------------------------------
  handleDesktopIpc("marketplace:list-installed", async (_event, workspacePath?: string) => {
    return marketplaceService.listInstalledSkills(workspacePath);
  });

  handleDesktopIpc(
    "marketplace:install-skill",
    async (
      event,
      payload: { slug: string; source?: string; skillId?: string; scope?: "user" | "workspace"; workspacePath?: string; requestId?: string }
    ) => {
      const installed = await marketplaceService.installSkill(payload.slug, payload.scope, payload.workspacePath, payload.source, payload.skillId, payload.requestId, (progress) => {
        if (!event.sender.isDestroyed()) sendDesktopEvent(event.sender, "marketplace:install-progress", progress);
      });
      if (installed) capabilitiesChanged();
      return installed;
    }
  );

  handleDesktopIpc("marketplace:cancel-skill-install", (_event, requestId: string) => marketplaceService.cancelSkillInstall(requestId));
  handleDesktopIpc("marketplace:search-skills", (_event, query: string) => fetchSkillsCatalog(typeof query === "string" ? query.slice(0, 200) : ""));
  handleDesktopIpc("marketplace:preview-remote-skill", (_event, source: string, skillId: string) => marketplaceService.previewRemoteSkill(source, skillId));

  handleDesktopIpc(
    "marketplace:uninstall-skill",
    async (
      _event,
      payload: { id: string; workspacePath?: string }
    ) => {
      const removed = marketplaceService.uninstallSkill(payload.id, payload.workspacePath);
      if (removed) capabilitiesChanged();
      return removed;
    }
  );

  handleDesktopIpc(
    "marketplace:open-skills-folder",
    async (
      _event,
      payload?: { workspacePath?: string; scope?: "user" | "workspace" }
    ) => {
      return marketplaceService.openSkillsFolder(payload?.workspacePath, payload?.scope);
    }
  );

  handleDesktopIpc(
    "marketplace:get-skill-content",
    async (_event, slug: string, workspacePath?: string) => {
      return marketplaceService.getSkillContent(slug, workspacePath);
    }
  );

  handleDesktopIpc("network:check-online", async (_event, payload?: { probe?: boolean }) => {
    if (!net.isOnline()) return { online: false };
    if (!payload?.probe) return { online: true };
    const probeUrls = Array.from(
      new Set([
        (process.env.CONST_ROUTER_BASE_URL || "https://router.const.web.id")
          .trim()
          .replace(/\/v1\/?$/, "")
          .replace(/\/+$/, ""),
        "https://accounts.const.web.id",
      ]),
    );
    try {
      await Promise.any(
        probeUrls.map((url) =>
          fetch(url, { method: "HEAD", signal: AbortSignal.timeout(3500) }),
        ),
      );
      return { online: true };
    } catch {
      return { online: false };
    }
  });

  const listAvailableModels = async () => {
    const config = loadUserConfig();
    const provCfg = config.providers["const"] || config.providers["const-engine"];
    const routerBaseUrl = (provCfg?.baseUrl || "https://router.const.web.id/v1").replace(/\/+$/, "");
    const apiKey =
      byokSecretStore.getKey("llm:const-router") ||
      byokSecretStore.getKey("provider:const") ||
      provCfg?.apiKey ||
      lastAuthToken ||
      "";

    let remoteModels: any[] = [];
    try {
      const endpoint = routerBaseUrl.endsWith("/models")
        ? routerBaseUrl
        : `${routerBaseUrl}/models`;
      const res = await fetch(endpoint, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
      });
      if (res.ok) {
        const json: any = await res.json();
        if (json && Array.isArray(json.data) && json.data.length > 0) {
          remoteModels = json.data.filter((m: any) => !String(m.id).endsWith(":free")).map((m: any) => {
            const supportsThinking = Boolean(
              m.supports_thinking || m.supportsThinking || m.supports_reasoning
            );
            return {
              id: m.id,
              displayName: modelDisplayName(m.id, m.display_name || m.name),
              provider: m.provider || "const",
              providerName: m.provider_name || (m.provider === "const" ? "Const" : "Custom"),
              baseUrl: routerBaseUrl,
              supportsThinking,
              supportsTools: Boolean(m.supports_tools ?? true),
              thinkingLevels: m.thinking_levels || m.thinkingLevels || (supportsThinking ? ["low", "medium", "high", "xhigh", "max"] : undefined),
              defaultThinkingLevel: m.default_thinking_level || m.defaultThinkingLevel || "medium",
              maxOutputTokens: m.max_output_tokens || m.maxOutputTokens || 128000,
              contextWindow: getModelContextLimit(m.id, m.context_length ?? m.contextLength ?? m.context_window ?? m.contextWindow),
              inputTypes: m.input_modalities || m.input_types || m.inputTypes,
            };
          });
        }
      }
    } catch (err) {
      console.warn("[Electron Main] Could not fetch remote models from router, using fallback:", err);
    }

    const baseModels = (remoteModels.length > 0 ? remoteModels : DEFAULT_MODELS).map((m: any) => ({
      ...m,
      provider: "const",
      providerName: "Const Router",
      authType: "router" as const,
      protocol: "openai-completions" as const,
    }));

    // Connected OAuth Subscription provider models (fetched live from each signed-in provider)
    const subscriptionModels: any[] = [];
    for (const sub of oauthSubscriptionManager.listProviders()) {
      if (!sub.status.connected) continue;
      const discovered = await oauthSubscriptionManager.getModels(sub.id as SubscriptionProviderId);
      for (const preset of discovered) {
        subscriptionModels.push({
          id: `sub:${sub.id}/${preset.id}`,
          rawModelId: preset.id,
          displayName: preset.name,
          provider: sub.id,
          providerName: sub.shortName,
          authType: "oauth" as const,
          protocol: sub.protocol,
          baseUrl: sub.baseUrl,
          supportsThinking: Boolean(preset.supportsThinking),
          supportsTools: true,
          thinkingLevels: preset.thinkingLevels,
          defaultThinkingLevel: "medium",
          maxOutputTokens: parseNumericTokenSpec(preset.maxOutput) || 65536,
          contextWindow: parseNumericTokenSpec(preset.contextWindow) || 200000,
          inputTypes: preset.inputTypes || ["text", "image"],
        });
      }
    }

    // Configured BYOK Provider / Custom API Key models from Settings → Models (`config.llmProviders`)
    const byokModels: any[] = [];
    for (const prov of config.llmProviders || []) {
      if (!prov || !prov.id || prov.id === "const-router" || prov.id === "const") continue;
      for (const m of prov.models || []) {
        if (!m?.id) continue;
        byokModels.push({
          id: `byok:${prov.id}/${m.id}`,
          rawModelId: m.id,
          displayName: m.name || m.id,
          provider: prov.id,
          providerName: prov.name || "Custom",
          authType: "api_key" as const,
          protocol: prov.protocol || "openai-completions",
          baseUrl: prov.baseUrl,
          supportsThinking: Boolean(m.supportsThinking),
          supportsTools: true,
          thinkingLevels: m.thinkingLevels || (m.supportsThinking ? ["low", "medium", "high"] : undefined),
          defaultThinkingLevel: "medium",
          maxOutputTokens: parseNumericTokenSpec(m.maxOutputTokens ?? m.maxOutput) || 65536,
          contextWindow: parseNumericTokenSpec(m.contextWindow) || getModelContextLimit(m.id, 128000),
          inputTypes: m.inputTypes || ["text", "image"],
        });
      }
    }

    const custom = (config.customModels || []).map((m) => {
      const supportsThinking = Boolean(m.supportsThinking);
      return {
        id: m.id,
        displayName: m.displayName || m.id,
        provider: m.provider || "custom",
        providerName: config.providers[m.provider]?.name || "Custom",
        authType: "api_key" as const,
        baseUrl: m.baseUrl || config.providers[m.provider]?.baseUrl,
        supportsThinking,
        supportsTools: m.supportsTools ?? true,
        thinkingLevels: (m as any).thinkingLevels || (supportsThinking ? ["low", "medium", "high", "xhigh", "max"] : undefined),
        defaultThinkingLevel: (m as any).defaultThinkingLevel || "medium",
        maxOutputTokens: (m as any).maxOutputTokens || 65536,
        contextWindow: getModelContextLimit(m.id, (m as any).contextWindow ?? (m as any).context_window ?? 128000),
      };
    });

    const combined: any[] = [];
    for (const m of [...baseModels, ...subscriptionModels, ...byokModels, ...custom]) {
      const rawId = m.id || "";
      let displayName = modelDisplayName(rawId, m.displayName || m.name);

      // Align combo display names and thinking properties with official router definitions
      let supportsThinking = m.supportsThinking;
      let thinkingLevels = m.thinkingLevels;
      let defaultThinkingLevel = m.defaultThinkingLevel;

      if (rawId === "combo/auto" || displayName === "Auto Router" || displayName === "Auto (Best Available)" || displayName === "combo/auto") {
        displayName = "combo/auto";
        supportsThinking = true;
        thinkingLevels = ["low", "medium", "high", "xhigh", "max"];
        defaultThinkingLevel = "medium";
      } else if (rawId === "combo/fast" || displayName === "Low-Latency Fast Chain" || displayName === "Fast (Low Latency)" || displayName === "combo/fast") {
        displayName = "combo/fast";
        supportsThinking = false;
        thinkingLevels = undefined;
      } else if (rawId === "combo/coding" || displayName === "Coding Agent Chain" || displayName === "Coding & Reasoning" || displayName === "combo/coding") {
        displayName = "combo/coding";
        supportsThinking = true;
        thinkingLevels = ["low", "medium", "high", "xhigh", "max"];
        defaultThinkingLevel = "high";
      }

      const item = {
        ...m,
        displayName,
        supportsThinking,
        thinkingLevels,
        defaultThinkingLevel,
      };

      combined.push(item);
    }
    return uniqueModelsById(combined);
  };

  handleDesktopIpc("agent:get-models", async () => listAvailableModels());

  // Dedicated lightweight title generation that never conflicts with activeAgent
  handleDesktopIpc(
    "agent:generate-title",
    async (_event, prompt: string, authToken?: string, model?: string) => {
      try {
        const config = loadUserConfig();
        const route = await resolveLlmExecutionRoute(config, {
          model: model || config.activeModel || DEFAULT_ROUTER_MODEL_ID,
          authToken,
        });

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 20000);

        const dialectReq = buildDialectRequest({
          dialect: route.protocol,
          baseUrl: route.baseUrl,
          apiKey: route.apiKey,
          model: route.wireModel,
          systemPrompt: "You generate ultra-concise 3 to 5 word conversation titles.",
          messages: [
            {
              role: "user",
              content: `Summarize this user request into a concise 3 to 5 word title. Return ONLY the title text with no punctuation, no quotes, no extra words:\n\n${prompt.slice(0, 300)}`,
            },
          ],
          tools: [],
          maxTokens: 128,
          providerHeaders: route.providerHeaders,
          providerAccountId: route.accountId,
          providerProjectId: route.projectId,
          providerAuthType: route.authType,
        });

        const res = await fetch(dialectReq.url, {
          method: "POST",
          signal: controller.signal,
          headers: dialectReq.headers,
          body: JSON.stringify(dialectReq.bodyObj),
        });
        clearTimeout(timeoutId);

        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          console.warn(`[Electron Main] Title generation HTTP error ${res.status}:`, errText);
          return null;
        }

        let rawTitle = "";
        if (res.body) {
          await consumeDialectStream(
            route.protocol,
            res.body,
            (chunk) => {
              const delta = chunk?.choices?.[0]?.delta?.content;
              if (typeof delta === "string") rawTitle += delta;
            },
            AbortSignal.timeout(15_000),
          );
        }

        if (rawTitle) {
          const cleaned = rawTitle
            .replace(/<think>[\s\S]*?<\/think>/gi, "")
            .replace(/^["'`]|["'`]$/g, "")
            .replace(/[.\n\r]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (cleaned.length > 0) {
            return cleaned;
          }
        }
        return null;
      } catch (err: any) {
        console.warn("[Electron Main] Title generation error:", err?.message || err);
        return null;
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Agent & Execution IPC Handlers (Multi-Session Concurrent Architecture)
  // ---------------------------------------------------------------------------
  interface ActiveAgentSession {
    runId: string;
    agent: PiHarnessAgent;
    conversationId: string;
    workspacePath: string;
    model: string;
    mode?: "request_review" | "ask_before_changes" | "full_access";
    startedAt: number;
    snapshot: { revision: number; updatedAt: number; status: string; objective: string; activeTool?: string; lastResult?: string; recentOutput: string; todos?: unknown };
    sideInstructions: Map<string, { sideChatId: string; status: "queued" | "consumed" | "plan_updated" }>;
    result: AgentSessionEnded;
  }
  const activeSessions = new AgentSessionRegistry<ActiveAgentSession>();
  const pendingStarts = new Map<string, { controller: AbortController; mode?: "request_review" | "ask_before_changes" | "full_access" }>();
  app.once("before-quit", () => {
    for (const pending of pendingStarts.values()) pending.controller.abort();
    for (const session of activeSessions.values()) session.agent.abort("shutdown");
    for (const task of globalTaskManager.listAllTasks()) globalTaskManager.killTask(task.id, task.conversationId);
    terminalSessions.destroyAll();
    globalSubAgentManager.clearSubAgents();
  });
  const appUpdates = new DesktopAppUpdates({
    version: app.getVersion(),
    target: { os: process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux", arch: process.arch },
    packaged: app.isPackaged, directory: path.join(app.getPath("userData"), "updates"),
    preferences: () => { const config = loadUserConfig(); return { autoCheck: config.autoCheckUpdates !== false, autoDownload: config.autoDownloadUpdates !== false }; },
    savePreferences: value => { saveUserConfig({ autoCheckUpdates: value.autoCheck, autoDownloadUpdates: value.autoDownload }); },
    emit: state => { for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send("app-update:changed", state); },
    busy: () => pendingStarts.size > 0 || activeSessions.size > 0 || globalTaskManager.listAllTasks().some(task => task.status === "running") || globalSubAgentManager.listAllSubAgents().some(agent => agent.status === "running"),
    openExternal: url => shell.openExternal(url), openInstaller: file => shell.openPath(file), quit: () => app.quit(),
  });
  for (const [channel, action] of Object.entries({
    state: () => appUpdates.getState(), check: appUpdates.check, download: appUpdates.download,
    install: appUpdates.install, preferences: appUpdates.setPreferences,
  })) {
    handleDesktopIpc(`app-update:${channel}`, (event, value) => {
      if (event.senderFrame !== event.sender.mainFrame || !BrowserWindow.fromWebContents(event.sender)) throw new Error("UPDATE_CAPABILITY_DENIED");
      return action(value);
    });
  }
  appUpdates.start();
  app.once("before-quit", () => appUpdates.dispose());
  const remoteLive = new Map<string, RemoteSessionState>();
  const remoteRevisions = new Map<string, { runId: string; revision: number }>();
  const sideParents = new Map<string, string>();
  const sideReceipts = new SideSteeringReceipts(path.join(constBrainDir, "side-steering-receipts.json"));
  const recordSideReceipt = (sideChatId: string, instructionId: string, status: "queued" | "consumed" | "plan_updated" | "expired", runId: string) => {
    sideReceipts.set(sideChatId, instructionId, status);
    if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "agent:stream-event", { type: "side_steer_receipt", conversationId: sideChatId, instructionId, status, runId });
  };
  const pendingQuestions = new Map<string, { runId: string; resolve: (answer: any) => void }>();
  handleDesktopIpc("agent:register-side-chat", async (_event, payload: { sideChatId: string; parentConversationId: string }) => {
    if (!/^(side_conversation_|side_chat_)/.test(payload?.sideChatId || "") || !payload.parentConversationId || /^(side_conversation_|side_chat_)/.test(payload.parentConversationId)) return { success: false };
    const previous = sideParents.get(payload.sideChatId);
    if (previous && previous !== payload.parentConversationId) return { success: false };
    sideParents.set(payload.sideChatId, payload.parentConversationId);
    return { success: true };
  });

  // ---------------------------------------------------------------------------
  // Mobile Remote Control Daemon & Bridges
  // ---------------------------------------------------------------------------
  remoteDaemon.onStatusChange((status) => {
    if (status.status !== "idle" && lastAuthToken) {
      try { saveRemoteState(lastAuthToken); } catch { /* A read-only disk must not stop the live session. */ }
    }
    if (win && !win.isDestroyed()) {
      sendDesktopEvent(win.webContents, "remote:status-changed", status);
    }
  });

  remoteDaemon.onCommand(async (command, reply) => {
    if (command.type === "desktop:invoke") {
      if (!win || win.isDestroyed()) throw new Error("REMOTE_DISCONNECTED");
      const host = win.webContents;
      reply(await dispatchRemoteDesktop(command, { conversationDb, activeSessions, remoteLive, remoteRevisions, pendingQuestions, loadUserConfig, lastAuthToken, constBrainDir, invoke: (channel, args) => invokeRemoteDesktop(channel, { sender: host, senderFrame: host.mainFrame, remoteRequestId: command.requestId } as unknown as Electron.IpcMainInvokeEvent, args), notify: (channel, data) => { if (!host.isDestroyed()) sendDesktopEvent(host, channel, data); } }));
    } else if (command.type === "state:get") {
      const convos = conversationDb.listRemoteSummaries();
      const running = Array.from(activeSessions.keys());
      reply({
        deviceId: remoteDaemon.deviceId,
        projects: conversationDb.listRemoteProjects(),
        models: uniqueModelsById([...DEFAULT_MODELS, ...(loadUserConfig().customModels || [])]).map((model) => ({ id: model.id, displayName: model.displayName || model.id })),
        conversations: convos.map((c) => ({
          id: c.id,
          title: c.title,
          project: c.project,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          model: c.model,
          isRunning: running.includes(c.id),
        })),
        runningSessions: Array.from(activeSessions.values(), (session) => ({ conversationId: session.conversationId, runId: session.runId })),
      });
    } else if (command.type === "conversation:get") {
      const convoId = command.payload?.conversationId;
      const convo = convoId ? conversationDb.getConversation(convoId) : null;
      const session = convoId ? activeSessions.get(convoId) : null;
      const live = convoId ? remoteLive.get(convoId) : undefined;
      const messages: { role: string; content: string }[] = [];
      let size = 0;
      for (const message of [...(convo?.messages || [])].reverse().slice(0, 80)) {
        const content = (typeof message.content === "string" ? message.content : JSON.stringify(message.content) || "").slice(-12_000);
        const bytes = new TextEncoder().encode(content).length;
        if (size + bytes > 150_000) break;
        messages.unshift({ role: message.role, content }); size += bytes;
      }
      reply({ conversation: convo ? { ...convo, messages, telemetry: summarizeTelemetry(convo.telemetry), isRunning: !!session, runId: session?.runId, live } : null });
    } else if (command.type === "conversation:send") {
      const { conversationId, text, model, project } = command.payload;
      if (!/^remote_[a-zA-Z0-9_-]{1,100}$/.test(conversationId) && !conversationDb.getConversation(conversationId)) throw new Error("INVALID_CONVERSATION");
      if (activeSessions.has(conversationId)) { reply({ success: false, error: "ALREADY_RUNNING" }); return; }
      const existing = conversationDb.getConversation(conversationId);
      const allowedProjects = new Set(conversationDb.listRemoteProjects());
      const workspacePath = existing?.project || project;
      if (workspacePath && workspacePath !== "Outside Project" && !allowedProjects.has(workspacePath)) throw new Error("INVALID_PROJECT");
      const messages = [...(existing?.messages || []), { role: "user", content: text }] as AgentMessage[];
      const config = loadUserConfig();
      const chosenModel = model || existing?.model || config.activeModel || DEFAULT_ROUTER_MODEL_ID;
      if (![...DEFAULT_MODELS, ...(config.customModels || [])].some((entry) => entry.id === chosenModel)) throw new Error("INVALID_MODEL");
      conversationDb.saveConversation({ ...existing, id: conversationId, title: existing?.title || text.slice(0, 80), project: workspacePath || "Outside Project", createdAt: existing?.createdAt || Date.now(), updatedAt: Date.now(), messages, model: chosenModel });
      if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "conversations:changed", { conversationId, remoteMessages: messages });
      const execution = runAgent({ messages, conversationId, model: chosenModel, workspacePath, mode: "ask_before_changes", authToken: lastAuthToken || undefined });
      reply({ success: true, conversationId, runId: activeSessions.get(conversationId)?.runId });
      if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "conversations:changed", { conversationId });
      void execution.then((result) => { remoteDaemon.broadcast({ type: "conversation:changed", conversationId, success: result.success, aborted: result.aborted, error: result.error }); }).catch(() => { remoteDaemon.broadcast({ type: "conversation:changed", conversationId, success: false, error: "RUN_FAILED" }); });
    } else if (command.type === "conversation:rename" || command.type === "conversation:archive") {
      const id = command.payload.conversationId;
      if (!conversationDb.getConversation(id) || activeSessions.has(id)) throw new Error("CONVERSATION_BUSY");
      if (command.type === "conversation:rename") conversationDb.renameConversation(id, command.payload.title);
      else conversationDb.archiveConversation(id);
      if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "conversations:changed", { conversationId: id });
      reply({ success: true });
      remoteDaemon.broadcast({ type: "conversation:changed", conversationId: id });
    } else if (command.type === "agent:approval") {
      const { conversationId, runId, approvalId, decision } = command.payload;
      const session = activeSessions.get(conversationId);
      reply({ success: !!session && session.runId === runId && session.agent.resolveApproval(approvalId, { approvalId, decision }) });
    } else if (command.type === "scheduled:list") {
      reply({ tasks: scheduledTasksManager?.listTasks().map((task) => ({ id: task.id, name: task.name, enabled: task.enabled, nextRunAt: task.nextRunAt })) || [] });
    } else if (command.type === "marketplace:list") {
      const plugins = marketplaceService.listPlugins();
      reply({ plugins: plugins.installed.map((plugin) => ({ id: plugin.id, name: plugin.name, description: plugin.description, enabled: plugin.isEnabled })) });
    } else if (command.type === "agent:abort") {
      const convoId = command.payload?.conversationId;
      if (convoId) {
        const targetSession = activeSessions.get(convoId);
        if (targetSession && targetSession.runId === command.payload.runId) {
          for (const task of globalTaskManager.listTasks(convoId)) {
            if (task.status === "running") globalTaskManager.killTask(task.id, convoId);
          }
          globalSubAgentManager.killAllRunningSubAgents((id) => {
            const agent = globalSubAgentManager.getSubAgent(id, convoId);
            const event = { type: "subagent_killed", agentId: id, agent };
            if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "agent:stream-event", { ...event, conversationId: convoId, runId: targetSession.runId });
            remoteDaemon.broadcast({ type: "agent:stream-event", conversationId: convoId, runId: targetSession.runId, event });
          }, convoId);
          targetSession.agent.abort();
          // Keep ownership until agent:send-message unwinds, preserving final tool results.
          for (const [id, question] of pendingQuestions) {
            if (question.runId !== targetSession.runId) continue;
            pendingQuestions.delete(id);
            question.resolve({ status: "cancelled", error: "User cancelled agent execution." });
          }
          reply({ success: true });
          return;
        }
      }
      reply({ success: false });
    } else if (command.type === "agent:answer-question") {
      const { toolCallId, answer, runId } = command.payload;
      const pending = pendingQuestions.get(toolCallId);
      if (pending && pending.runId === runId) {
        pendingQuestions.delete(toolCallId);
        pending.resolve(answer);
        reply({ success: true });
      } else {
        reply({ success: false, error: "Question not found" });
      }
    }
  });

  const requireRemoteHost = (event: Electron.IpcMainInvokeEvent) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error("REMOTE_HOST_ONLY");
    }
  };
  handleDesktopIpc("remote:start-session", async (event, authToken: string) => {
    requireRemoteHost(event);
    if (!isValidAuthToken(authToken)) throw new Error("REMOTE_LOGIN_REQUIRED");
    lastAuthToken = authToken;
    const convexUrl = process.env.VITE_CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || DEFAULT_CONVEX_URL;
    const webOrigin = process.env.HARNESS_REMOTE_WEB_ORIGIN || DEFAULT_REMOTE_ORIGIN;
    console.log(`[RemoteDaemon] Starting relay via Convex: ${convexUrl}, Web origin: ${webOrigin}`);
    let resume: import("./remote-relay").SavedRelaySession | undefined;
    try {
      if (safeStorage.isEncryptionAvailable() && fs.existsSync(remoteStateFile)) {
        const saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(remoteStateFile)));
        if (saved.state?.expiresAt > Date.now()) resume = saved.state;
      }
    } catch { clearRemoteState(); }
    let status;
    try { status = await remoteDaemon.startRelay({ authToken, convexUrl, webOrigin }, resume); }
    catch (error) {
      const code = extractRemoteErrorCode(error);
      const msg = String((error as any)?.message || error || "");
      const isConnectivityError =
        code === "REMOTE_TIMEOUT" ||
        code === "REMOTE_HTTPS_REQUIRED" ||
        /REMOTE_TIMEOUT|REMOTE_HTTPS_REQUIRED|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|fetch failed|network/i.test(msg);
      if (!resume || isConnectivityError) {
        console.error("[RemoteDaemon] Failed to start remote session:", code || msg);
        throw error;
      }
      console.warn("[RemoteDaemon] Saved remote session could not resume, creating a fresh session:", code || msg);
      clearRemoteState();
      status = await remoteDaemon.startRelay({ authToken, convexUrl, webOrigin });
    }
    saveRemoteState(authToken);
    return status;
  });
  handleDesktopIpc("remote:stop-session", async (event) => {
    requireRemoteHost(event);
    clearRemoteState();
    await remoteDaemon.stop();
    clearRemoteState();
    lastAuthToken = null;
    return remoteDaemon.getStatus();
  });
  handleDesktopIpc("remote:refresh-session", async (event) => {
    requireRemoteHost(event);
    const status = await remoteDaemon.refresh();
    if (lastAuthToken) saveRemoteState(lastAuthToken);
    return status;
  });
  handleDesktopIpc("remote:get-status", (event) => {
    requireRemoteHost(event);
    return remoteDaemon.getStatus();
  });

  const finishSession = (session: ActiveAgentSession) => {
    if (!activeSessions.release(session.conversationId, session.runId)) return;
    for (const [instructionId, instruction] of session.sideInstructions) {
      if (instruction.status === "queued") recordSideReceipt(instruction.sideChatId, instructionId, "expired", session.runId);
    }
    computerController.releaseSession(session.conversationId);
    browserController.notifyAgentRunEnded(session.conversationId);
    for (const [id, question] of pendingQuestions) {
      if (question.runId !== session.runId) continue;
      pendingQuestions.delete(id);
      question.resolve({ status: "cancelled", error: "Session ended" });
    }
    if (win && !win.isDestroyed()) {
      sendDesktopEvent(win.webContents, "agent:session-ended", session.result);
    }
    constDiveBridge?.broadcast("agent:session-ended", session.result);
    remoteDaemon.broadcast({
      type: "agent:session-ended",
      ...session.result,
    });
  };

  // Subscribe to background tasks to push real-time events to renderer
  globalTaskManager.subscribe((event) => {
    if (win && !win.isDestroyed()) {
      sendDesktopEvent(win.webContents, "task:event", event);
    }
  });

  handleDesktopIpc(
    "agent:answer-question",
    async (_event, { toolCallId, answer }: { toolCallId: string; answer: any }) => {
      const question = pendingQuestions.get(toolCallId);
      if (question) {
        pendingQuestions.delete(toolCallId);
        question.resolve(answer);
        return true;
      }
      return false;
    }
  );

  handleDesktopIpc("tasks:list", async (_event, conversationId?: string) => {
    return globalTaskManager.listTasks(requireConversationId(conversationId));
  });

  handleDesktopIpc("tasks:kill", async (_event, taskId: string, conversationId?: string) => {
    return globalTaskManager.killTask(taskId, requireConversationId(conversationId));
  });

  handleDesktopIpc("tasks:get-output", async (_event, taskId: string, conversationId: string, snapshot = false) => {
    const task = globalTaskManager.getTask(taskId, requireConversationId(conversationId));
    if (snapshot) return { logs: task?.logs.slice(-3000) ?? [], status: task?.status, outputRevision: task?.outputRevision ?? 0 };
    return task ? task.logs : [];
  });

  handleDesktopIpc("subagents:kill", async (_event, agentId: string, conversationId: string) => {
    const owner = requireConversationId(conversationId);
    const killed = globalSubAgentManager.killSubAgent(agentId, undefined, owner);
    if (killed && win && !win.isDestroyed()) {
      const agent = globalSubAgentManager.getSubAgent(agentId, owner);
      sendDesktopEvent(win.webContents, "agent:stream-event", {
        type: "subagent_killed",
        conversationId: agent?.conversationId,
        agentId: agent?.id || agentId,
        agent,
      });
    }
    return killed;
  });

  const runAgent = async (
      payload: {
        messages: AgentMessage[];
        model?: string;
        providerId?: string;
        thinkingLevel?: string;
        workspacePath?: string;
        mode?: "request_review" | "ask_before_changes" | "full_access";
        runIntent?: "default" | "plan" | "goal";
        goalObjective?: string;
        goalTokenBudget?: number;
        initialGoal?: GoalState;
        approvedPlanPath?: string;
        conversationId?: string;
        authToken?: string;
        maxOutputTokens?: number;
        maxTurns?: number;
        contextWindow?: number;
        sessionKind?: "main" | "companion";
        parentConversationId?: string;
        syncRemoteMessages?: any[];
      }
    ) => {
      const config = loadUserConfig();
      let route: ResolvedLlmRoute;
      try {
        route = await resolveLlmExecutionRoute(config, {
          model: payload.model,
          providerId: payload.providerId,
          authToken: payload.authToken,
        });
      } catch (err: any) {
        return { success: false, error: err?.message || String(err) };
      }

      const model = route.wireModel;
      const baseUrl = route.baseUrl;
      const apiKey = route.apiKey;
      const modelDef = {
        inputTypes: route.inputTypes,
        maxOutputTokens: route.maxOutputTokens,
        contextWindow: route.contextWindow,
      };

      const convoId = requireConversationId(payload.conversationId || `session_${Date.now()}`);
      if (payload.sessionKind === "companion") {
        if (!payload.parentConversationId || !/^(side_conversation_|side_chat_)/.test(convoId) || /^(side_conversation_|side_chat_)/.test(payload.parentConversationId)) return { success: false, error: "Invalid side chat parent." };
        const existingParent = sideParents.get(convoId);
        if (existingParent && existingParent !== payload.parentConversationId) return { success: false, error: "Side chat belongs to another conversation." };
        sideParents.set(convoId, payload.parentConversationId);
      }
      if (activeSessions.has(convoId) || pendingStarts.has(convoId)) return { success: false, alreadyRunning: true };
      const runId = randomUUID();
      const startup = { controller: new AbortController(), mode: payload.mode };
      pendingStarts.set(convoId, startup);
      try {

      const workspace = await resolveConversationWorkspace({
        project: payload.workspacePath,
        conversationId: payload.sessionKind === "companion" ? payload.parentConversationId! : convoId,
      });
      const targetWorkspace = workspace.root;
      payload.workspacePath = workspace.project || "Outside Project";

      startup.controller.signal.throwIfAborted();
      if (mcpShuttingDown) throw new Error("Desktop is shutting down");
      payload.mode = startup.mode;

      // Assemble personalization systemPrompt from user configuration
      const personalizationParts: string[] = [];
      if (config.personalizationWorkRole?.trim()) {
        personalizationParts.push(`Primary Domain / Role of User: ${config.personalizationWorkRole.trim()}`);
      }
      if (config.personalizationCustomInstructions?.trim()) {
        personalizationParts.push(`User Custom Instructions:\n${config.personalizationCustomInstructions.trim()}`);
      }
      personalizationParts.push(workingDirectoryInstructions(targetWorkspace, path.join(constBrainDir, convoId)));
      const systemPrompt = personalizationParts.join("\n\n");

      const agent = createPiHarnessAgent({
        preset: "harness",
        sessionKind: payload.sessionKind === "companion" ? "companion" : "main",
        runIntent: payload.sessionKind === "companion" ? "default" : (payload.runIntent || "default"),
        goalObjective: payload.goalObjective,
        goalTokenBudget: payload.goalTokenBudget,
        initialGoal: payload.sessionKind === "companion" ? undefined : payload.initialGoal,
        approvedPlanPath: payload.sessionKind === "companion" ? undefined : payload.approvedPlanPath,
        runId,
        normalizeImage: normalizeModelImage,
        baseUrl,
        apiKey,
        model,
        providerProtocol: route.protocol,
        providerHeaders: route.providerHeaders,
        providerAccountId: route.accountId,
        providerProjectId: route.projectId,
        providerAuthType: route.authType,
        onResponseHeaders: (headers) => {
          if (route.authType === "oauth" && route.subscriptionProviderId) {
            const snap = oauthSubscriptionManager.recordRateLimitHeaders(route.subscriptionProviderId, headers);
            if (snap) {
              hubStatusBridge?.recordQuota(snap);
              constDiveBridge?.broadcast("oauth:rate-limits-updated", snap);
              for (const w of BrowserWindow.getAllWindows()) {
                if (!w.isDestroyed()) sendDesktopEvent(w.webContents, "oauth:rate-limits-updated", snap);
              }
            }
          } else if (route.authType === "router") {
            recordConstRouterRateLimitHeaders(headers);
          }
        },
        workspacePath: targetWorkspace,
        externalTools: (signal) => mcpService.tools(targetWorkspace, signal, 0),
        deferNativeTools: true,
        externalToolHandler: (name, args, signal) => mcpService.execute(name, args, targetWorkspace, signal, convoId),
        nativeCapabilityEnabled: (name) => {
          const enabledInMarketplace = marketplaceService.nativeEnabled(name, targetWorkspace);
          const cfg = loadUserConfig();
          if (name === "browser-use") {
            return NATIVE_BROWSER_ENABLED && enabledInMarketplace && cfg.enableBrowserUse !== false;
          }
          return NATIVE_COMPUTER_ENABLED && enabledInMarketplace && cfg.enableComputerUse !== false;
        },
        conversationId: convoId,
        mode: payload.mode || "ask_before_changes",
        inputTypes: modelDef?.inputTypes,
        systemPrompt,
        thinkingLevel: payload.thinkingLevel as any,
        maxOutputTokens: payload.maxOutputTokens ?? (modelDef as any)?.maxOutputTokens,
        maxTurns: payload.sessionKind === "companion" ? 4 : payload.maxTurns,
        contextWindow: getModelContextLimit(model, payload.contextWindow ?? modelDef?.contextWindow),
        onAskQuestion: (toolCallId, questions) => {
          return new Promise((resolve) => {
            pendingQuestions.set(toolCallId, { runId, resolve });
            const live = remoteLive.get(convoId);
            if (live) live.questions = { toolCallId, questions };
            if (win && !win.isDestroyed()) {
              sendDesktopEvent(win.webContents, "agent:stream-event", {
                type: "ask_question",
                conversationId: convoId,
                runId,
                toolCallId,
                questions,
              });
            }
            constDiveBridge?.broadcast("agent:stream-event", {
              type: "ask_question",
              conversationId: convoId,
              runId,
              toolCallId,
              questions,
            });
          }).finally(() => {
            const live = remoteLive.get(convoId);
            if (live) delete live.questions;
            if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "agent:stream-event", { type: "question_resolved", toolCallId, conversationId: convoId, runId });
            constDiveBridge?.broadcast("agent:stream-event", { type: "question_resolved", toolCallId, conversationId: convoId, runId });
          });
        },
        browserHandler: async (toolName, args, context) => {
          const cfg = loadUserConfig();
          if (!NATIVE_BROWSER_ENABLED || cfg.enableBrowserUse === false) {
            return {
              result: "Browser Use is disabled in settings.",
              isError: true,
            };
          }
          return await browserController.executeTool(toolName, args, { ...context, sessionId: convoId });
        },
        computerHandler: async (toolName, args, context) => {
          const cfg = loadUserConfig();
          if (!NATIVE_COMPUTER_ENABLED || cfg.enableComputerUse === false) {
            return {
              result: "Computer Use is disabled in settings.",
              isError: true,
            };
          }
          return computerController.executeTool(toolName, args, { ...context, sessionId: convoId });
        },
      });

      const agentSession: ActiveAgentSession = {
        runId,
        agent,
        conversationId: convoId,
        workspacePath: targetWorkspace,
        model,
        mode: payload.mode || "ask_before_changes",
        startedAt: Date.now(),
        snapshot: { revision: 0, updatedAt: Date.now(), status: "starting", objective: String([...payload.messages].reverse().find((message) => message.role === "user")?.content || "").slice(0, 4000), recentOutput: "" },
        sideInstructions: new Map(),
        result: { conversationId: convoId, runId, outcome: "failed" },
      };
      if (appUpdates.getState().status === "installing") return { success: false, error: updateStrings(loadUserConfig().language || "en").installing };
      if (!activeSessions.claim(convoId, agentSession)) return { success: false, alreadyRunning: true };
      pendingStarts.delete(convoId);
      const savedHistory = payload.sessionKind === "companion"
        ? conversationDb.getConversation(payload.parentConversationId!)?.sideConversations?.find(side => side.id === convoId)?.messages
        : conversationDb.getConversation(convoId)?.messages;
      remoteLive.set(convoId, createRemoteSessionState(savedHistory || payload.messages, runId));

      if (win && !win.isDestroyed()) {
        sendDesktopEvent(win.webContents, "agent:session-started", { conversationId: convoId, runId, startedAt: agentSession.startedAt });
      }
      if (payload.syncRemoteMessages && win && !win.isDestroyed()) {
        sendDesktopEvent(win.webContents, "conversations:changed", {
          conversationId: convoId,
          remoteMessages: payload.syncRemoteMessages,
        });
      }
      constDiveBridge?.broadcast("agent:session-started", {
        conversationId: convoId,
        runId,
        objective: agentSession.snapshot.objective,
        startedAt: agentSession.startedAt,
      });

      const streamBatcher = createStreamBatcher((agentEvent) => {
        if (!activeSessions.owns(convoId, runId)) return false;
        const live = remoteLive.get(convoId);
        if (live) updateRemoteSessionState(live, agentEvent);
        const payloadEvent = { ...agentEvent, conversationId: convoId, runId, remoteSequence: live?.revision };
        if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "agent:stream-event", payloadEvent);
        constDiveBridge?.broadcast("agent:stream-event", payloadEvent);
        return true;
      }, () => rendererBatchIntervalMs);
      const eventForwarder = createAgentEventForwarder((agentEvent) => {
        if (!activeSessions.owns(convoId, runId)) return false;
        streamBatcher.forward(agentEvent);
        return true;
      });
      try {
        const updatedMessages = await agent.run(
          payload.messages,
          (agentEvent: any) => {
            if (agentEvent.type === "run_end") agentSession.result = { conversationId: convoId, runId, outcome: agentEvent.outcome,
              error: agentEvent.error, errorCategory: agentEvent.errorCategory, recovery: agentEvent.recovery };
            if (isTelemetryEvent(agentEvent)) {
              const telemetry = conversationDb.recordTelemetry(convoId, agentEvent);
              const live = remoteLive.get(convoId);
              if (live && agentEvent.type === "usage") live.usage = summarizeTelemetry(telemetry);
            }
            if (!activeSessions.owns(convoId, runId)) return;
            const snapshot = agentSession.snapshot;
            snapshot.revision++;
            snapshot.updatedAt = Date.now();
            if (agentEvent.type === "status") snapshot.status = agentEvent.status || snapshot.status;
            if (agentEvent.type === "tool_call") { snapshot.activeTool = agentEvent.toolName || agentEvent.name; snapshot.status = "calling_tool"; }
            if (agentEvent.type === "tool_result") {
              snapshot.activeTool = undefined;
              try { snapshot.lastResult = String(typeof agentEvent.result === "string" ? agentEvent.result : JSON.stringify(agentEvent.result ?? "")).slice(0, 2000); } catch { snapshot.lastResult = ""; }
            }
            if (agentEvent.type === "token") snapshot.recentOutput = (snapshot.recentOutput + (agentEvent.token || "")).slice(-4000);
            if (agentEvent.type === "token_reset") snapshot.recentOutput = "";
            if (agentEvent.type === "todo_update") {
              snapshot.todos = agentEvent.todos;
              for (const [instructionId, instruction] of agentSession.sideInstructions) {
                if (instruction.status === "consumed") {
                  instruction.status = "plan_updated";
                  recordSideReceipt(instruction.sideChatId, instructionId, "plan_updated", runId);
                }
              }
            }
            if (agentEvent.type === "approval_request") snapshot.status = "waiting_approval";
            if (agentEvent.type === "ask_question") snapshot.status = "waiting_question";
            if (agentEvent.type === "error") { snapshot.status = "error"; snapshot.activeTool = undefined; }
            if (agentEvent.type === "done") snapshot.status = "done";
            if (agentEvent.type === "steer_message" && agentEvent.message?.instructionId) {
              const instruction = agentSession.sideInstructions.get(agentEvent.message.instructionId);
              if (instruction) {
                instruction.status = "consumed";
                recordSideReceipt(instruction.sideChatId, agentEvent.message.instructionId, "consumed", runId);
              }
            }
            eventForwarder.forward(agentEvent);
            conversationDb.appendTranscriptEvent(convoId, agentEvent);
            if (agentEvent.type === "todo_update") {
              const live = remoteLive.get(convoId);
              if (live && !/^(?:side_conversation_|side_chat_)/.test(convoId)) {
                try {
                  const stored = conversationDb.getConversation(convoId);
                  conversationDb.saveConversation({ ...stored, id: convoId, title: stored?.title || agentSession.snapshot.objective.slice(0, 80) || convoId,
                    project: payload.workspacePath || "Outside Project", model, mode: payload.mode,
                    createdAt: stored?.createdAt || Date.now(), updatedAt: Date.now(),
                    messages: selectAgentAutosaveMessages(stored?.messages || [], live.messages) });
                } catch (error) { console.warn("[Electron Main] Failed to checkpoint plan:", error); }
              }
            }
          },
          { returnPartialOnFailure: true },
        );

        streamBatcher.flush();
        // A replaced run must never overwrite its successor's history.
        if (!activeSessions.owns(convoId, runId)) {
          return { success: false, aborted: true, messages: updatedMessages };
        }
        const isCancelled = agent.isCancelled;

        // Auto-save to SQLite conversation database even if cancelled, to ensure partial work is never lost
        const isSideChat = convoId.startsWith("side_conversation_") || convoId.startsWith("side_chat_");
        if (isSideChat && payload.parentConversationId) {
          const parent = conversationDb.getConversation(payload.parentConversationId);
          const side = parent?.sideConversations?.find(side => side.id === convoId);
          const live = remoteLive.get(convoId);
          if (side && live) {
            const changed = conversationDb.updateConversationUi(parent!.id, { sideConversation: { ...side, messages: live.messages, updatedAt: Date.now() } });
            if (changed && win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "conversations:changed", { conversationId: parent!.id, uiOnly: true });
          }
        } else if (!isSideChat) {
          try {
            const existingConvo = conversationDb.getConversation(convoId);
            const msgsToSave = selectAgentAutosaveMessages(existingConvo?.messages || [], remoteLive.get(convoId)?.messages || updatedMessages);
            if (msgsToSave.length > 0) {
              conversationDb.saveConversation({
                ...existingConvo,
                id: convoId,
                title: existingConvo?.title || "New Task",
                project: payload.workspacePath || "Outside Project",
                model,
                mode: payload.mode || (activeSessions.get(convoId) as any)?.mode || existingConvo?.mode || "ask_before_changes",
                updatedAt: Date.now(),
                createdAt: existingConvo?.createdAt || Date.now(),
                messages: msgsToSave,
              });

              // Notify renderer that conversations have changed
              if (win && !win.isDestroyed()) {
                sendDesktopEvent(win.webContents, "conversations:changed", { conversationId: convoId });
              }
              constDiveBridge?.broadcast("conversations:changed", { conversationId: convoId });
            }
          } catch (dbErr) {
            console.warn("[Electron Main] Failed to auto-save conversation to database:", dbErr);
          }
        }

        if (isCancelled) {
          return {
            ...agentSession.result,
            success: false,
            aborted: true,
            error: "User cancelled agent execution.",
            messages: updatedMessages,
          };
        }

        return {
          success: agentSession.result.outcome === "completed",
          ...agentSession.result,
          errorReported: eventForwarder.errorReported,
          messages: updatedMessages,
          workspacePath: targetWorkspace,
          isOutsideProject: !payload.workspacePath || payload.workspacePath === "Outside Project",
        };
      } catch (err: any) {
        return { success: false, ...agentSession.result, error: err.message, errorReported: eventForwarder.errorReported };
      } finally {
        streamBatcher.flush();
        await conversationDb.flushTranscriptEvents(convoId);
        const live = remoteLive.get(convoId);
        if (live) { remoteRevisions.set(convoId, { runId, revision: live.revision }); if (remoteRevisions.size > 200) remoteRevisions.delete(remoteRevisions.keys().next().value!); }
        remoteLive.delete(convoId);
        finishSession(agentSession);
      }
      } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : String(error) };
      } finally {
        if (pendingStarts.get(convoId) === startup) pendingStarts.delete(convoId);
      }
    };
  handleDesktopIpc("agent:send-message", (_event, payload: Parameters<typeof runAgent>[0]) => runAgent(payload));

  handleDesktopIpc(
    "agent:steer",
    async (
      _event,
      payload: {
        conversationId?: string;
        prompt: string;
        attachments?: any[];
        expectedRunId?: string;
        instructionId?: string;
        sourceSideChatId?: string;
      }
    ) => {
      const safeConvoId =
        typeof payload.conversationId === "string" && payload.conversationId.trim().length > 0
          ? payload.conversationId.trim()
          : undefined;

      let targetSession = safeConvoId ? activeSessions.get(safeConvoId) : undefined;
      requireConversationId(safeConvoId);

      if (targetSession) {
        if (payload.sourceSideChatId) {
          if (!payload.instructionId || !safeConvoId || sideParents.get(payload.sourceSideChatId) !== safeConvoId || payload.expectedRunId !== targetSession.runId) return { success: false, stale: true };
          const prior = targetSession.sideInstructions.get(payload.instructionId);
          if (prior) return { success: prior.sideChatId === payload.sourceSideChatId, status: prior.status };
          targetSession.sideInstructions.set(payload.instructionId, { sideChatId: payload.sourceSideChatId, status: "queued" });
        }
        const steered = targetSession.agent.steer(payload.prompt, payload.attachments, payload.sourceSideChatId && payload.instructionId ? { instructionId: payload.instructionId, sourceSideChatId: payload.sourceSideChatId } : undefined);
        if (!steered && payload.instructionId) targetSession.sideInstructions.delete(payload.instructionId);
        if (steered && payload.sourceSideChatId) {
          if (payload.instructionId) recordSideReceipt(payload.sourceSideChatId, payload.instructionId, "queued", targetSession.runId);
          for (const [id, question] of pendingQuestions) {
            if (question.runId === targetSession.runId) { pendingQuestions.delete(id); question.resolve({ status: "cancelled", error: "A new instruction arrived." }); }
          }
        }
        return { success: steered };
      }

      return { success: false, notRunning: true };
    }
  );

  handleDesktopIpc(
    "file:extract-pdf-text",
    async (
      _event,
      payload: { filePath?: string; bufferBase64?: string }
    ) => {
      try {
        let input: string | Buffer;
        if (payload.filePath && fs.existsSync(payload.filePath)) {
          input = payload.filePath;
        } else if (payload.bufferBase64) {
          const cleanBase64 = payload.bufferBase64.replace(/^data:[^;]+;base64,/, "");
          input = Buffer.from(cleanBase64, "base64");
        } else {
          return { success: false, error: "No file path or buffer provided" };
        }
        const res = await extractPdfText(input);
        return { success: true, text: res.text, pages: res.pages };
      } catch (err: any) {
        return { success: false, error: err.message || "Failed to extract PDF text" };
      }
    }
  );

  handleDesktopIpc(
    "file:extract-document-text",
    async (
      _event,
      payload: { filePath?: string; bufferBase64?: string; filename?: string }
    ) => {
      try {
        let input: string | Buffer;
        if (payload.filePath && fs.existsSync(payload.filePath)) {
          input = payload.filePath;
        } else if (payload.bufferBase64) {
          const cleanBase64 = payload.bufferBase64.replace(/^data:[^;]+;base64,/, "");
          input = Buffer.from(cleanBase64, "base64");
        } else {
          return { success: false, error: "No file path or buffer provided" };
        }
        const res = await extractDocumentText(input, payload.filename);
        return { success: true, text: res.text, pages: res.pages, type: res.type };
      } catch (err: any) {
        return { success: false, error: err.message || "Failed to extract document text" };
      }
    }
  );

  handleDesktopIpc(
    "file:save-attachment",
    async (
      _event,
      payload: {
        conversationId?: string;
        name: string;
        base64?: string;
        sourcePath?: string;
      }
    ) => {
      try {
        const convoId = payload.conversationId || "shared_uploads";
        const uploadDir = path.join(constBrainDir, convoId, ".user_uploaded");
        if (!fs.existsSync(uploadDir)) {
          fs.mkdirSync(uploadDir, { recursive: true });
        }

        const rawName = payload.name || "upload.bin";
        const ext = path.extname(rawName);
        let baseName = path.basename(rawName, ext).replace(/[^a-zA-Z0-9._-]/g, "_");

        // Normalize generic pasted/temporary filenames
        const isGenericName =
          !baseName ||
          baseName.toLowerCase() === "image" ||
          baseName.toLowerCase() === "blob" ||
          baseName.toLowerCase() === "pasted-image" ||
          baseName.toLowerCase() === "screenshot";
        if (isGenericName) {
          baseName = `media_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        }

        let safeName = `${baseName}${ext || ".png"}`;
        let targetPath = path.join(uploadDir, safeName);
        if (fs.existsSync(targetPath)) {
          safeName = `${baseName}_${Date.now()}${ext || ".png"}`;
          targetPath = path.join(uploadDir, safeName);
        }

        if (payload.sourcePath && fs.existsSync(payload.sourcePath)) {
          fs.copyFileSync(payload.sourcePath, targetPath);
          return { success: true, path: targetPath, filename: safeName };
        } else if (payload.base64) {
          const cleanBase64 = payload.base64.replace(/^data:[^;]+;base64,/, "");
          fs.writeFileSync(targetPath, Buffer.from(cleanBase64, "base64"));
          return { success: true, path: targetPath, filename: safeName };
        }
        return { success: false, error: "No source path or base64 provided" };
      } catch (err: any) {
        return { success: false, error: err?.message || String(err) };
      }
    }
  );

  handleDesktopIpc("file:read-as-data-url", async (_event, filePath: string) => {
    try {
      if (!filePath || !fs.existsSync(filePath)) {
        return { success: false, error: "File not found" };
      }
      const ext = path.extname(filePath).toLowerCase();
      const mimeMap: Record<string, string> = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".webp": "image/webp",
        ".bmp": "image/bmp",
        ".svg": "image/svg+xml",
        ".ico": "image/x-icon",
        ".avif": "image/avif",
        ".mp4": "video/mp4",
        ".webm": "video/webm",
        ".mov": "video/quicktime",
        ".m4v": "video/mp4",
        ".ogv": "video/ogg",
        ".mp3": "audio/mpeg",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".m4a": "audio/mp4",
        ".aac": "audio/aac",
        ".flac": "audio/flac",
        ".pdf": "application/pdf",
      };
      const mime = mimeMap[ext] || "application/octet-stream";
      const buffer = fs.readFileSync(filePath);
      return { success: true, dataUrl: `data:${mime};base64,${buffer.toString("base64")}` };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  handleDesktopIpc("agent:abort", async (_event, targetConvoId?: string) => {
    const safeConvoId =
      typeof targetConvoId === "string" && targetConvoId.trim().length > 0
        ? targetConvoId.trim()
        : undefined;

    requireConversationId(safeConvoId);
    pendingStarts.get(safeConvoId!)?.controller.abort();
    pendingStarts.delete(safeConvoId!);
    // Terminate only resources owned by the requested conversation.
    try {
      const tasks = globalTaskManager.listTasks(safeConvoId);
      for (const t of tasks) {
        if (t.status === "running") {
          globalTaskManager.killTask(t.id, safeConvoId);
        }
      }
    } catch {}

    // Terminate any active sub-agents scoped to this conversation (or all if un-scoped)
    try {
      globalSubAgentManager.killAllRunningSubAgents((id) => {
        if (win && !win.isDestroyed()) {
          const agent = globalSubAgentManager.getSubAgent(id, safeConvoId);
          sendDesktopEvent(win.webContents, "agent:stream-event", {
            type: "subagent_killed",
            conversationId: agent?.conversationId || safeConvoId,
            agentId: id,
            agent,
          });
        }
      }, safeConvoId);
    } catch {}

    const targetSession = safeConvoId ? activeSessions.get(safeConvoId) : undefined;

    // Abort the agent session but DO NOT prematurely call finishSession(targetSession).
    // The finally block in agent:send-message will cleanly call finishSession when the agent run unwinds,
    // allowing trailing tool results/telemetry to pass activeSessions.owns() checks.
    const sessionsToAbort = targetSession ? [targetSession] : !safeConvoId ? [...activeSessions.values()] : [];
    for (const session of sessionsToAbort) {
      session.agent.abort("user");
      // ask_question waits on these promises; resolve them without releasing run ownership.
      for (const [id, question] of pendingQuestions) {
        if (question.runId !== session.runId) continue;
        pendingQuestions.delete(id);
        question.resolve({ status: "cancelled", error: "User cancelled agent execution." });
      }
    }
    return { success: true };
  });

  handleDesktopIpc(
    "agent:respond-approval",
    async (
      _event,
      payload: {
        conversationId: string;
        approvalId: string;
        decision:
          | "allow_once"
          | "full_access"
          | "allow_conversation"
          | "allow_project"
          | "allow_always"
          | "deny"
          | "skip";
        feedback?: string;
      }
    ) => {
      const session = activeSessions.get(payload.conversationId);
      if (session && session.agent && typeof session.agent.resolveApproval === "function") {
        const resolved = session.agent.resolveApproval(payload.approvalId, {
          approvalId: payload.approvalId,
          decision: payload.decision,
          feedback: payload.feedback,
        });
        if (resolved) {
          return { success: true };
        }
      }
      return { success: false, error: "Active session or approval not found" };
    }
  );

  handleDesktopIpc(
    "agent:update-mode",
    async (
      _event,
      payload: { mode: "request_review" | "ask_before_changes" | "full_access"; conversationId?: string }
    ) => {
      const { mode, conversationId } = payload;
      const updated = updateSessionMode(activeSessions, requireConversationId(conversationId), mode);
      const pending = pendingStarts.get(conversationId!);
      if (pending) pending.mode = mode;

      if (conversationId) {
        try {
          const convo = conversationDb.getConversation(conversationId);
          if (convo) {
            convo.mode = mode;
            convo.updatedAt = Date.now();
            conversationDb.saveConversation(convo);
          }
        } catch {}
      }

      return { success: true, updated };
    }
  );

  handleDesktopIpc("agent:get-running-sessions", async () => {
    return Array.from(activeSessions.keys());
  });

  handleDesktopIpc("agent:get-session-snapshot", async (_event, conversationId: string, options?: { hydrate?: boolean }) => {
    const session = activeSessions.get(conversationId);
    const live = remoteLive.get(conversationId);
    const snapshot = live ? structuredClone(live) : undefined;
    if (snapshot && !options?.hydrate) snapshot.messages = [];
    return session ? { conversationId, runId: session.runId, startedAt: session.startedAt, ...session.snapshot, recentOutput: live?.text || session.snapshot.recentOutput, __remoteLive: snapshot ? { ...snapshot, runId: session.runId } : undefined, __remoteRevision: live ? { runId: session.runId, revision: live.revision } : undefined } : null;
  });
  handleDesktopIpc("agent:get-side-receipts", async (_event, sideChatId: string) => sideReceipts.get(sideChatId));

  // Conversations Database IPC Handlers
  handleDesktopIpc("usage:list", async () => conversationDb.listUsageLogs());
  handleDesktopIpc("conversations:list", async (_event, includeArchived?: boolean) => {
    return conversationDb.listConversations(includeArchived);
  });
  handleDesktopIpc("conversations:search", async (_event, query: string) => conversationDb.searchRemoteConversations(query));

  handleDesktopIpc("conversations:list-archived", async () => {
    return conversationDb.listArchivedConversations();
  });

  handleDesktopIpc("conversations:get", async (_event, id: string) => {
    return conversationDb.getConversation(id);
  });

  const broadcastLocalConversationChange = (event: Electron.IpcMainInvokeEvent, conversationId?: string) => {
    if (!(event as any).remoteRequestId) remoteDaemon.broadcast({ type: "desktop:event", channel: "conversations:changed", args: [{ conversationId }] });
    constDiveBridge?.broadcast("conversations:changed", { conversationId });
  };

  handleDesktopIpc("conversations:update-ui", async (event, id: string, patch: import("../src/lib/conversation-store").ConversationUiPatch) => {
    if (conversationDb.updateConversationUi(id, patch) && win && !win.isDestroyed()) {
      sendDesktopEvent(win.webContents, "conversations:changed", { conversationId: id, uiOnly: true, originRequestId: (event as any).remoteRequestId });
    }
    return true;
  });

  handleDesktopIpc("conversations:save", async (event, convo: ConversationRecord) => {
    const stored = conversationDb.getConversation(convo.id);
    const live = remoteLive.get(convo.id);
    if (live) {
      const mergedMessages = selectAgentAutosaveMessages(convo.messages || [], live.messages);
      convo = { ...convo, messages: mergeCanonicalTodoState(mergedMessages, live.messages) };
    } else if (stored?.messages?.length && (!Array.isArray(convo.messages) || convo.messages.length === 0)) {
      convo = { ...convo, messages: stored.messages };
    }
    // Full saves can originate from stale renderer caches. UI state has its own
    // atomic update path and must not roll back when a checkpoint is persisted.
    conversationDb.saveConversation(stored ? { ...convo, rightPaneState: stored.rightPaneState, sideConversations: stored.sideConversations } : convo);
    broadcastLocalConversationChange(event, convo.id);
    return true;
  });

  handleDesktopIpc("conversations:delete", async (event, id: string) => {
    await mcpService.releaseConversation(id);
    await conversationDb.deleteConversation(id);
    broadcastLocalConversationChange(event, id);
    return true;
  });

  handleDesktopIpc("conversations:rename", async (event, id: string, title: string) => {
    conversationDb.renameConversation(id, title);
    broadcastLocalConversationChange(event, id);
    return true;
  });

  handleDesktopIpc("conversations:archive", async (event, id: string) => {
    conversationDb.archiveConversation(id);
    broadcastLocalConversationChange(event, id);
    return true;
  });

  handleDesktopIpc("conversations:unarchive", async (event, id: string) => {
    conversationDb.unarchiveConversation(id);
    broadcastLocalConversationChange(event, id);
    return true;
  });

  handleDesktopIpc("conversations:pin", async (event, id: string, isPinned: boolean) => {
    conversationDb.pinConversation(id, isPinned);
    broadcastLocalConversationChange(event, id);
    return true;
  });

  handleDesktopIpc("conversations:pin-project", async (event, projectName: string, isPinned: boolean) => {
    conversationDb.pinProject(projectName, isPinned);
    broadcastLocalConversationChange(event);
    return true;
  });

  handleDesktopIpc("conversations:get-project-pins", async () => {
    return conversationDb.getProjectPins();
  });

  handleDesktopIpc("conversations:get-paths", async (_event, conversationId?: string, workspacePath?: string) => {
    const home = harnessHomeDir;
    const brain = path.join(home, "brain");
    const id = conversationId || "";
    const taskDbPath = path.join(home, "conversations", "conversations.db");
    const logPath = id ? path.join(brain, id, ".system_generated", "logs", "transcript_full.jsonl") : "";
    return {
      workspacePath: workspacePath || "",
      taskPath: taskDbPath,
      logPath,
      configPath: constConfigFile,
    };
  });

  handleDesktopIpc("conversations:get-transcript", async (_event, conversationId: string) => {
    if (!conversationId) return "";
    try {
      const logsDir = path.join(harnessHomeDir, "brain", conversationId, ".system_generated", "logs");
      const fullPath = path.join(logsDir, "transcript_full.jsonl");
      if (fs.existsSync(fullPath)) {
        return fs.readFileSync(fullPath, "utf-8");
      }
      const simplePath = path.join(logsDir, "transcript.jsonl");
      if (fs.existsSync(simplePath)) {
        return fs.readFileSync(simplePath, "utf-8");
      }
    } catch (err) {
      console.warn("Failed to read transcript for", conversationId, err);
    }
    return "";
  });

  handleDesktopIpc("conversations:import-legacy", async (_event, convos: ConversationRecord[]) => {
    conversationDb.importLegacyConversations(convos);
    return true;
  });


  // Rollback file mutation handler
  handleDesktopIpc(
    "agent:rollback-file",
    async (_event, payload: { record: FileMutationRecord; conversationId: string }) => {
      if (!payload?.record) {
        return { success: false, message: "No mutation record provided" };
      }
      const owner = requireConversationId(payload.conversationId);
      const known = getMutationHistory({ conversationId: owner, includeRolledBack: true }).find(record => record.id === payload.record.id)
        || conversationDb.findMutation(owner, payload.record.id);
      if (!known) return { success: false, message: "Mutation does not belong to this conversation or is no longer available" };
      if (known.rolledBack) return { success: true, message: "Mutation already rolled back" };
      const result = await rollbackFileMutation(known);
      if (result.success) known.rolledBack = true;
      return result;
    }
  );

  // Workspace directory resolution
  handleDesktopIpc(
    "workspace:resolve-path",
    async (_event, options?: { project?: string; conversationId?: string; purpose?: "terminal"; cwd?: string }) => {
      if (options?.purpose === "terminal") return terminalWorkingDirectory(options);
      return (await resolveConversationWorkspace(options)).root;
    }
  );

  // Workspace files scanning and shell open-path handlers for Mentions & Palette
  const workspaceFilesCache = new Map<string, { timestamp: number; data: any[] }>();

  handleDesktopIpc("workspace:list-files", async (_event, workspacePath?: string) => {
    if (!workspacePath || !fs.existsSync(workspacePath)) return [];
    
    // Check 15-second cache
    const cached = workspaceFilesCache.get(workspacePath);
    if (cached && Date.now() - cached.timestamp < 15000) {
      return cached.data;
    }

    try {
      const results: Array<{
        id: string;
        name: string;
        path: string;
        parentDir?: string;
        fullPath: string;
        type: "code" | "image" | "doc" | "generic";
        kind: "file" | "directory";
      }> = [];
      const ignored = new Set([
        "node_modules",
        ".git",
        "dist",
        "build",
        ".next",
        ".turbo",
        ".cache",
        "out",
        "coverage",
        "target",
        ".idea",
        ".vscode",
        ".venv",
        "__pycache__",
        ".pytest_cache",
        ".mypy_cache",
        ".gradle",
        ".DS_Store",
      ]);

      const getFileType = (ext: string): "code" | "image" | "doc" | "generic" => {
        const lower = ext.toLowerCase();
        if (
          [
            ".ts",
            ".tsx",
            ".js",
            ".jsx",
            ".json",
            ".html",
            ".css",
            ".scss",
            ".py",
            ".rs",
            ".go",
            ".c",
            ".cpp",
            ".h",
            ".sh",
            ".yaml",
            ".yml",
            ".toml",
            ".sql",
          ].includes(lower)
        ) {
          return "code";
        }
        if ([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico"].includes(lower)) {
          return "image";
        }
        if ([".md", ".txt", ".pdf", ".doc", ".docx", ".csv"].includes(lower)) {
          return "doc";
        }
        return "generic";
      };

      const MAX_DEPTH = 10;
      const MAX_ENTRIES = 5000;

      const walk = (currentDir: string, depth: number) => {
        if (depth > MAX_DEPTH || results.length >= MAX_ENTRIES) return;
        try {
          const entries = fs.readdirSync(currentDir, { withFileTypes: true });
          for (const entry of entries) {
            if (results.length >= MAX_ENTRIES) break;
            if (entry.name.startsWith(".") && entry.name !== ".env") continue;
            const fullPath = path.join(currentDir, entry.name);
            const rawRel = path.relative(workspacePath, fullPath);
            const relPath = rawRel.replace(/\\/g, "/");
            const parentRaw = path.relative(workspacePath, currentDir);
            const parentDir = parentRaw === "" || parentRaw === "." ? "" : parentRaw.replace(/\\/g, "/");

            if (entry.isDirectory()) {
              if (!ignored.has(entry.name)) {
                results.push({
                  id: fullPath,
                  name: entry.name,
                  path: relPath,
                  parentDir,
                  fullPath,
                  type: "generic",
                  kind: "directory",
                });
                walk(fullPath, depth + 1);
              }
            } else if (entry.isFile()) {
              const ext = path.extname(entry.name);
              results.push({
                id: fullPath,
                name: entry.name,
                path: relPath,
                parentDir,
                fullPath,
                type: getFileType(ext),
                kind: "file",
              });
            }
          }
        } catch {}
      };

      walk(workspacePath, 0);
      workspaceFilesCache.set(workspacePath, { timestamp: Date.now(), data: results });
      return results;
    } catch (err) {
      console.error("Failed to list workspace files:", err);
      return [];
    }
  });

  handleDesktopIpc("shell:open-path", async (_event, targetPath: string) => {
    if (!targetPath) return false;
    try {
      const res = await shell.openPath(targetPath);
      return res === "";
    } catch (err) {
      console.error("Failed to open path:", err);
      return false;
    }
  });

  handleDesktopIpc(
    "system:show-notification",
    async (_event, payload: { title: string; body: string; silent?: boolean }) => {
      try {
        if (Notification.isSupported()) {
          const notif = new Notification({
            title: payload.title || "Const Harness",
            body: payload.body || "",
            silent: payload.silent ?? false,
          });
          notif.show();
          return true;
        }
      } catch (err) {
        console.warn("[Electron Main] Could not show desktop notification:", err);
      }
      return false;
    }
  );

  handleDesktopIpc("system:open-const-folder", async () => {
    try {
      if (!fs.existsSync(constHomeDir)) {
        fs.mkdirSync(constHomeDir, { recursive: true });
      }
      await shell.openPath(constHomeDir);
      return true;
    } catch (err) {
      console.warn("[Electron Main] Could not open const folder:", err);
      return false;
    }
  });

  handleDesktopIpc("workspace:read-file", async (_event, filePath: string, workspacePath?: string) => {
    if (!filePath) return { error: "Path is required" };
    try {
      let resolvedPath = filePath;
      if (resolvedPath.startsWith("~/") || resolvedPath.startsWith("~\\")) {
        resolvedPath = path.join(os.homedir(), resolvedPath.slice(2));
      } else if (resolvedPath.startsWith("brain/") || resolvedPath.startsWith("brain\\")) {
        resolvedPath = path.join(harnessHomeDir, resolvedPath);
      } else if (!path.isAbsolute(resolvedPath) && workspacePath && fs.existsSync(workspacePath)) {
        resolvedPath = path.resolve(workspacePath, resolvedPath);
      }

      if (!fs.existsSync(resolvedPath)) {
        return { error: "File not found" };
      }
      const stat = fs.statSync(resolvedPath);
      if (stat.isDirectory()) {
        return { isDirectory: true, error: "Path is a directory" };
      }
      if (stat.size > 3 * 1024 * 1024) {
        const content = fs.readFileSync(resolvedPath, "utf-8");
        return { content: content.slice(0, 500000), truncated: true };
      }
      const content = fs.readFileSync(resolvedPath, "utf-8");
      return { content, truncated: false };
    } catch (err: any) {
      return { error: err?.message || String(err) };
    }
  });

  handleDesktopIpc(
    "workspace:read-directory",
    async (_event, dirPath?: string, workspacePath?: string) => {
      try {
        let targetDir: string;
        if (dirPath && path.isAbsolute(dirPath)) {
          targetDir = dirPath;
        } else if (dirPath && workspacePath) {
          targetDir = path.resolve(workspacePath, dirPath);
        } else if (workspacePath) {
          targetDir = path.resolve(workspacePath);
        } else {
          return [];
        }

        if (!fs.existsSync(targetDir)) return [];
        const stat = fs.statSync(targetDir);
        if (!stat.isDirectory()) return [];

        const dirents = fs.readdirSync(targetDir, { withFileTypes: true });
        const entries: Array<{
          name: string;
          path: string;
          fullPath: string;
          isDirectory: boolean;
        }> = [];

        for (const ent of dirents) {
          const fullPath = path.join(targetDir, ent.name);
          const relPath = workspacePath
            ? path.relative(workspacePath, fullPath).replace(/\\/g, "/")
            : ent.name;

          entries.push({
            name: ent.name,
            path: relPath,
            fullPath,
            isDirectory: ent.isDirectory(),
          });
        }

        entries.sort((a, b) => {
          if (a.isDirectory !== b.isDirectory) {
            return a.isDirectory ? -1 : 1;
          }
          return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
        });

        return entries;
      } catch (err) {
        console.error("[Electron Main] Failed to read directory:", err);
        return [];
      }
    }
  );

  handleDesktopIpc("shell:show-in-folder", async (_event, targetPath: string) => {
    if (!targetPath) return false;
    try {
      if (fs.existsSync(targetPath)) {
        shell.showItemInFolder(targetPath);
        return true;
      }
      return false;
    } catch (err) {
      console.error("[Electron Main] Failed to show item in folder:", err);
      return false;
    }
  });

  // ---------------------------------------------------------------------------
  // Scheduled Tasks Manager & IPC Handlers
  // ---------------------------------------------------------------------------
  scheduledTasksManager = new ScheduledTasksManager(scheduledTasksDir, {
    executeTaskRunner: async (task) => {
      // Maintain a single dedicated, persistent conversation per scheduled task
      const convoId = task.conversationId || `scheduled_${task.id}`;
      task.conversationId = convoId;

      const existingConvo = conversationDb.getConversation(convoId);
      const previousAgentMessages: AgentMessage[] = [];

      if (existingConvo && Array.isArray(existingConvo.messages)) {
        for (const m of existingConvo.messages) {
          if (!m || !m.role || !m.content) continue;
          previousAgentMessages.push({
            id: m.id,
            role: m.role as any,
            content: m.content,
            toolObservationId: m.toolObservationId,
            tool_call_id: m.tool_call_id,
            tool_calls: m.tool_calls,
            name: m.name,
            thinking: m.thinking,
            timestamp: m.createdAt || m.timestamp,
          });
        }
      }

      const config = loadUserConfig();
      const model = task.model || config.activeModel || "gemini-3.8-flash";

      const allModels = [...DEFAULT_MODELS, ...(config.customModels || [])];
      const modelDef = allModels.find((m) => m.id === model || m.displayName === model);
      const providerKey = modelDef?.provider || config.activeProvider || "const";
      const providerCfg =
        config.providers[providerKey] ||
        config.providers["const"] ||
        config.providers["const-engine"];

      let baseUrl =
        modelDef?.baseUrl || providerCfg?.baseUrl || "https://router.const.web.id/v1";
      let apiKey = providerCfg?.apiKey || "";

      if (!apiKey && (providerKey === "const" || providerKey === "const-engine")) {
        apiKey =
          lastAuthToken ||
          process.env.CONST_ROUTER_API_KEY ||
          process.env.CONST_ENGINE_API_KEY ||
          "const-local-dev-key";
      }

      const targetWorkspace = await workingDirectories.resolve(task.workspacePath, convoId, config.defaultProjectLocation);

      // Scheduled tasks run autonomously in the background with full access
      const agent = createPiHarnessAgent({
        preset: "harness",
        baseUrl,
        normalizeImage: normalizeModelImage,
        apiKey,
        model,
        externalTools: (signal) => mcpService.tools(targetWorkspace, signal, 0),
        deferNativeTools: true,
        externalToolHandler: (name, args, signal) => mcpService.execute(name, args, targetWorkspace, signal, convoId),
        nativeCapabilityEnabled: (name) => {
          const enabledInMarketplace = marketplaceService.nativeEnabled(name, targetWorkspace);
          const cfg = loadUserConfig();
          if (name === "browser-use") {
            return NATIVE_BROWSER_ENABLED && enabledInMarketplace && cfg.enableBrowserUse !== false;
          }
          return NATIVE_COMPUTER_ENABLED && enabledInMarketplace && cfg.enableComputerUse !== false;
        },
        conversationId: convoId,
        inputTypes: modelDef?.inputTypes,
        workspacePath: targetWorkspace,
        systemPrompt: workingDirectoryInstructions(targetWorkspace, path.join(constBrainDir, convoId)),
        mode: "full_access",
        thinkingLevel: "medium",
        browserHandler: async (toolName, args, context) => {
          const cfg = loadUserConfig();
          if (!NATIVE_BROWSER_ENABLED || cfg.enableBrowserUse === false) {
            return {
              result: "Browser Use is disabled in settings.",
              isError: true,
            };
          }
          return await browserController.executeTool(toolName, args, { ...context, sessionId: convoId });
        },
        computerHandler: async (toolName, args, context) => {
          const cfg = loadUserConfig();
          if (!NATIVE_COMPUTER_ENABLED || cfg.enableComputerUse === false) {
            return {
              result: "Computer Use is disabled in settings.",
              isError: true,
            };
          }
          return computerController.executeTool(toolName, args, { ...context, sessionId: convoId });
        },
      });

      const taskName = task.name || task.title || "Scheduled Task";
      const taskPrompt = task.prompt || task.instructions || "";
      const runCount = (task.runCount || 0) + 1;

      const initialMessage: AgentMessage = {
        role: "user",
        content: `[Scheduled Task: ${taskName} — Run #${runCount}]\n\n${taskPrompt}`,
        timestamp: Date.now(),
      };

      const messagesToRun: AgentMessage[] = [...previousAgentMessages, initialMessage];

      // Keep OS awake during background scheduled task execution
      let blockerId: number | null = null;
      try {
        blockerId = powerSaveBlocker.start("prevent-app-suspension");
      } catch {}

      const scheduledStream = createStreamBatcher(agentEvent => {
        if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "agent:stream-event", { ...agentEvent, conversationId: convoId, isScheduled: true });
      }, () => rendererBatchIntervalMs);
      let scheduledFailure: string | undefined;
      try {
        const updatedMessages = await agent.run(messagesToRun, (agentEvent: any) => {
          if (agentEvent.type === "run_end" && agentEvent.outcome !== "completed") scheduledFailure = agentEvent.error || "Scheduled task stopped before completion.";
          scheduledStream.forward(agentEvent);
          conversationDb.appendTranscriptEvent(convoId, agentEvent);
        }, { returnPartialOnFailure: true });

        try {
          conversationDb.saveConversation({
            id: convoId,
            title: taskName,
            project: task.workspacePath || "Outside Project",
            model,
            isScheduled: true,
            updatedAt: Date.now(),
            createdAt: existingConvo?.createdAt || Date.now(),
            messages: updatedMessages,
          });

          // Realtime notification: Notify renderer that conversations have changed
          if (win && !win.isDestroyed()) {
            sendDesktopEvent(win.webContents, "conversations:changed", { conversationId: convoId });
          }
        } catch (dbErr) {
          console.warn("[ScheduledTasks] Failed to save conversation to DB:", dbErr);
        }

        if (scheduledFailure) throw new Error(scheduledFailure);
        return { sessionId: convoId };
      } finally {
        scheduledStream.flush();
        await conversationDb.flushTranscriptEvents(convoId);
        computerController.releaseSession(convoId);
        if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) {
          try {
            powerSaveBlocker.stop(blockerId);
          } catch {}
        }
      }
    },
    onChanged: () => {
      if (win && !win.isDestroyed()) {
        sendDesktopEvent(win.webContents, "scheduled-tasks:changed");
      }
    },
  });

  scheduledTasksManager.start();

  handleDesktopIpc("scheduled-tasks:list", async () => {
    return scheduledTasksManager?.listTasks() || [];
  });

  handleDesktopIpc("scheduled-tasks:create", async (_event, data: any) => {
    return scheduledTasksManager?.createTask(data) || null;
  });

  handleDesktopIpc("scheduled-tasks:update", async (_event, data: any) => {
    return scheduledTasksManager?.updateTask(data) || null;
  });

  handleDesktopIpc("scheduled-tasks:delete", async (_event, id: string) => {
    return scheduledTasksManager?.deleteTask(id) || false;
  });

  handleDesktopIpc("scheduled-tasks:run", async (_event, id: string) => {
    if (!scheduledTasksManager) return { success: false, error: "Manager not initialized" };
    return await scheduledTasksManager.executeTask(id, "manual");
  });

  handleDesktopIpc("scheduled-tasks:history", async (_event, taskId?: string) => {
    return scheduledTasksManager?.getHistory(taskId) || [];
  });

  handleDesktopIpc("scheduled-tasks:delete-run", async (_event, id: string) => {
    return scheduledTasksManager?.deleteRun(id) || false;
  });

  // ---------------------------------------------------------------------------
  // Terminal Management IPC Handlers
  // ---------------------------------------------------------------------------
  handleDesktopIpc(
    "terminal:create",
    async (
      _event,
      options: {
        id: string;
        cwd?: string;
        project?: string;
        conversationId?: string;
        shell?: string;
        cols?: number;
        rows?: number;
      }
    ) => {
      const { id } = options;
      const owner = requireConversationId(options.conversationId);
      if (mcpShuttingDown) throw new Error("Desktop is shutting down");
      try {
        return await terminalSessions.create({ ...options, conversationId: owner, cwd: () => terminalWorkingDirectory(options) });
      } catch (err: any) {
        console.error(`[Terminal ${id}] Spawn failed:`, err);
        return { success: false, error: err.message };
      }
    }
  );

  handleDesktopIpc("terminal:write", async (_event, options: { id: string; data: string; conversationId: string }) =>
    terminalSessions.write({ ...options, conversationId: requireConversationId(options.conversationId) })
  );

  handleDesktopIpc("terminal:resize", async (_event, options: { id: string; cols: number; rows: number; conversationId: string }) =>
    terminalSessions.resize({ ...options, conversationId: requireConversationId(options.conversationId) })
  );

  handleDesktopIpc("terminal:destroy", async (_event, id: string, conversationId: string) =>
    terminalSessions.destroy(id, requireConversationId(conversationId))
  );

  // ---------------------------------------------------------------------------
  // Native Browser Control IPC Handlers (agent-browser daemon + shared profile)
  // ---------------------------------------------------------------------------
  browserController.setCallbacks({
    onStateChange: (state: ControlState) => {
      if (win && !win.isDestroyed()) {
        sendDesktopEvent(win.webContents, "browser:control-changed", state);
      }
    },
    onAiAction: (action) => {
      if (win && !win.isDestroyed()) {
        sendDesktopEvent(win.webContents, "browser:ai-action", action);
      }
    },
    onOpenTabRequest: (payload: { url: string; tabId?: string; newTab?: boolean; conversationId?: string }) => {
      if (win && !win.isDestroyed()) {
        sendDesktopEvent(win.webContents, "browser:open-tab-request", payload);
        return payload.tabId || "browser-tab-default";
      }
      return undefined;
    },
    onStopAgent: (conversationId?: string) => {
      if (conversationId) {
        activeSessions.get(conversationId)?.agent.abort();
        return;
      }
      for (const session of activeSessions.values()) {
        session.agent.abort();
      }
    },
  });

  handleDesktopIpc(
    "browser:open-session",
    async (
      _event,
      payload: {
        tabId: string;
        url?: string;
        conversationId?: string;
        viewport?: { width: number; height: number; mobile?: boolean };
        navigateIfDifferent?: boolean;
      },
    ) => {
      return await browserController.inSession(payload.conversationId, () =>
        browserController.openOrActivateTab(payload.tabId, {
          url: payload.url,
          conversationId: payload.conversationId,
          viewport: payload.viewport,
          navigateIfDifferent: payload.navigateIfDifferent,
        }),
      );
    },
  );

  handleDesktopIpc("browser:close-session", async (_event, tabId: string) => {
    return await browserController.closeTab(tabId);
  });

  handleDesktopIpc("browser:get-stream-info", async () => {
    return browserController.getStreamInfo();
  });

  handleDesktopIpc("browser:back", async (_event, tabId?: string) => {
    return await browserController.forTab(tabId, () => browserController.goBack(tabId));
  });

  handleDesktopIpc("browser:forward", async (_event, tabId?: string) => {
    return await browserController.forTab(tabId, () => browserController.goForward(tabId));
  });

  handleDesktopIpc("browser:reload", async (_event, tabId?: string, ignoreCache?: boolean) => {
    return await browserController.forTab(tabId, () => browserController.reload(tabId, Boolean(ignoreCache)));
  });

  handleDesktopIpc(
    "browser:set-viewport",
    async (_event, payload: { tabId?: string; width: number; height: number; mobile?: boolean }) => {
      return await browserController.forTab(payload?.tabId, () =>
        browserController.setViewport(payload?.tabId, payload.width, payload.height, Boolean(payload.mobile)),
      );
    },
  );

  handleDesktopIpc(
    "browser:set-zoom",
    async (_event, payload: { tabId?: string; factor: number }) => {
      return await browserController.forTab(payload?.tabId, () =>
        browserController.setZoom(payload?.tabId, payload.factor),
      );
    },
  );

  handleDesktopIpc(
    "browser:inspect-point",
    async (_event, payload: { tabId?: string; x: number; y: number }) => {
      return await browserController.forTab(payload?.tabId, () =>
        browserController.inspectPoint(payload?.tabId, payload.x, payload.y),
      );
    },
  );

  handleDesktopIpc("browser:capture-to-chat", async (_event, tabId?: string) => {
    return await browserController.forTab(tabId, () => browserController.captureToClipboardAndChat(tabId));
  });

  handleDesktopIpc("browser:reset-session", async () => {
    return await browserController.resetSession();
  });

  handleDesktopIpc(
    "browser:register-tab",
    async (_event, payload: { tabId: string; guestContentsId: number; conversationId?: string }) => {
      browserController.inSession(payload.conversationId, () => browserController.registerTab(payload.tabId, payload.guestContentsId));
      return true;
    }
  );

  handleDesktopIpc("browser:open-tab", async (_event, payload: { url: string; tabId?: string; newTab?: boolean; conversationId?: string }) => {
    if (win && !win.isDestroyed()) {
      const conversationId = payload.conversationId || (payload.tabId ? browserController.forTab(payload.tabId, () => browserController.getControl().conversationId) : undefined);
      if (payload.tabId) browserController.inSession(conversationId, () => browserController.assertTabOwnership(payload.tabId!));
      sendDesktopEvent(win.webContents, "browser:open-tab-request", { ...payload, conversationId });
      return true;
    }
    return false;
  });

  handleDesktopIpc("browser:unregister-tab", async (_event, tabId: string, guestContentsId?: number) => {
    browserController.forTab(tabId, () => browserController.unregisterTab(tabId, guestContentsId));
    return true;
  });

  handleDesktopIpc("browser:set-active-tab", async (_event, tabId: string, conversationId?: string) => {
    browserController.inSession(conversationId, () => browserController.setActiveTab(tabId));
    return true;
  });

  handleDesktopIpc("browser:list-tabs", async (_event, conversationId?: string) => {
    return browserController.inSession(conversationId, () => browserController.listTabs());
  });
  handleDesktopIpc("browser:remote-input", async (_event, input: any) => browserController.forTab(input?.tabId, () => browserController.remoteInput(input)));

  handleDesktopIpc("browser:get-control", async (_event, tabId?: string, conversationId?: string) => {
    if (conversationId) {
      return browserController.getControl(conversationId);
    }
    return browserController.forTab(tabId, () => browserController.getControl());
  });

  handleDesktopIpc("browser:take-control", async (_event, tabId?: string) => {
    return browserController.forTab(tabId, () => browserController.takeControl(tabId));
  });

  handleDesktopIpc("browser:release-control", async (_event, tabId?: string) => {
    return browserController.forTab(tabId, () => browserController.releaseControl(tabId));
  });

  handleDesktopIpc("browser:supply-secret", async (_event, text: string, tabId?: string) => {
    // Users now enter passwords/OTP directly into the live page while paused; keep IPC shim safe.
    if (typeof text === "string" && text.length) {
      await browserController.forTab(tabId, () => browserController.paste({ tabId, text }));
      return { success: true, characters: text.length };
    }
    return { success: false, characters: 0 };
  });

  handleDesktopIpc("browser:navigate", async (_event, url: string, options?: any) => {
    return await browserController.forTab(options?.tabId, () => browserController.navigate(url, options));
  });

  handleDesktopIpc("browser:snapshot", async (_event, args?: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.snapshot(args));
  });

  handleDesktopIpc("browser:click", async (_event, args: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.click(args));
  });

  handleDesktopIpc("browser:type", async (_event, args: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.type(args));
  });

  handleDesktopIpc("browser:key", async (_event, args: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.key(args));
  });

  handleDesktopIpc("browser:scroll", async (_event, args: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.scroll(args));
  });

  handleDesktopIpc("browser:screenshot", async (_event, args?: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.screenshot(args));
  });

  handleDesktopIpc("browser:console", async (_event, args?: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.readConsoleAndNetwork(args));
  });

  handleDesktopIpc("browser:evaluate", async (_event, args: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.evaluate(args));
  });

  handleDesktopIpc("browser:wait-for", async (_event, args: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.waitFor(args));
  });

  handleDesktopIpc("browser:verify-text", async (_event, args: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.verifyText(args));
  });

  handleDesktopIpc("browser:find", async (_event, args: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.find(args));
  });

  handleDesktopIpc("browser:hover", async (_event, args: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.hover(args));
  });

  handleDesktopIpc("browser:paste", async (_event, args: any) => {
    return await browserController.forTab(args?.tabId, () => browserController.paste(args));
  });

  handleDesktopIpc("browser:get-allowed-domains", async () => {
    return browserController.getAllowedDomains();
  });

  handleDesktopIpc("browser:set-allowed-domains", async (_event, domains: string[]) => {
    browserController.setAllowedDomains(Array.isArray(domains) ? domains : []);
    return browserController.getAllowedDomains();
  });

  constDiveBridge = new ConstHarnessBridgeServer({
    harnessHomeDir,
    version: app.getVersion(),
    handlers: {
      getAiUsage: async (forceRefresh: boolean) => {
        const hubSnap = hubStatusBridge?.getSnapshot();
        const constEntry = {
          id: "const-router",
          name: "Const Harness",
          shortName: "Const",
          connected: Boolean(hubSnap?.loggedIn || lastAuthToken),
          email: hubSnap?.account?.email,
          availableUsd: hubSnap?.credits?.availableUsd,
          windows: constRouterQuotaSnapshot?.windows || [],
          updatedAt: hubSnap?.credits?.updatedAt || constRouterQuotaSnapshot?.updatedAt,
        };
        const subProviders = oauthSubscriptionManager.listProviders();
        const subResults = await Promise.allSettled(
          subProviders.map(async (p) => {
            const quota = p.status.connected
              ? await oauthSubscriptionManager.getRateLimits(p.id, Boolean(forceRefresh)).catch(() => p.status.quota ?? null)
              : null;
            return {
              id: p.id,
              name: p.name,
              shortName: p.shortName,
              connected: p.status.connected,
              email: p.status.email,
              planType: quota?.planType || p.status.planType,
              windows: quota?.windows || p.status.quota?.windows || [],
              updatedAt: quota?.updatedAt || p.status.quota?.updatedAt,
            };
          }),
        );
        const oauthEntries = subResults.map((res, idx) =>
          res.status === "fulfilled"
            ? res.value
            : {
                id: subProviders[idx]!.id,
                name: subProviders[idx]!.name,
                shortName: subProviders[idx]!.shortName,
                connected: subProviders[idx]!.status.connected,
                email: subProviders[idx]!.status.email,
                planType: subProviders[idx]!.status.planType,
                windows: subProviders[idx]!.status.quota?.windows || [],
                updatedAt: subProviders[idx]!.status.quota?.updatedAt,
              },
        );
        return {
          providers: [constEntry, ...oauthEntries],
          fetchedAt: Date.now(),
        };
      },
      getChatBootstrap: async () => {
        const cfg = loadUserConfig();
        const convos = conversationDb.listConversations(false);
        const projectSet = new Set<string>(["Outside Project"]);
        for (const c of convos) {
          if (c.project && c.project !== "Outside Project" && fs.existsSync(c.project)) {
            projectSet.add(c.project);
          }
        }
        const models = (await listAvailableModels()).map((m: any) => ({
          id: m.id,
          displayName: m.displayName || m.name || m.id,
          provider: m.provider,
          providerName: m.providerName,
          supportsThinking: Boolean(m.supportsThinking),
          thinkingLevels: Array.isArray(m.thinkingLevels) ? m.thinkingLevels : undefined,
          defaultThinkingLevel: typeof m.defaultThinkingLevel === "string" ? m.defaultThinkingLevel : undefined,
          inputTypes: Array.isArray(m.inputTypes) ? m.inputTypes : undefined,
        }));
        return {
          projects: Array.from(projectSet),
          activeProject: convos[0]?.project || "Outside Project",
          models,
          activeModel: cfg.activeModel || DEFAULT_ROUTER_MODEL_ID,
          defaultPermission: (cfg.defaultPermission as any) || "ask_before_changes",
          recentConversations: convos.slice(0, 8).map((c) => ({
            id: c.id,
            title: c.title || "Untitled",
            project: c.project || "Outside Project",
            model: c.model,
            mode: (c.mode as any) || "ask_before_changes",
            updatedAt: c.updatedAt,
          })),
        };
      },
      getConversation: (id: string) => conversationDb.getConversation(id),
      saveConversation: (convo: ConversationRecord) => {
        const stored = conversationDb.getConversation(convo.id);
        const live = remoteLive.get(convo.id);
        if (live) {
          const mergedMessages = selectAgentAutosaveMessages(convo.messages || [], live.messages);
          convo = { ...convo, messages: mergeCanonicalTodoState(mergedMessages, live.messages) };
        } else if (stored?.messages?.length && (!Array.isArray(convo.messages) || convo.messages.length === 0)) {
          convo = { ...convo, messages: stored.messages };
        }
        conversationDb.saveConversation(stored ? { ...convo, rightPaneState: stored.rightPaneState, sideConversations: stored.sideConversations } : convo);
        if (win && !win.isDestroyed()) {
          sendDesktopEvent(win.webContents, "conversations:changed", { conversationId: convo.id });
        }
        remoteDaemon.broadcast({ type: "desktop:event", channel: "conversations:changed", args: [{ conversationId: convo.id }] });
        constDiveBridge?.broadcast("conversations:changed", { conversationId: convo.id });
        return true;
      },
      getSessionSnapshot: (conversationId: string, options?: { hydrate?: boolean }) => {
        const session = activeSessions.get(conversationId);
        const live = remoteLive.get(conversationId);
        const snapshot = live ? structuredClone(live) : undefined;
        if (snapshot && !options?.hydrate) snapshot.messages = [];
        return session
          ? {
              conversationId,
              runId: session.runId,
              startedAt: session.startedAt,
              ...session.snapshot,
              recentOutput: live?.text || session.snapshot.recentOutput,
              __remoteLive: snapshot ? { ...snapshot, runId: session.runId } : undefined,
              __remoteRevision: live ? { runId: session.runId, revision: live.revision } : undefined,
            }
          : null;
      },
      chatSend: async (payload: {
        prompt: string;
        conversationId?: string;
        project?: string;
        model?: string;
        mode?: "request_review" | "ask_before_changes" | "full_access";
        thinkingLevel?: string;
        attachments?: any[];
        editFromIndex?: number;
        runIntent?: string;
      }) => {
        const text = (payload.prompt || "").trim();
        const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
        if (!text && attachments.length === 0) {
          return { success: false, error: "Message cannot be empty." };
        }
        const convoId =
          payload.conversationId?.trim() ||
          `conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const existing = conversationDb.getConversation(convoId);
        const cfg = loadUserConfig();
        const workspacePath = payload.project || existing?.project || "Outside Project";
        const chosenModel = payload.model || existing?.model || cfg.activeModel || DEFAULT_ROUTER_MODEL_ID;
        const permissionMode = (payload.mode || existing?.mode || cfg.defaultPermission || "ask_before_changes") as
          | "request_review"
          | "ask_before_changes"
          | "full_access";
        const priorMessages =
          typeof payload.editFromIndex === "number" && payload.editFromIndex >= 0
            ? (existing?.messages || []).slice(0, payload.editFromIndex)
            : existing?.messages || [];
        const userMsg: any = {
          id: `msg_${Date.now()}`,
          role: "user",
          content: text,
          ...(attachments.length > 0 ? { attachments } : {}),
          timestamp: Date.now(),
        };
        const messages = [...priorMessages, userMsg] as AgentMessage[];
        conversationDb.saveConversation({
          ...existing,
          id: convoId,
          title:
            existing?.title && existing.title !== "New Task"
              ? existing.title
              : (text || attachments[0]?.name || "New Task").slice(0, 72),
          project: workspacePath,
          createdAt: existing?.createdAt || Date.now(),
          updatedAt: Date.now(),
          messages,
          model: chosenModel,
          mode: permissionMode,
        });
        if (win && !win.isDestroyed()) {
          sendDesktopEvent(win.webContents, "conversations:changed", { conversationId: convoId });
        }
        constDiveBridge?.broadcast("conversations:changed", { conversationId: convoId });

        const hasImageAttachment = messages.some(
          (m: any) =>
            m?.role === "user" &&
            Array.isArray(m?.attachments) &&
            m.attachments.some((att: any) => att?.type === "image"),
        );
        const modelMeta = hasImageAttachment
          ? ((await listAvailableModels()).find((m: any) => m.id === chosenModel) as any)
          : undefined;
        const supportsImage = !modelMeta?.inputTypes || modelMeta.inputTypes.includes("image");
        const runMessages = messages.map((m: any) => {
          if (m?.role !== "user" || !Array.isArray(m?.attachments) || m.attachments.length === 0) {
            return m;
          }
          const attLines = m.attachments.map((att: any) => {
            const pInfo = att.path ? ` [Path: ${att.path}]` : "";
            const pgInfo = att.pages ? ` [${att.pages} pages]` : "";
            return `- ${String(att.type || "file").toUpperCase()}: "${att.name}"${pgInfo}${pInfo}`;
          });
          let fullText = String(m.content || "").trim() || "Please analyze the attached file(s).";
          fullText = `${fullText}\n\n[Attached media / Lampiran media:\n${attLines.join("\n")}]`;
          for (const att of m.attachments) {
            if (typeof att?.textContent === "string" && att.textContent.trim()) {
              const label = att.type === "audio" ? "AUDIO TRANSCRIPT" : "DOCUMENT ATTACHMENT";
              fullText += `\n\n--- ${label}: "${att.name}"${att.path ? ` (Path: ${att.path})` : ""} ---\n${att.textContent.trim()}\n--- END ATTACHMENT: "${att.name}" ---`;
            }
          }
          const imageParts: Array<{ type: "image_url"; image_url: { url: string } }> = [];
          if (supportsImage) {
            for (const att of m.attachments) {
              if (att?.type === "image" && typeof att.base64 === "string" && att.base64.startsWith("data:")) {
                imageParts.push({ type: "image_url", image_url: { url: att.base64 } });
              }
            }
          }
          if (imageParts.length > 0) {
            return {
              ...m,
              content: [{ type: "text", text: fullText }, ...imageParts],
            };
          }
          return { ...m, content: fullText };
        }) as AgentMessage[];

        void runAgent({
          messages: runMessages,
          conversationId: convoId,
          model: chosenModel,
          workspacePath,
          mode: permissionMode,
          runIntent: (payload.runIntent as any) || "default",
          thinkingLevel: payload.thinkingLevel,
          authToken: lastAuthToken || undefined,
          syncRemoteMessages: messages,
        }).catch((err) => {
          console.warn("[ConstDive Bridge] runAgent failed:", err);
        });
        return {
          success: true,
          conversationId: convoId,
          runId: activeSessions.get(convoId)?.runId,
        };
      },
      chatAbort: (conversationId: string) => {
        const safeId = conversationId?.trim();
        if (!safeId) return false;
        pendingStarts.get(safeId)?.controller.abort();
        pendingStarts.delete(safeId);
        try {
          for (const t of globalTaskManager.listTasks(safeId)) {
            if (t.status === "running") globalTaskManager.killTask(t.id, safeId);
          }
          globalSubAgentManager.killAllRunningSubAgents((id) => {
            const agent = globalSubAgentManager.getSubAgent(id, safeId);
            const ev = { type: "subagent_killed", conversationId: agent?.conversationId || safeId, agentId: id, agent };
            if (win && !win.isDestroyed()) sendDesktopEvent(win.webContents, "agent:stream-event", ev);
            constDiveBridge?.broadcast("agent:stream-event", ev);
          }, safeId);
        } catch {}
        const session = activeSessions.get(safeId);
        if (session) {
          session.agent.abort("user");
          for (const [id, q] of pendingQuestions) {
            if (q.runId !== session.runId) continue;
            pendingQuestions.delete(id);
            q.resolve({ status: "cancelled", error: "User cancelled agent execution." });
          }
        }
        return true;
      },
      steerAgent: (payload: {
        conversationId?: string;
        prompt: string;
        attachments?: any[];
        expectedRunId?: string;
        instructionId?: string;
        sourceSideChatId?: string;
      }) => {
        const safeConvoId =
          typeof payload.conversationId === "string" && payload.conversationId.trim().length > 0
            ? payload.conversationId.trim()
            : undefined;
        const targetSession = safeConvoId ? activeSessions.get(safeConvoId) : undefined;
        requireConversationId(safeConvoId);
        if (targetSession) {
          if (payload.sourceSideChatId) {
            if (!payload.instructionId || !safeConvoId || sideParents.get(payload.sourceSideChatId) !== safeConvoId || payload.expectedRunId !== targetSession.runId) {
              return { success: false, stale: true };
            }
            const prior = targetSession.sideInstructions.get(payload.instructionId);
            if (prior) return { success: prior.sideChatId === payload.sourceSideChatId, status: prior.status };
            targetSession.sideInstructions.set(payload.instructionId, { sideChatId: payload.sourceSideChatId, status: "queued" });
          }
          const steered = targetSession.agent.steer(
            payload.prompt,
            payload.attachments,
            payload.sourceSideChatId && payload.instructionId
              ? { instructionId: payload.instructionId, sourceSideChatId: payload.sourceSideChatId }
              : undefined,
          );
          if (!steered && payload.instructionId) targetSession.sideInstructions.delete(payload.instructionId);
          if (steered && payload.sourceSideChatId) {
            if (payload.instructionId) recordSideReceipt(payload.sourceSideChatId, payload.instructionId, "queued", targetSession.runId);
            for (const [id, question] of pendingQuestions) {
              if (question.runId === targetSession.runId) {
                pendingQuestions.delete(id);
                question.resolve({ status: "cancelled", error: "A new instruction arrived." });
              }
            }
          }
          return { success: steered };
        }
        return { success: false, notRunning: true };
      },
      updateMode: (payload: { mode: "request_review" | "ask_before_changes" | "full_access"; conversationId?: string }) => {
        const { mode, conversationId } = payload;
        const updated = updateSessionMode(activeSessions, requireConversationId(conversationId), mode);
        const pending = pendingStarts.get(conversationId!);
        if (pending) pending.mode = mode;
        if (conversationId) {
          try {
            const convo = conversationDb.getConversation(conversationId);
            if (convo) {
              convo.mode = mode;
              convo.updatedAt = Date.now();
              conversationDb.saveConversation(convo);
            }
          } catch {}
        }
        return { success: true, updated };
      },
      respondApproval: (
        conversationId: string,
        approvalId: string,
        decision: "allow_once" | "full_access" | "deny",
        feedback?: string,
      ) => {
        const session = activeSessions.get(conversationId);
        if (session?.agent && typeof session.agent.resolveApproval === "function") {
          const ok = Boolean(
            session.agent.resolveApproval(approvalId, {
              approvalId,
              decision,
              ...(feedback ? { feedback } : {}),
            }),
          );
          if (ok && decision === "full_access") {
            try {
              if (typeof session.agent.updateMode === "function") {
                session.agent.updateMode("full_access");
              }
              const stored = conversationDb.getConversation(conversationId);
              if (stored) {
                conversationDb.saveConversation({
                  ...stored,
                  mode: "full_access",
                  updatedAt: Date.now(),
                });
              }
            } catch {}
          }
          return ok;
        }
        return false;
      },
      chatAnswerQuestion: (toolCallId: string, answer: unknown) => {
        const q = pendingQuestions.get(toolCallId);
        if (!q) return false;
        pendingQuestions.delete(toolCallId);
        q.resolve(answer);
        return true;
      },
      focusConversation: (conversationId: string) => {
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
          sendDesktopEvent(win.webContents, "harness:focus-conversation-ui", conversationId);
          return true;
        }
        return false;
      },
      openSettings: (tab?: string) => {
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
          sendDesktopEvent(win.webContents, "harness:open-settings-tab", tab || "general");
          return true;
        }
        return false;
      },
      saveAttachment: async (payload: {
        conversationId?: string;
        name: string;
        base64?: string;
        sourcePath?: string;
      }) => {
        try {
          const convoId = payload.conversationId || "shared_uploads";
          const uploadDir = path.join(constBrainDir, convoId, ".user_uploaded");
          if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
          }
          const rawName = payload.name || "upload.bin";
          const ext = path.extname(rawName);
          let baseName = path.basename(rawName, ext).replace(/[^a-zA-Z0-9._-]/g, "_");
          const isGenericName =
            !baseName ||
            baseName.toLowerCase() === "image" ||
            baseName.toLowerCase() === "blob" ||
            baseName.toLowerCase() === "pasted-image" ||
            baseName.toLowerCase() === "screenshot";
          if (isGenericName) {
            baseName = `media_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
          }
          let safeName = `${baseName}${ext || ".png"}`;
          let targetPath = path.join(uploadDir, safeName);
          if (fs.existsSync(targetPath)) {
            safeName = `${baseName}_${Date.now()}${ext || ".png"}`;
            targetPath = path.join(uploadDir, safeName);
          }
          if (payload.sourcePath && fs.existsSync(payload.sourcePath)) {
            fs.copyFileSync(payload.sourcePath, targetPath);
            return { success: true, path: targetPath, filename: safeName };
          } else if (payload.base64) {
            const cleanBase64 = payload.base64.replace(/^data:[^;]+;base64,/, "");
            fs.writeFileSync(targetPath, Buffer.from(cleanBase64, "base64"));
            return { success: true, path: targetPath, filename: safeName };
          }
          return { success: false, error: "No source path or base64 provided" };
        } catch (err: any) {
          return { success: false, error: err?.message || String(err) };
        }
      },
      extractDocumentText: async (payload: { filePath?: string; bufferBase64?: string; filename?: string }) => {
        try {
          let input: string | Buffer;
          if (payload.filePath && fs.existsSync(payload.filePath)) {
            input = payload.filePath;
          } else if (payload.bufferBase64) {
            const cleanBase64 = payload.bufferBase64.replace(/^data:[^;]+;base64,/, "");
            input = Buffer.from(cleanBase64, "base64");
          } else {
            return { success: false, error: "No file path or buffer provided" };
          }
          const res = await extractDocumentText(input, payload.filename);
          return { success: true, text: res.text, pages: res.pages, type: res.type };
        } catch (err: any) {
          return { success: false, error: err.message || "Failed to extract document text" };
        }
      },
      extractPdfText: async (payload: { filePath?: string; bufferBase64?: string }) => {
        try {
          let input: string | Buffer;
          if (payload.filePath && fs.existsSync(payload.filePath)) {
            input = payload.filePath;
          } else if (payload.bufferBase64) {
            const cleanBase64 = payload.bufferBase64.replace(/^data:[^;]+;base64,/, "");
            input = Buffer.from(cleanBase64, "base64");
          } else {
            return { success: false, error: "No file path or buffer provided" };
          }
          const res = await extractPdfText(input);
          return { success: true, text: res.text, pages: res.pages };
        } catch (err: any) {
          return { success: false, error: err.message || "Failed to extract PDF text" };
        }
      },
    },
  });
  void constDiveBridge.start().catch((err) => {
    console.warn("[ConstDive Bridge] Startup error:", err);
  });

  createWindow();

  restoreSavedRemoteSession();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
      restoreSavedRemoteSession();
    }
  });
});

app.on("window-all-closed", () => {
  stopLoopbackAuthServer();
  scheduledTasksManager?.stop();
  terminalSessions.destroyAll();
  if (process.platform !== "darwin") {
    app.quit();
  }
});

