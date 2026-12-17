import fs from "node:fs";
import path from "node:path";
import {
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeTheme,
  shell,
  type IpcMainInvokeEvent,
} from "electron";
import { CodingAgentsTracker } from "./coding-agents";
import { ConstDiveStore, migrateLegacyHarnessConstDiveFiles } from "./config";
import { parseIcsEvents } from "./ics-parser";
import { NotchSensorBridge } from "./sensor-bridge";
import {
  createDefaultSystemControlsState,
  mergeConstDiveConfig,
  type BluetoothDeviceState,
  type CalendarEvent,
  type CallsPrivacyState,
  type CliAgentId,
  type ClipboardEntry,
  type ConstDiveConfig,
  type ConstDiveControlAction,
  type ConstDiveLanguage,
  type ConstDiveThemeMode,
  type LiveActivityBanner,
  type LiveActivityKind,
  type LockKeysState,
  type MediaState,
  type NotchAiUsageResponse,
  type NotchApprovalDecision,
  type NotchChatBootstrap,
  type NotchChatSendPayload,
  type NotchNote,
  type NotchSnapshot,
  type PersistedConstDiveData,
  type PowerState,
  type ShelfItem,
  type SystemControlsState,
  type SystemTelemetryState,
  type WifiState,
} from "./types";
import { NotchWindowManager } from "./window-manager";

export interface ConstDiveControllerDeps {
  diveHomeDir: string;
  legacyHarnessDir: string;
  onThemeModeChanged?: (mode: ConstDiveThemeMode) => void;
  onLanguageChanged?: (lang: ConstDiveLanguage) => void;
  onLaunchAtLoginChanged?: (enabled: boolean) => void;
  onResolveApproval: (
    conversationId: string,
    approvalId: string,
    decision: NotchApprovalDecision,
    feedback?: string,
  ) => Promise<boolean>;
  onFocusConversation: (conversationId: string) => void;
  onGetAiUsage: (forceRefresh: boolean) => Promise<NotchAiUsageResponse>;
  onGetChatBootstrap: (preferredAgentId?: CliAgentId) => Promise<NotchChatBootstrap>;
  onChatSend: (payload: NotchChatSendPayload) => Promise<{
    success: boolean;
    conversationId?: string;
    runId?: string;
    error?: string;
  }>;
  onChatAbort: (conversationId: string) => Promise<boolean>;
  onChatAnswerQuestion: (toolCallId: string, answer: unknown) => Promise<boolean>;
  onBrowseProjectFolder: () => Promise<string | null>;
  onQuitApp: () => void;
}

const TRAY_STRINGS: Record<
  string,
  { openSettings: string; toggleNotch: string; quit: string }
> = {
  en: {
    openSettings: "ConstDive Settings",
    toggleNotch: "Toggle Notch",
    quit: "Quit ConstDive",
  },
  id: {
    openSettings: "Pengaturan ConstDive",
    toggleNotch: "Aktif/Nonaktifkan Notch",
    quit: "Keluar ConstDive",
  },
  ja: {
    openSettings: "ConstDive 設定",
    toggleNotch: "ノッチを切り替え",
    quit: "ConstDive を終了",
  },
  zh: {
    openSettings: "ConstDive 设置",
    toggleNotch: "切换灵动岛",
    quit: "退出 ConstDive",
  },
  es: {
    openSettings: "Ajustes de ConstDive",
    toggleNotch: "Alternar Notch",
    quit: "Salir de ConstDive",
  },
};

export class ConstDiveController {
  private readonly store: ConstDiveStore;
  private config: ConstDiveConfig;
  private data: PersistedConstDiveData;
  private theme: "dark" | "light";
  private language: ConstDiveLanguage;
  private fullscreenActive = false;
  private media: MediaState = {
    active: false,
    playing: false,
    title: "",
    artist: "",
    album: "",
    sourceApp: "",
    positionSecs: 0,
    durationSecs: 0,
    canNext: false,
    canPrev: false,
    canSeek: false,
  };
  private wifi: WifiState = { connected: false };
  private bluetoothDevices: BluetoothDeviceState[] = [];
  private power: PowerState = {
    present: false,
    percent: 0,
    charging: false,
    acOnline: false,
    energySaver: false,
  };
  private callsPrivacy: CallsPrivacyState = {
    micActive: false,
    camActive: false,
    micApps: [],
    camApps: [],
    callActive: false,
  };
  private lockKeys: LockKeysState = { capsLock: false, numLock: false };
  private system: SystemTelemetryState = {
    cpuPercent: 0,
    memUsedMb: 0,
    memTotalMb: 0,
    memPercent: 0,
    diskUsedPercent: 0,
    netRxKbps: 0,
    netTxKbps: 0,
    uptimeSecs: 0,
    cpuHistory: new Array(24).fill(0),
    memHistory: new Array(24).fill(0),
    netHistory: new Array(24).fill(0),
  };
  private controls: SystemControlsState = createDefaultSystemControlsState();
  private activeBanner: LiveActivityBanner | null = null;
  private bannerExpiryTimer: NodeJS.Timeout | null = null;
  private initialized = false;
  private readonly codingAgents: CodingAgentsTracker;
  private readonly sensors: NotchSensorBridge;
  private readonly windowManager: NotchWindowManager;

  constructor(private readonly deps: ConstDiveControllerDeps) {
    migrateLegacyHarnessConstDiveFiles(deps.legacyHarnessDir, deps.diveHomeDir);
    this.store = new ConstDiveStore(deps.diveHomeDir);
    this.config = this.store.loadConfig();
    this.data = this.store.loadData();
    if (this.config.themeMode === "dark" || this.config.themeMode === "light") {
      nativeTheme.themeSource = this.config.themeMode;
    } else {
      nativeTheme.themeSource = "system";
    }
    this.theme = nativeTheme.shouldUseDarkColors ? "dark" : "light";
    this.language = this.config.language || "en";

    this.codingAgents = new CodingAgentsTracker(() => {
      if (this.config.enabled) {
        this.emitSnapshot();
      }
    });

    this.sensors = new NotchSensorBridge(
      {
        onMedia: (media, trackChanged) => {
          const sameTrack =
            !trackChanged &&
            media.active &&
            this.media.active &&
            media.title === this.media.title &&
            media.sourceApp === this.media.sourceApp;
          this.media = {
            ...media,
            artworkDataUrl:
              media.artworkDataUrl ||
              (sameTrack ? this.media.artworkDataUrl : undefined),
          };
          if (trackChanged && media.active && media.title) {
            this.pushBanner({
              kind: "songs",
              title: media.title,
              subtitle: media.artist || media.sourceApp || undefined,
              ttlMs: 3600,
            });
          }
          this.emitSnapshot();
        },
        onLockKeys: (locks, changed) => {
          this.lockKeys = locks;
          if (changed) {
            const on = changed === "caps" ? locks.capsLock : locks.numLock;
            this.pushBanner({
              kind: "lock_keys",
              title: changed === "caps" ? "Caps Lock" : "Num Lock",
              badge: on ? "ON" : "OFF",
              ttlMs: 2600,
            });
          }
          this.emitSnapshot();
        },
        onPower: (power, transition) => {
          this.power = power;
          if (transition === "plugged") {
            this.pushBanner({
              kind: "charging",
              title: "constDive.bannerCharging",
              badge: `${power.percent}%`,
              ttlMs: 3600,
            });
          } else if (transition === "unplugged") {
            this.pushBanner({
              kind: "charging",
              title: "constDive.bannerOnBattery",
              badge: `${power.percent}%`,
              ttlMs: 3200,
            });
          } else if (transition === "low_battery") {
            this.pushBanner({
              kind: "charging",
              title: "constDive.bannerLowBattery",
              badge: `${power.percent}%`,
              ttlMs: 5500,
            });
          }
          this.emitSnapshot();
        },
        onCallsPrivacy: (calls, changed) => {
          const prevStarted = this.callsPrivacy.startedAt;
          this.callsPrivacy = {
            ...calls,
            startedAt: calls.callActive
              ? prevStarted ?? Date.now()
              : undefined,
          };
          if (changed && (calls.callActive || calls.micActive || calls.camActive)) {
            this.pushBanner({
              kind: "calls",
              title:
                calls.callApp ||
                calls.camApps[0] ||
                calls.micApps[0] ||
                "constDive.callActiveLabel",
              subtitle: calls.callActive
                ? "constDive.bannerCallActive"
                : calls.camActive && calls.micActive
                  ? "constDive.bannerCameraAndMic"
                  : calls.camActive
                    ? "constDive.bannerCamera"
                    : "constDive.bannerMicrophone",
              ttlMs: 4000,
            });
          }
          this.emitSnapshot();
        },
        onWifi: (wifi, transition) => {
          this.wifi = wifi;
          if (wifi.available) {
            this.controls = { ...this.controls, wifiAvailable: true };
          }
          if (transition === "connected" && wifi.ssid) {
            this.pushBanner({
              kind: "wifi",
              title: wifi.ssid,
              badge:
                wifi.signalPercent !== undefined
                  ? `${wifi.signalPercent}%`
                  : undefined,
              ttlMs: 3600,
            });
          } else if (transition === "disconnected") {
            this.pushBanner({
              kind: "wifi",
              title: "constDive.wifiLabel",
              badge: "OFF",
              ttlMs: 3200,
            });
          }
          this.emitSnapshot();
        },
        onBluetooth: (devices, transition) => {
          this.bluetoothDevices = devices;
          if (transition) {
            this.pushBanner({
              kind: "bluetooth",
              title: transition.deviceName,
              subtitle:
                transition.kind === "low_battery"
                  ? "constDive.bannerLowBattery"
                  : transition.kind === "disconnected"
                    ? "constDive.bannerDisconnected"
                    : "constDive.bannerConnected",
              badge:
                transition.batteryPercent !== undefined
                  ? `${transition.batteryPercent}%`
                  : undefined,
              ttlMs: transition.kind === "low_battery" ? 5000 : 3800,
            });
          }
          this.emitSnapshot();
        },
        onFullscreen: (active) => {
          this.fullscreenActive = active;
          this.windowManager.setFullscreenActive(
            active,
            this.config.fullscreenAutoHide,
          );
        },
        onSystem: (system) => {
          this.system = system;
          this.emitSnapshot();
        },
        onControls: (controls) => {
          this.controls = {
            ...controls,
            wifiAvailable: controls.wifiAvailable || Boolean(this.wifi.available),
          };
          this.emitSnapshot();
        },
        onDownloadCompleted: (fileName, filePath) => {
          this.pushBanner({
            kind: "downloads",
            title: fileName,
            subtitle: "constDive.bannerDownloadComplete",
            filePath,
            ttlMs: 6500,
          });
          this.emitSnapshot();
        },
        onClipboardChanged: () => {
          this.emitSnapshot();
        },
        onReminderDue: (reminder) => {
          this.pushBanner({
            kind: "reminders",
            title: reminder.title,
            subtitle:
              reminder.kind === "now"
                ? "constDive.bannerStartingNow"
                : "constDive.bannerIn10Min",
            badge: reminder.time,
            eventId: reminder.eventId,
            ttlMs: 7500,
          });
          this.emitSnapshot();
        },
        onSensorHealthChanged: () => {
          this.emitSnapshot();
        },
      },
      () => this.data.calendarEvents,
      () => this.store.saveData(this.data),
    );

    this.windowManager = new NotchWindowManager({
      onShowSettings: (settingsTab) => {
        this.openSettingsWindow(settingsTab);
      },
      onToggleEnabled: () => {
        this.updateConfig({ enabled: !this.config.enabled });
      },
      onQuitApp: () => {
        deps.onQuitApp();
      },
      onNotchReady: () => {
        this.emitSnapshot();
      },
      isDarkTheme: () => this.theme === "dark",
      getStrings: () => TRAY_STRINGS[this.language] || TRAY_STRINGS.en!,
    });
  }

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.applyRuntimeState();
    this.deps.onLaunchAtLoginChanged?.(this.config.launchAtLogin);
  }

  public shutdown(): void {
    if (this.bannerExpiryTimer) {
      clearTimeout(this.bannerExpiryTimer);
      this.bannerExpiryTimer = null;
    }
    this.sensors.stop();
    this.codingAgents.dispose();
    this.windowManager.destroyAll();
  }

  public getConfig(): ConstDiveConfig {
    return {
      ...this.config,
      tabs: { ...this.config.tabs },
      liveActivities: { ...this.config.liveActivities },
    };
  }

  public updateConfig(patch: Partial<ConstDiveConfig>): ConstDiveConfig {
    const prevEnabled = this.config.enabled;
    const prevThemeMode = this.config.themeMode;
    const prevLanguage = this.config.language;
    const prevLaunch = this.config.launchAtLogin;

    this.config = this.store.saveConfig(
      mergeConstDiveConfig(this.config, patch),
    );

    if (this.config.themeMode !== prevThemeMode) {
      this.syncThemeMode(this.config.themeMode);
      this.deps.onThemeModeChanged?.(this.config.themeMode);
    }
    if (this.config.language !== prevLanguage) {
      this.syncLanguage(this.config.language);
      this.deps.onLanguageChanged?.(this.config.language);
    }
    if (this.config.launchAtLogin !== prevLaunch) {
      this.deps.onLaunchAtLoginChanged?.(this.config.launchAtLogin);
    }

    this.applyRuntimeState(prevEnabled !== this.config.enabled);
    this.broadcastConfig();
    this.emitSnapshot();
    return this.getConfig();
  }

  public getSnapshot(): NotchSnapshot {
    return {
      config: this.getConfig(),
      theme: this.theme,
      language: this.language,
      fullscreenActive: this.fullscreenActive,
      media: { ...this.media },
      wifi: { ...this.wifi },
      bluetoothDevices: [...this.bluetoothDevices],
      power: { ...this.power },
      callsPrivacy: {
        ...this.callsPrivacy,
        micApps: [...this.callsPrivacy.micApps],
        camApps: [...this.callsPrivacy.camApps],
      },
      lockKeys: { ...this.lockKeys },
      system: { ...this.system },
      controls: {
        ...this.controls,
        outputDevices: [...this.controls.outputDevices],
        appSessions: [...this.controls.appSessions],
      },
      codingAgents: this.codingAgents.list(),
      activeBanner: this.activeBanner ? { ...this.activeBanner } : null,
      notes: [...this.data.notes],
      clipboardHistory: this.sensors.getClipboardHistory(),
      shelfItems: [...this.data.shelfItems],
      calendarEvents: [...this.data.calendarEvents],
      sensors: this.sensors.getHealth(),
    };
  }

  public getSettingsWindow(): BrowserWindow | null {
    return this.windowManager.getSettingsWindow();
  }

  public openSettingsWindow(tab?: string): BrowserWindow {
    return this.windowManager.openSettingsWindow(tab || "overview");
  }

  public syncThemeMode(mode: ConstDiveThemeMode): void {
    nativeTheme.themeSource = mode;
    this.syncTheme(nativeTheme.shouldUseDarkColors);
  }

  public syncTheme(isDark: boolean): void {
    const next = isDark ? "dark" : "light";
    if (this.theme === next) return;
    this.theme = next;
    this.windowManager.broadcast("constdive:theme-updated", next);
    const settingsWin = this.windowManager.getSettingsWindow();
    if (settingsWin && !settingsWin.isDestroyed()) {
      settingsWin.setBackgroundColor(next === "dark" ? "#161616" : "#ffffff");
    }
    this.emitSnapshot();
  }

  public syncLanguage(lang: ConstDiveLanguage): void {
    if (this.language === lang) return;
    this.language = lang;
    this.windowManager.refreshTrayMenu();
    this.windowManager.broadcast("constdive:language-updated", lang);
    this.emitSnapshot();
  }

  public setInteractive(interactive: boolean): void {
    this.windowManager.setInteractive(interactive);
  }

  public getNotchWindow(): BrowserWindow | null {
    return this.windowManager.getWindow();
  }

  public focusNotchWindow(): void {
    if (!this.config.enabled) {
      this.updateConfig({ enabled: true });
    }
    this.windowManager.focusWindow();
  }

  public blurNotchWindow(): void {
    this.windowManager.blurWindow();
  }

  public onHarnessSessionStarted(info: {
    conversationId: string;
    runId: string;
    objective: string;
    startedAt: number;
    name?: string;
    providerBrand?: string;
  }): void {
    this.codingAgents.onHarnessSessionStarted(info);
  }

  public onHarnessAgentEvent(
    conversationId: string,
    runId: string,
    event: any,
  ): void {
    this.codingAgents.onHarnessAgentEvent(conversationId, runId, event);
  }

  public onHarnessSessionEnded(conversationId: string, runId?: string): void {
    this.codingAgents.onHarnessSessionEnded(conversationId, runId);
  }

  public sendMediaCommand(
    action: "toggle" | "next" | "prev" | "seek_fraction" | "seek_delta",
    value = 0,
  ): void {
    this.sensors.sendMediaCommand(action, value);
  }

  public sendControlCommand(
    action: ConstDiveControlAction,
    value?: number,
    target?: string,
  ): void {
    this.sensors.sendControlCommand(action, value, target);
    if (action === "set_volume" && typeof value === "number" && Number.isFinite(value)) {
      const pct = Math.max(0, Math.min(100, Math.round(value)));
      this.controls = {
        ...this.controls,
        volumePercent: pct,
        muted: pct > 0 ? false : this.controls.muted,
      };
      this.emitSnapshot();
    } else if (
      action === "set_brightness" &&
      typeof value === "number" &&
      Number.isFinite(value)
    ) {
      const pct = Math.max(0, Math.min(100, Math.round(value)));
      this.controls = { ...this.controls, brightnessPercent: pct };
      this.emitSnapshot();
    } else if (action === "toggle_keep_awake") {
      this.controls = { ...this.controls, keepAwake: !this.controls.keepAwake };
      this.emitSnapshot();
    } else if (
      action === "set_app_volume" &&
      target &&
      typeof value === "number" &&
      Number.isFinite(value)
    ) {
      const pid = Number(target.trim());
      const pct = Math.max(0, Math.min(100, Math.round(value)));
      if (Number.isInteger(pid) && pid > 0) {
        this.controls = {
          ...this.controls,
          appSessions: this.controls.appSessions.map((s) =>
            s.pid === pid
              ? { ...s, volumePercent: pct, muted: pct > 0 ? false : s.muted }
              : s,
          ),
        };
        this.emitSnapshot();
      }
    } else if (action === "toggle_app_mute" && target) {
      const pid = Number(target.trim());
      if (Number.isInteger(pid) && pid > 0) {
        this.controls = {
          ...this.controls,
          appSessions: this.controls.appSessions.map((s) =>
            s.pid === pid ? { ...s, muted: !s.muted } : s,
          ),
        };
        this.emitSnapshot();
      }
    }
  }

  public setSystemMonitorEnabled(enabled: boolean): void {
    this.sensors.setSystemMonitorEnabled(Boolean(enabled));
  }

  public addNote(text: string): NotchNote[] {
    const clean = text.trim();
    if (!clean) return [...this.data.notes];
    this.data.notes = [
      {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        text: clean.slice(0, 400),
        done: false,
        createdAt: Date.now(),
      },
      ...this.data.notes,
    ].slice(0, 60);
    this.store.saveData(this.data);
    this.emitSnapshot();
    return [...this.data.notes];
  }

  public toggleNote(id: string): NotchNote[] {
    this.data.notes = this.data.notes.map((n) =>
      n.id === id ? { ...n, done: !n.done } : n,
    );
    this.store.saveData(this.data);
    this.emitSnapshot();
    return [...this.data.notes];
  }

  public deleteNote(id: string): NotchNote[] {
    this.data.notes = this.data.notes.filter((n) => n.id !== id);
    this.store.saveData(this.data);
    this.emitSnapshot();
    return [...this.data.notes];
  }

  public async copyClipboardEntry(text: string): Promise<boolean> {
    if (!text) return false;
    await Promise.resolve(clipboard.writeText(text));
    return true;
  }

  public deleteClipboardEntry(id: string): ClipboardEntry[] {
    const out = this.sensors.deleteClipboardEntry(id);
    this.emitSnapshot();
    return out;
  }

  public clearClipboardHistory(): ClipboardEntry[] {
    const out = this.sensors.clearClipboardHistory();
    this.emitSnapshot();
    return out;
  }

  public addShelfPaths(filePaths: string[]): {
    shelfItems: ShelfItem[];
    importedEvents: number;
  } {
    let importedEvents = 0;
    const next = [...this.data.shelfItems];

    for (const raw of filePaths) {
      const target = String(raw || "").trim();
      if (!target || !fs.existsSync(target)) continue;
      if (path.extname(target).toLowerCase() === ".ics") {
        try {
          const text = fs.readFileSync(target, "utf-8");
          importedEvents += this.mergeCalendarEvents(parseIcsEvents(text));
        } catch {}
      }
      if (next.some((item) => item.path.toLowerCase() === target.toLowerCase())) {
        continue;
      }
      let sizeBytes: number | undefined;
      let isDirectory = false;
      try {
        const st = fs.statSync(target);
        isDirectory = st.isDirectory();
        sizeBytes = isDirectory ? undefined : st.size;
      } catch {}

      next.unshift({
        id: `shelf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: path.basename(target) || target,
        path: target,
        sizeBytes,
        isDirectory,
        addedAt: Date.now(),
      });
    }

    this.data.shelfItems = next.slice(0, 40);
    this.store.saveData(this.data);
    this.emitSnapshot();
    return { shelfItems: [...this.data.shelfItems], importedEvents };
  }

  public removeShelfItem(id: string): ShelfItem[] {
    this.data.shelfItems = this.data.shelfItems.filter((s) => s.id !== id);
    this.store.saveData(this.data);
    this.emitSnapshot();
    return [...this.data.shelfItems];
  }

  public clearShelf(): ShelfItem[] {
    this.data.shelfItems = [];
    this.store.saveData(this.data);
    this.emitSnapshot();
    return [];
  }

  public openShelfItem(filePath: string): Promise<string> {
    if (!filePath || !fs.existsSync(filePath)) return Promise.resolve("File not found");
    return shell.openPath(filePath);
  }

  public revealShelfItem(filePath: string): boolean {
    if (!filePath || !fs.existsSync(filePath)) return false;
    shell.showItemInFolder(filePath);
    return true;
  }

  public addCalendarEvent(input: {
    date: string;
    time?: string;
    title: string;
  }): CalendarEvent[] {
    const title = input.title.trim();
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
      return [...this.data.calendarEvents];
    }
    const time = input.time?.trim() || "";
    this.data.calendarEvents.push({
      id: `cal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: input.date,
      time,
      title: title.slice(0, 200),
      reminded10m: false,
      remindedNow: false,
    });
    this.sortCalendarEvents();
    this.store.saveData(this.data);
    this.emitSnapshot();
    return [...this.data.calendarEvents];
  }

  public deleteCalendarEvent(id: string): CalendarEvent[] {
    this.data.calendarEvents = this.data.calendarEvents.filter((e) => e.id !== id);
    this.store.saveData(this.data);
    this.emitSnapshot();
    return [...this.data.calendarEvents];
  }

  public async importIcsFromDialogOrPath(filePath?: string): Promise<{
    imported: number;
    events: CalendarEvent[];
  }> {
    let target = filePath;
    if (!target) {
      const parent =
        this.windowManager.getSettingsWindow() ??
        this.windowManager.getWindow() ??
        undefined;
      const result = parent
        ? await dialog.showOpenDialog(parent, {
            properties: ["openFile"],
            filters: [{ name: "Calendar (.ics)", extensions: ["ics"] }],
          })
        : await dialog.showOpenDialog({
            properties: ["openFile"],
            filters: [{ name: "Calendar (.ics)", extensions: ["ics"] }],
          });
      if (result.canceled || !result.filePaths[0]) {
        return { imported: 0, events: [...this.data.calendarEvents] };
      }
      target = result.filePaths[0];
    }
    if (!fs.existsSync(target)) {
      return { imported: 0, events: [...this.data.calendarEvents] };
    }
    const raw = fs.readFileSync(target, "utf-8");
    const imported = this.mergeCalendarEvents(parseIcsEvents(raw));
    this.store.saveData(this.data);
    this.emitSnapshot();
    return { imported, events: [...this.data.calendarEvents] };
  }

  public dismissActivity(): void {
    if (this.bannerExpiryTimer) {
      clearTimeout(this.bannerExpiryTimer);
      this.bannerExpiryTimer = null;
    }
    this.activeBanner = null;
    this.emitSnapshot();
  }

  public async respondApproval(
    conversationId: string,
    approvalId: string,
    decision: NotchApprovalDecision,
    feedback?: string,
  ): Promise<boolean> {
    const ok = await this.deps.onResolveApproval(
      conversationId,
      approvalId,
      decision,
      feedback,
    );
    if (ok) {
      this.codingAgents.clearApproval(conversationId, approvalId);
    }
    return ok;
  }

  public focusConversation(conversationId: string): void {
    this.deps.onFocusConversation(conversationId);
  }

  public openOsSettings(target: "wifi" | "bluetooth"): void {
    if (process.platform === "win32") {
      this.sensors.openOsSettings(target);
    }
  }

  public refreshSensors(): void {
    this.sensors.refreshAll();
  }

  public sendToNotch(channel: string, payload?: unknown): void {
    if (!this.config.enabled) return;
    this.windowManager.send(channel, payload);
  }

  public sendToSettings(channel: string, payload?: unknown): void {
    this.windowManager.sendToSettings(channel, payload);
  }

  public getAiUsage(forceRefresh = false): Promise<NotchAiUsageResponse> {
    return this.deps.onGetAiUsage(Boolean(forceRefresh));
  }

  public getChatBootstrap(preferredAgentId?: CliAgentId): Promise<NotchChatBootstrap> {
    return this.deps.onGetChatBootstrap(preferredAgentId);
  }

  public chatSend(payload: NotchChatSendPayload): Promise<{
    success: boolean;
    conversationId?: string;
    runId?: string;
    error?: string;
  }> {
    return this.deps.onChatSend(payload);
  }

  public chatAbort(conversationId: string): Promise<boolean> {
    return this.deps.onChatAbort(conversationId);
  }

  public chatAnswerQuestion(toolCallId: string, answer: unknown): Promise<boolean> {
    return this.deps.onChatAnswerQuestion(toolCallId, answer);
  }

  public browseProjectFolder(): Promise<string | null> {
    return this.deps.onBrowseProjectFolder();
  }

  public validateSender(event: IpcMainInvokeEvent): boolean {
    const sender = event.sender;
    const settingsWin = this.windowManager.getSettingsWindow();
    const notchWin = this.windowManager.getWindow();
    const fromSettings = Boolean(
      settingsWin && !settingsWin.isDestroyed() && settingsWin.webContents === sender,
    );
    const fromNotch = Boolean(
      notchWin && !notchWin.isDestroyed() && notchWin.webContents === sender,
    );
    return (fromSettings || fromNotch) && event.senderFrame === sender.mainFrame;
  }

  private mergeCalendarEvents(incoming: CalendarEvent[]): number {
    let added = 0;
    for (const ev of incoming) {
      const exists = this.data.calendarEvents.some(
        (cur) =>
          cur.date === ev.date &&
          cur.time === ev.time &&
          cur.title.toLowerCase() === ev.title.toLowerCase(),
      );
      if (!exists) {
        this.data.calendarEvents.push(ev);
        added += 1;
      }
    }
    this.sortCalendarEvents();
    return added;
  }

  private sortCalendarEvents(): void {
    this.data.calendarEvents.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return (a.time || "99:99").localeCompare(b.time || "99:99");
    });
  }

  private applyRuntimeState(enabledChanged = true): void {
    if (this.config.enabled) {
      this.codingAgents.setDetectExternal(this.config.detectExternalCodingAgents);
      this.sensors.start();
      this.windowManager.sync(this.config, this.fullscreenActive);
    } else {
      if (enabledChanged) {
        this.activeBanner = null;
        if (this.bannerExpiryTimer) {
          clearTimeout(this.bannerExpiryTimer);
          this.bannerExpiryTimer = null;
        }
      }
      this.codingAgents.stopPolling();
      this.sensors.stop();
      this.windowManager.sync(this.config, this.fullscreenActive);
    }
  }

  private pushBanner(input: {
    kind: LiveActivityKind;
    title: string;
    subtitle?: string;
    badge?: string;
    filePath?: string;
    eventId?: string;
    ttlMs: number;
  }): void {
    if (!this.config.enabled || !this.config.liveActivities[input.kind]) return;
    if (this.bannerExpiryTimer) {
      clearTimeout(this.bannerExpiryTimer);
      this.bannerExpiryTimer = null;
    }
    const now = Date.now();
    this.activeBanner = {
      id: `act_${now}_${Math.random().toString(36).slice(2, 6)}`,
      kind: input.kind,
      title: input.title,
      subtitle: input.subtitle,
      badge: input.badge,
      filePath: input.filePath,
      eventId: input.eventId,
      createdAt: now,
      expiresAt: now + input.ttlMs,
    };
    this.bannerExpiryTimer = setTimeout(() => {
      this.bannerExpiryTimer = null;
      this.activeBanner = null;
      this.emitSnapshot();
    }, input.ttlMs);
  }

  private broadcastConfig(): void {
    const cfg = this.getConfig();
    this.windowManager.broadcast("constdive:config-updated", cfg);
  }

  private emitSnapshot(): void {
    const snap = this.getSnapshot();
    this.windowManager.broadcast("constdive:snapshot-updated", snap);
  }
}

export function registerConstDiveIpc(controller: ConstDiveController): void {
  const handle = <T extends unknown[]>(
    channel: string,
    fn: (...args: T) => unknown,
  ) => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!controller.validateSender(event)) {
        throw new Error("CONST_DIVE_UNAUTHORIZED_SENDER");
      }
      return await fn(...(args as T));
    });
  };

  handle("constdive:get-config", () => controller.getConfig());
  handle("constdive:update-config", (patch: Partial<ConstDiveConfig>) =>
    controller.updateConfig(patch),
  );
  handle("constdive:get-snapshot", () => controller.getSnapshot());
  handle("constdive:set-interactive", (interactive: boolean) => {
    controller.setInteractive(Boolean(interactive));
    return true;
  });
  handle("constdive:open-settings", (tab?: string) => {
    controller.openSettingsWindow(tab || "overview");
    return true;
  });
  handle(
    "constdive:media-command",
    (
      action: "toggle" | "next" | "prev" | "seek_fraction" | "seek_delta",
      value?: number,
    ) => {
      controller.sendMediaCommand(action, value ?? 0);
      return true;
    },
  );
  handle(
    "constdive:control-command",
    (action: ConstDiveControlAction, value?: number, target?: string) => {
      controller.sendControlCommand(action, value, target);
      return true;
    },
  );
  handle("constdive:set-system-monitor", (enabled: boolean) => {
    controller.setSystemMonitorEnabled(Boolean(enabled));
    return true;
  });
  handle("constdive:notes-add", (text: string) => controller.addNote(text));
  handle("constdive:notes-toggle", (id: string) => controller.toggleNote(id));
  handle("constdive:notes-delete", (id: string) => controller.deleteNote(id));
  handle("constdive:clipboard-copy", (text: string) =>
    controller.copyClipboardEntry(text),
  );
  handle("constdive:clipboard-delete", (id: string) =>
    controller.deleteClipboardEntry(id),
  );
  handle("constdive:clipboard-clear", () => controller.clearClipboardHistory());
  handle("constdive:shelf-add", (paths: string[]) =>
    controller.addShelfPaths(Array.isArray(paths) ? paths : []),
  );
  handle("constdive:shelf-remove", (id: string) =>
    controller.removeShelfItem(id),
  );
  handle("constdive:shelf-clear", () => controller.clearShelf());
  handle("constdive:shelf-open", (filePath: string) =>
    controller.openShelfItem(filePath),
  );
  handle("constdive:shelf-reveal", (filePath: string) =>
    controller.revealShelfItem(filePath),
  );
  handle(
    "constdive:calendar-add",
    (input: { date: string; time?: string; title: string }) =>
      controller.addCalendarEvent(input),
  );
  handle("constdive:calendar-delete", (id: string) =>
    controller.deleteCalendarEvent(id),
  );
  handle("constdive:calendar-import-ics", (filePath?: string) =>
    controller.importIcsFromDialogOrPath(filePath),
  );
  handle("constdive:dismiss-activity", () => {
    controller.dismissActivity();
    return true;
  });
  handle(
    "constdive:respond-approval",
    (payload: {
      conversationId: string;
      approvalId: string;
      decision: NotchApprovalDecision;
      feedback?: string;
    }) =>
      controller.respondApproval(
        payload.conversationId,
        payload.approvalId,
        payload.decision,
        payload.feedback,
      ),
  );
  handle("constdive:focus-conversation", (conversationId: string) => {
    controller.focusConversation(conversationId);
    return true;
  });
  handle("constdive:open-os-settings", (target: "wifi" | "bluetooth") => {
    controller.openOsSettings(target);
    return true;
  });
  handle("constdive:refresh-sensors", () => {
    controller.refreshSensors();
    return true;
  });
  handle("constdive:get-ai-usage", (forceRefresh?: boolean) =>
    controller.getAiUsage(Boolean(forceRefresh)),
  );
  handle("constdive:chat-bootstrap", (preferredAgentId?: CliAgentId) =>
    controller.getChatBootstrap(preferredAgentId),
  );
  handle("constdive:chat-send", (payload: NotchChatSendPayload) =>
    controller.chatSend(payload),
  );
  handle("constdive:chat-abort", (conversationId: string) =>
    controller.chatAbort(conversationId),
  );
  handle(
    "constdive:chat-answer-question",
    (toolCallId: string, answer: unknown) =>
      controller.chatAnswerQuestion(toolCallId, answer),
  );
  handle("constdive:chat-browse-project", () =>
    controller.browseProjectFolder(),
  );
}
