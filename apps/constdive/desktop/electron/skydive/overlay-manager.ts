import path from "node:path";
import { BrowserWindow, screen } from "electron";
import type { SkydiveSessionState } from "./types";

export interface DisplayMetrics {
  origin: [number, number];
  bounds: [number, number, number, number];
  physicalBounds: [number, number, number, number];
  scaleFactor: number;
}

/**
 * Manages the fullscreen pure-graphics transparent click-through Skydive
 * overlay window. Always non-focusable and click-through so it NEVER steals
 * focus or blocks clicks; protected via `setContentProtection(true)`
 * (`WDA_EXCLUDEFROMCAPTURE`) so capture never sees ConstDive markers.
 */
export class SkydiveOverlayManager {
  private win: BrowserWindow | null = null;
  private displayListenerBound = false;

  public getWindow(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null;
  }

  public getPrimaryDisplayMetrics(): DisplayMetrics {
    const primary = screen.getPrimaryDisplay();
    const b = primary.bounds;
    const sf = Math.max(1, primary.scaleFactor || 1);
    return {
      origin: [Math.round(b.x * sf), Math.round(b.y * sf)],
      bounds: [b.x, b.y, b.width, b.height],
      physicalBounds: [
        Math.round(b.x * sf),
        Math.round(b.y * sf),
        Math.round(b.width * sf),
        Math.round(b.height * sf),
      ],
      scaleFactor: sf,
    };
  }

  public open(initialState: SkydiveSessionState): BrowserWindow {
    const existing = this.getWindow();
    if (existing) {
      this.sendState(initialState);
      return existing;
    }

    const primary = screen.getPrimaryDisplay();
    const bounds = primary.bounds;
    const overlayWin = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      transparent: true,
      backgroundColor: "#00000000",
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      focusable: false,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    try {
      overlayWin.setContentProtection(true);
    } catch {}
    try {
      overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } catch {}
    try {
      overlayWin.setAlwaysOnTop(true, "screen-saver", 1);
    } catch {}
    try {
      overlayWin.setIgnoreMouseEvents(true);
    } catch {}

    this.win = overlayWin;
    this.bindDisplayListeners();

    overlayWin.once("ready-to-show", () => {
      if (overlayWin.isDestroyed()) return;
      try {
        overlayWin.setIgnoreMouseEvents(true);
      } catch {}
      overlayWin.showInactive();
      this.sendState(initialState);
    });

    overlayWin.on("closed", () => {
      if (this.win === overlayWin) {
        this.win = null;
        this.unbindDisplayListeners();
      }
    });

    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const search = "surface=overlay";
    if (devUrl) {
      const separator = devUrl.includes("?") ? "&" : "?";
      void overlayWin.loadURL(`${devUrl}${separator}${search}`);
    } else {
      void overlayWin.loadFile(path.join(__dirname, "../dist/index.html"), {
        search,
      });
    }

    return overlayWin;
  }

  public close(): void {
    this.unbindDisplayListeners();
    if (this.win) {
      try {
        if (!this.win.isDestroyed()) {
          this.win.destroy();
        }
      } catch {}
      this.win = null;
    }
  }

  public sendState(state: SkydiveSessionState): void {
    const win = this.getWindow();
    if (!win || win.webContents.isDestroyed()) return;
    win.webContents.send("skydive:state-updated", state);
  }

  public reposition(): void {
    const win = this.getWindow();
    if (!win) return;
    const bounds = screen.getPrimaryDisplay().bounds;
    try {
      win.setBounds(bounds, false);
    } catch {}
  }

  private readonly onDisplayChanged = (): void => {
    this.reposition();
  };

  private bindDisplayListeners(): void {
    if (this.displayListenerBound) return;
    this.displayListenerBound = true;
    screen.on("display-metrics-changed", this.onDisplayChanged);
    screen.on("display-added", this.onDisplayChanged);
    screen.on("display-removed", this.onDisplayChanged);
  }

  private unbindDisplayListeners(): void {
    if (!this.displayListenerBound) return;
    this.displayListenerBound = false;
    screen.removeListener("display-metrics-changed", this.onDisplayChanged);
    screen.removeListener("display-added", this.onDisplayChanged);
    screen.removeListener("display-removed", this.onDisplayChanged);
  }
}
