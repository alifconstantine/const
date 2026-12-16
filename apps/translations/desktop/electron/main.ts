import { app, BrowserWindow, ipcMain, safeStorage, shell } from "electron";
import path from "node:path";
import fs from "node:fs";
import { isValidAuthToken, type AuthUserProfile } from "./auth-state";
import { AuthSecretsVault } from "./secrets";
import { startLoopbackAuthServer, stopLoopbackAuthServer } from "./auth-server";

export type AuthStatus = "unauthenticated" | "authenticated" | "offline";

export interface SessionSnapshot {
  status: AuthStatus;
  user: (AuthUserProfile & { tokenHint: string | null }) | null;
  encryptionAvailable: boolean;
}

const APP_ID = "id.web.const.translations.desktop";
const DEFAULT_ACCOUNTS_URL = "https://accounts.const.web.id";

let mainWindow: BrowserWindow | null = null;
let offlineMode = false;
let vault: AuthSecretsVault | null = null;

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
    const profile = store.getDisplayProfile() ?? { name: "Const Account", email: null };
    return {
      status: "authenticated",
      user: {
        name: profile.name,
        email: profile.email,
        tokenHint: store.getTokenHint(),
      },
      encryptionAvailable,
    };
  }

  if (offlineMode) {
    return {
      status: "offline",
      user: null,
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

function resolveWindowIcon(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), "build", "icon.png"),
    path.join(app.getAppPath(), "public", "icon.png"),
    path.join(__dirname, "../public/icon.png"),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    title: "Const Translations",
    icon: resolveWindowIcon(),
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

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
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

  ipcMain.handle("auth:get-session", () => {
    return buildSessionSnapshot();
  });

  ipcMain.handle("auth:start-login", async (_event, options?: { action?: "switch_account" }) => {
    try {
      const serverRes = await startLoopbackAuthServer((token, refreshToken) => {
        offlineMode = false;
        getVault().setConstTokens(token, refreshToken);
        emitSessionChanged();
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }
      });

      const accountsBase = (
        process.env.VITE_ACCOUNTS_URL || DEFAULT_ACCOUNTS_URL
      ).replace(/\/+$/, "");
      const actionParam =
        options?.action === "switch_account"
          ? "&action=switch_account"
          : "&prompt=select_account";
      const targetUrl = `${accountsBase}/?continue=${encodeURIComponent(
        serverRes.callbackUrl,
      )}${actionParam}&state=${encodeURIComponent(serverRes.state)}`;

      await shell.openExternal(targetUrl);
      return { ok: true };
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
    offlineMode = false;
    getVault().setConstTokens(clean);
    return { ok: true, session: emitSessionChanged() };
  });

  ipcMain.handle("auth:continue-offline", () => {
    stopLoopbackAuthServer();
    offlineMode = true;
    return emitSessionChanged();
  });

  ipcMain.handle("auth:sign-out", () => {
    stopLoopbackAuthServer();
    offlineMode = false;
    getVault().clearConstTokens();
    return emitSessionChanged();
  });

  ipcMain.handle("auth:switch-account", async () => {
    stopLoopbackAuthServer();
    offlineMode = false;
    getVault().clearConstTokens();
    emitSessionChanged();

    try {
      const serverRes = await startLoopbackAuthServer((token, refreshToken) => {
        offlineMode = false;
        getVault().setConstTokens(token, refreshToken);
        emitSessionChanged();
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }
      });

      const accountsBase = (
        process.env.VITE_ACCOUNTS_URL || DEFAULT_ACCOUNTS_URL
      ).replace(/\/+$/, "");
      const targetUrl = `${accountsBase}/?continue=${encodeURIComponent(
        serverRes.callbackUrl,
      )}&action=switch_account&state=${encodeURIComponent(serverRes.state)}`;
      await shell.openExternal(targetUrl);
      return { ok: true };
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
