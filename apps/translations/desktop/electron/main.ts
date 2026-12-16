import {
  app,
  BrowserWindow,
  ipcMain,
  nativeImage,
  nativeTheme,
  safeStorage,
  shell,
  type NativeImage,
} from "electron";
import path from "node:path";
import fs from "node:fs";
import { isValidAuthToken, type AuthUserProfile } from "./auth-state";
import { fetchConstCurrentUser } from "./auth-profile";
import { AuthSecretsVault } from "./secrets";
import { startLoopbackAuthServer, stopLoopbackAuthServer } from "./auth-server";

export type AuthStatus = "unauthenticated" | "authenticated";
export type ThemeMode = "system" | "light" | "dark";

export interface SessionSnapshot {
  status: AuthStatus;
  user: (AuthUserProfile & { tokenHint: string | null }) | null;
  encryptionAvailable: boolean;
}

const APP_ID = "id.web.const.translations.desktop";
const DEFAULT_ACCOUNTS_URL = "https://accounts.const.web.id";

let mainWindow: BrowserWindow | null = null;
let vault: AuthSecretsVault | null = null;
let cachedProfile: AuthUserProfile | null = null;
let profileRefreshInFlight: Promise<void> | null = null;

function getVault(): AuthSecretsVault {
  if (!vault) {
    const canEncrypt = safeStorage.isEncryptionAvailable();
    vault = new AuthSecretsVault({
      requireCipher: canEncrypt,
      cipher: canEncrypt
        ? {
            encrypt: (plain) => safeStorage.encryptString(plain),
            decrypt: (buf) => safeStorage.decryptString(buf),
          }
        : undefined,
    });
  }
  return vault;
}

function buildSessionSnapshot(): SessionSnapshot {
  const store = getVault();
  const encryptionAvailable = store.isEncryptionAvailable();

  if (store.hasConstToken()) {
    const jwtProfile = store.getDisplayProfile() ?? {
      name: "Const Account",
      email: null,
      image: null,
    };
    return {
      status: "authenticated",
      user: {
        name: cachedProfile?.name ?? jwtProfile.name,
        email: cachedProfile?.email ?? jwtProfile.email,
        image: cachedProfile?.image ?? jwtProfile.image,
        tokenHint: store.getTokenHint(),
      },
      encryptionAvailable,
    };
  }

  return {
    status: "unauthenticated",
    user: null,
    encryptionAvailable,
  };
}

function emitSessionChanged(): SessionSnapshot {
  const snapshot = buildSessionSnapshot();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("auth:state-changed", snapshot);
  }
  return snapshot;
}

async function refreshUserProfile(): Promise<void> {
  if (profileRefreshInFlight) {
    return profileRefreshInFlight;
  }

  profileRefreshInFlight = (async () => {
    const token = getVault().getConstToken();
    if (!token) {
      cachedProfile = null;
      return;
    }

    const remoteProfile = await fetchConstCurrentUser(token);
    if (!remoteProfile) {
      return;
    }

    // Ensure session was not signed out or switched while the fetch was in flight.
    if (getVault().getConstToken() !== token) {
      return;
    }

    cachedProfile = remoteProfile;
    emitSessionChanged();
  })().finally(() => {
    profileRefreshInFlight = null;
  });

  return profileRefreshInFlight;
}

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "const.web.id" || host.endsWith(".const.web.id");
  } catch {
    return false;
  }
}

function resolveWindowIconImage(): NativeImage | undefined {
  const candidates = [
    path.join(app.getAppPath(), "public", "icon.png"),
    path.join(app.getAppPath(), "build", "icon.png"),
    path.join(__dirname, "../dist/icon.png"),
    path.join(__dirname, "../public/icon.png"),
  ];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const img = nativeImage.createFromPath(candidate);
    if (!img.isEmpty()) {
      return img;
    }
  }
  return undefined;
}

function applyWindowIcon(win: BrowserWindow): void {
  if (process.platform === "darwin" || win.isDestroyed()) return;
  const img = resolveWindowIconImage();
  if (img) {
    win.setIcon(img);
  }
}

function focusMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
}

async function beginConstLoginFlow(
  action: "login" | "switch_account",
): Promise<{ ok: boolean; error?: string }> {
  const serverRes = await startLoopbackAuthServer((token, refreshToken) => {
    cachedProfile = null;
    getVault().setConstTokens(token, refreshToken);
    emitSessionChanged();
    void refreshUserProfile();
    focusMainWindow();
  });

  const accountsBase = (
    process.env.VITE_ACCOUNTS_URL || DEFAULT_ACCOUNTS_URL
  ).replace(/\/+$/, "");
  const actionParam =
    action === "switch_account"
      ? "&action=switch_account"
      : "&prompt=select_account";
  const targetUrl = `${accountsBase}/?continue=${encodeURIComponent(
    serverRes.callbackUrl,
  )}${actionParam}&state=${encodeURIComponent(serverRes.state)}`;

  await shell.openExternal(targetUrl);
  return { ok: true };
}

function createMainWindow(): void {
  const iconImage = resolveWindowIconImage();

  mainWindow = new BrowserWindow({
    title: "Const Translations",
    icon: iconImage,
    width: 1240,
    height: 800,
    minWidth: 920,
    minHeight: 620,
    frame: false,
    backgroundColor: "#161616",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  applyWindowIcon(mainWindow);

  mainWindow.once("ready-to-show", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    applyWindowIcon(mainWindow);
    mainWindow.show();
  });

  mainWindow.on("show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      applyWindowIcon(mainWindow);
    }
  });

  mainWindow.on("maximize", () => {
    mainWindow?.webContents.send("window:maximized-changed", true);
  });
  mainWindow.on("unmaximize", () => {
    mainWindow?.webContents.send("window:maximized-changed", false);
  });

  mainWindow.on("closed", () => {
    stopLoopbackAuthServer();
    mainWindow = null;
  });

  // Block untrusted in-app navigation.
  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl && targetUrl.startsWith(devUrl)) {
      return;
    }
    if (targetUrl.startsWith("file://")) {
      return;
    }
    event.preventDefault();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle("window:minimize", () => {
    mainWindow?.minimize();
  });

  ipcMain.handle("window:maximize", () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return mainWindow.isMaximized();
  });

  ipcMain.handle("window:close", () => {
    mainWindow?.close();
  });

  ipcMain.handle("window:is-maximized", () => {
    return mainWindow?.isMaximized() ?? false;
  });

  ipcMain.handle("window:set-theme-mode", (_event, mode: unknown) => {
    if (mode === "system" || mode === "light" || mode === "dark") {
      nativeTheme.themeSource = mode;
    }
  });

  ipcMain.handle("auth:get-session", () => {
    const snapshot = buildSessionSnapshot();
    if (snapshot.status === "authenticated" && !cachedProfile) {
      void refreshUserProfile();
    }
    return snapshot;
  });

  ipcMain.handle("auth:start-login", async (_event, options?: { action?: "switch_account" }) => {
    try {
      const action = options?.action === "switch_account" ? "switch_account" : "login";
      return await beginConstLoginFlow(action);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to start Const Accounts login",
      };
    }
  });

  ipcMain.handle("auth:cancel-login", () => {
    stopLoopbackAuthServer();
    return { ok: true };
  });

  ipcMain.handle("auth:submit-manual-token", (_event, rawToken: string) => {
    const clean = typeof rawToken === "string" ? rawToken.trim().replace(/\/+$/, "") : "";
    if (!isValidAuthToken(clean)) {
      return { ok: false, error: "Invalid Const Account token format." };
    }
    cachedProfile = null;
    getVault().setConstTokens(clean);
    const snapshot = emitSessionChanged();
    void refreshUserProfile();
    return { ok: true, session: snapshot };
  });

  ipcMain.handle("auth:sign-out", () => {
    stopLoopbackAuthServer();
    cachedProfile = null;
    getVault().clearConstTokens();
    return emitSessionChanged();
  });

  ipcMain.handle("auth:switch-account", async () => {
    stopLoopbackAuthServer();
    cachedProfile = null;
    getVault().clearConstTokens();
    emitSessionChanged();

    try {
      return await beginConstLoginFlow("switch_account");
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to switch account",
      };
    }
  });

  ipcMain.handle("app:open-external", async (_event, url: string) => {
    if (!isAllowedExternalUrl(url)) {
      return { ok: false, error: "Blocked untrusted external URL." };
    }
    await shell.openExternal(url);
    return { ok: true };
  });
}

app.whenReady().then(() => {
  if (process.platform === "win32") {
    app.setAppUserModelId(APP_ID);
  }
  registerIpcHandlers();
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on("window-all-closed", () => {
  stopLoopbackAuthServer();
  if (process.platform !== "darwin") {
    app.quit();
  }
});
