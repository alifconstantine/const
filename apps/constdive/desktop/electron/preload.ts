import { contextBridge, ipcRenderer, webUtils } from "electron";
import type {
  CliAgentDetails,
  CliAgentId,
  CliAgentInfo,
  ConstDiveConfig,
  ConstDiveControlAction,
  NotchApprovalDecision,
  NotchChatSendPayload,
  NotchSnapshot,
  OptionalAccountSnapshot,
} from "./constdive/types";
import type {
  SkydiveActionLogEntry,
  SkydiveCaptureOutput,
  SkydiveConfig,
  SkydiveMode,
  SkydiveModelInstallState,
  SkydivePlayAudioEvent,
  SkydiveSecretSlot,
  SkydiveSecretsStatus,
  SkydiveSessionState,
  SkydiveTtsEngine,
  SkydiveTtsVoiceOption,
  SkydiveUiaElement,
  SkydiveWindowEntry,
} from "./skydive/types";
import type {
  TtsSynthesisResult,
  VoiceRuntimeStatus,
} from "./skydive/voice-runtime";

contextBridge.exposeInMainWorld("electron", {
  platform: process.platform,
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return "";
    }
  },
  openPath: (targetPath: string) => ipcRenderer.invoke("shell:open-path", targetPath),
  openExternal: (url: string) => ipcRenderer.invoke("shell:open-external", url),

  // Chat compatibility methods (proxied over local bridge to Const Harness when running)
  getConversation: (id: string) => ipcRenderer.invoke("conversations:get", id),
  saveConversation: (convo: unknown) => ipcRenderer.invoke("conversations:save", convo),
  getSessionSnapshot: (conversationId: string, options?: { hydrate?: boolean }) =>
    ipcRenderer.invoke("agent:get-session-snapshot", conversationId, options),
  steerAgent: (payload: unknown) => ipcRenderer.invoke("agent:steer", payload),
  updateMode: (payload: unknown) => ipcRenderer.invoke("agent:update-mode", payload),
  saveAttachment: (payload: unknown) => ipcRenderer.invoke("file:save-attachment", payload),
  extractDocumentText: (payload: unknown) =>
    ipcRenderer.invoke("file:extract-document-text", payload),
  extractPdfText: (payload: unknown) => ipcRenderer.invoke("file:extract-pdf-text", payload),

  onAgentEvent: (callback: (event: any) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on("agent:stream-event", handler);
    return () => ipcRenderer.removeListener("agent:stream-event", handler);
  },
  onSessionStarted: (callback: (data: any) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on("agent:session-started", handler);
    return () => ipcRenderer.removeListener("agent:session-started", handler);
  },
  onSessionEnded: (callback: (data: any) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on("agent:session-ended", handler);
    return () => ipcRenderer.removeListener("agent:session-ended", handler);
  },
  onConversationsChanged: (callback: (data: any) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on("conversations:changed", handler);
    return () => ipcRenderer.removeListener("conversations:changed", handler);
  },

  constdive: {
    getConfig: (): Promise<ConstDiveConfig> => ipcRenderer.invoke("constdive:get-config"),
    updateConfig: (patch: Partial<ConstDiveConfig>): Promise<ConstDiveConfig> =>
      ipcRenderer.invoke("constdive:update-config", patch),
    getSnapshot: (): Promise<NotchSnapshot> => ipcRenderer.invoke("constdive:get-snapshot"),
    setInteractive: (interactive: boolean) =>
      ipcRenderer.invoke("constdive:set-interactive", interactive),
    openSettings: (tab?: string) => ipcRenderer.invoke("constdive:open-settings", tab),
    mediaCommand: (
      action: "toggle" | "next" | "prev" | "seek_fraction" | "seek_delta",
      value?: number,
    ) => ipcRenderer.invoke("constdive:media-command", action, value),
    controlCommand: (
      action: ConstDiveControlAction,
      value?: number,
      target?: string,
    ) => ipcRenderer.invoke("constdive:control-command", action, value, target),
    setSystemMonitor: (enabled: boolean) =>
      ipcRenderer.invoke("constdive:set-system-monitor", enabled),
    addNote: (text: string) => ipcRenderer.invoke("constdive:notes-add", text),
    toggleNote: (id: string) => ipcRenderer.invoke("constdive:notes-toggle", id),
    deleteNote: (id: string) => ipcRenderer.invoke("constdive:notes-delete", id),
    copyClipboard: (text: string) => ipcRenderer.invoke("constdive:clipboard-copy", text),
    deleteClipboard: (id: string) => ipcRenderer.invoke("constdive:clipboard-delete", id),
    clearClipboard: () => ipcRenderer.invoke("constdive:clipboard-clear"),
    addShelfPaths: (paths: string[]) => ipcRenderer.invoke("constdive:shelf-add", paths),
    removeShelfItem: (id: string) => ipcRenderer.invoke("constdive:shelf-remove", id),
    clearShelf: () => ipcRenderer.invoke("constdive:shelf-clear"),
    openShelfItem: (filePath: string) => ipcRenderer.invoke("constdive:shelf-open", filePath),
    revealShelfItem: (filePath: string) =>
      ipcRenderer.invoke("constdive:shelf-reveal", filePath),
    addCalendarEvent: (input: { date: string; time?: string; title: string }) =>
      ipcRenderer.invoke("constdive:calendar-add", input),
    deleteCalendarEvent: (id: string) => ipcRenderer.invoke("constdive:calendar-delete", id),
    importIcs: (filePath?: string) =>
      ipcRenderer.invoke("constdive:calendar-import-ics", filePath),
    dismissActivity: () => ipcRenderer.invoke("constdive:dismiss-activity"),
    respondApproval: (payload: {
      conversationId: string;
      approvalId: string;
      decision: NotchApprovalDecision;
      feedback?: string;
    }) => ipcRenderer.invoke("constdive:respond-approval", payload),
    focusConversation: (conversationId: string) =>
      ipcRenderer.invoke("constdive:focus-conversation", conversationId),
    openOsSettings: (target: "wifi" | "bluetooth") =>
      ipcRenderer.invoke("constdive:open-os-settings", target),
    refreshSensors: () => ipcRenderer.invoke("constdive:refresh-sensors"),
    getAiUsage: (forceRefresh?: boolean) =>
      ipcRenderer.invoke("constdive:get-ai-usage", Boolean(forceRefresh)),
    getChatBootstrap: (agentId?: CliAgentId) =>
      ipcRenderer.invoke("constdive:chat-bootstrap", agentId),
    chatSend: (payload: NotchChatSendPayload) =>
      ipcRenderer.invoke("constdive:chat-send", payload),
    chatAbort: (conversationId: string) =>
      ipcRenderer.invoke("constdive:chat-abort", conversationId),
    chatAnswerQuestion: (toolCallId: string, answer: unknown) =>
      ipcRenderer.invoke("constdive:chat-answer-question", toolCallId, answer),
    chatBrowseProject: () => ipcRenderer.invoke("constdive:chat-browse-project"),

    // Standalone ConstDive Settings window controls, CLI agents & optional account
    windowMinimize: () => ipcRenderer.invoke("constdive:window-minimize"),
    windowMaximize: () => ipcRenderer.invoke("constdive:window-maximize"),
    windowIsMaximized: (): Promise<boolean> =>
      ipcRenderer.invoke("constdive:window-is-maximized"),
    windowClose: () => ipcRenderer.invoke("constdive:window-close"),
    listCliAgents: (forceRefresh?: boolean): Promise<CliAgentInfo[]> =>
      ipcRenderer.invoke("constdive:agents-list", Boolean(forceRefresh)),
    getCliAgentDetails: (id: CliAgentId, forceRefresh?: boolean): Promise<CliAgentDetails> =>
      ipcRenderer.invoke("constdive:agents-details", id, Boolean(forceRefresh)),
    installCliAgent: (id: CliAgentId) => ipcRenderer.invoke("constdive:agents-install", id),
    loginCliAgent: (id: CliAgentId) => ipcRenderer.invoke("constdive:agents-login", id),
    getHarnessStatus: (): Promise<{ connected: boolean }> =>
      ipcRenderer.invoke("constdive:harness-status"),
    openHarnessSettings: (tab?: string) =>
      ipcRenderer.invoke("constdive:harness-open", tab),
    getAccount: (): Promise<OptionalAccountSnapshot> =>
      ipcRenderer.invoke("constdive:account-get"),
    signInAccount: () => ipcRenderer.invoke("constdive:account-sign-in"),
    signOutAccount: (): Promise<OptionalAccountSnapshot> =>
      ipcRenderer.invoke("constdive:account-sign-out"),

    onAiUsageUpdated: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on("constdive:ai-usage-updated", handler);
      return () => ipcRenderer.removeListener("constdive:ai-usage-updated", handler);
    },
    onSnapshot: (callback: (snapshot: NotchSnapshot) => void) => {
      const handler = (_event: any, snapshot: NotchSnapshot) => callback(snapshot);
      ipcRenderer.on("constdive:snapshot-updated", handler);
      return () => ipcRenderer.removeListener("constdive:snapshot-updated", handler);
    },
    onConfigUpdated: (callback: (config: ConstDiveConfig) => void) => {
      const handler = (_event: any, config: ConstDiveConfig) => callback(config);
      ipcRenderer.on("constdive:config-updated", handler);
      return () => ipcRenderer.removeListener("constdive:config-updated", handler);
    },
    onOpenSettingsTab: (callback: (tab?: string) => void) => {
      const handler = (_event: any, tab?: string) => callback(tab);
      ipcRenderer.on("constdive:open-settings-tab", handler);
      return () => ipcRenderer.removeListener("constdive:open-settings-tab", handler);
    },
    onThemeUpdated: (callback: (theme: "dark" | "light") => void) => {
      const handler = (_event: any, theme: "dark" | "light") => callback(theme);
      ipcRenderer.on("constdive:theme-updated", handler);
      return () => ipcRenderer.removeListener("constdive:theme-updated", handler);
    },
    onLanguageUpdated: (callback: (lang: string) => void) => {
      const handler = (_event: any, lang: string) => callback(lang);
      ipcRenderer.on("constdive:language-updated", handler);
      return () => ipcRenderer.removeListener("constdive:language-updated", handler);
    },
    onSettingsMaximized: (callback: (maximized: boolean) => void) => {
      const handler = (_event: any, maximized: boolean) => callback(maximized);
      ipcRenderer.on("constdive:settings-maximized", handler);
      return () => ipcRenderer.removeListener("constdive:settings-maximized", handler);
    },
    onAgentInstallLog: (callback: (data: { id: CliAgentId; chunk: string }) => void) => {
      const handler = (_event: any, data: { id: CliAgentId; chunk: string }) =>
        callback(data);
      ipcRenderer.on("constdive:agent-install-log", handler);
      return () => ipcRenderer.removeListener("constdive:agent-install-log", handler);
    },
    onHarnessStatusChanged: (callback: (data: { connected: boolean }) => void) => {
      const handler = (_event: any, data: { connected: boolean }) => callback(data);
      ipcRenderer.on("constdive:harness-status-changed", handler);
      return () => ipcRenderer.removeListener("constdive:harness-status-changed", handler);
    },
    onAccountUpdated: (callback: (snap: OptionalAccountSnapshot) => void) => {
      const handler = (_event: any, snap: OptionalAccountSnapshot) => callback(snap);
      ipcRenderer.on("constdive:account-updated", handler);
      return () => ipcRenderer.removeListener("constdive:account-updated", handler);
    },
    onRateLimitsUpdated: (callback: (data: any) => void) => {
      const handler = (_event: any, data: any) => callback(data);
      ipcRenderer.on("oauth:rate-limits-updated", handler);
      return () => ipcRenderer.removeListener("oauth:rate-limits-updated", handler);
    },
  },

  skydive: {
    getConfig: (): Promise<SkydiveConfig> => ipcRenderer.invoke("skydive:get-config"),
    updateConfig: (patch: Partial<SkydiveConfig>): Promise<SkydiveConfig> =>
      ipcRenderer.invoke("skydive:update-config", patch),
    getSecretsStatus: (): Promise<SkydiveSecretsStatus> =>
      ipcRenderer.invoke("skydive:get-secrets-status"),
    setSecret: (slot: SkydiveSecretSlot, value: string): Promise<SkydiveSecretsStatus> =>
      ipcRenderer.invoke("skydive:set-secret", slot, value),

    listModels: (): Promise<SkydiveModelInstallState[]> =>
      ipcRenderer.invoke("skydive:list-models"),
    downloadModel: (id: string): Promise<SkydiveModelInstallState> =>
      ipcRenderer.invoke("skydive:download-model", id),
    cancelDownload: (id: string): Promise<boolean> =>
      ipcRenderer.invoke("skydive:cancel-download", id),
    deleteModel: (id: string): Promise<boolean> =>
      ipcRenderer.invoke("skydive:delete-model", id),
    getVoiceStatus: (): Promise<VoiceRuntimeStatus> =>
      ipcRenderer.invoke("skydive:voice-status"),
    listTtsVoices: (override?: {
      engine?: SkydiveTtsEngine;
      model?: string;
    }): Promise<SkydiveTtsVoiceOption[]> =>
      ipcRenderer.invoke("skydive:list-tts-voices", override),
    testTts: (text: string): Promise<TtsSynthesisResult> =>
      ipcRenderer.invoke("skydive:test-tts", text),

    getState: (): Promise<SkydiveSessionState> => ipcRenderer.invoke("skydive:get-state"),
    startSession: (): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:start-session"),
    stopSession: (reason?: string): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:stop-session", reason),
    toggleSession: (): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:toggle-session"),
    setMode: (mode: SkydiveMode): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:set-mode", mode),
    setListening: (listening: boolean): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:set-listening", listening),
    sendLiveAudio: (pcm16Base64: string, sampleRate?: number): Promise<boolean> =>
      ipcRenderer.invoke("skydive:send-live-audio", pcm16Base64, sampleRate),
    transcribeAudio: (
      samples: Float32Array | number[],
      sampleRate?: number,
    ): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:transcribe-audio", samples, sampleRate),
    runCommand: (text: string): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:run-command", text),
    abortRun: (): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:abort-run"),
    clearResponse: (): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:clear-response"),
    openSettings: (tab?: string): Promise<boolean> =>
      ipcRenderer.invoke("skydive:open-settings", tab),
    resolveApproval: (id: string, allow: boolean): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:resolve-approval", id, allow),
    showNumbers: (visible?: boolean): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:show-numbers", visible),
    clearAnnotations: (): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:clear-annotations"),

    pingEngine: (): Promise<{ ok: boolean; mode: SkydiveMode }> =>
      ipcRenderer.invoke("skydive:ping-engine"),
    listWindows: (): Promise<SkydiveWindowEntry[]> =>
      ipcRenderer.invoke("skydive:list-windows"),
    testCapture: (): Promise<SkydiveCaptureOutput> =>
      ipcRenderer.invoke("skydive:test-capture"),
    testUia: (): Promise<SkydiveUiaElement[]> => ipcRenderer.invoke("skydive:test-uia"),
    pinTargetWindow: (hwnd: number | null): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:pin-target-window", hwnd),
    setContinuousVoice: (enabled: boolean): Promise<SkydiveSessionState> =>
      ipcRenderer.invoke("skydive:set-continuous-voice", enabled),
    speakText: (text: string): Promise<boolean> =>
      ipcRenderer.invoke("skydive:speak-text", text),
    stopSpeaking: (): Promise<boolean> => ipcRenderer.invoke("skydive:stop-speaking"),
    getRecentLogs: (limit?: number): Promise<SkydiveActionLogEntry[]> =>
      ipcRenderer.invoke("skydive:get-recent-logs", limit),
    openLogFile: (): Promise<string> => ipcRenderer.invoke("skydive:open-log-file"),

    onStateUpdated: (callback: (state: SkydiveSessionState) => void) => {
      const handler = (_event: any, state: SkydiveSessionState) => callback(state);
      ipcRenderer.on("skydive:state-updated", handler);
      return () => ipcRenderer.removeListener("skydive:state-updated", handler);
    },
    onConfigUpdated: (callback: (cfg: SkydiveConfig) => void) => {
      const handler = (_event: any, cfg: SkydiveConfig) => callback(cfg);
      ipcRenderer.on("skydive:config-updated", handler);
      return () => ipcRenderer.removeListener("skydive:config-updated", handler);
    },
    onModelProgress: (callback: (state: SkydiveModelInstallState) => void) => {
      const handler = (_event: any, state: SkydiveModelInstallState) => callback(state);
      ipcRenderer.on("skydive:model-progress", handler);
      return () => ipcRenderer.removeListener("skydive:model-progress", handler);
    },
    onPlayAudio: (callback: (ev: SkydivePlayAudioEvent) => void) => {
      const handler = (_event: any, ev: SkydivePlayAudioEvent) => callback(ev);
      ipcRenderer.on("skydive:play-audio", handler);
      return () => ipcRenderer.removeListener("skydive:play-audio", handler);
    },
    onStopAudio: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on("skydive:stop-audio", handler);
      return () => ipcRenderer.removeListener("skydive:stop-audio", handler);
    },
    onStopListening: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on("skydive:stop-listening", handler);
      return () => ipcRenderer.removeListener("skydive:stop-listening", handler);
    },
    onSapiSpeaking: (callback: (speaking: boolean) => void) => {
      const handler = (_event: any, speaking: boolean) => callback(Boolean(speaking));
      ipcRenderer.on("skydive:sapi-speaking", handler);
      return () => ipcRenderer.removeListener("skydive:sapi-speaking", handler);
    },
  },
});
