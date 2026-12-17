export type NotchShape = "notch" | "pill";
export type NotchPosition = "top_left" | "top_center" | "top_right";
export type ConstDiveThemeMode = "system" | "dark" | "light";
export type ConstDiveLanguage = "en" | "id" | "ja" | "zh" | "es";

export type NotchTabId =
  | "chat"
  | "usage"
  | "controls"
  | "media"
  | "system"
  | "timer"
  | "notes"
  | "clipboard"
  | "shelf"
  | "calendar";

export type LiveActivityKind =
  | "songs"
  | "wifi"
  | "bluetooth"
  | "charging"
  | "reminders"
  | "downloads"
  | "calls"
  | "lock_keys"
  | "coding_agents";

export const ALL_NOTCH_TABS: readonly NotchTabId[] = [
  "chat",
  "usage",
  "controls",
  "media",
  "system",
  "timer",
  "notes",
  "clipboard",
  "shelf",
  "calendar",
] as const;

export interface NotchAiUsageWindow {
  label: string;
  usedPercent?: number;
  remainingPercent?: number;
  resetsAt?: number;
  detail?: string;
}

export interface NotchAiUsageProvider {
  id: string;
  name: string;
  shortName: string;
  connected: boolean;
  email?: string;
  planType?: string;
  availableUsd?: number;
  windows: NotchAiUsageWindow[];
  updatedAt?: number;
}

export interface NotchAiUsageResponse {
  providers: NotchAiUsageProvider[];
  fetchedAt: number;
  harnessConnected?: boolean;
}

export type NotchChatPermissionMode =
  | "request_review"
  | "ask_before_changes"
  | "full_access";

export type NotchApprovalDecision = "allow_once" | "full_access" | "deny";

export interface NotchChatModelOption {
  id: string;
  displayName: string;
  provider?: string;
  providerName?: string;
  supportsThinking?: boolean;
  thinkingLevels?: string[];
  defaultThinkingLevel?: string;
  inputTypes?: string[];
}

export interface NotchChatAttachment {
  id: string;
  name: string;
  size: number;
  type:
    | "image"
    | "video"
    | "audio"
    | "pdf"
    | "markdown"
    | "code"
    | "document"
    | "presentation"
    | "spreadsheet"
    | "other";
  url?: string;
  base64?: string;
  path?: string;
  textContent?: string;
  pages?: number;
}

export interface NotchChatAgentOption {
  id: CliAgentId;
  name: string;
  shortName: string;
  providerBrand: string;
  source: "harness" | "cli";
}

export interface NotchChatSendPayload {
  agentId?: CliAgentId;
  conversationId?: string;
  prompt: string;
  project?: string;
  model?: string;
  thinkingLevel?: string;
  mode?: NotchChatPermissionMode;
  runIntent?: "default" | "plan" | "goal";
  attachments?: NotchChatAttachment[];
  editFromIndex?: number;
}

export interface NotchChatConversationSummary {
  id: string;
  agentId?: CliAgentId;
  title: string;
  project: string;
  model?: string;
  mode?: NotchChatPermissionMode;
  updatedAt: number;
}

export interface NotchChatBootstrap {
  projects: string[];
  activeProject: string;
  models: NotchChatModelOption[];
  activeModel: string;
  defaultPermission?: NotchChatPermissionMode;
  recentConversations: NotchChatConversationSummary[];
  harnessConnected?: boolean;
  activeAgent?: CliAgentId;
  availableAgents?: NotchChatAgentOption[];
}

export type CliAgentId =
  | "const-harness"
  | "claude"
  | "codex"
  | "omp"
  | "opencode"
  | "gemini";

export type CliAgentStatus =
  | "connected"
  | "ready"
  | "needs_login"
  | "not_installed"
  | "offline";

export interface CliAgentUsageWindow {
  label: string;
  windowLabel?: string;
  usedPercent?: number;
  remainingPercent?: number;
  detail?: string;
  resetsAt?: number;
  status?: "ok" | "warning" | "exhausted" | "unknown";
}

export interface CliAgentAccountDetail {
  provider: string;
  providerLabel: string;
  accountLabel: string;
  authType: "oauth" | "api_key" | "env";
  planType?: string;
  orgName?: string;
  status?: "active" | "disabled" | "warning" | "exhausted";
  savedResets?: number;
  windows: CliAgentUsageWindow[];
}

export interface CliAgentDetails {
  id: CliAgentId;
  fetchedAt: number;
  accounts: CliAgentAccountDetail[];
  error?: string;
}

export interface CliAgentInfo {
  id: CliAgentId;
  name: string;
  providerBrand: string;
  binary: string;
  installPackage: string;
  installCommand: string;
  loginCommand: string;
  installed: boolean;
  version?: string;
  loggedIn: boolean;
  authHint?: string;
  status: CliAgentStatus;
  accountCount?: number;
  providers?: string[];
}

export interface OptionalAccountSnapshot {
  status: "unauthenticated" | "authenticated";
  user: {
    name: string;
    email: string | null;
    image: string | null;
  } | null;
  encryptionAvailable: boolean;
}

export const ALL_LIVE_ACTIVITIES: readonly LiveActivityKind[] = [
  "songs",
  "wifi",
  "bluetooth",
  "charging",
  "reminders",
  "downloads",
  "calls",
  "lock_keys",
  "coding_agents",
] as const;

export interface ConstDiveConfig {
  enabled: boolean;
  shape: NotchShape;
  position: NotchPosition;
  expandOnHover: boolean;
  autoHide: boolean;
  fullscreenAutoHide: boolean;
  minimizeToTrayOnClose: boolean;
  reduceMotion: boolean;
  use24hClock: boolean;
  showClockInCollapsed: boolean;
  detectExternalCodingAgents: boolean;
  themeMode: ConstDiveThemeMode;
  language: ConstDiveLanguage;
  launchAtLogin: boolean;
  tabs: Record<NotchTabId, boolean>;
  liveActivities: Record<LiveActivityKind, boolean>;
}

export interface NotchNote {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
}

export interface ClipboardEntry {
  id: string;
  text: string;
  copiedAt: number;
}

export interface ShelfItem {
  id: string;
  name: string;
  path: string;
  sizeBytes?: number;
  isDirectory?: boolean;
  addedAt: number;
}

export interface CalendarEvent {
  id: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM or "" for all day
  title: string;
  reminded10m?: boolean;
  remindedNow?: boolean;
}

export interface PersistedConstDiveData {
  notes: NotchNote[];
  calendarEvents: CalendarEvent[];
  shelfItems: ShelfItem[];
}

export interface MediaState {
  active: boolean;
  playing: boolean;
  title: string;
  artist: string;
  album: string;
  sourceApp: string;
  positionSecs: number;
  durationSecs: number;
  canNext: boolean;
  canPrev: boolean;
  canSeek: boolean;
  artworkDataUrl?: string;
}

export interface WifiState {
  available?: boolean;
  connected: boolean;
  ssid?: string;
  signalPercent?: number;
  interfaceName?: string;
}

export interface AudioOutputDeviceState {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface AppAudioSessionState {
  pid: number;
  name: string;
  volumePercent: number;
  muted: boolean;
}

export interface SystemControlsState {
  volumeSupported: boolean;
  volumePercent: number;
  muted: boolean;
  micMuteSupported: boolean;
  micMuted: boolean;
  outputDevices: AudioOutputDeviceState[];
  appSessions: AppAudioSessionState[];
  brightnessSupported: boolean;
  brightnessPercent?: number;
  wifiAvailable: boolean;
  wifiEnabled?: boolean;
  bluetoothAvailable: boolean;
  bluetoothEnabled?: boolean;
  keepAwake: boolean;
}

export type ConstDiveControlAction =
  | "set_volume"
  | "toggle_mute"
  | "toggle_mic_mute"
  | "set_audio_output"
  | "set_app_volume"
  | "toggle_app_mute"
  | "set_brightness"
  | "toggle_wifi"
  | "toggle_bluetooth"
  | "toggle_keep_awake"
  | "refresh_controls";

export function createDefaultSystemControlsState(): SystemControlsState {
  return {
    volumeSupported: false,
    volumePercent: 0,
    muted: false,
    micMuteSupported: false,
    micMuted: false,
    outputDevices: [],
    appSessions: [],
    brightnessSupported: false,
    wifiAvailable: false,
    bluetoothAvailable: false,
    keepAwake: false,
  };
}

export interface BluetoothDeviceState {
  name: string;
  address: string;
  connected: boolean;
  kind: string;
  batteryPercent?: number;
}

export interface PowerState {
  present: boolean;
  percent: number;
  charging: boolean;
  acOnline: boolean;
  energySaver: boolean;
  remainingSecs?: number;
}

export interface CallsPrivacyState {
  micActive: boolean;
  camActive: boolean;
  micApps: string[];
  camApps: string[];
  callActive: boolean;
  callApp?: string;
  startedAt?: number;
}

export interface LockKeysState {
  capsLock: boolean;
  numLock: boolean;
}

export interface SystemTelemetryState {
  cpuPercent: number;
  memUsedMb: number;
  memTotalMb: number;
  memPercent: number;
  diskUsedPercent: number;
  netRxKbps: number;
  netTxKbps: number;
  uptimeSecs: number;
  cpuHistory: number[];
  memHistory: number[];
  netHistory: number[];
}

export interface CodingAgentPendingApproval {
  approvalId: string;
  toolName: string;
  command?: string;
  description?: string;
  targetFile?: string;
  createdAt: number;
}

export interface CodingAgentSession {
  id: string;
  source: "harness" | "external";
  providerBrand?: string;
  conversationId?: string;
  runId?: string;
  name: string;
  objective: string;
  status:
    | "running"
    | "calling_tool"
    | "waiting_approval"
    | "waiting_question"
    | "error";
  activeTool?: string;
  startedAt: number;
  instanceCount?: number;
  pendingApproval?: CodingAgentPendingApproval | null;
}

export interface LiveActivityBanner {
  id: string;
  kind: LiveActivityKind;
  title: string;
  subtitle?: string;
  badge?: string;
  filePath?: string;
  eventId?: string;
  expiresAt?: number;
  createdAt: number;
}

export interface SensorHealthInfo {
  platform: string;
  nativeHelperSupported: boolean;
  nativeHelperConnected: boolean;
  nativeHelperError?: string;
}

export interface NotchSnapshot {
  config: ConstDiveConfig;
  theme: "dark" | "light";
  language: string;
  fullscreenActive: boolean;
  media: MediaState;
  wifi: WifiState;
  bluetoothDevices: BluetoothDeviceState[];
  power: PowerState;
  callsPrivacy: CallsPrivacyState;
  lockKeys: LockKeysState;
  system: SystemTelemetryState;
  controls: SystemControlsState;
  codingAgents: CodingAgentSession[];
  activeBanner: LiveActivityBanner | null;
  notes: NotchNote[];
  clipboardHistory: ClipboardEntry[];
  shelfItems: ShelfItem[];
  calendarEvents: CalendarEvent[];
  sensors: SensorHealthInfo;
}

export function createDefaultConstDiveConfig(): ConstDiveConfig {
  return {
    enabled: true,
    shape: "notch",
    position: "top_center",
    expandOnHover: false,
    autoHide: false,
    fullscreenAutoHide: true,
    minimizeToTrayOnClose: true,
    reduceMotion: false,
    use24hClock: true,
    showClockInCollapsed: true,
    detectExternalCodingAgents: false,
    themeMode: "system",
    language: "en",
    launchAtLogin: false,
    tabs: {
      chat: true,
      usage: true,
      controls: true,
      media: true,
      system: true,
      timer: true,
      notes: true,
      clipboard: true,
      shelf: true,
      calendar: true,
    },
    liveActivities: {
      songs: true,
      wifi: true,
      bluetooth: true,
      charging: true,
      reminders: true,
      downloads: true,
      calls: true,
      lock_keys: true,
      coding_agents: true,
    },
  };
}

export function createDefaultPersistedData(): PersistedConstDiveData {
  return {
    notes: [],
    calendarEvents: [],
    shelfItems: [],
  };
}

export function mergeConstDiveConfig(
  base: ConstDiveConfig,
  patch?: Partial<ConstDiveConfig> | null,
): ConstDiveConfig {
  if (!patch || typeof patch !== "object") return base;
  const shape: NotchShape =
    patch.shape === "pill" || patch.shape === "notch" ? patch.shape : base.shape;
  const position: NotchPosition =
    patch.position === "top_left" ||
    patch.position === "top_center" ||
    patch.position === "top_right"
      ? patch.position
      : base.position;
  const themeMode: ConstDiveThemeMode =
    patch.themeMode === "system" ||
    patch.themeMode === "dark" ||
    patch.themeMode === "light"
      ? patch.themeMode
      : base.themeMode;
  const language: ConstDiveLanguage =
    patch.language === "en" ||
    patch.language === "id" ||
    patch.language === "ja" ||
    patch.language === "zh" ||
    patch.language === "es"
      ? patch.language
      : base.language;

  const tabs = { ...base.tabs };
  if (patch.tabs && typeof patch.tabs === "object") {
    for (const key of ALL_NOTCH_TABS) {
      if (typeof patch.tabs[key] === "boolean") {
        tabs[key] = patch.tabs[key];
      }
    }
  }

  const liveActivities = { ...base.liveActivities };
  if (patch.liveActivities && typeof patch.liveActivities === "object") {
    for (const key of ALL_LIVE_ACTIVITIES) {
      if (typeof patch.liveActivities[key] === "boolean") {
        liveActivities[key] = patch.liveActivities[key];
      }
    }
  }

  return {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : base.enabled,
    shape,
    position,
    expandOnHover:
      typeof patch.expandOnHover === "boolean"
        ? patch.expandOnHover
        : base.expandOnHover,
    autoHide: typeof patch.autoHide === "boolean" ? patch.autoHide : base.autoHide,
    fullscreenAutoHide:
      typeof patch.fullscreenAutoHide === "boolean"
        ? patch.fullscreenAutoHide
        : base.fullscreenAutoHide,
    minimizeToTrayOnClose:
      typeof patch.minimizeToTrayOnClose === "boolean"
        ? patch.minimizeToTrayOnClose
        : base.minimizeToTrayOnClose,
    reduceMotion:
      typeof patch.reduceMotion === "boolean"
        ? patch.reduceMotion
        : base.reduceMotion,
    use24hClock:
      typeof patch.use24hClock === "boolean"
        ? patch.use24hClock
        : base.use24hClock,
    showClockInCollapsed:
      typeof patch.showClockInCollapsed === "boolean"
        ? patch.showClockInCollapsed
        : base.showClockInCollapsed,
    detectExternalCodingAgents:
      typeof patch.detectExternalCodingAgents === "boolean"
        ? patch.detectExternalCodingAgents
        : base.detectExternalCodingAgents,
    themeMode,
    language,
    launchAtLogin:
      typeof patch.launchAtLogin === "boolean"
        ? patch.launchAtLogin
        : base.launchAtLogin,
    tabs,
    liveActivities,
  };
}
