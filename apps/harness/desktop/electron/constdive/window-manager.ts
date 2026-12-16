import path from "node:path";
import {
  app,
  BrowserWindow,
  Menu,
  nativeImage,
  screen,
  Tray,
} from "electron";
import { loadWindowBranding } from "../window-branding";
import type { ConstDiveConfig, NotchPosition } from "./types";

export const NOTCH_WINDOW_WIDTH = 700;
export const NOTCH_WINDOW_HEIGHT = 430;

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

export class NotchWindowManager {
  private notchWin: BrowserWindow | null = null;
  private tray: Tray | null = null;
  private interactive = false;
  private fullscreenHidden = false;
  private enabled = false;
  private currentPosition: NotchPosition = "top_center";
  private displayListenerBound = false;

  constructor(
    private readonly hooks: {
      onShowMainWindow: (settingsTab?: string) => void;
      onToggleEnabled: () => void;
      onQuitApp: () => void;
      onNotchReady: (win: BrowserWindow) => void;
      getStrings: () => {
        showHarness: string;
        toggleNotch: string;
        settings: string;
        quit: string;
      };
    },
  ) {}

  public getWindow(): BrowserWindow | null {
    return this.notchWin && !this.notchWin.isDestroyed() ? this.notchWin : null;
  }

  public sync(config: ConstDiveConfig, fullscreenActive: boolean): void {
    this.enabled = config.enabled;
    this.currentPosition = config.position;
    this.fullscreenHidden = config.fullscreenAutoHide && fullscreenActive;

    if (!config.enabled) {
      this.destroyAll();
      return;
    }

    this.ensureTray();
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

  public refreshTrayMenu(): void {
    if (!this.tray || this.tray.isDestroyed()) return;
    const strings = this.hooks.getStrings();
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: strings.showHarness,
          click: () => this.hooks.onShowMainWindow(),
        },
        {
          label: strings.toggleNotch,
          click: () => this.hooks.onToggleEnabled(),
        },
        {
          label: strings.settings,
          click: () => this.hooks.onShowMainWindow("constdive"),
        },
        { type: "separator" },
        {
          label: strings.quit,
          click: () => this.hooks.onQuitApp(),
        },
      ]),
    );
  }

  public destroyAll(): void {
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
      notchWin.setAlwaysOnTop(true, "screen-saver");
      notchWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
      notchWin.setContentProtection(true);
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
      void notchWin.loadURL(`${devUrl}${separator}surface=constdive-notch`);
    } else {
      void notchWin.loadFile(path.join(__dirname, "../dist/index.html"), {
        search: "surface=constdive-notch",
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
    const branding = loadWindowBranding();
    let icon = branding.windowIcon;
    if (!icon || icon.isEmpty()) {
      icon = branding.shellIconPath
        ? nativeImage.createFromPath(branding.shellIconPath)
        : nativeImage.createEmpty();
    }
    if (process.platform === "win32" && !icon.isEmpty()) {
      icon = icon.resize({ width: 16, height: 16 });
    }
    try {
      const tray = new Tray(icon);
      tray.setToolTip("Const Harness");
      tray.on("click", () => this.hooks.onShowMainWindow());
      tray.on("double-click", () => this.hooks.onShowMainWindow());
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
