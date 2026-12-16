import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, clipboard } from "electron";
import { findDueReminders } from "./ics-parser";
import type {
  BluetoothDeviceState,
  CalendarEvent,
  CallsPrivacyState,
  ClipboardEntry,
  ConstDiveControlAction,
  LockKeysState,
  MediaState,
  PowerState,
  SensorHealthInfo,
  SystemControlsState,
  SystemTelemetryState,
  WifiState,
} from "./types";

const PARTIAL_DOWNLOAD_RE =
  /\.(crdownload|tmp|part|partial|download|opdownload|filepart|!qb|bc!)$/i;
const MAX_CLIPBOARD_ITEMS = 30;
const HISTORY_LEN = 24;

export interface SensorCallbacks {
  onMedia: (media: MediaState, trackChanged: boolean) => void;
  onLockKeys: (locks: LockKeysState, changed: "caps" | "num" | null) => void;
  onPower: (
    power: PowerState,
    transition: "plugged" | "unplugged" | "low_battery" | null,
  ) => void;
  onCallsPrivacy: (calls: CallsPrivacyState, changed: boolean) => void;
  onWifi: (
    wifi: WifiState,
    transition: "connected" | "disconnected" | null,
  ) => void;
  onBluetooth: (
    devices: BluetoothDeviceState[],
    transition: {
      kind: "connected" | "disconnected" | "low_battery";
      deviceName: string;
      batteryPercent?: number;
    } | null,
  ) => void;
  onFullscreen: (active: boolean) => void;
  onSystem: (system: SystemTelemetryState) => void;
  onControls: (controls: SystemControlsState) => void;
  onDownloadCompleted: (fileName: string, filePath: string) => void;
  onClipboardChanged: (entries: ClipboardEntry[]) => void;
  onReminderDue: (reminder: {
    eventId: string;
    title: string;
    time: string;
    kind: "10m" | "now";
  }) => void;
  onSensorHealthChanged: (health: SensorHealthInfo) => void;
}

export function isPartialDownloadName(name: string): boolean {
  const clean = name.trim();
  if (!clean || clean.startsWith(".")) return true;
  return PARTIAL_DOWNLOAD_RE.test(clean);
}

export function resolveNativeSensorBinary(): string | null {
  if (process.platform !== "win32") return null;
  const override = process.env.CONST_NOTCH_SENSORS_BIN?.trim();
  if (override && fs.existsSync(override)) return override;

  const candidates = [
    path.join(
      process.resourcesPath || "",
      "native",
      "const-notch-sensors.exe",
    ),
    path.join(
      app.getAppPath(),
      "native",
      "win-notch-sensors",
      "target",
      "release",
      "const-notch-sensors.exe",
    ),
    path.resolve(
      __dirname,
      "../native/win-notch-sensors/target/release/const-notch-sensors.exe",
    ),
  ];

  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

export class NotchSensorBridge {
  private running = false;
  private child: ChildProcess | null = null;
  private stdoutBuf = "";
  private restartAttempts = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  private downloadsWatcher: fs.FSWatcher | null = null;
  private readonly seenDownloads = new Set<string>();
  private readonly pendingDownloadTimers = new Map<string, NodeJS.Timeout>();
  private clipboardTimer: NodeJS.Timeout | null = null;
  private lastClipboardText = "";
  private clipboardHistory: ClipboardEntry[] = [];
  private reminderTimer: NodeJS.Timeout | null = null;
  private nodeSystemTimer: NodeJS.Timeout | null = null;
  private prevNodeCpu: Array<{ idle: number; total: number }> | null = null;
  private systemMonitorEnabled = false;
  private cpuHistory: number[] = new Array(HISTORY_LEN).fill(0);
  private memHistory: number[] = new Array(HISTORY_LEN).fill(0);
  private netHistory: number[] = new Array(HISTORY_LEN).fill(0);
  private health: SensorHealthInfo = {
    platform: process.platform,
    nativeHelperSupported: process.platform === "win32",
    nativeHelperConnected: false,
  };

  constructor(
    private readonly callbacks: SensorCallbacks,
    private readonly getCalendarEvents: () => CalendarEvent[],
    private readonly onCalendarEventsUpdated: () => void,
  ) {}

  public getHealth(): SensorHealthInfo {
    return { ...this.health };
  }

  public getClipboardHistory(): ClipboardEntry[] {
    return [...this.clipboardHistory];
  }

  public deleteClipboardEntry(id: string): ClipboardEntry[] {
    this.clipboardHistory = this.clipboardHistory.filter((e) => e.id !== id);
    return this.getClipboardHistory();
  }

  public clearClipboardHistory(): ClipboardEntry[] {
    this.clipboardHistory = [];
    return [];
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.restartAttempts = 0;
    this.startDownloadsWatcher();
    this.startClipboardWatcher();
    this.startReminderTicker();
    this.spawnNativeHelper();
  }

  public stop(): void {
    if (!this.running) return;
    this.running = false;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.stopDownloadsWatcher();
    this.stopClipboardWatcher();
    this.stopReminderTicker();
    this.stopNodeSystemFallback();
    this.stopNativeHelper();
  }

  public setSystemMonitorEnabled(enabled: boolean): void {
    this.systemMonitorEnabled = enabled;
    if (this.child && !this.child.killed && this.child.stdin?.writable) {
      this.sendNativeCommand({ cmd: "set_system_monitor", enabled });
    } else if (enabled && this.running) {
      this.startNodeSystemFallback();
    }
    if (!enabled) {
      this.stopNodeSystemFallback();
    }
  }

  public sendMediaCommand(
    action: "toggle" | "next" | "prev" | "seek_fraction" | "seek_delta",
    value = 0,
  ): void {
    this.sendNativeCommand({ cmd: "media", action, value });
  }

  public sendControlCommand(
    action: ConstDiveControlAction,
    value?: number,
    target?: string,
  ): void {
    this.sendNativeCommand({ cmd: "control", action, value, target });
  }

  public openOsSettings(target: "wifi" | "bluetooth"): void {
    this.sendNativeCommand({ cmd: "open_os_settings", target });
  }

  public refreshAll(): void {
    if (this.child && !this.child.killed && this.child.stdin?.writable) {
      this.sendNativeCommand({ cmd: "refresh_all" });
    } else if (this.running) {
      this.spawnNativeHelper();
    }
  }

  private sendNativeCommand(payload: Record<string, unknown>): void {
    if (!this.child || this.child.killed || !this.child.stdin?.writable) return;
    try {
      this.child.stdin.write(`${JSON.stringify(payload)}\n`);
    } catch {
      // Ignore closed pipe
    }
  }

  private spawnNativeHelper(): void {
    if (!this.running || process.platform !== "win32") return;
    const binPath = resolveNativeSensorBinary();
    if (!binPath) {
      this.health = {
        platform: process.platform,
        nativeHelperSupported: true,
        nativeHelperConnected: false,
        nativeHelperError: "const-notch-sensors.exe not found",
      };
      this.callbacks.onSensorHealthChanged(this.getHealth());
      if (this.systemMonitorEnabled) this.startNodeSystemFallback();
      return;
    }

    try {
      const child = spawn(binPath, [], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      this.child = child;
      this.stdoutBuf = "";

      child.stdout?.on("data", (chunk: Buffer) => {
        this.stdoutBuf += chunk.toString("utf-8");
        let nl = this.stdoutBuf.indexOf("\n");
        while (nl !== -1) {
          const line = this.stdoutBuf.slice(0, nl).trim();
          this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
          if (line) this.handleNativeLine(line);
          nl = this.stdoutBuf.indexOf("\n");
        }
      });

      child.stderr?.on("data", () => {
        // Drain stderr so child never blocks
      });

      child.on("exit", (code) => {
        if (this.child === child) this.child = null;
        this.health = {
          platform: process.platform,
          nativeHelperSupported: true,
          nativeHelperConnected: false,
          nativeHelperError:
            this.running && code !== 0 ? `Exited with code ${code ?? "null"}` : undefined,
        };
        this.callbacks.onSensorHealthChanged(this.getHealth());
        if (this.running && this.restartAttempts < 3) {
          this.restartAttempts += 1;
          const delay = 1000 * this.restartAttempts;
          this.restartTimer = setTimeout(() => this.spawnNativeHelper(), delay);
        } else if (this.running && this.systemMonitorEnabled) {
          this.startNodeSystemFallback();
        }
      });

      child.on("error", (err) => {
        this.health = {
          platform: process.platform,
          nativeHelperSupported: true,
          nativeHelperConnected: false,
          nativeHelperError: err.message,
        };
        this.callbacks.onSensorHealthChanged(this.getHealth());
      });
    } catch (err: any) {
      this.health = {
        platform: process.platform,
        nativeHelperSupported: true,
        nativeHelperConnected: false,
        nativeHelperError: err?.message || String(err),
      };
      this.callbacks.onSensorHealthChanged(this.getHealth());
    }
  }

  private stopNativeHelper(): void {
    const child = this.child;
    this.child = null;
    this.health = {
      platform: process.platform,
      nativeHelperSupported: process.platform === "win32",
      nativeHelperConnected: false,
    };
    this.callbacks.onSensorHealthChanged(this.getHealth());
    if (!child) return;

    try {
      if (child.stdin?.writable) {
        child.stdin.write('{"cmd":"quit"}\n');
        child.stdin.end();
      }
    } catch {}
    setTimeout(() => {
      if (!child.killed) {
        try {
          child.kill();
        } catch {}
      }
    }, 600);
  }

  private handleNativeLine(line: string): void {
    let ev: any;
    try {
      ev = JSON.parse(line);
    } catch {
      return;
    }
    if (!ev || typeof ev.type !== "string") return;

    switch (ev.type) {
      case "ready": {
        this.restartAttempts = 0;
        this.stopNodeSystemFallback();
        this.health = {
          platform: process.platform,
          nativeHelperSupported: true,
          nativeHelperConnected: true,
        };
        this.callbacks.onSensorHealthChanged(this.getHealth());
        if (this.systemMonitorEnabled) {
          this.sendNativeCommand({ cmd: "set_system_monitor", enabled: true });
        }
        break;
      }
      case "media": {
        this.callbacks.onMedia(
          {
            active: Boolean(ev.active),
            playing: Boolean(ev.playing),
            title: String(ev.title || ""),
            artist: String(ev.artist || ""),
            album: String(ev.album || ""),
            sourceApp: String(ev.source_app || ""),
            positionSecs: Number(ev.position_secs || 0),
            durationSecs: Number(ev.duration_secs || 0),
            canNext: Boolean(ev.can_next),
            canPrev: Boolean(ev.can_prev),
            canSeek: Boolean(ev.can_seek),
            artworkDataUrl:
              typeof ev.artwork_data_url === "string"
                ? ev.artwork_data_url
                : undefined,
          },
          Boolean(ev.track_changed),
        );
        break;
      }
      case "lock_keys": {
        const changed =
          ev.changed === "caps" || ev.changed === "num" ? ev.changed : null;
        this.callbacks.onLockKeys(
          {
            capsLock: Boolean(ev.caps_lock),
            numLock: Boolean(ev.num_lock),
          },
          changed,
        );
        break;
      }
      case "power": {
        const transition =
          ev.transition === "plugged" ||
          ev.transition === "unplugged" ||
          ev.transition === "low_battery"
            ? ev.transition
            : null;
        this.callbacks.onPower(
          {
            present: Boolean(ev.present),
            percent: Number(ev.percent || 0),
            charging: Boolean(ev.charging),
            acOnline: Boolean(ev.ac_online),
            energySaver: Boolean(ev.energy_saver),
            remainingSecs:
              typeof ev.remaining_secs === "number"
                ? ev.remaining_secs
                : undefined,
          },
          transition,
        );
        break;
      }
      case "calls_privacy": {
        this.callbacks.onCallsPrivacy(
          {
            micActive: Boolean(ev.mic_active),
            camActive: Boolean(ev.cam_active),
            micApps: Array.isArray(ev.mic_apps) ? ev.mic_apps : [],
            camApps: Array.isArray(ev.cam_apps) ? ev.cam_apps : [],
            callActive: Boolean(ev.call_active),
            callApp: typeof ev.call_app === "string" ? ev.call_app : undefined,
          },
          Boolean(ev.changed),
        );
        break;
      }
      case "wifi": {
        const transition =
          ev.transition === "connected" || ev.transition === "disconnected"
            ? ev.transition
            : null;
        this.callbacks.onWifi(
          {
            available: Boolean(ev.available) || Boolean(ev.connected),
            connected: Boolean(ev.connected),
            ssid: typeof ev.ssid === "string" ? ev.ssid : undefined,
            signalPercent:
              typeof ev.signal_percent === "number"
                ? ev.signal_percent
                : undefined,
            interfaceName:
              typeof ev.interface_name === "string"
                ? ev.interface_name
                : undefined,
          },
          transition,
        );
        break;
      }
      case "bluetooth": {
        const devices: BluetoothDeviceState[] = Array.isArray(ev.devices)
          ? ev.devices.map((d: any) => ({
              name: String(d.name || ""),
              address: String(d.address || ""),
              connected: Boolean(d.connected),
              kind: String(d.kind || "Device"),
              batteryPercent:
                typeof d.battery_percent === "number"
                  ? d.battery_percent
                  : undefined,
            }))
          : [];
        const tr =
          ev.transition && typeof ev.transition === "object"
            ? {
                kind: ev.transition.kind as
                  | "connected"
                  | "disconnected"
                  | "low_battery",
                deviceName: String(ev.transition.device_name || ""),
                batteryPercent:
                  typeof ev.transition.battery_percent === "number"
                    ? ev.transition.battery_percent
                    : undefined,
              }
            : null;
        this.callbacks.onBluetooth(devices, tr);
        break;
      }
      case "fullscreen": {
        this.callbacks.onFullscreen(Boolean(ev.active));
        break;
      }
      case "system": {
        const cpu = Math.round(Number(ev.cpu_percent || 0));
        const mem = Math.round(Number(ev.mem_percent || 0));
        const net = Math.min(
          100,
          Math.round(
            Math.log1p(
              Math.max(
                0,
                Number(ev.net_rx_kbps || 0) + Number(ev.net_tx_kbps || 0),
              ),
            ) * 12,
          ),
        );
        this.cpuHistory = [...this.cpuHistory.slice(1), cpu];
        this.memHistory = [...this.memHistory.slice(1), mem];
        this.netHistory = [...this.netHistory.slice(1), net];
        this.callbacks.onSystem({
          cpuPercent: Number(ev.cpu_percent || 0),
          memUsedMb: Number(ev.mem_used_mb || 0),
          memTotalMb: Number(ev.mem_total_mb || 0),
          memPercent: Number(ev.mem_percent || 0),
          diskUsedPercent: Number(ev.disk_used_percent || 0),
          netRxKbps: Number(ev.net_rx_kbps || 0),
          netTxKbps: Number(ev.net_tx_kbps || 0),
          uptimeSecs: Number(ev.uptime_secs || 0),
          cpuHistory: this.cpuHistory,
          memHistory: this.memHistory,
          netHistory: this.netHistory,
        });
        break;
      }
      case "controls": {
        this.callbacks.onControls({
          volumeSupported: Boolean(ev.volume_supported),
          volumePercent: Number(ev.volume_percent ?? 0),
          muted: Boolean(ev.muted),
          micMuteSupported: Boolean(ev.mic_mute_supported),
          micMuted: Boolean(ev.mic_muted),
          outputDevices: Array.isArray(ev.output_devices)
            ? ev.output_devices.map((d: any) => ({
                id: String(d.id || ""),
                name: String(d.name || ""),
                isDefault: Boolean(d.is_default),
              }))
            : [],
          appSessions: Array.isArray(ev.app_sessions)
            ? ev.app_sessions.map((s: any) => ({
                pid: Number(s.pid || 0),
                name: String(s.name || ""),
                volumePercent: Number(s.volume_percent ?? 0),
                muted: Boolean(s.muted),
              }))
            : [],
          brightnessSupported: Boolean(ev.brightness_supported),
          brightnessPercent:
            typeof ev.brightness_percent === "number"
              ? ev.brightness_percent
              : undefined,
          wifiAvailable: Boolean(ev.wifi_available),
          wifiEnabled:
            typeof ev.wifi_enabled === "boolean" ? ev.wifi_enabled : undefined,
          bluetoothAvailable: Boolean(ev.bluetooth_available),
          bluetoothEnabled:
            typeof ev.bluetooth_enabled === "boolean"
              ? ev.bluetooth_enabled
              : undefined,
          keepAwake: Boolean(ev.keep_awake),
        });
        break;
      }
    }
  }

  private startDownloadsWatcher(): void {
    this.stopDownloadsWatcher();
    let dir = "";
    try {
      dir = app.getPath("downloads");
    } catch {
      return;
    }
    if (!dir || !fs.existsSync(dir)) return;

    try {
      for (const name of fs.readdirSync(dir)) {
        if (!isPartialDownloadName(name)) {
          this.seenDownloads.add(name);
        }
      }
      this.downloadsWatcher = fs.watch(dir, (_eventType, filename) => {
        if (!this.running || !filename) return;
        const name = String(filename);
        if (isPartialDownloadName(name)) return;
        const existingTimer = this.pendingDownloadTimers.get(name);
        if (existingTimer) clearTimeout(existingTimer);
        const timer = setTimeout(() => {
          this.pendingDownloadTimers.delete(name);
          if (!this.running) return;
          const fullPath = path.join(dir, name);
          try {
            const stat = fs.statSync(fullPath);
            if (!stat.isFile()) return;
          } catch {
            this.seenDownloads.delete(name);
            return;
          }
          if (!this.seenDownloads.has(name)) {
            this.seenDownloads.add(name);
            this.callbacks.onDownloadCompleted(name, fullPath);
          }
        }, 350);
        this.pendingDownloadTimers.set(name, timer);
      });
    } catch {
      // Ignore inaccessible Downloads directory
    }
  }

  private stopDownloadsWatcher(): void {
    if (this.downloadsWatcher) {
      try {
        this.downloadsWatcher.close();
      } catch {}
      this.downloadsWatcher = null;
    }
    for (const timer of this.pendingDownloadTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingDownloadTimers.clear();
    this.seenDownloads.clear();
  }

  private startClipboardWatcher(): void {
    this.stopClipboardWatcher();
    void Promise.resolve(clipboard.readText())
      .then((text) => {
        this.lastClipboardText = typeof text === "string" ? text : "";
      })
      .catch(() => {
        this.lastClipboardText = "";
      });
    this.clipboardTimer = setInterval(() => {
      if (!this.running) return;
      void Promise.resolve(clipboard.readText())
        .then((raw) => {
          if (!this.running) return;
          const text = typeof raw === "string" ? raw : "";
          if (!text || text === this.lastClipboardText) return;
          this.lastClipboardText = text;
          const trimmed = text.trim();
          if (!trimmed) return;
          const filtered = this.clipboardHistory.filter((item) => item.text !== text);
          this.clipboardHistory = [
            {
              id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              text,
              copiedAt: Date.now(),
            },
            ...filtered,
          ].slice(0, MAX_CLIPBOARD_ITEMS);
          this.callbacks.onClipboardChanged(this.getClipboardHistory());
        })
        .catch(() => {
          // Ignore locked clipboard reads
        });
    }, 750);
  }

  private stopClipboardWatcher(): void {
    if (this.clipboardTimer) {
      clearInterval(this.clipboardTimer);
      this.clipboardTimer = null;
    }
  }

  private startReminderTicker(): void {
    this.stopReminderTicker();
    const check = () => {
      if (!this.running) return;
      const events = this.getCalendarEvents();
      const due = findDueReminders(events, new Date());
      if (due.length > 0) {
        this.onCalendarEventsUpdated();
        for (const item of due) {
          this.callbacks.onReminderDue(item);
        }
      }
    };
    check();
    this.reminderTimer = setInterval(check, 15_000);
  }

  private stopReminderTicker(): void {
    if (this.reminderTimer) {
      clearInterval(this.reminderTimer);
      this.reminderTimer = null;
    }
  }

  private startNodeSystemFallback(): void {
    if (this.nodeSystemTimer) return;
    const sample = () => {
      if (!this.running || !this.systemMonitorEnabled) return;
      const cpus = os.cpus().map((c) => {
        const t = c.times;
        const total = t.user + t.nice + t.sys + t.idle + t.irq;
        return { idle: t.idle, total };
      });
      let cpuPercent = 0;
      if (this.prevNodeCpu && this.prevNodeCpu.length === cpus.length) {
        let idleDiff = 0;
        let totalDiff = 0;
        for (let i = 0; i < cpus.length; i++) {
          idleDiff += Math.max(0, cpus[i]!.idle - this.prevNodeCpu[i]!.idle);
          totalDiff += Math.max(0, cpus[i]!.total - this.prevNodeCpu[i]!.total);
        }
        if (totalDiff > 0) {
          cpuPercent = ((totalDiff - idleDiff) / totalDiff) * 100;
        }
      }
      this.prevNodeCpu = cpus;

      const totalMb = Math.round(os.totalmem() / (1024 * 1024));
      const freeMb = Math.round(os.freemem() / (1024 * 1024));
      const usedMb = Math.max(0, totalMb - freeMb);
      const memPercent = totalMb > 0 ? (usedMb / totalMb) * 100 : 0;

      this.cpuHistory = [...this.cpuHistory.slice(1), Math.round(cpuPercent)];
      this.memHistory = [...this.memHistory.slice(1), Math.round(memPercent)];

      this.callbacks.onSystem({
        cpuPercent,
        memUsedMb: usedMb,
        memTotalMb: totalMb,
        memPercent,
        diskUsedPercent: 0,
        netRxKbps: 0,
        netTxKbps: 0,
        uptimeSecs: Math.round(os.uptime()),
        cpuHistory: this.cpuHistory,
        memHistory: this.memHistory,
        netHistory: this.netHistory,
      });
    };
    sample();
    this.nodeSystemTimer = setInterval(sample, 1000);
  }

  private stopNodeSystemFallback(): void {
    if (this.nodeSystemTimer) {
      clearInterval(this.nodeSystemTimer);
      this.nodeSystemTimer = null;
    }
    this.prevNodeCpu = null;
  }
}
