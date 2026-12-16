/// <reference types="vite/client" />
import type { RemoteDaemonStatus } from "./lib/remote-control";

declare module "*.jpg" {
  const src: string;
  export default src;
}

declare module "*.png" {
  const src: string;
  export default src;
}

declare module "*.mp3" {
  const src: string;
  export default src;
}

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

export type ApprovalDecision =
  | "allow_once"
  | "full_access"
  | "allow_conversation"
  | "allow_project"
  | "allow_always"
  | "deny"
  | "skip";

export interface ApprovalRequestData {
  runId?: string;
  id: string;
  approvalId?: string;
  conversationId?: string;
  toolCallId: string;
  toolName: string;
  args: any;
  command?: string;
  cwd?: string;
  description?: string;
  reason?: string;
  createdAt?: number;
  timestamp?: number;
  approval?: any;
  targetFile?: string;
  filePath?: string;
  dirPath?: string;
  diffStats?: {
    added: number;
    removed: number;
  };
  isMutation?: boolean;
}

export interface TodoItem {
  id?: string;
  title?: string;
  task?: string;
  content: string;
  status: "pending" | "in_progress" | "completed";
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

export interface BackgroundTaskItem {
  id: string;
  name?: string;
  conversationId?: string;
  command: string;
  pid?: number;
  startTime: number;
  status: "running" | "completed" | "failed" | "killed";
  output?: string[];
  port?: number;
}

export interface SubAgentItem {
  id: string;
  name?: string;
  parentId?: string;
  conversationId?: string;
  description: string;
  prompt: string;
  role?: string;
  model?: string;
  thinkingLevel?: string;
  status: "running" | "completed" | "failed" | "killed";
  startTime: number;
  endTime?: number;
  logs: string[];
  traceSteps?: TraceStep[];
  result?: string;
  error?: string;
  artifactPath?: string;
  turnCount?: number;
  tokenUsage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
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
  decision?: "allow_once" | "allow_always" | "deny" | "skip";
  command?: string;
  cwd?: string;
  description?: string;
  reason?: string;
  createdAt?: number;
  timestamp?: number;
  record?: FileMutationRecord;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number; prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  promptTokens?: number;
  requestId?: string;
  model?: string;
  phase?: "started" | "finished";
  startedAt?: number;
  durationMs?: number;
  ttftMs?: number;
  waitingMs?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  usedTokens?: number;
  systemPromptTokens?: number;
  toolsTokens?: number;
  messagesTokens?: number;
  updatedAt?: number;
  completionTokens?: number;
  totalTokens?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  status?: string;
  fullContent?: string;
  messages?: any[];
  error?: string;
  todos?: TodoItem[];
  questions?: QuestionItem[];
  task?: BackgroundTaskItem;
  taskId?: string;
  agent?: SubAgentItem;
  agentId?: string;
  code?: number | null;
}

export interface ModelOption {
  id: string;
  displayName: string;
  provider?: string;
  providerName?: string;
  supportsThinking?: boolean;
  supportsTools?: boolean;
  thinkingLevels?: string[];
  defaultThinkingLevel?: string;
}

export interface ProviderConfig {
  name: string;
  baseUrl: string;
  apiKey: string;
}

export interface UserConfig {
  activeModel: string;
  activeProvider: string;
  providers: Record<string, ProviderConfig>;
  customModels?: Array<{
    id: string;
    displayName: string;
    provider: string;
    baseUrl?: string;
    supportsThinking?: boolean;
    supportsTools?: boolean;
    inputTypes?: string[];
    contextWindow?: number;
  }>;
  workspaceMemoryEnabled?: boolean;
  enableComputerUse?: boolean;
  enableBrowserUse?: boolean;
  defaultProjectLocation?: string;
  language?: string;
  defaultPermission?: "ask_before_changes" | "full_access" | "request_review";
  queueMode?: "queue" | "steer";
  taskNotifications?: boolean;
  autoCheckUpdates?: boolean;
  launchOnStartup?: boolean;
  soundAlerts?: boolean;
  personalizationWorkRole?: string;
  personalizationCustomInstructions?: string;
}

export interface MemoryFileInfo {
  name: string;
  path: string;
  scope: "project" | "global";
  updatedAt: number;
  formattedDate: string;
  size: number;
  preview: string;
}

declare global {
  interface Window {
    electron?: {
      reportRendererHealth?: (sample: import("./lib/renderer-health").RendererHealthSample) => Promise<void>;
      platform: string;
      versions: {
        node: string;
        chrome: string;
        electron: string;
      };
      setZoomFactor?: (factor: number) => void;
      getZoomFactor?: () => number;
      setThemeMode?: (mode: "system" | "light" | "dark") => Promise<any>;
      onSystemThemeChange?: (callback: (mode: "dark" | "light") => void) => () => void;
      openExternal: (url: string) => Promise<boolean>;
      updates?: {
        getState(): Promise<import("../../shared/updates/releases").UpdateState>;
        check(): Promise<import("../../shared/updates/releases").UpdateState>;
        download(): Promise<import("../../shared/updates/releases").UpdateState>;
        install(): Promise<import("../../shared/updates/releases").UpdateState>;
        setPreferences(value: import("../../shared/updates/releases").UpdatePreferences): Promise<import("../../shared/updates/releases").UpdateState>;
        onState(listener: (state: import("../../shared/updates/releases").UpdateState) => void): () => void;
      };
      openDirectoryDialog: () => Promise<string | null>;
      showNotification?: (payload: { title: string; body: string; silent?: boolean }) => Promise<boolean>;
      openConstFolder?: () => Promise<boolean>;
      minimize?: () => void;
      maximize?: () => void;
      close?: () => void;
      isMaximized?: () => Promise<boolean>;
      onMaximizedChange?: (callback: (isMaximized: boolean) => void) => () => void;
      onAuthCallback: (
        callback: (data: { url: string; token?: string; cancelled?: boolean; error?: string }) => void
      ) => () => void;
      startAuth?: (options?: { accountsUrl?: string; action?: string }) => Promise<{
        success: boolean;
        port?: number;
        state?: string;
        callbackUrl?: string;
        authUrl?: string;
        error?: string;
      }>;
      cancelAuth?: () => Promise<{ success: boolean }>;
      compactConversation?: (payload: {
        conversationId: string;
        messages: any[];
        model?: string;
        providerId?: string;
        authToken?: string;
        focus?: string;
        previousSummary?: string;
        keepRecentTokens?: number;
      }) => Promise<{
        success: boolean;
        summary?: string;
        beforeTokens?: number;
        afterTokens?: number;
        keptCount?: number;
        readFiles?: string[];
        modifiedFiles?: string[];
        error?: string;
      }>;
      oauth?: {
        listProviders: () => Promise<any[]>;
        startLogin: (provider: string) => Promise<{ success: boolean; status?: any; error?: string }>;
        cancelLogin: (provider: string) => Promise<{ success: boolean }>;
        submitCode: (provider: string, codeOrUrl: string) => Promise<{ success: boolean }>;
        disconnect: (provider: string) => Promise<{ success: boolean }>;
        fetchModels?: (provider?: string) => Promise<{ success: boolean; models?: any[]; error?: string }>;
        getRateLimits?: (provider?: string, forceRefresh?: boolean) => Promise<{ success: boolean; quota?: any; quotas?: Record<string, any>; error?: string }>;
        onLoginProgress: (callback: (progress: any) => void) => () => void;
        onRateLimitsUpdated?: (callback: (snapshot: any) => void) => () => void;
      };
      stt?: {
        transcribe: (payload: {
          audioBase64?: string;
          filePath?: string;
          mimeType?: string;
          filename?: string;
          language?: string;
          prompt?: string;
          providerId?: string;
          model?: string;
          authToken?: string;
        }) => Promise<{ success: boolean; text?: string; model?: string; providerId?: string; error?: string }>;
      };
      models?: {
        testConnection: (payload: {
          baseUrl: string;
          apiKey?: string;
          protocol?: string;
          providerId?: string;
          category?: string;
        }) => Promise<{ success: boolean; latencyMs?: number; error?: string }>;
        fetchRemote: (payload: {
          baseUrl: string;
          apiKey?: string;
          protocol?: string;
          providerId?: string;
          category?: string;
        }) => Promise<{ success: boolean; models?: Array<{ id: string; name: string }>; error?: string }>;
      };
      network?: {
        checkOnline: (payload?: { probe?: boolean }) => Promise<{ online: boolean }>;
      };
      sendMessage: (payload: {
        messages: any[];
        model?: string;
        providerId?: string;
        thinkingLevel?: string;
        workspacePath?: string;
        mode?: "request_review" | "ask_before_changes" | "full_access";
        runIntent?: "default" | "plan" | "goal";
        goalObjective?: string;
        goalTokenBudget?: number;
        initialGoal?: any;
        approvedPlanPath?: string;
        conversationId?: string;
        authToken?: string;
        maxOutputTokens?: number;
        contextWindow?: number;
        sessionKind?: "main" | "companion";
        parentConversationId?: string;
      }) => Promise<{
        success: boolean;
        aborted?: boolean;
        alreadyRunning?: boolean;
        errorReported?: boolean;
        outcome?: "completed" | "failed" | "cancelled";
        errorCategory?: string;
        messages?: any[];
        workspacePath?: string;
        isOutsideProject?: boolean;
        error?: string;
      }>;
      getPathForFile?: (file: File) => string;
      extractPdfText?: (payload: { filePath?: string; bufferBase64?: string }) => Promise<{
        success: boolean;
        text?: string;
        pages?: number;
        error?: string;
      }>;
      extractDocumentText?: (payload: { filePath?: string; bufferBase64?: string; filename?: string }) => Promise<{
        success: boolean;
        text?: string;
        pages?: number;
        type?: string;
        error?: string;
      }>;
      saveAttachment?: (payload: {
        conversationId?: string;
        name: string;
        base64?: string;
        sourcePath?: string;
      }) => Promise<{ success: boolean; path?: string; filename?: string; error?: string }>;
      readAsDataUrl?: (filePath: string) => Promise<{ success: boolean; dataUrl?: string; error?: string }>;
      steerAgent?: (payload: {
        conversationId: string;
        prompt: string;
        attachments?: any[];
        expectedRunId?: string;
        instructionId?: string;
        sourceSideChatId?: string;
      }) => Promise<{ success: boolean; notRunning?: boolean; stale?: boolean; status?: "queued" | "consumed" | "plan_updated" }>;
      getSessionSnapshot?: (conversationId: string, options?: { hydrate?: boolean }) => Promise<{
        conversationId: string; runId: string; startedAt: number; revision: number; updatedAt: number;
        status: string; objective: string; activeTool?: string; lastResult?: string; recentOutput: string; todos?: unknown;
        __remoteLive?: { messages: any[] };
      } | null>;
      getSideReceipts?: (sideChatId: string) => Promise<Record<string, "queued" | "consumed" | "plan_updated" | "expired">>;
      registerSideChat?: (payload: { sideChatId: string; parentConversationId: string }) => Promise<{ success: boolean }>;
      abortAgent: (conversationId: string) => Promise<boolean>;
      updateMode?: (payload: {
        mode: "request_review" | "ask_before_changes" | "full_access";
        conversationId: string;
      }) => Promise<{ success: boolean; updated?: boolean; pending?: boolean }>;
      respondApproval?: (payload: {
        conversationId: string;
        approvalId: string;
        decision: ApprovalDecision;
        feedback?: string;
      }) => Promise<{ success: boolean; error?: string }>;
      getRunningSessions?: () => Promise<string[]>;
      onSessionStarted?: (callback: (data: { conversationId: string; runId?: string; startedAt?: number }) => void) => () => void;
      onSessionEnded?: (callback: (data: import("./lib/agent-outcomes").AgentSessionEnded) => void) => () => void;
      rollbackFile: (record: FileMutationRecord, conversationId: string) => Promise<{
        success: boolean;
        message?: string;
        targetFile?: string;
      }>;
      getModels: () => Promise<ModelOption[]>;
      getConfig: () => Promise<UserConfig>;
      saveConfig: (config: Partial<UserConfig>) => Promise<UserConfig>;
      syncHubAccount?: (payload: {
        loggedIn: boolean;
        name?: string;
        email?: string;
        availableUsd?: number;
      }) => Promise<boolean>;
      onConfigExternalUpdated?: (callback: (config: Partial<UserConfig> & { hubModelUpdatedAt?: number }) => void) => () => void;
      generateTitle: (prompt: string, authToken?: string, model?: string) => Promise<string | null>;
      onAgentEvent: (callback: (event: AgentStreamEvent) => void) => () => void;
      listConversations?: (includeArchived?: boolean) => Promise<any[]>;
      searchConversations?: (query: string) => Promise<any[]>;
      listArchivedConversations?: () => Promise<any[]>;
      getConversation?: (id: string) => Promise<any | null>;
      getUsageLogs?: () => Promise<import("./lib/usage-logs").LocalRequestLog[]>;
      saveConversation?: (convo: any) => Promise<boolean>;
      updateConversationUi?: (id: string, patch: import("./lib/conversation-store").ConversationUiPatch) => Promise<boolean>;
      deleteConversation?: (id: string) => Promise<boolean>;
      renameConversation?: (id: string, title: string) => Promise<boolean>;
      archiveConversation?: (id: string) => Promise<boolean>;
      unarchiveConversation?: (id: string) => Promise<boolean>;
      pinConversation?: (id: string, isPinned: boolean) => Promise<boolean>;
      pinProject?: (projectName: string, isPinned: boolean) => Promise<boolean>;
      getProjectPins?: () => Promise<string[]>;
      getConversationPaths?: (
        conversationId?: string,
        workspacePath?: string
      ) => Promise<{
        workspacePath: string;
        taskPath: string;
        logPath: string;
        configPath: string;
      }>;
      getTranscript?: (conversationId: string) => Promise<string>;
      importLegacyConversations?: (convos: any[]) => Promise<boolean>;
      listFiles?: (
        workspacePath?: string
      ) => Promise<
        Array<{
          id: string;
          name: string;
          path: string;
          parentDir?: string;
          fullPath: string;
          type: "code" | "image" | "doc" | "generic";
          kind?: "file" | "directory";
        }>
      >;
      readDirectory?: (
        dirPath?: string,
        workspacePath?: string
      ) => Promise<
        Array<{
          name: string;
          path: string;
          fullPath: string;
          isDirectory: boolean;
        }>
      >;
      readFile?: (
        filePath: string,
        workspacePath?: string
      ) => Promise<{ content?: string; truncated?: boolean; error?: string; isDirectory?: boolean }>;
      openPath?: (targetPath: string) => Promise<boolean>;
      showInFolder?: (targetPath: string) => Promise<boolean>;
      resolveWorkspacePath?: (options?: { project?: string; conversationId?: string; purpose?: "terminal"; cwd?: string }) => Promise<string>;
      onConversationsChanged?: (callback: (data: { conversationId?: string; remoteMessages?: any[]; remoteConversation?: import("./lib/conversation-store").ConversationItem; uiOnly?: boolean }) => void) => () => void;
      scheduledTasks?: {
        list: () => Promise<ScheduledTaskItem[]>;
        create: (data: Partial<ScheduledTaskItem>) => Promise<ScheduledTaskItem>;
        update: (data: Partial<ScheduledTaskItem> & { id: string }) => Promise<ScheduledTaskItem | null>;
        delete: (id: string) => Promise<boolean>;
        run: (id: string) => Promise<{ success: boolean; sessionId?: string; error?: string }>;
        history: (taskId?: string) => Promise<ScheduledTaskRunHistory[]>;
        deleteRun: (id: string) => Promise<boolean>;
        onChanged: (callback: () => void) => () => void;
      };
      memory?: {
        list: (options?: { scope?: "project" | "global" | "all"; workspacePath?: string }) => Promise<MemoryFileInfo[]>;
        read: (filePath: string) => Promise<string>;
        save: (filePath: string, content: string) => Promise<boolean>;
        delete: (filePath: string) => Promise<boolean>;
        openInFolder: (filePath: string) => Promise<boolean>;
        getConfig: () => Promise<{ workspaceMemoryEnabled: boolean }>;
        saveConfig: (config: { workspaceMemoryEnabled?: boolean }) => Promise<{ workspaceMemoryEnabled: boolean }>;
      };
      terminal?: {
        create: (options: {
          id: string;
          cwd?: string;
          project?: string;
          conversationId?: string;
          shell?: string;
          cols?: number;
          rows?: number;
        }) => Promise<{ success: boolean; id?: string; cwd?: string; error?: string; replay?: string; sequence?: number }>;
        write: (options: { id: string; data: string; conversationId: string }) => Promise<boolean>;
        resize: (options: { id: string; cols: number; rows: number; conversationId: string }) => Promise<boolean>;
        destroy: (id: string, conversationId: string) => Promise<boolean>;
        onData: (callback: (data: { id: string; data: string; conversationId?: string; sequence?: number }) => void) => () => void;
        onExit: (callback: (data: { id: string; code: number | null; conversationId?: string }) => void) => () => void;
      };
      answerQuestion?: (toolCallId: string, answer: any) => Promise<boolean>;
      listBackgroundTasks?: (conversationId: string) => Promise<BackgroundTaskItem[]>;
      killBackgroundTask?: (taskId: string, conversationId: string) => Promise<boolean>;
      getBackgroundTaskLogs?: (taskId: string, conversationId: string) => Promise<string[]>;
      getBackgroundTaskLogSnapshot?: (taskId: string, conversationId: string) => Promise<{
        logs: string[]; status?: BackgroundTaskItem["status"]; outputRevision: number;
      }>;
      killSubAgent?: (agentId: string, conversationId: string) => Promise<boolean>;
      onBackgroundTaskEvent?: (
        callback: (event: {
          type: "output" | "status";
          taskId: string;
          conversationId?: string;
          data?: string;
          outputRevision?: number;
          status?: BackgroundTaskItem["status"];
          code?: number | null;
        }) => void
      ) => () => void;
      browser?: {
        remoteInput?: (input: any) => Promise<any>;
        openSession?: (payload: {
          tabId: string;
          url?: string;
          conversationId?: string;
          viewport?: { width: number; height: number; mobile?: boolean };
          navigateIfDifferent?: boolean;
        }) => Promise<{
          tabId: string;
          label: string;
          url: string;
          title: string;
          streamUrl: string | null;
          streamPort: number | null;
          canGoBack: boolean;
          canGoForward: boolean;
          viewport: { width: number; height: number };
          control?: {
            conversationId?: string;
            tabId?: string;
            status?: "idle" | "running" | "paused";
            holder: "bot" | "human";
            since: string;
            requested: boolean;
            reason?: string;
          };
        }>;
        closeSession?: (tabId: string) => Promise<boolean>;
        getStreamInfo?: () => Promise<{ streamUrl: string | null; streamPort: number | null }>;
        goBack?: (tabId?: string) => Promise<{ url: string; title: string; canGoBack: boolean; canGoForward: boolean }>;
        goForward?: (tabId?: string) => Promise<{ url: string; title: string; canGoBack: boolean; canGoForward: boolean }>;
        reload?: (tabId?: string, ignoreCache?: boolean) => Promise<{ url: string; title: string; canGoBack: boolean; canGoForward: boolean }>;
        setViewport?: (payload: { tabId?: string; width: number; height: number; mobile?: boolean }) => Promise<{ width: number; height: number }>;
        setZoom?: (payload: { tabId?: string; factor: number }) => Promise<{ zoomFactor: number }>;
        inspectPoint?: (payload: { tabId?: string; x: number; y: number }) => Promise<any>;
        captureToChat?: (tabId?: string) => Promise<{
          dataUrl: string;
          base64: string;
          mimeType: string;
          filename: string;
          url: string;
          title: string;
          copiedToClipboard: boolean;
        }>;
        resetSession?: () => Promise<{ ok: boolean }>;
        registerTab: (tabId: string, guestContentsId: number, conversationId?: string) => Promise<boolean>;
        unregisterTab: (tabId: string, guestContentsId?: number) => Promise<boolean>;
        setActiveTab: (tabId: string, conversationId?: string) => Promise<boolean>;
        listTabs?: (conversationId?: string) => Promise<any[]>;
        getControl: (tabId?: string, conversationId?: string) => Promise<{
          conversationId?: string;
          tabId?: string;
          status?: "idle" | "running" | "paused";
          holder: "bot" | "human";
          since: string;
          requested: boolean;
          requestedAt?: string;
          reason?: string;
          secretWanted?: string;
          secretRef?: string;
          secretSnapshotId?: number;
        }>;
        takeControl: (tabId?: string) => Promise<any>;
        releaseControl: (tabId?: string) => Promise<any>;
        supplySecret: (text: string, tabId?: string) => Promise<{ success: boolean; characters: number }>;
        navigate: (url: string, options?: { tabId?: string; newTab?: boolean; conversationId?: string }) => Promise<any>;
        snapshot: (args?: any) => Promise<any>;
        click: (args: any) => Promise<any>;
        type: (args: any) => Promise<any>;
        key: (args: any) => Promise<any>;
        scroll: (args: any) => Promise<any>;
        screenshot: (args?: any) => Promise<any>;
        console?: (args?: any) => Promise<any>;
        evaluate?: (args: any) => Promise<any>;
        waitFor?: (args: any) => Promise<any>;
        verifyText?: (args: any) => Promise<any>;
        find?: (args: any) => Promise<any>;
        hover?: (args: any) => Promise<any>;
        paste?: (args: any) => Promise<any>;
        getAllowedDomains?: () => Promise<string[]>;
        setAllowedDomains?: (domains: string[]) => Promise<string[]>;
        onControlChanged: (callback: (state: any) => void) => () => void;
        onAiAction: (callback: (action: any) => void) => () => void;
        onOpenTabRequest?: (
          callback: (data: { url: string; tabId?: string; newTab?: boolean; conversationId?: string }) => void
        ) => () => void;
        openTab?: (
          url: string,
          options?: { tabId?: string; newTab?: boolean; conversationId?: string }
        ) => Promise<boolean>;
      };
      computer?: {
        getCapabilities: () => Promise<{
          platform: string;
          supported: boolean;
          engine?: string;
          tools?: string[];
          capabilities?: string[];
        }>;
        listApps: () => Promise<Array<{
          name: string;
          pid?: number;
          bundleId?: string;
          title?: string;
        }>>;
      };
      mcp?: import("./lib/mcp/types").McpBridge;
      marketplace?: {
        listPlugins: (workspacePath?: string) => Promise<import("./lib/plugins/types").PluginInventory>;
        installPlugin: (payload: { name: string; scope?: "user" | "workspace"; workspacePath?: string }) => Promise<void>;
        uninstallPlugin: (payload: { id: string; workspacePath?: string }) => Promise<void>;
        setEnabled: (payload: { id: string; enabled: boolean; workspacePath?: string }) => Promise<void>;
        onChanged: (callback: () => void) => () => void;
        listInstalled: (workspacePath?: string) => Promise<Array<{
          id: string;
          isEnabled: boolean;
          workspacePath?: string;
          pluginId?: string;
          pluginName?: string;
          sourceId?: string;
          source?: string;
          sourceSkillId?: string;
          slug: string;
          name: string;
          description: string;
          content: string;
          path: string;
          scope: "user" | "workspace";
          author?: string;
          version?: string;
          files?: Record<string, string>;
        }>>;
        installSkill: (payload: { slug: string; source?: string; skillId?: string; scope?: "user" | "workspace"; workspacePath?: string; requestId?: string }) => Promise<{
          id: string;
          isEnabled: boolean;
          workspacePath?: string;
          pluginId?: string;
          pluginName?: string;
          sourceId?: string;
          source?: string;
          sourceSkillId?: string;
          slug: string;
          name: string;
          description: string;
          content: string;
          path: string;
          scope: "user" | "workspace";
          author?: string;
          version?: string;
          files?: Record<string, string>;
        } | null>;
        searchSkills: (query: string) => Promise<import("./lib/skills/skills-sh-service").SkillsShItem[]>;
        previewRemoteSkill: (source: string, skillId: string) => Promise<{ content: string; files: Record<string, string>; name?: string; description?: string; author?: string; version?: string }>;
        cancelSkillInstall: (requestId: string) => Promise<void>;
        onInstallProgress: (callback: (progress: import("./lib/skills/types").SkillInstallProgress) => void) => () => void;
        uninstallSkill: (payload: { id: string; workspacePath?: string }) => Promise<boolean>;
        openSkillsFolder: (payload?: { workspacePath?: string; scope?: "user" | "workspace" }) => Promise<string>;
        getSkillContent: (slug: string, workspacePath?: string) => Promise<{
          slug: string;
          name: string;
          description: string;
          content: string;
          author?: string;
          version?: string;
          files: Record<string, string>;
          isInstalled: boolean;
          scope?: "user" | "workspace";
        } | null>;
      };
      remote?: {
        startSession: (authToken: string) => Promise<RemoteDaemonStatus>;
        stopSession: () => Promise<RemoteDaemonStatus>;
        refreshSession: () => Promise<RemoteDaemonStatus>;
        getStatus: () => Promise<RemoteDaemonStatus>;
        onStatusChange: (callback: (status: RemoteDaemonStatus) => void) => () => void;
      };
      constdive?: {
        getConfig: () => Promise<import("../electron/constdive/types").ConstDiveConfig>;
        updateConfig: (
          patch: Partial<import("../electron/constdive/types").ConstDiveConfig>,
        ) => Promise<import("../electron/constdive/types").ConstDiveConfig>;
        getSnapshot: () => Promise<import("../electron/constdive/types").NotchSnapshot>;
        setInteractive: (interactive: boolean) => Promise<boolean>;
        openSettings: (tab?: string) => Promise<boolean>;
        mediaCommand: (
          action: "toggle" | "next" | "prev" | "seek_fraction" | "seek_delta",
          value?: number,
        ) => Promise<boolean>;
        controlCommand: (
          action: import("../electron/constdive/types").ConstDiveControlAction,
          value?: number,
          target?: string,
        ) => Promise<boolean>;
        setSystemMonitor: (enabled: boolean) => Promise<boolean>;
        addNote: (text: string) => Promise<import("../electron/constdive/types").NotchNote[]>;
        toggleNote: (id: string) => Promise<import("../electron/constdive/types").NotchNote[]>;
        deleteNote: (id: string) => Promise<import("../electron/constdive/types").NotchNote[]>;
        copyClipboard: (text: string) => Promise<boolean>;
        deleteClipboard: (id: string) => Promise<import("../electron/constdive/types").ClipboardEntry[]>;
        clearClipboard: () => Promise<import("../electron/constdive/types").ClipboardEntry[]>;
        addShelfPaths: (paths: string[]) => Promise<{
          shelfItems: import("../electron/constdive/types").ShelfItem[];
          importedEvents: number;
        }>;
        removeShelfItem: (id: string) => Promise<import("../electron/constdive/types").ShelfItem[]>;
        clearShelf: () => Promise<import("../electron/constdive/types").ShelfItem[]>;
        openShelfItem: (filePath: string) => Promise<string>;
        revealShelfItem: (filePath: string) => Promise<boolean>;
        addCalendarEvent: (input: {
          date: string;
          time?: string;
          title: string;
        }) => Promise<import("../electron/constdive/types").CalendarEvent[]>;
        deleteCalendarEvent: (id: string) => Promise<import("../electron/constdive/types").CalendarEvent[]>;
        importIcs: (filePath?: string) => Promise<{
          imported: number;
          events: import("../electron/constdive/types").CalendarEvent[];
        }>;
        dismissActivity: () => Promise<boolean>;
        respondApproval: (payload: {
          conversationId: string;
          approvalId: string;
          decision: "allow_once" | "full_access" | "deny";
          feedback?: string;
        }) => Promise<boolean>;
        focusConversation: (conversationId: string) => Promise<boolean>;
        openOsSettings: (target: "wifi" | "bluetooth") => Promise<boolean>;
        refreshSensors: () => Promise<boolean>;
        getAiUsage?: (
          forceRefresh?: boolean,
        ) => Promise<import("../electron/constdive/types").NotchAiUsageResponse>;
        getChatBootstrap?: () => Promise<
          import("../electron/constdive/types").NotchChatBootstrap
        >;
        chatSend?: (
          payload: import("../electron/constdive/types").NotchChatSendPayload,
        ) => Promise<{
          success: boolean;
          conversationId?: string;
          runId?: string;
          error?: string;
        }>;
        chatAbort?: (conversationId: string) => Promise<boolean>;
        chatAnswerQuestion?: (
          toolCallId: string,
          answer: unknown,
        ) => Promise<boolean>;
        chatBrowseProject?: () => Promise<string | null>;
        onAiUsageUpdated?: (callback: () => void) => () => void;
        onSnapshot: (
          callback: (snapshot: import("../electron/constdive/types").NotchSnapshot) => void,
        ) => () => void;
        onConfigUpdated: (
          callback: (config: import("../electron/constdive/types").ConstDiveConfig) => void,
        ) => () => void;
        onOpenSettingsTab: (callback: (tab: string) => void) => () => void;
        onFocusConversation: (callback: (conversationId: string) => void) => () => void;
        onThemeUpdated: (callback: (theme: "dark" | "light") => void) => () => void;
        onLanguageUpdated: (callback: (lang: string) => void) => () => void;
      };
    };
  }
}

export interface ScheduledTaskSchedule {
  type?: "hourly" | "daily" | "weekdays" | "weekly" | "monthly" | "custom";
  kind?: "hourly" | "daily" | "weekdays" | "weekly" | "monthly" | "custom";
  time?: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  customInterval?: number;
  customUnit?: "minutes" | "hours" | "days" | "weeks" | "months";
  endsType?: "never" | "date";
  endDate?: string;
}

export interface ScheduledTaskItem {
  id: string;
  name: string;
  prompt: string;
  title?: string;
  instructions?: string;
  workspacePath: string;
  schedule: ScheduledTaskSchedule;
  model?: string;
  conversationId?: string;
  permissionPreset?: "ask_before_changes" | "full_access" | "read-only" | "workspace-write" | "danger-full-access" | "prompt" | "auto" | string;
  enabled: boolean;
  createdAt: number | string;
  updatedAt: number | string;
  lastRunAt?: number | string;
  nextRunAt?: number | string;
  runCount: number;
}
export type { RemoteConnectedDevice, RemoteDaemonStatus } from "./lib/remote-control";

export interface ScheduledTaskRunHistory {
  id: string;
  taskId: string;
  taskName: string;
  sessionId?: string;
  conversationId?: string;
  status: "completed" | "failed" | "in-progress" | "skipped";
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  error?: string;
  source?: "scheduled" | "manual";
}

declare global {
  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement>,
        HTMLElement
      > & {
        src?: string;
        partition?: string;
        allowpopups?: string | boolean;
        webpreferences?: string;
        useragent?: string;
        autosize?: string | boolean;
        nodeintegration?: string | boolean;
        disablewebsecurity?: string | boolean;
        [key: string]: any;
      };
    }
  }
}

