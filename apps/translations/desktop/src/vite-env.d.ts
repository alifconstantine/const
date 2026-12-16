/// <reference types="vite/client" />

export type AuthStatus = "unauthenticated" | "authenticated";

export interface SessionSnapshot {
  status: AuthStatus;
  user: {
    name: string;
    email: string | null;
    image: string | null;
    tokenHint: string | null;
  } | null;
  encryptionAvailable: boolean;
}

export interface TranslationsDesktopBridge {
  platform: string;
  minimizeWindow: () => Promise<void>;
  maximizeWindow: () => Promise<boolean>;
  closeWindow: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
  setThemeMode: (mode: "system" | "light" | "dark") => Promise<void>;
  setZoomFactor: (factor: number) => void;
  getSession: () => Promise<SessionSnapshot>;
  startLogin: (options?: { action?: "switch_account" }) => Promise<{ ok: boolean; error?: string }>;
  cancelLogin: () => Promise<{ ok: boolean }>;
  submitManualToken: (token: string) => Promise<{ ok: boolean; error?: string; session?: SessionSnapshot }>;
  signOut: () => Promise<SessionSnapshot>;
  switchAccount: () => Promise<{ ok: boolean; error?: string }>;
  onAuthStateChanged: (cb: (snapshot: SessionSnapshot) => void) => () => void;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
}

declare global {
  interface Window {
    translationsDesktop?: TranslationsDesktopBridge;
  }
}
