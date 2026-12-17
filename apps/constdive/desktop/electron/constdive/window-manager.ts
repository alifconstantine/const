import fs from "node:fs";
import path from "node:path";
import {
  app,
  BrowserWindow,
  Menu,
  nativeImage,
  screen,
  Tray,
  type NativeImage,
} from "electron";
import type { ConstDiveConfig, NotchPosition } from "./types";

export const NOTCH_WINDOW_WIDTH = 700;
export const NOTCH_WINDOW_HEIGHT = 540;

export function computeNotchWindowBounds(
  workDisplayBounds: { x: number; y: number; width: number; height: number },
  position: NotchPosition,
): { x: number; y: number; width: number; height: number } {
  const width = Math.min(NOTCH_WINDOW_WIDTH, Math.max(360, workDisplayBounds.width));
  const height = NOTCH_WINDOW_HEIGHT;
  const y = workDisplayBounds.y;
  let x = workDisplayBounds.x + Math.round((workDisplayBounds.width - width) / 2);
  if (position === "top_left") {
    x = workDisplayBounds.x;
  } else if (position === "top_right") {
    x = workDisplayBounds.x + workDisplayBounds.width - width;
  }
  return { x, y, width, height };
}

export function resolveConstDiveIcon(): NativeImage {
  const appPath = app.getAppPath();
  const candidates = [
    path.join(appPath, "public/icon.png"),
    path.join(appPath, "dist/icon.png"),
    path.join(appPath, "build/icon.png"),
    path.join(appPath, "build/icon.ico"),
    path.join(process.resourcesPath || "", "branding/icon.ico"),
    path.join(process.resourcesPath || "", "branding/icon.png"),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) return img;
    }
  }
  return nativeImage.createEmpty();
}

export class NotchWindowManager {
  private notchWin: BrowserWindow | null = null;
  private settingsWin: BrowserWindow | null = null;
  private tray: Tray | null = null;
  private interactive = false;
  private fullscreenHidden = false;
  private enabled = true;
  private currentPosition: NotchPosition = "top_center";
  private displayListenerBound = false;

  constructor(
    private readonly hooks: {
      onShowSettings: (settingsTab?: string) => void;
      onToggleEnabled: () => void;
      onQuitApp: () => void;
      onNotchReady: (win: BrowserWindow) => void;
      isDarkTheme: () => boolean;
      getStrings: () => {
        openSettings: string;
        toggleNotch: string;
        quit: string;
      };
    },
  ) {}

  public getWindow(): BrowserWindow | null {
    return this.notchWin && !this.notchWin.isDestroyed() ? this.notchWin : null;
  }

  public focusWindow(): void {
    const win = this.getWindow();
    if (!win) return;
    try {
      if (!win.isVisible()) win.showInactive();
      win.setAlwaysOnTop(true, "screen-saver", 2);
      win.setIgnoreMouseEvents(false);
      this.interactive = true;
      win.focus();
    } catch {}
  }

  public blurWindow(): void {
    const win = this.getWindow();
    if (!win) return;
    try {
      if (win.isFocused()) {
        win.blur();
      }
      this.setInteractive(false);
    } catch {}
  }

  public getSettingsWindow(): BrowserWindow | null {
    return this.settingsWin && !this.settingsWin.isDestroyed()
      ? this.settingsWin
      : null;
  }

  public sync(config: ConstDiveConfig, fullscreenActive: boolean): void {
    this.enabled = config.enabled;
    this.currentPosition = config.position;
    this.fullscreenHidden = config.fullscreenAutoHide && fullscreenActive;

    // Keep tray alive in standalone ConstDive so user can re-enable Notch or open Settings.
    this.ensureTray();

    if (!config.enabled) {
      this.destroyNotchWindow();
      return;
    }

    this.ensureWindow(config.position);
    this.updateVisibility();
  }

  public setFullscreenActive(active: boolean, fullscreenAutoHide: boolean): void {
    this.fullscreenHidden = fullscreenAutoHide && active;
    if (this.enabled) {
      this.updateVisibility();
    }
  }

  public setInteractive(interactive: boolean): void {
    const win = this.getWindow();
    if (!win || this.interactive === interactive) return;
    this.interactive = interactive;
    try {
      if (interactive) {
        win.setIgnoreMouseEvents(false);
      } else {
        win.setIgnoreMouseEvents(true, { forward: true });
      }
    } catch {
      // Ignore transient window state errors
    }
  }

  public reposition(): void {
    const win = this.getWindow();
    if (!win) return;
    const primary = screen.getPrimaryDisplay();
    const bounds = computeNotchWindowBounds(primary.bounds, this.currentPosition);
    try {
      win.setBounds(bounds, false);
    } catch {
      // Ignore display transition errors
    }
  }

  public send(channel: string, ...args: unknown[]): void {
    const win = this.getWindow();
    if (!win || win.webContents.isDestroyed()) return;
    win.webContents.send(channel, ...args);
  }

  public sendToSettings(channel: string, ...args: unknown[]): void {
    const win = this.getSettingsWindow();
    if (!win || win.webContents.isDestroyed()) return;
    win.webContents.send(channel, ...args);
  }

  public broadcast(channel: string, ...args: unknown[]): void {
    this.send(channel, ...args);
    this.sendToSettings(channel, ...args);
  }

  public openSettingsWindow(tab?: string): BrowserWindow {
    const existing = this.getSettingsWindow();
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      if (!existing.isVisible()) existing.show();
      existing.focus();
      if (tab) {
        this.sendToSettings("constdive:open-settings-tab", tab);
      }
      return existing;
    }

    const icon = resolveConstDiveIcon();
    const isDark = this.hooks.isDarkTheme();
    const win = new BrowserWindow({
      width: 980,
      height: 660,
      minWidth: 760,
      minHeight: 520,
      frame: false,
      show: false,
      title: "ConstDive",
      icon: icon.isEmpty() ? undefined : icon,
      backgroundColor: isDark ? "#161616" : "#ffffff",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    win.once("ready-to-show", () => {
      if (win.isDestroyed()) return;
      win.show();
      win.focus();
    });

    win.on("maximize", () => {
      if (!win.isDestroyed()) {
        win.webContents.send("constdive:settings-maximized", true);
      }
    });
    win.on("unmaximize", () => {
      if (!win.isDestroyed()) {
        win.webContents.send("constdive:settings-maximized", false);
      }
    });
    win.on("closed", () => {
      if (this.settingsWin === win) {
        this.settingsWin = null;
      }
    });

    this.settingsWin = win;
    const cleanTab = (tab || "overview").replace(/[^a-zA-Z0-9_-]/g, "");
    const search = `surface=settings&tab=${encodeURIComponent(cleanTab)}`;
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl) {
      const separator = devUrl.includes("?") ? "&" : "?";
      void win.loadURL(`${devUrl}${separator}${search}`);
    } else {
      void win.loadFile(path.join(__dirname, "../dist/index.html"), { search });
    }
    return win;
  }

  public refreshTrayMenu(): void {
    if (!this.tray || this.tray.isDestroyed()) return;
    const strings = this.hooks.getStrings();
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: strings.openSettings,
          click: () => this.hooks.onShowSettings("overview"),
        },
        {
          label: strings.toggleNotch,
          click: () => this.hooks.onToggleEnabled(),
        },
        { type: "separator" },
        {
          label: strings.quit,
          click: () => this.hooks.onQuitApp(),
        },
      ]),
    );
  }

  public destroyNotchWindow(): void {
    this.unbindDisplayListeners();
    this.interactive = false;
    if (this.notchWin) {
      try {
        if (!this.notchWin.isDestroyed()) {
          this.notchWin.destroy();
        }
      } catch {}
      this.notchWin = null;
    }
  }

  public destroyAll(): void {
    this.destroyNotchWindow();
    if (this.settingsWin) {
      try {
        if (!this.settingsWin.isDestroyed()) {
          this.settingsWin.destroy();
        }
      } catch {}
      this.settingsWin = null;
    }
    if (this.tray) {
      try {
        if (!this.tray.isDestroyed()) {
          this.tray.destroy();
        }
      } catch {}
      this.tray = null;
    }
  }

  private ensureWindow(position: NotchPosition): void {
    const existing = this.getWindow();
    if (existing) {
      this.reposition();
      return;
    }

    const primary = screen.getPrimaryDisplay();
    const bounds = computeNotchWindowBounds(primary.bounds, position);
    const notchWin = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      focusable: true,
      show: false,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    try {
      notchWin.setAlwaysOnTop(true, "screen-saver", 2);
      notchWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
      notchWin.setIgnoreMouseEvents(true, { forward: true });
    } catch {
      // Non-fatal on platforms with restricted window flags
    }

    notchWin.once("ready-to-show", () => {
      if (notchWin.isDestroyed() || !this.enabled) return;
      this.reposition();
      if (!this.fullscreenHidden) {
        notchWin.showInactive();
      }
      this.hooks.onNotchReady(notchWin);
    });

    notchWin.on("closed", () => {
      if (this.notchWin === notchWin) {
        this.notchWin = null;
      }
    });

    this.notchWin = notchWin;
    this.interactive = false;
    this.bindDisplayListeners();

    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl) {
      const separator = devUrl.includes("?") ? "&" : "?";
      void notchWin.loadURL(`${devUrl}${separator}surface=notch`);
    } else {
      void notchWin.loadFile(path.join(__dirname, "../dist/index.html"), {
        search: "surface=notch",
      });
    }
  }

  private updateVisibility(): void {
    const win = this.getWindow();
    if (!win) return;
    if (this.fullscreenHidden) {
      if (win.isVisible()) win.hide();
    } else if (!win.isVisible()) {
      win.showInactive();
    }
  }

  private ensureTray(): void {
    if (this.tray && !this.tray.isDestroyed()) {
      this.refreshTrayMenu();
      return;
    }
    let icon = resolveConstDiveIcon();
    if (process.platform === "win32" && !icon.isEmpty()) {
      icon = icon.resize({ width: 16, height: 16 });
    }
    try {
      const tray = new Tray(icon);
      tray.setToolTip("ConstDive");
      tray.on("click", () => this.hooks.onShowSettings("overview"));
      tray.on("double-click", () => this.hooks.onShowSettings("overview"));
      this.tray = tray;
      this.refreshTrayMenu();
    } catch (err) {
      console.warn("[ConstDive] Failed to create system tray:", err);
    }
  }

  private readonly handleDisplayChange = (): void => {
    this.reposition();
  };

  private bindDisplayListeners(): void {
    if (this.displayListenerBound) return;
    this.displayListenerBound = true;
    screen.on("display-metrics-changed", this.handleDisplayChange);
    screen.on("display-added", this.handleDisplayChange);
    screen.on("display-removed", this.handleDisplayChange);
  }

  private unbindDisplayListeners(): void {
    if (!this.displayListenerBound) return;
    this.displayListenerBound = false;
    screen.removeListener("display-metrics-changed", this.handleDisplayChange);
    screen.removeListener("display-added", this.handleDisplayChange);
    screen.removeListener("display-removed", this.handleDisplayChange);
  }
}
