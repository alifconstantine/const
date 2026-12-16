export interface DesktopTransport {
  invoke(channel: string, ...args: any[]): Promise<any>;
  send(channel: string, ...args: any[]): void;
  on(channel: string, listener: (...args: any[]) => void): unknown;
  removeListener(channel: string, listener: (...args: any[]) => void): unknown;
}
export function createDesktopBridge(
  ipcRenderer: DesktopTransport,
  webFrame: { setZoomFactor(factor: number): void; getZoomFactor(): number },
  webUtils: { getPathForFile(file: File): string },
  platform = "web",
  versions: { node: string; chrome: string; electron: string } = {
    node: "",
    chrome: "",
    electron: "",
  },
) {
  return {
    getPathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return (file as any).path || "";
      }
    },
    extractPdfText: (payload: { filePath?: string; bufferBase64?: string }) =>
      ipcRenderer.invoke("file:extract-pdf-text", payload),
    extractDocumentText: (payload: {
      filePath?: string;
      bufferBase64?: string;
      filename?: string;
    }) => ipcRenderer.invoke("file:extract-document-text", payload),
    saveAttachment: (payload: {
      conversationId?: string;
      name: string;
      base64?: string;
      sourcePath?: string;
    }) => ipcRenderer.invoke("file:save-attachment", payload),
    readAsDataUrl: (filePath: string) =>
      ipcRenderer.invoke("file:read-as-data-url", filePath),
    platform,
    versions,
    reportRendererHealth: (sample: import("./renderer-health").RendererHealthSample) => ipcRenderer.invoke("renderer:health", sample),
    setZoomFactor: (factor: number) => {
      try {
        webFrame.setZoomFactor(factor);
      } catch {}
      ipcRenderer.invoke("window:set-zoom-factor", factor).catch(() => {});
    },
    getZoomFactor: () => {
      try {
        return webFrame.getZoomFactor();
      } catch {
        return 1.0;
      }
    },
    openExternal: (url: string) =>
      ipcRenderer.invoke("auth:open-external", url),
    updates: {
      getState: () => ipcRenderer.invoke("app-update:state"),
      check: () => ipcRenderer.invoke("app-update:check"),
      download: () => ipcRenderer.invoke("app-update:download"),
      install: () => ipcRenderer.invoke("app-update:install"),
      setPreferences: (value: import("../../../shared/updates/releases").UpdatePreferences) => ipcRenderer.invoke("app-update:preferences", value),
      onState: (listener: (state: import("../../../shared/updates/releases").UpdateState) => void) => {
        const handler = (_event: unknown, state: import("../../../shared/updates/releases").UpdateState) => listener(state);
        ipcRenderer.on("app-update:changed", handler);
        return () => { ipcRenderer.removeListener("app-update:changed", handler); };
      },
    },
    openDirectoryDialog: () => ipcRenderer.invoke("dialog:open-directory"),
    showNotification: (payload: {
      title: string;
      body: string;
      silent?: boolean;
    }) => ipcRenderer.invoke("system:show-notification", payload),
    openConstFolder: () => ipcRenderer.invoke("system:open-const-folder"),
    setThemeMode: (mode: "system" | "light" | "dark") =>
      ipcRenderer.invoke("window:set-theme-mode", mode),
    onSystemThemeChange: (callback: (mode: "dark" | "light") => void) => {
      const handler = (_event: any, mode: "dark" | "light") => callback(mode);
      ipcRenderer.on("theme:system-changed", handler);
      return () => ipcRenderer.removeListener("theme:system-changed", handler);
    },
    minimize: () => ipcRenderer.send("window:minimize"),
    maximize: () => ipcRenderer.send("window:maximize"),
    close: () => ipcRenderer.send("window:close"),
    isMaximized: () => ipcRenderer.invoke("window:is-maximized"),
    onMaximizedChange: (callback: (isMaximized: boolean) => void) => {
      const handler = (_event: any, isMaximized: boolean) =>
        callback(isMaximized);
      ipcRenderer.on("window:maximized-change", handler);
      return () =>
        ipcRenderer.removeListener("window:maximized-change", handler);
    },
    onAuthCallback: (
      callback: (data: {
        url: string;
        token?: string;
        cancelled?: boolean;
        error?: string;
      }) => void,
    ) => {
      const handler = (_event: any, data: any) => callback(data);
      ipcRenderer.on("auth:deep-link", handler);
      return () => ipcRenderer.removeListener("auth:deep-link", handler);
    },
    startAuth: (options?: { accountsUrl?: string }) =>
      ipcRenderer.invoke("auth:start-login", options),
    cancelAuth: () => ipcRenderer.invoke("auth:cancel-login"),
    sendMessage: (payload: {
      messages: any[];
      model?: string;
      providerId?: string;
      thinkingLevel?: string;
      workspacePath?: string;
      mode?: string;
      runIntent?: "default" | "plan" | "goal";
      goalObjective?: string;
      goalTokenBudget?: number;
      conversationId?: string;
      authToken?: string;
      maxOutputTokens?: number;
      contextWindow?: number;
      sessionKind?: "main" | "companion";
      parentConversationId?: string;
    }) => ipcRenderer.invoke("agent:send-message", payload),
    compactConversation: (payload: {
      conversationId: string;
      messages: any[];
      model?: string;
      providerId?: string;
      authToken?: string;
      focus?: string;
    }) => ipcRenderer.invoke("agent:compact-conversation", payload),
    oauth: {
      listProviders: () => ipcRenderer.invoke("oauth:list-providers"),
      startLogin: (provider: string) => ipcRenderer.invoke("oauth:start-login", provider),
      cancelLogin: (provider: string) => ipcRenderer.invoke("oauth:cancel-login", provider),
      submitCode: (provider: string, codeOrUrl: string) =>
        ipcRenderer.invoke("oauth:submit-code", provider, codeOrUrl),
      disconnect: (provider: string) => ipcRenderer.invoke("oauth:disconnect", provider),
      fetchModels: (provider?: string) => ipcRenderer.invoke("oauth:fetch-models", provider),
      getRateLimits: (provider?: string, forceRefresh?: boolean) =>
        ipcRenderer.invoke("oauth:get-rate-limits", provider, forceRefresh),
      onLoginProgress: (callback: (progress: any) => void) => {
        const handler = (_event: any, progress: any) => callback(progress);
        ipcRenderer.on("oauth:login-progress", handler);
        return () => ipcRenderer.removeListener("oauth:login-progress", handler);
      },
      onRateLimitsUpdated: (callback: (snapshot: any) => void) => {
        const handler = (_event: any, snapshot: any) => callback(snapshot);
        ipcRenderer.on("oauth:rate-limits-updated", handler);
        return () => ipcRenderer.removeListener("oauth:rate-limits-updated", handler);
      },
    },
    stt: {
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
      }) => ipcRenderer.invoke("stt:transcribe", payload),
    },
    models: {
      testConnection: (payload: {
        baseUrl: string;
        apiKey?: string;
        protocol?: string;
        providerId?: string;
        category?: string;
      }) => ipcRenderer.invoke("models:test-connection", payload),
      fetchRemote: (payload: {
        baseUrl: string;
        apiKey?: string;
        protocol?: string;
        providerId?: string;
        category?: string;
      }) => ipcRenderer.invoke("models:fetch-remote", payload),
    },
    network: {
      checkOnline: (payload?: { probe?: boolean }) => ipcRenderer.invoke("network:check-online", payload),
    },
    steerAgent: (payload: {
      conversationId: string;
      prompt: string;
      attachments?: any[];
      expectedRunId?: string;
      instructionId?: string;
      sourceSideChatId?: string;
    }) => ipcRenderer.invoke("agent:steer", payload),
    getSessionSnapshot: (conversationId: string, options?: { hydrate?: boolean }) =>
      ipcRenderer.invoke("agent:get-session-snapshot", conversationId, options),
    getSideReceipts: (sideChatId: string) =>
      ipcRenderer.invoke("agent:get-side-receipts", sideChatId),
    registerSideChat: (payload: {
      sideChatId: string;
      parentConversationId: string;
    }) => ipcRenderer.invoke("agent:register-side-chat", payload),
    abortAgent: (conversationId: string) =>
      ipcRenderer.invoke("agent:abort", conversationId),
    updateMode: (payload: {
      mode: "request_review" | "ask_before_changes" | "full_access";
      conversationId?: string;
    }) => ipcRenderer.invoke("agent:update-mode", payload),
    respondApproval: (payload: {
      conversationId: string;
      approvalId: string;
      decision:
        | "allow_once"
        | "full_access"
        | "allow_conversation"
        | "allow_project"
        | "allow_always"
        | "deny"
        | "skip";
      feedback?: string;
    }) => ipcRenderer.invoke("agent:respond-approval", payload),
    getRunningSessions: () => ipcRenderer.invoke("agent:get-running-sessions"),
    onSessionStarted: (
      callback: (data: { conversationId: string; runId?: string; startedAt?: number }) => void,
    ) => {
      const handler = (_event: any, data: any) => callback(data);
      ipcRenderer.on("agent:session-started", handler);
      return () => ipcRenderer.removeListener("agent:session-started", handler);
    },
    onSessionEnded: (
      callback: (data: import("./agent-outcomes").AgentSessionEnded) => void,
    ) => {
      const handler = (_event: any, data: any) => callback(data);
      ipcRenderer.on("agent:session-ended", handler);
      return () => ipcRenderer.removeListener("agent:session-ended", handler);
    },
    rollbackFile: (record: any, conversationId: string) =>
      ipcRenderer.invoke("agent:rollback-file", { record, conversationId }),
    getModels: () => ipcRenderer.invoke("agent:get-models"),
    getConfig: () => ipcRenderer.invoke("config:get"),
    saveConfig: (config: any) => ipcRenderer.invoke("config:save", config),
    syncHubAccount: (payload: {
      loggedIn: boolean;
      name?: string;
      email?: string;
      availableUsd?: number;
    }) => ipcRenderer.invoke("hub:sync-account", payload),
    onConfigExternalUpdated: (callback: (config: any) => void) => {
      const handler = (_event: any, data: any) => callback(data);
      ipcRenderer.on("config:external-updated", handler);
      return () => ipcRenderer.removeListener("config:external-updated", handler);
    },
    generateTitle: (prompt: string, authToken?: string, model?: string) =>
      ipcRenderer.invoke("agent:generate-title", prompt, authToken, model),
    onAgentEvent: (callback: (event: any) => void) => {
      const handler = (_event: any, data: any) => callback(data);
      ipcRenderer.on("agent:stream-event", handler);
      return () => ipcRenderer.removeListener("agent:stream-event", handler);
    },
    listConversations: (includeArchived?: boolean) =>
      ipcRenderer.invoke("conversations:list", includeArchived),
    searchConversations: (query: string) =>
      ipcRenderer.invoke("conversations:search", query),
    listArchivedConversations: () =>
      ipcRenderer.invoke("conversations:list-archived"),
    getConversation: (id: string) =>
      ipcRenderer.invoke("conversations:get", id),
    getUsageLogs: (): Promise<import("./usage-logs").LocalRequestLog[]> =>
      ipcRenderer.invoke("usage:list"),
    saveConversation: (convo: any) =>
      ipcRenderer.invoke("conversations:save", convo),
    updateConversationUi: (id: string, patch: import("./conversation-store").ConversationUiPatch) =>
      ipcRenderer.invoke("conversations:update-ui", id, patch),
    deleteConversation: (id: string) =>
      ipcRenderer.invoke("conversations:delete", id),
    renameConversation: (id: string, title: string) =>
      ipcRenderer.invoke("conversations:rename", id, title),
    archiveConversation: (id: string) =>
      ipcRenderer.invoke("conversations:archive", id),
    unarchiveConversation: (id: string) =>
      ipcRenderer.invoke("conversations:unarchive", id),
    pinConversation: (id: string, isPinned: boolean) =>
      ipcRenderer.invoke("conversations:pin", id, isPinned),
    pinProject: (projectName: string, isPinned: boolean) =>
      ipcRenderer.invoke("conversations:pin-project", projectName, isPinned),
    getProjectPins: () => ipcRenderer.invoke("conversations:get-project-pins"),
    getConversationPaths: (conversationId?: string, workspacePath?: string) =>
      ipcRenderer.invoke(
        "conversations:get-paths",
        conversationId,
        workspacePath,
      ),
    getTranscript: (conversationId: string) =>
      ipcRenderer.invoke("conversations:get-transcript", conversationId),
    importLegacyConversations: (convos: any[]) =>
      ipcRenderer.invoke("conversations:import-legacy", convos),
    listFiles: (workspacePath?: string) =>
      ipcRenderer.invoke("workspace:list-files", workspacePath),
    readDirectory: (dirPath?: string, workspacePath?: string) =>
      ipcRenderer.invoke("workspace:read-directory", dirPath, workspacePath),
    readFile: (filePath: string, workspacePath?: string) =>
      ipcRenderer.invoke("workspace:read-file", filePath, workspacePath),
    resolveWorkspacePath: (options?: {
      project?: string;
      conversationId?: string;
      purpose?: "terminal";
      cwd?: string;
    }) => ipcRenderer.invoke("workspace:resolve-path", options),
    openPath: (targetPath: string) =>
      ipcRenderer.invoke("shell:open-path", targetPath),
    showInFolder: (targetPath: string) =>
      ipcRenderer.invoke("shell:show-in-folder", targetPath),
    onConversationsChanged: (
      callback: (data: { conversationId?: string }) => void,
    ) => {
      const handler = (_event: any, data: any) => callback(data);
      ipcRenderer.on("conversations:changed", handler);
      return () => ipcRenderer.removeListener("conversations:changed", handler);
    },
    scheduledTasks: {
      list: () => ipcRenderer.invoke("scheduled-tasks:list"),
      create: (data: any) => ipcRenderer.invoke("scheduled-tasks:create", data),
      update: (data: any) => ipcRenderer.invoke("scheduled-tasks:update", data),
      delete: (id: string) => ipcRenderer.invoke("scheduled-tasks:delete", id),
      run: (id: string) => ipcRenderer.invoke("scheduled-tasks:run", id),
      history: (taskId?: string) =>
        ipcRenderer.invoke("scheduled-tasks:history", taskId),
      deleteRun: (id: string) =>
        ipcRenderer.invoke("scheduled-tasks:delete-run", id),
      onChanged: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on("scheduled-tasks:changed", handler);
        return () =>
          ipcRenderer.removeListener("scheduled-tasks:changed", handler);
      },
    },
    memory: {
      list: (options?: {
        scope?: "project" | "global" | "all";
        workspacePath?: string;
      }) => ipcRenderer.invoke("memory:list", options),
      read: (filePath: string) => ipcRenderer.invoke("memory:read", filePath),
      save: (filePath: string, content: string) =>
        ipcRenderer.invoke("memory:save", filePath, content),
      delete: (filePath: string) =>
        ipcRenderer.invoke("memory:delete", filePath),
      openInFolder: (filePath: string) =>
        ipcRenderer.invoke("memory:open-in-folder", filePath),
      getConfig: () => ipcRenderer.invoke("memory:get-config"),
      saveConfig: (config: { workspaceMemoryEnabled?: boolean }) =>
        ipcRenderer.invoke("memory:save-config", config),
    },
    terminal: {
      create: (options: {
        id: string;
        cwd?: string;
        project?: string;
        conversationId?: string;
        shell?: string;
        cols?: number;
        rows?: number;
      }) => ipcRenderer.invoke("terminal:create", options),
      write: (options: { id: string; data: string; conversationId: string }) =>
        ipcRenderer.invoke("terminal:write", options),
      resize: (options: { id: string; cols: number; rows: number; conversationId: string }) =>
        ipcRenderer.invoke("terminal:resize", options),
      destroy: (id: string, conversationId: string) => ipcRenderer.invoke("terminal:destroy", id, conversationId),
      onData: (callback: (data: { id: string; data: string; conversationId?: string; sequence?: number }) => void) => {
        const handler = (_event: any, payload: any) => callback(payload);
        ipcRenderer.on("terminal:data", handler);
        return () => ipcRenderer.removeListener("terminal:data", handler);
      },
      onExit: (
        callback: (data: { id: string; code: number | null; conversationId?: string }) => void,
      ) => {
        const handler = (_event: any, payload: any) => callback(payload);
        ipcRenderer.on("terminal:exit", handler);
        return () => ipcRenderer.removeListener("terminal:exit", handler);
      },
    },
    answerQuestion: (toolCallId: string, answer: any) =>
      ipcRenderer.invoke("agent:answer-question", { toolCallId, answer }),
    listBackgroundTasks: (conversationId: string) =>
      ipcRenderer.invoke("tasks:list", conversationId),
    killBackgroundTask: (taskId: string, conversationId: string) =>
      ipcRenderer.invoke("tasks:kill", taskId, conversationId),
    getBackgroundTaskLogs: (taskId: string, conversationId: string) =>
      ipcRenderer.invoke("tasks:get-output", taskId, conversationId),
    getBackgroundTaskLogSnapshot: (taskId: string, conversationId: string) =>
      ipcRenderer.invoke("tasks:get-output", taskId, conversationId, true),
    killSubAgent: (agentId: string, conversationId: string) =>
      ipcRenderer.invoke("subagents:kill", agentId, conversationId),
    onBackgroundTaskEvent: (callback: (event: any) => void) => {
      const handler = (_event: any, payload: any) => callback(payload);
      ipcRenderer.on("task:event", handler);
      return () => ipcRenderer.removeListener("task:event", handler);
    },
    browser: {
      remoteInput: (input: any) =>
        ipcRenderer.invoke("browser:remote-input", input),
      openSession: (payload: {
        tabId: string;
        url?: string;
        conversationId?: string;
        viewport?: { width: number; height: number; mobile?: boolean };
        navigateIfDifferent?: boolean;
      }) => ipcRenderer.invoke("browser:open-session", payload),
      closeSession: (tabId: string) =>
        ipcRenderer.invoke("browser:close-session", tabId),
      getStreamInfo: () => ipcRenderer.invoke("browser:get-stream-info"),
      goBack: (tabId?: string) => ipcRenderer.invoke("browser:back", tabId),
      goForward: (tabId?: string) => ipcRenderer.invoke("browser:forward", tabId),
      reload: (tabId?: string, ignoreCache?: boolean) =>
        ipcRenderer.invoke("browser:reload", tabId, ignoreCache),
      setViewport: (payload: { tabId?: string; width: number; height: number; mobile?: boolean }) =>
        ipcRenderer.invoke("browser:set-viewport", payload),
      setZoom: (payload: { tabId?: string; factor: number }) =>
        ipcRenderer.invoke("browser:set-zoom", payload),
      inspectPoint: (payload: { tabId?: string; x: number; y: number }) =>
        ipcRenderer.invoke("browser:inspect-point", payload),
      captureToChat: (tabId?: string) =>
        ipcRenderer.invoke("browser:capture-to-chat", tabId),
      resetSession: () => ipcRenderer.invoke("browser:reset-session"),
      registerTab: (tabId: string, guestContentsId: number, conversationId?: string) =>
        ipcRenderer.invoke("browser:register-tab", { tabId, guestContentsId, conversationId }),
      unregisterTab: (tabId: string, guestContentsId?: number) =>
        ipcRenderer.invoke("browser:unregister-tab", tabId, guestContentsId),
      setActiveTab: (tabId: string, conversationId?: string) =>
        ipcRenderer.invoke("browser:set-active-tab", tabId, conversationId),
      listTabs: (conversationId?: string) => ipcRenderer.invoke("browser:list-tabs", conversationId),
      getControl: (tabId?: string, conversationId?: string) =>
        conversationId !== undefined
          ? ipcRenderer.invoke("browser:get-control", tabId, conversationId)
          : ipcRenderer.invoke("browser:get-control", tabId),
      takeControl: (tabId?: string) => ipcRenderer.invoke("browser:take-control", tabId),
      releaseControl: (tabId?: string) => ipcRenderer.invoke("browser:release-control", tabId),
      supplySecret: (text: string, tabId?: string) =>
        ipcRenderer.invoke("browser:supply-secret", text, tabId),
      navigate: (url: string, options?: any) =>
        ipcRenderer.invoke("browser:navigate", url, options),
      snapshot: (args?: any) => ipcRenderer.invoke("browser:snapshot", args),
      click: (args: any) => ipcRenderer.invoke("browser:click", args),
      type: (args: any) => ipcRenderer.invoke("browser:type", args),
      key: (args: any) => ipcRenderer.invoke("browser:key", args),
      scroll: (args: any) => ipcRenderer.invoke("browser:scroll", args),
      screenshot: (args?: any) =>
        ipcRenderer.invoke("browser:screenshot", args),
      console: (args?: any) => ipcRenderer.invoke("browser:console", args),
      evaluate: (args: any) => ipcRenderer.invoke("browser:evaluate", args),
      waitFor: (args: any) => ipcRenderer.invoke("browser:wait-for", args),
      verifyText: (args: any) =>
        ipcRenderer.invoke("browser:verify-text", args),
      find: (args: any) => ipcRenderer.invoke("browser:find", args),
      hover: (args: any) => ipcRenderer.invoke("browser:hover", args),
      paste: (args: any) => ipcRenderer.invoke("browser:paste", args),
      getAllowedDomains: () =>
        ipcRenderer.invoke("browser:get-allowed-domains"),
      setAllowedDomains: (domains: string[]) =>
        ipcRenderer.invoke("browser:set-allowed-domains", domains),
      onControlChanged: (callback: (state: any) => void) => {
        const handler = (_event: any, state: any) => callback(state);
        ipcRenderer.on("browser:control-changed", handler);
        return () =>
          ipcRenderer.removeListener("browser:control-changed", handler);
      },
      onAiAction: (callback: (action: any) => void) => {
        const handler = (_event: any, action: any) => callback(action);
        ipcRenderer.on("browser:ai-action", handler);
        return () => ipcRenderer.removeListener("browser:ai-action", handler);
      },
      onOpenTabRequest: (
        callback: (data: {
          url: string;
          tabId?: string;
          newTab?: boolean;
          conversationId?: string;
        }) => void,
      ) => {
        const handler = (_event: any, data: any) => callback(data);
        ipcRenderer.on("browser:open-tab-request", handler);
        return () =>
          ipcRenderer.removeListener("browser:open-tab-request", handler);
      },
      openTab: (url: string, options?: { tabId?: string; newTab?: boolean; conversationId?: string }) =>
        ipcRenderer.invoke("browser:open-tab", { url, ...options }),
    },
    computer: {
      getCapabilities: () => ipcRenderer.invoke("computer:get-capabilities"),
      listApps: () => ipcRenderer.invoke("computer:list-apps"),
    },
    mcp: {
      configureEditor: (id: string, action: import("./mcp/editors").EditorAction, workspacePath?: string, language?: string) => ipcRenderer.invoke("mcp:configure-editor", id, action, workspacePath, language),
      configureArtcraft: (id: string, action: "detect" | "browse", workspacePath?: string, language?: string) => ipcRenderer.invoke("mcp:configure-artcraft", id, action, workspacePath, language),
      appView: (id: string) => ipcRenderer.invoke("mcp:app-view", id),
      chooseVault: (id: string, workspacePath?: string, language?: string) => ipcRenderer.invoke("mcp:choose-vault", id, workspacePath, language),
      appCall: (
        id: string,
        name: string,
        args: Record<string, unknown>,
        approved = false,
      ) => ipcRenderer.invoke("mcp:app-call", id, name, args, approved),
      appContext: (id: string, text: string) =>
        ipcRenderer.invoke("mcp:app-context", id, text),
      saveDiagram: (id: string, scene: unknown) =>
        ipcRenderer.invoke("mcp:diagram-save", id, scene),
      readDiagram: (filePath: string) =>
        ipcRenderer.invoke("mcp:diagram-read", filePath),
      list: (workspacePath?: string) =>
        ipcRenderer.invoke("mcp:list", workspacePath),
      save: (input: import("./mcp/types").McpSaveInput) =>
        ipcRenderer.invoke("mcp:save", input),
      remove: (id: string, workspacePath?: string) =>
        ipcRenderer.invoke("mcp:remove", id, workspacePath),
      override: (id: string, workspacePath: string) =>
        ipcRenderer.invoke("mcp:override", id, workspacePath),
      connect: (id: string, workspacePath?: string) =>
        ipcRenderer.invoke("mcp:connect", id, workspacePath),
      authenticate: (id: string, workspacePath?: string, language?: string) =>
        ipcRenderer.invoke("mcp:authenticate", id, workspacePath, language),
      disconnect: (id: string, workspacePath?: string) =>
        ipcRenderer.invoke("mcp:disconnect", id, workspacePath),
      onChanged: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on("mcp:changed", handler);
        return () => ipcRenderer.removeListener("mcp:changed", handler);
      },
    },
    marketplace: {
      listPlugins: (workspacePath?: string) =>
        ipcRenderer.invoke("marketplace:list-plugins", workspacePath),
      installPlugin: (payload: {
        name: string;
        scope?: "user" | "workspace";
        workspacePath?: string;
      }) => ipcRenderer.invoke("marketplace:install-plugin", payload),
      uninstallPlugin: (payload: { id: string; workspacePath?: string }) =>
        ipcRenderer.invoke("marketplace:uninstall-plugin", payload),
      setEnabled: (payload: {
        id: string;
        enabled: boolean;
        workspacePath?: string;
      }) => ipcRenderer.invoke("marketplace:set-enabled", payload),
      onChanged: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on("marketplace:changed", handler);
        return () => ipcRenderer.removeListener("marketplace:changed", handler);
      },
      listInstalled: (workspacePath?: string) =>
        ipcRenderer.invoke("marketplace:list-installed", workspacePath),
      installSkill: (payload: {
        slug: string;
        source?: string;
        skillId?: string;
        scope?: "user" | "workspace";
        workspacePath?: string;
        requestId?: string;
      }) => ipcRenderer.invoke("marketplace:install-skill", payload),
      cancelSkillInstall: (requestId: string) =>
        ipcRenderer.invoke("marketplace:cancel-skill-install", requestId),
      searchSkills: (query: string) =>
        ipcRenderer.invoke("marketplace:search-skills", query),
      previewRemoteSkill: (source: string, skillId: string) =>
        ipcRenderer.invoke("marketplace:preview-remote-skill", source, skillId),
      onInstallProgress: (
        callback: (
          progress: import("./skills/types").SkillInstallProgress,
        ) => void,
      ) => {
        const handler = (
          _event: any,
          progress: import("./skills/types").SkillInstallProgress,
        ) => callback(progress);
        ipcRenderer.on("marketplace:install-progress", handler);
        return () =>
          ipcRenderer.removeListener("marketplace:install-progress", handler);
      },
      uninstallSkill: (payload: { id: string; workspacePath?: string }) =>
        ipcRenderer.invoke("marketplace:uninstall-skill", payload),
      openSkillsFolder: (payload?: {
        workspacePath?: string;
        scope?: "user" | "workspace";
      }) => ipcRenderer.invoke("marketplace:open-skills-folder", payload),
      getSkillContent: (slug: string, workspacePath?: string) =>
        ipcRenderer.invoke(
          "marketplace:get-skill-content",
          slug,
          workspacePath,
        ),
    },
    remote: {
      startSession: (authToken: string) =>
        ipcRenderer.invoke("remote:start-session", authToken),
      stopSession: () => ipcRenderer.invoke("remote:stop-session"),
      refreshSession: () => ipcRenderer.invoke("remote:refresh-session"),
      getStatus: () => ipcRenderer.invoke("remote:get-status"),
      onStatusChange: (
        callback: (
          status: import("./remote-control").RemoteDaemonStatus,
        ) => void,
      ) => {
        const handler = (
          _event: any,
          status: import("./remote-control").RemoteDaemonStatus,
        ) => callback(status);
        ipcRenderer.on("remote:status-changed", handler);
        return () =>
          ipcRenderer.removeListener("remote:status-changed", handler);
      },
    },
    constdive: {
      getConfig: () => ipcRenderer.invoke("constdive:get-config"),
      updateConfig: (
        patch: Partial<import("../../electron/constdive/types").ConstDiveConfig>,
      ) => ipcRenderer.invoke("constdive:update-config", patch),
      getSnapshot: () => ipcRenderer.invoke("constdive:get-snapshot"),
      setInteractive: (interactive: boolean) =>
        ipcRenderer.invoke("constdive:set-interactive", interactive),
      openSettings: (tab?: string) =>
        ipcRenderer.invoke("constdive:open-settings", tab),
      mediaCommand: (
        action: "toggle" | "next" | "prev" | "seek_fraction" | "seek_delta",
        value?: number,
      ) => ipcRenderer.invoke("constdive:media-command", action, value),
      controlCommand: (
        action: import("../../electron/constdive/types").ConstDiveControlAction,
        value?: number,
        target?: string,
      ) => ipcRenderer.invoke("constdive:control-command", action, value, target),
      setSystemMonitor: (enabled: boolean) =>
        ipcRenderer.invoke("constdive:set-system-monitor", enabled),
      addNote: (text: string) =>
        ipcRenderer.invoke("constdive:notes-add", text),
      toggleNote: (id: string) =>
        ipcRenderer.invoke("constdive:notes-toggle", id),
      deleteNote: (id: string) =>
        ipcRenderer.invoke("constdive:notes-delete", id),
      copyClipboard: (text: string) =>
        ipcRenderer.invoke("constdive:clipboard-copy", text),
      deleteClipboard: (id: string) =>
        ipcRenderer.invoke("constdive:clipboard-delete", id),
      clearClipboard: () => ipcRenderer.invoke("constdive:clipboard-clear"),
      addShelfPaths: (paths: string[]) =>
        ipcRenderer.invoke("constdive:shelf-add", paths),
      removeShelfItem: (id: string) =>
        ipcRenderer.invoke("constdive:shelf-remove", id),
      clearShelf: () => ipcRenderer.invoke("constdive:shelf-clear"),
      openShelfItem: (filePath: string) =>
        ipcRenderer.invoke("constdive:shelf-open", filePath),
      revealShelfItem: (filePath: string) =>
        ipcRenderer.invoke("constdive:shelf-reveal", filePath),
      addCalendarEvent: (input: {
        date: string;
        time?: string;
        title: string;
      }) => ipcRenderer.invoke("constdive:calendar-add", input),
      deleteCalendarEvent: (id: string) =>
        ipcRenderer.invoke("constdive:calendar-delete", id),
      importIcs: (filePath?: string) =>
        ipcRenderer.invoke("constdive:calendar-import-ics", filePath),
      dismissActivity: () => ipcRenderer.invoke("constdive:dismiss-activity"),
      respondApproval: (payload: {
        conversationId: string;
        approvalId: string;
        decision: "allow_once" | "full_access" | "deny";
        feedback?: string;
      }) => ipcRenderer.invoke("constdive:respond-approval", payload),
      focusConversation: (conversationId: string) =>
        ipcRenderer.invoke("constdive:focus-conversation", conversationId),
      openOsSettings: (target: "wifi" | "bluetooth") =>
        ipcRenderer.invoke("constdive:open-os-settings", target),
      refreshSensors: () => ipcRenderer.invoke("constdive:refresh-sensors"),
      getAiUsage: (forceRefresh?: boolean) =>
        ipcRenderer.invoke("constdive:get-ai-usage", Boolean(forceRefresh)),
      getChatBootstrap: () => ipcRenderer.invoke("constdive:chat-bootstrap"),
      chatSend: (
        payload: import("../../electron/constdive/types").NotchChatSendPayload,
      ) => ipcRenderer.invoke("constdive:chat-send", payload),
      chatAbort: (conversationId: string) =>
        ipcRenderer.invoke("constdive:chat-abort", conversationId),
      chatAnswerQuestion: (toolCallId: string, answer: unknown) =>
        ipcRenderer.invoke("constdive:chat-answer-question", toolCallId, answer),
      chatBrowseProject: () =>
        ipcRenderer.invoke("constdive:chat-browse-project"),
      onAiUsageUpdated: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on("constdive:ai-usage-updated", handler);
        return () =>
          ipcRenderer.removeListener("constdive:ai-usage-updated", handler);
      },
      onSnapshot: (
        callback: (
          snapshot: import("../../electron/constdive/types").NotchSnapshot,
        ) => void,
      ) => {
        const handler = (_event: any, snapshot: any) => callback(snapshot);
        ipcRenderer.on("constdive:snapshot-updated", handler);
        return () =>
          ipcRenderer.removeListener("constdive:snapshot-updated", handler);
      },
      onConfigUpdated: (
        callback: (
          config: import("../../electron/constdive/types").ConstDiveConfig,
        ) => void,
      ) => {
        const handler = (_event: any, config: any) => callback(config);
        ipcRenderer.on("constdive:config-updated", handler);
        return () =>
          ipcRenderer.removeListener("constdive:config-updated", handler);
      },
      onOpenSettingsTab: (callback: (tab: string) => void) => {
        const handler = (_event: any, tab: string) => callback(tab);
        ipcRenderer.on("constdive:open-settings-tab", handler);
        return () =>
          ipcRenderer.removeListener("constdive:open-settings-tab", handler);
      },
      onFocusConversation: (callback: (conversationId: string) => void) => {
        const handler = (_event: any, conversationId: string) =>
          callback(conversationId);
        ipcRenderer.on("constdive:focus-conversation-ui", handler);
        return () =>
          ipcRenderer.removeListener(
            "constdive:focus-conversation-ui",
            handler,
          );
      },
      onThemeUpdated: (callback: (theme: "dark" | "light") => void) => {
        const handler = (_event: any, theme: "dark" | "light") =>
          callback(theme);
        ipcRenderer.on("constdive:theme-updated", handler);
        return () =>
          ipcRenderer.removeListener("constdive:theme-updated", handler);
      },
      onLanguageUpdated: (callback: (lang: string) => void) => {
        const handler = (_event: any, lang: string) => callback(lang);
        ipcRenderer.on("constdive:language-updated", handler);
        return () =>
          ipcRenderer.removeListener("constdive:language-updated", handler);
      },
    },
  };
}
