import type { SessionSnapshot } from "../vite-env";

const DEFAULT_OFFLINE_FALLBACK: SessionSnapshot = {
  status: "unauthenticated",
  user: null,
  encryptionAvailable: false,
};

export function isElectronRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.translationsDesktop);
}

export async function getDesktopSession(): Promise<SessionSnapshot> {
  if (!window.translationsDesktop) return DEFAULT_OFFLINE_FALLBACK;
  return window.translationsDesktop.getSession();
}

export async function startConstLogin(options?: {
  action?: "switch_account";
}): Promise<{ ok: boolean; error?: string }> {
  if (!window.translationsDesktop) {
    return {
      ok: false,
      error: "Const Accounts desktop login requires the Electron runtime.",
    };
  }
  return window.translationsDesktop.startLogin(options);
}

export async function cancelConstLogin(): Promise<void> {
  await window.translationsDesktop?.cancelLogin();
}

export async function submitManualConstToken(
  token: string,
): Promise<{ ok: boolean; error?: string; session?: SessionSnapshot }> {
  if (!window.translationsDesktop) {
    return {
      ok: false,
      error: "Secure token storage requires the Electron runtime.",
    };
  }
  return window.translationsDesktop.submitManualToken(token);
}

export async function continueOfflineWorkspace(): Promise<SessionSnapshot> {
  if (!window.translationsDesktop) {
    return {
      status: "offline",
      user: null,
      encryptionAvailable: false,
    };
  }
  return window.translationsDesktop.continueOffline();
}

export async function signOutDesktop(): Promise<SessionSnapshot> {
  if (!window.translationsDesktop) return DEFAULT_OFFLINE_FALLBACK;
  return window.translationsDesktop.signOut();
}

export async function switchDesktopAccount(): Promise<{ ok: boolean; error?: string }> {
  if (!window.translationsDesktop) {
    return {
      ok: false,
      error: "Account switching requires the Electron runtime.",
    };
  }
  return window.translationsDesktop.switchAccount();
}

export function subscribeAuthState(
  handler: (snapshot: SessionSnapshot) => void,
): () => void {
  if (!window.translationsDesktop) return () => {};
  return window.translationsDesktop.onAuthStateChanged(handler);
}

export async function openConstExternal(url: string): Promise<void> {
  await window.translationsDesktop?.openExternal(url);
}
