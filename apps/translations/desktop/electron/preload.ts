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
  getProvidersState: () => Promise<unknown>;
  setProviderKey: (providerId: string, apiKey: string) => Promise<unknown>;
  clearProviderKey: (providerId: string) => Promise<unknown>;
  updateProviderConfig: (
    providerId: string,
    patch: { baseUrl?: string; selectedModel?: string },
  ) => Promise<unknown>;
  setActiveProvider: (providerId: string, model?: string) => Promise<unknown>;
  updateProviderPreferences: (patch: unknown) => Promise<unknown>;
  updateGlossary: (entries: unknown[]) => Promise<unknown>;
  fetchProviderModels: (providerId: string) => Promise<unknown>;
  testProviderConnection: (providerId: string) => Promise<unknown>;
  startTranslation: (req: unknown) => Promise<{ ok: boolean; error?: string }>;
  abortTranslation: (requestId?: string) => Promise<{ ok: boolean }>;
  onTranslateEvent: (cb: (event: unknown) => void) => () => void;
  speakTranslation: (params: {
    text: string;
    speed?: number;
    engine?: string;
  }) => Promise<unknown>;
  listHistory: (query?: string) => Promise<unknown>;
  saveHistory: (entry: unknown) => Promise<unknown>;
  deleteHistory: (id: string) => Promise<{ ok: boolean }>;
  clearHistory: () => Promise<{ ok: boolean }>;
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
  getProvidersState: () => ipcRenderer.invoke("providers:get-state"),
  setProviderKey: (providerId, apiKey) =>
    ipcRenderer.invoke("providers:set-key", providerId, apiKey),
  clearProviderKey: (providerId) =>
    ipcRenderer.invoke("providers:clear-key", providerId),
  updateProviderConfig: (providerId, patch) =>
    ipcRenderer.invoke("providers:update-config", providerId, patch),
  setActiveProvider: (providerId, model) =>
    ipcRenderer.invoke("providers:set-active", providerId, model),
  updateProviderPreferences: (patch) =>
    ipcRenderer.invoke("providers:update-preferences", patch),
  updateGlossary: (entries) => ipcRenderer.invoke("providers:update-glossary", entries),
  fetchProviderModels: (providerId) =>
    ipcRenderer.invoke("providers:fetch-models", providerId),
  testProviderConnection: (providerId) =>
    ipcRenderer.invoke("providers:test-connection", providerId),
  startTranslation: (req) => ipcRenderer.invoke("translate:start", req),
  abortTranslation: (requestId) => ipcRenderer.invoke("translate:abort", requestId),
  onTranslateEvent: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => cb(payload);
    ipcRenderer.on("translate:event", handler);
    return () => ipcRenderer.removeListener("translate:event", handler);
  },
  speakTranslation: (params) => ipcRenderer.invoke("translate:speak", params),
  listHistory: (query) => ipcRenderer.invoke("history:list", query),
  saveHistory: (entry) => ipcRenderer.invoke("history:save", entry),
  deleteHistory: (id) => ipcRenderer.invoke("history:delete", id),
  clearHistory: () => ipcRenderer.invoke("history:clear"),
};

contextBridge.exposeInMainWorld("translationsDesktop", bridge);
