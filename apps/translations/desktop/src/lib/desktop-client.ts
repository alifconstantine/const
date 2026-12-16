import type {
  GlossaryEntry,
  ProviderId,
  ProviderMutationResult,
  ProvidersStateSnapshot,
  SaveHistoryInput,
  SessionSnapshot,
  SpeakResult,
  StreamTranslationRequest,
  TranslateStreamEvent,
  TranslationHistoryEntry,
  TranslationPreferences,
  TtsEngine,
} from "../vite-env";

const DEFAULT_UNAUTHENTICATED_SESSION: SessionSnapshot = {
  status: "unauthenticated",
  user: null,
  encryptionAvailable: false,
};

const RUNTIME_UNAVAILABLE_ERROR = "This feature requires the Electron desktop runtime.";

export function isElectronRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.translationsDesktop);
}

export async function getDesktopSession(): Promise<SessionSnapshot> {
  if (!window.translationsDesktop) return DEFAULT_UNAUTHENTICATED_SESSION;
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

export async function signOutDesktop(): Promise<SessionSnapshot> {
  if (!window.translationsDesktop) return DEFAULT_UNAUTHENTICATED_SESSION;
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

export async function getProvidersState(): Promise<ProvidersStateSnapshot | null> {
  if (!window.translationsDesktop) return null;
  return window.translationsDesktop.getProvidersState();
}

export async function setProviderKey(
  providerId: ProviderId,
  apiKey: string,
): Promise<ProviderMutationResult> {
  if (!window.translationsDesktop) {
    return { ok: false, error: RUNTIME_UNAVAILABLE_ERROR };
  }
  return window.translationsDesktop.setProviderKey(providerId, apiKey);
}

export async function clearProviderKey(
  providerId: ProviderId,
): Promise<ProviderMutationResult> {
  if (!window.translationsDesktop) {
    return { ok: false, error: RUNTIME_UNAVAILABLE_ERROR };
  }
  return window.translationsDesktop.clearProviderKey(providerId);
}

export async function updateProviderConfig(
  providerId: ProviderId,
  patch: { baseUrl?: string; selectedModel?: string },
): Promise<ProviderMutationResult> {
  if (!window.translationsDesktop) {
    return { ok: false, error: RUNTIME_UNAVAILABLE_ERROR };
  }
  return window.translationsDesktop.updateProviderConfig(providerId, patch);
}

export async function setActiveProvider(
  providerId: ProviderId,
  model?: string,
): Promise<ProviderMutationResult> {
  if (!window.translationsDesktop) {
    return { ok: false, error: RUNTIME_UNAVAILABLE_ERROR };
  }
  return window.translationsDesktop.setActiveProvider(providerId, model);
}

export async function updateProviderPreferences(
  patch: Partial<TranslationPreferences>,
): Promise<ProviderMutationResult> {
  if (!window.translationsDesktop) {
    return { ok: false, error: RUNTIME_UNAVAILABLE_ERROR };
  }
  return window.translationsDesktop.updateProviderPreferences(patch);
}

export async function updateGlossaryEntries(
  entries: GlossaryEntry[],
): Promise<ProviderMutationResult> {
  if (!window.translationsDesktop) {
    return { ok: false, error: RUNTIME_UNAVAILABLE_ERROR };
  }
  return window.translationsDesktop.updateGlossary(entries);
}

export async function fetchRemoteProviderModels(providerId: ProviderId) {
  if (!window.translationsDesktop) {
    return { ok: false as const, error: RUNTIME_UNAVAILABLE_ERROR };
  }
  return window.translationsDesktop.fetchProviderModels(providerId);
}

export async function testProviderConnection(providerId: ProviderId) {
  if (!window.translationsDesktop) {
    return { ok: false as const, error: RUNTIME_UNAVAILABLE_ERROR };
  }
  return window.translationsDesktop.testProviderConnection(providerId);
}

export async function startTextTranslation(
  req: StreamTranslationRequest,
): Promise<{ ok: boolean; error?: string }> {
  if (!window.translationsDesktop) {
    return { ok: false, error: RUNTIME_UNAVAILABLE_ERROR };
  }
  return window.translationsDesktop.startTranslation(req);
}

export async function abortTextTranslation(requestId?: string): Promise<void> {
  await window.translationsDesktop?.abortTranslation(requestId);
}

export function subscribeTranslateEvents(
  handler: (event: TranslateStreamEvent) => void,
): () => void {
  if (!window.translationsDesktop) return () => {};
  return window.translationsDesktop.onTranslateEvent(handler);
}

export async function speakTranslatedText(params: {
  text: string;
  speed?: number;
  engine?: TtsEngine;
}): Promise<SpeakResult> {
  if (!window.translationsDesktop) {
    return { ok: true, mode: "system" };
  }
  return window.translationsDesktop.speakTranslation(params);
}

export async function listTranslationHistory(
  query?: string,
): Promise<TranslationHistoryEntry[]> {
  if (!window.translationsDesktop) return [];
  return window.translationsDesktop.listHistory(query);
}

export async function saveTranslationHistory(entry: SaveHistoryInput) {
  if (!window.translationsDesktop) {
    return { ok: false as const, error: RUNTIME_UNAVAILABLE_ERROR };
  }
  return window.translationsDesktop.saveHistory(entry);
}

export async function deleteTranslationHistory(id: string): Promise<boolean> {
  if (!window.translationsDesktop) return false;
  const res = await window.translationsDesktop.deleteHistory(id);
  return res.ok;
}

export async function clearTranslationHistory(): Promise<boolean> {
  if (!window.translationsDesktop) return false;
  const res = await window.translationsDesktop.clearHistory();
  return res.ok;
}
