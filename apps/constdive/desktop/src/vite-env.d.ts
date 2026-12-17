/// <reference types="vite/client" />
import type {
  CliAgentDetails,
  CliAgentId,
  CliAgentInfo,
  ConstDiveConfig,
  ConstDiveControlAction,
  NotchAiUsageResponse,
  NotchApprovalDecision,
  NotchChatBootstrap,
  NotchChatSendPayload,
  NotchSnapshot,
  OptionalAccountSnapshot,
} from "../electron/constdive/types";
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
} from "../electron/skydive/types";
import type {
  TtsSynthesisResult,
  VoiceRuntimeStatus,
} from "../electron/skydive/voice-runtime";

export interface FileMutationRecord {
  id: string;
  stepIndex?: number;
  filePath: string;
  targetFile: string;
  operation: "create" | "modify" | "delete";
  previousContent: string | null;
  newContent: string | null;
  timestamp: number;
  rolledBack?: boolean;
}

export interface TraceStep {
  id: string;
  type: "thought" | "tool" | "commentary";
  isStreaming?: boolean;
  content?: string;
  startTime?: number;
  durationMs?: number;
  toolCallId?: string;
  name?: string;
  args?: any;
  result?: any;
  isError?: boolean;
  mutation?: FileMutationRecord;
}

export interface TodoItem {
  id?: string;
  title?: string;
  task?: string;
  content: string;
  status: "pending" | "in_progress" | "completed";
  phase?: string;
}

export interface QuestionOption {
  label: string;
  value?: string;
  description?: string;
  recommended?: boolean;
}

export interface QuestionItem {
  id?: string;
  category?: string;
  question: string;
  options?: QuestionOption[];
  is_multi_select?: boolean;
}

export interface AgentStreamEvent {
  runId?: string;
  conversationId?: string;
  type:
    | "token"
    | "token_reset"
    | "commentary"
    | "thinking"
    | "tool_call"
    | "tool_result"
    | "approval_request"
    | "approval_resolved"
    | "file_mutation"
    | "usage"
    | "llm_request"
    | "context_update"
    | "status"
    | "done"
    | "error"
    | "todo_update"
    | "ask_question"
    | "task_started"
    | "task_stopped"
    | "subagent_started"
    | "subagent_updated"
    | "subagent_finished"
    | "subagent_killed";
  token?: string;
  content?: string;
  thinking?: string;
  toolCallId?: string;
  toolName?: string;
  args?: any;
  result?: any;
  isError?: boolean;
  approvalId?: string;
  approval?: any;
  id?: string;
  command?: string;
  cwd?: string;
  description?: string;
  reason?: string;
  createdAt?: number;
  timestamp?: number;
  record?: FileMutationRecord;
  fullContent?: string;
  error?: string;
  todos?: TodoItem[];
  questions?: QuestionItem[];
  durationMs?: number;
}

declare global {
  interface Window {
    electron?: {
      platform?: NodeJS.Platform;
      getPathForFile?: (file: File) => string;
      openPath?: (targetPath: string) => Promise<string>;
      openExternal?: (url: string) => Promise<boolean>;
      getConversation?: (id: string) => Promise<any>;
      saveConversation?: (convo: any) => Promise<boolean>;
      getSessionSnapshot?: (
        conversationId: string,
        options?: { hydrate?: boolean },
      ) => Promise<any>;
      steerAgent?: (payload: any) => Promise<{ success: boolean; notRunning?: boolean }>;
      updateMode?: (payload: any) => Promise<boolean>;
      saveAttachment?: (payload: any) => Promise<{
        success: boolean;
        path?: string;
        filename?: string;
      }>;
      extractDocumentText?: (payload: any) => Promise<{
        success: boolean;
        text?: string;
        pages?: number;
      }>;
      extractPdfText?: (payload: any) => Promise<{
        success: boolean;
        text?: string;
        pages?: number;
      }>;
      onAgentEvent?: (callback: (event: AgentStreamEvent) => void) => () => void;
      onSessionStarted?: (callback: (data: any) => void) => () => void;
      onSessionEnded?: (callback: (data: any) => void) => () => void;
      onConversationsChanged?: (callback: (data: any) => void) => () => void;
      constdive: {
        getConfig: () => Promise<ConstDiveConfig>;
        updateConfig: (patch: Partial<ConstDiveConfig>) => Promise<ConstDiveConfig>;
        getSnapshot: () => Promise<NotchSnapshot>;
        setInteractive: (interactive: boolean) => Promise<boolean>;
        openSettings: (tab?: string) => Promise<boolean>;
        mediaCommand: (
          action: "toggle" | "next" | "prev" | "seek_fraction" | "seek_delta",
          value?: number,
        ) => Promise<boolean>;
        controlCommand: (
          action: ConstDiveControlAction,
          value?: number,
          target?: string,
        ) => Promise<boolean>;
        setSystemMonitor: (enabled: boolean) => Promise<boolean>;
        addNote: (text: string) => Promise<any[]>;
        toggleNote: (id: string) => Promise<any[]>;
        deleteNote: (id: string) => Promise<any[]>;
        copyClipboard: (text: string) => Promise<boolean>;
        deleteClipboard: (id: string) => Promise<any[]>;
        clearClipboard: () => Promise<any[]>;
        addShelfPaths: (paths: string[]) => Promise<{ shelfItems: any[]; importedEvents: number }>;
        removeShelfItem: (id: string) => Promise<any[]>;
        clearShelf: () => Promise<any[]>;
        openShelfItem: (filePath: string) => Promise<string>;
        revealShelfItem: (filePath: string) => Promise<boolean>;
        addCalendarEvent: (input: { date: string; time?: string; title: string }) => Promise<any[]>;
        deleteCalendarEvent: (id: string) => Promise<any[]>;
        importIcs: (filePath?: string) => Promise<{ imported: number; events: any[] }>;
        dismissActivity: () => Promise<boolean>;
        respondApproval: (payload: {
          conversationId: string;
          approvalId: string;
          decision: NotchApprovalDecision;
          feedback?: string;
        }) => Promise<boolean>;
        focusConversation: (conversationId: string) => Promise<boolean>;
        openOsSettings: (target: "wifi" | "bluetooth") => Promise<boolean>;
        refreshSensors: () => Promise<boolean>;
        getAiUsage: (forceRefresh?: boolean) => Promise<NotchAiUsageResponse>;
        getChatBootstrap: (agentId?: CliAgentId) => Promise<NotchChatBootstrap>;
        chatSend: (payload: NotchChatSendPayload) => Promise<{
          success: boolean;
          conversationId?: string;
          runId?: string;
          error?: string;
        }>;
        chatAbort: (conversationId: string) => Promise<boolean>;
        chatAnswerQuestion: (toolCallId: string, answer: unknown) => Promise<boolean>;
        chatBrowseProject: () => Promise<string | null>;

        windowMinimize: () => Promise<boolean>;
        windowMaximize: () => Promise<boolean>;
        windowIsMaximized: () => Promise<boolean>;
        windowClose: () => Promise<boolean>;
        listCliAgents: (forceRefresh?: boolean) => Promise<CliAgentInfo[]>;
        getCliAgentDetails: (
          id: CliAgentId,
          forceRefresh?: boolean,
        ) => Promise<CliAgentDetails>;
        installCliAgent: (id: CliAgentId) => Promise<{ success: boolean; error?: string }>;
        loginCliAgent: (id: CliAgentId) => Promise<{ success: boolean; error?: string }>;
        getHarnessStatus: () => Promise<{ connected: boolean }>;
        openHarnessSettings: (tab?: string) => Promise<boolean>;
        getAccount: () => Promise<OptionalAccountSnapshot>;
        signInAccount: () => Promise<boolean>;
        signOutAccount: () => Promise<OptionalAccountSnapshot>;

        onAiUsageUpdated: (callback: () => void) => () => void;
        onSnapshot: (callback: (snapshot: NotchSnapshot) => void) => () => void;
        onConfigUpdated: (callback: (config: ConstDiveConfig) => void) => () => void;
        onOpenSettingsTab: (callback: (tab?: string) => void) => () => void;
        onThemeUpdated: (callback: (theme: "dark" | "light") => void) => () => void;
        onLanguageUpdated: (callback: (lang: string) => void) => () => void;
        onSettingsMaximized: (callback: (maximized: boolean) => void) => () => void;
        onAgentInstallLog: (
          callback: (data: { id: CliAgentId; chunk: string }) => void,
        ) => () => void;
        onHarnessStatusChanged: (
          callback: (data: { connected: boolean }) => void,
        ) => () => void;
        onAccountUpdated: (callback: (snap: OptionalAccountSnapshot) => void) => () => void;
        onRateLimitsUpdated: (callback: (data: any) => void) => () => void;
      };
      skydive: {
        getConfig: () => Promise<SkydiveConfig>;
        updateConfig: (patch: Partial<SkydiveConfig>) => Promise<SkydiveConfig>;
        getSecretsStatus: () => Promise<SkydiveSecretsStatus>;
        setSecret: (slot: SkydiveSecretSlot, value: string) => Promise<SkydiveSecretsStatus>;
        listModels: () => Promise<SkydiveModelInstallState[]>;
        downloadModel: (id: string) => Promise<SkydiveModelInstallState>;
        cancelDownload: (id: string) => Promise<boolean>;
        deleteModel: (id: string) => Promise<boolean>;
        getVoiceStatus: () => Promise<VoiceRuntimeStatus>;
        listTtsVoices: (override?: {
          engine?: SkydiveTtsEngine;
          model?: string;
        }) => Promise<SkydiveTtsVoiceOption[]>;
        testTts: (text: string) => Promise<TtsSynthesisResult>;
        getState: () => Promise<SkydiveSessionState>;
        startSession: () => Promise<SkydiveSessionState>;
        stopSession: (reason?: string) => Promise<SkydiveSessionState>;
        toggleSession: () => Promise<SkydiveSessionState>;
        setMode: (mode: SkydiveMode) => Promise<SkydiveSessionState>;
        setListening: (listening: boolean) => Promise<SkydiveSessionState>;
        sendLiveAudio: (pcm16Base64: string, sampleRate?: number) => Promise<boolean>;
        transcribeAudio: (
          samples: Float32Array | number[],
          sampleRate?: number,
        ) => Promise<SkydiveSessionState>;
        runCommand: (text: string) => Promise<SkydiveSessionState>;
        abortRun: () => Promise<SkydiveSessionState>;
        clearResponse: () => Promise<SkydiveSessionState>;
        openSettings: (tab?: string) => Promise<boolean>;
        resolveApproval: (id: string, allow: boolean) => Promise<SkydiveSessionState>;
        showNumbers: (visible?: boolean) => Promise<SkydiveSessionState>;
        clearAnnotations: () => Promise<SkydiveSessionState>;
        pingEngine: () => Promise<{ ok: boolean; mode: SkydiveMode }>;
        listWindows: () => Promise<SkydiveWindowEntry[]>;
        testCapture: () => Promise<SkydiveCaptureOutput>;
        testUia: () => Promise<SkydiveUiaElement[]>;
        pinTargetWindow: (hwnd: number | null) => Promise<SkydiveSessionState>;
        setContinuousVoice: (enabled: boolean) => Promise<SkydiveSessionState>;
        speakText: (text: string) => Promise<boolean>;
        stopSpeaking: () => Promise<boolean>;
        getRecentLogs: (limit?: number) => Promise<SkydiveActionLogEntry[]>;
        openLogFile: () => Promise<string>;
        onStateUpdated: (callback: (state: SkydiveSessionState) => void) => () => void;
        onConfigUpdated: (callback: (cfg: SkydiveConfig) => void) => () => void;
        onModelProgress: (callback: (state: SkydiveModelInstallState) => void) => () => void;
        onPlayAudio: (callback: (ev: SkydivePlayAudioEvent) => void) => () => void;
        onStopAudio: (callback: () => void) => () => void;
        onStopListening: (callback: () => void) => () => void;
        onSapiSpeaking: (callback: (speaking: boolean) => void) => () => void;
      };
    };
  }
}

export {};
