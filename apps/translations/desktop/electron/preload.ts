import { contextBridge, ipcRenderer, webFrame } from "electron";

export interface TranslationsDesktopBridge {
  platform: NodeJS.Platform;
  minimizeWindow: () => Promise<void>;
  maximizeWindow: () => Promise<boolean>;
  closeWindow: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
  setThemeMode: (mode: "system" | "light" | "dark") => Promise<void>;
  setZoomFactor: (factor: number) => void;
  getSession: () => Promise<unknown>;
  startLogin: (options?: { action?: "switch_account" }) => Promise<{ ok: boolean; error?: string }>;
  cancelLogin: () => Promise<{ ok: boolean }>;
  submitManualToken: (token: string) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<unknown>;
  switchAccount: () => Promise<{ ok: boolean; error?: string }>;
  onAuthStateChanged: (cb: (snapshot: unknown) => void) => () => void;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
}

const bridge: TranslationsDesktopBridge = {
  platform: process.platform,
  minimizeWindow: () => ipcRenderer.invoke("window:minimize"),
  maximizeWindow: () => ipcRenderer.invoke("window:maximize"),
  closeWindow: () => ipcRenderer.invoke("window:close"),
  isMaximized: () => ipcRenderer.invoke("window:is-maximized"),
  onMaximizedChange: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, maximized: boolean) => cb(maximized);
    ipcRenderer.on("window:maximized-changed", handler);
    return () => ipcRenderer.removeListener("window:maximized-changed", handler);
  },
  setThemeMode: (mode) => ipcRenderer.invoke("window:set-theme-mode", mode),
  setZoomFactor: (factor) => {
    if (typeof factor === "number" && Number.isFinite(factor)) {
      webFrame.setZoomFactor(Math.min(2, Math.max(0.5, factor)));
    }
  },
  getSession: () => ipcRenderer.invoke("auth:get-session"),
  startLogin: (options) => ipcRenderer.invoke("auth:start-login", options),
  cancelLogin: () => ipcRenderer.invoke("auth:cancel-login"),
  submitManualToken: (token) => ipcRenderer.invoke("auth:submit-manual-token", token),
  signOut: () => ipcRenderer.invoke("auth:sign-out"),
  switchAccount: () => ipcRenderer.invoke("auth:switch-account"),
  onAuthStateChanged: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: unknown) => cb(snapshot);
    ipcRenderer.on("auth:state-changed", handler);
    return () => ipcRenderer.removeListener("auth:state-changed", handler);
  },
  openExternal: (url) => ipcRenderer.invoke("app:open-external", url),
};

contextBridge.exposeInMainWorld("translationsDesktop", bridge);
