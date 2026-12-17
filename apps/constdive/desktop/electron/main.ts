import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  session,
  shell,
  type IpcMainInvokeEvent,
} from "electron";
import { CliAgentsManager } from "./cli-agents";
import {
  CLI_AGENT_DISPLAY_META,
  CliChatRunner,
  type StandaloneCliAgentId,
} from "./cli-chat-runner";
import { ConstDiveController, registerConstDiveIpc } from "./constdive/ipc";
import type {
  CliAgentId,
  NotchAiUsageResponse,
  NotchChatAgentOption,
  NotchChatBootstrap,
} from "./constdive/types";
import {
  HarnessBridgeClient,
  readCachedHubUsage,
} from "./harness-bridge-client";
import { OptionalConstAuth } from "./optional-auth";
import { registerSkydiveIpc, SkydiveController } from "./skydive/controller";

const APP_ID = "id.web.const.dive.desktop";
const constRootDir = path.join(os.homedir(), ".const");
const diveHomeDir = path.join(constRootDir, "constdive");
const harnessHomeDir = path.join(constRootDir, "harness");

if (process.platform === "win32") {
  app.setAppUserModelId(APP_ID);
}

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

let isQuitting = false;
let controller: ConstDiveController | null = null;
let skydiveController: SkydiveController | null = null;
let bridgeClient: HarnessBridgeClient | null = null;
let cliAgents: CliAgentsManager | null = null;
let cliChatRunner: CliChatRunner | null = null;
let optionalAuth: OptionalConstAuth | null = null;

function requireAuthorizedSender(event: IpcMainInvokeEvent): void {
  const fromConstDive = Boolean(controller && controller.validateSender(event));
  const fromOverlay = Boolean(skydiveController && skydiveController.isOverlaySender(event));
  if (!fromConstDive && !fromOverlay) {
    throw new Error("CONST_DIVE_UNAUTHORIZED_SENDER");
  }
}

function getTargetSettingsWin(event: IpcMainInvokeEvent): BrowserWindow | null {
  const settingsWin = controller?.getSettingsWindow() ?? null;
  if (settingsWin && !settingsWin.isDestroyed() && settingsWin.webContents === event.sender) {
    return settingsWin;
  }
  return BrowserWindow.fromWebContents(event.sender);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    controller?.openSettingsWindow("overview");
  });
}

app.whenReady().then(() => {
  optionalAuth = new OptionalConstAuth(diveHomeDir);
  cliAgents = new CliAgentsManager();
  cliChatRunner = new CliChatRunner(diveHomeDir, cliAgents);

  bridgeClient = new HarnessBridgeClient({
    harnessHomeDir,
    onEvent: (channel, payload) => {
      if (channel === "agent:session-started" && payload && typeof payload === "object") {
        const d = payload as any;
        if (d.conversationId && d.runId) {
          controller?.onHarnessSessionStarted({
            conversationId: d.conversationId,
            runId: d.runId,
            objective: typeof d.objective === "string" ? d.objective : "Running task",
            startedAt: typeof d.startedAt === "number" ? d.startedAt : Date.now(),
          });
        }
      } else if (channel === "agent:stream-event" && payload && typeof payload === "object") {
        const d = payload as any;
        if (d.conversationId && d.runId) {
          controller?.onHarnessAgentEvent(d.conversationId, d.runId, d);
        }
      } else if (channel === "agent:session-ended" && payload && typeof payload === "object") {
        const d = payload as any;
        if (d.conversationId) {
          controller?.onHarnessSessionEnded(d.conversationId, d.runId);
        }
      }

      if (
        channel === "agent:stream-event" ||
        channel === "agent:session-started" ||
        channel === "agent:session-ended" ||
        channel === "conversations:changed" ||
        channel === "constdive:ai-usage-updated" ||
        channel === "oauth:rate-limits-updated"
      ) {
        controller?.sendToNotch(channel, payload);
      }
    },
    onConnectionChange: (connected) => {
      controller?.sendToSettings("constdive:harness-status-changed", { connected });
      controller?.sendToNotch("conversations:changed", { harnessConnected: connected });
      controller?.sendToNotch("constdive:ai-usage-updated", true);
    },
  });

  controller = new ConstDiveController({
    diveHomeDir,
    legacyHarnessDir: harnessHomeDir,
    onLanguageChanged: (lang) => {
      skydiveController?.syncLanguage(lang);
    },
    onLaunchAtLoginChanged: (enabled) => {
      try {
        if (app.isPackaged) {
          app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
        }
      } catch {}
    },
    onResolveApproval: async (conversationId, approvalId, decision, feedback) => {
      if (!bridgeClient?.isConnected()) return false;
      try {
        return await bridgeClient.request<boolean>("respondApproval", [
          conversationId,
          approvalId,
          decision,
          feedback,
        ]);
      } catch {
        return false;
      }
    },
    onFocusConversation: (conversationId) => {
      if (!bridgeClient?.isConnected()) return;
      void bridgeClient.request("focusConversation", [conversationId]).catch(() => {});
    },
    onGetAiUsage: async (forceRefresh): Promise<NotchAiUsageResponse> => {
      let harnessConnected = false;
      let baseProviders = readCachedHubUsage(harnessHomeDir);
      if (bridgeClient?.isConnected()) {
        try {
          const remote = await bridgeClient.request<NotchAiUsageResponse>(
            "getAiUsage",
            [Boolean(forceRefresh)],
            15_000,
          );
          if (remote && Array.isArray(remote.providers)) {
            baseProviders = remote.providers;
            harnessConnected = true;
          }
        } catch {}
      }

      const standalone = cliAgents
        ? await cliAgents.getStandaloneUsageProviders(Boolean(forceRefresh)).catch(() => [])
        : [];
      const merged = [...baseProviders];
      const connectedIds = new Set(
        merged.filter((p) => p.connected).map((p) => p.id),
      );
      for (const sp of standalone) {
        if (connectedIds.has(sp.id)) continue;
        const idx = merged.findIndex((p) => p.id === sp.id);
        if (idx >= 0) {
          merged[idx] = sp;
        } else {
          merged.push(sp);
        }
        connectedIds.add(sp.id);
      }

      return {
        providers: merged,
        fetchedAt: Date.now(),
        harnessConnected,
      };
    },
    onGetChatBootstrap: async (preferredAgentId?: CliAgentId): Promise<NotchChatBootstrap> => {
      const harnessConnected = Boolean(bridgeClient?.isConnected());
      const detected = cliAgents
        ? await cliAgents.detectAll(harnessConnected).catch(() => [])
        : [];

      const availableAgents: NotchChatAgentOption[] = [];
      if (harnessConnected) {
        availableAgents.push({
          id: "const-harness",
          name: "Const Harness",
          shortName: "Harness",
          providerBrand: "const",
          source: "harness",
        });
      }
      for (const a of detected) {
        if (a.id === "const-harness" || a.status !== "ready") continue;
        const meta = CLI_AGENT_DISPLAY_META[a.id as StandaloneCliAgentId];
        availableAgents.push({
          id: a.id,
          name: a.name,
          shortName: meta?.shortName || a.name,
          providerBrand: a.providerBrand,
          source: "cli",
        });
      }

      const activeAgent: CliAgentId | undefined =
        preferredAgentId && availableAgents.some((a) => a.id === preferredAgentId)
          ? preferredAgentId
          : availableAgents[0]?.id;

      if (activeAgent === "const-harness" && bridgeClient?.isConnected()) {
        try {
          const remote = await bridgeClient.request<NotchChatBootstrap>(
            "getChatBootstrap",
            [],
            10_000,
          );
          return {
            ...remote,
            harnessConnected: true,
            activeAgent: "const-harness",
            availableAgents,
          };
        } catch {}
      }

      if (activeAgent && activeAgent !== "const-harness" && cliChatRunner) {
        const cliId = activeAgent as StandaloneCliAgentId;
        const [models, recentConversations] = await Promise.all([
          cliChatRunner.getModelsForAgent(cliId),
          Promise.resolve(cliChatRunner.listConversations(cliId)),
        ]);
        const projectSet = new Set<string>();
        for (const c of recentConversations) {
          if (c.project && c.project !== "Outside Project") {
            projectSet.add(c.project);
          }
        }
        return {
          projects: ["Outside Project", ...Array.from(projectSet)],
          activeProject: "Outside Project",
          models,
          activeModel: cliChatRunner.getDefaultModelForAgent(cliId, models),
          defaultPermission: "ask_before_changes",
          recentConversations,
          harnessConnected,
          activeAgent: cliId,
          availableAgents,
        };
      }

      return {
        projects: ["Outside Project"],
        activeProject: "Outside Project",
        models: [],
        activeModel: "",
        recentConversations: [],
        harnessConnected,
        activeAgent,
        availableAgents,
      };
    },
    onChatSend: async (payload) => {
      const harnessConnected = Boolean(bridgeClient?.isConnected());
      const existingCli = payload.conversationId
        ? cliChatRunner?.getConversation(payload.conversationId)
        : null;

      let targetAgent: CliAgentId | undefined =
        payload.agentId ?? existingCli?.agentId;

      if (!targetAgent) {
        if (harnessConnected) {
          targetAgent = "const-harness";
        } else if (cliAgents) {
          const detected = await cliAgents.detectAll(false).catch(() => []);
          const firstReady = detected.find(
            (a) => a.id !== "const-harness" && a.status === "ready",
          );
          targetAgent = firstReady?.id;
        }
      }

      if (targetAgent && targetAgent !== "const-harness") {
        if (!cliChatRunner) {
          return { success: false, error: "CLI runner is not initialized." };
        }
        return await cliChatRunner.sendMessage(
          { ...payload, agentId: targetAgent as StandaloneCliAgentId },
          {
            onSessionStarted: (data) => {
              controller?.onHarnessSessionStarted(data);
              controller?.sendToNotch("agent:session-started", data);
            },
            onStreamEvent: (ev) => {
              controller?.onHarnessAgentEvent(ev.conversationId, ev.runId, ev);
              controller?.sendToNotch("agent:stream-event", ev);
            },
            onSessionEnded: (data) => {
              controller?.onHarnessSessionEnded(data.conversationId, data.runId);
              controller?.sendToNotch("agent:session-ended", data);
            },
            onConversationsChanged: (data) => {
              controller?.sendToNotch("conversations:changed", data);
            },
          },
        );
      }

      if (!bridgeClient?.isConnected()) {
        return {
          success: false,
          error: "No coding agent is ready. Configure a CLI agent or launch Const Harness.",
        };
      }
      try {
        return await bridgeClient.request("chatSend", [payload], 15_000);
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    onChatAbort: async (conversationId) => {
      if (cliChatRunner?.abort(conversationId)) {
        return true;
      }
      if (!bridgeClient?.isConnected()) return false;
      try {
        return await bridgeClient.request<boolean>("chatAbort", [conversationId]);
      } catch {
        return false;
      }
    },
    onChatAnswerQuestion: async (toolCallId, answer) => {
      if (!bridgeClient?.isConnected()) return false;
      try {
        return await bridgeClient.request<boolean>("chatAnswerQuestion", [
          toolCallId,
          answer,
        ]);
      } catch {
        return false;
      }
    },
    onBrowseProjectFolder: async () => {
      const parent =
        controller?.getSettingsWindow() ??
        BrowserWindow.getFocusedWindow() ??
        undefined;
      const result = parent
        ? await dialog.showOpenDialog(parent, { properties: ["openDirectory"] })
        : await dialog.showOpenDialog({ properties: ["openDirectory"] });
      if (result.canceled || !result.filePaths[0]) return null;
      return result.filePaths[0];
    },
    onQuitApp: () => {
      isQuitting = true;
      app.quit();
    },
  });

  registerConstDiveIpc(controller);

  skydiveController = new SkydiveController({
    diveHomeDir,
    getTheme: () => (nativeTheme.shouldUseDarkColors ? "dark" : "light"),
    getLanguage: () => controller?.getConfig().language || "en",
    broadcastToApp: (channel, payload) => {
      controller?.sendToNotch(channel, payload);
      controller?.sendToSettings(channel, payload);
    },
    onFocusNotch: () => {
      controller?.focusNotchWindow();
    },
    onBlurNotch: () => {
      controller?.blurNotchWindow();
    },
    onOpenSettings: (tab) => {
      controller?.openSettingsWindow(tab || "skydive");
    },
  });

  // Grant microphone ("media") capture strictly to ConstDive's own Notch & Settings windows.
  const isOwnedUiWebContents = (wc: Electron.WebContents | null | undefined): boolean => {
    if (!wc) return false;
    const nw = controller?.getNotchWindow();
    const sw = controller?.getSettingsWindow();
    return Boolean(
      (nw && !nw.isDestroyed() && nw.webContents === wc) ||
        (sw && !sw.isDestroyed() && sw.webContents === wc),
    );
  };
  const isAllowedOrigin = (origin: string): boolean => {
    if (!origin) return true;
    return (
      origin.startsWith("file://") ||
      origin.startsWith("http://localhost:5180") ||
      origin.startsWith("http://127.0.0.1:5180")
    );
  };
  session.defaultSession.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin) => {
      if (permission !== "media") return false;
      if (webContents) return isOwnedUiWebContents(webContents);
      return isAllowedOrigin(requestingOrigin);
    },
  );
  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      if (permission !== "media" || !isOwnedUiWebContents(webContents)) {
        callback(false);
        return;
      }
      const mediaTypes = (details as { mediaTypes?: string[] } | undefined)?.mediaTypes;
      const audioOnly =
        !mediaTypes ||
        mediaTypes.length === 0 ||
        mediaTypes.every((t) => t === "audio");
      callback(audioOnly);
    },
  );
  registerSkydiveIpc(
    skydiveController,
    (event) =>
      Boolean(
        (controller && controller.validateSender(event)) ||
          (skydiveController && skydiveController.isOverlaySender(event)),
      ),
  );

  // Settings window controls
  ipcMain.handle("constdive:window-minimize", (event) => {
    requireAuthorizedSender(event);
    getTargetSettingsWin(event)?.minimize();
    return true;
  });
  ipcMain.handle("constdive:window-maximize", (event) => {
    requireAuthorizedSender(event);
    const w = getTargetSettingsWin(event);
    if (!w) return false;
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
    return w.isMaximized();
  });
  ipcMain.handle("constdive:window-is-maximized", (event) => {
    requireAuthorizedSender(event);
    return Boolean(getTargetSettingsWin(event)?.isMaximized());
  });
  ipcMain.handle("constdive:window-close", (event) => {
    requireAuthorizedSender(event);
    getTargetSettingsWin(event)?.close();
    return true;
  });

  // CLI Agents detection, install & login
  ipcMain.handle("constdive:agents-list", async (event, forceRefresh?: boolean) => {
    requireAuthorizedSender(event);
    const list = await cliAgents!.detectAll(
      Boolean(bridgeClient?.isConnected()),
      Boolean(forceRefresh),
    );
    if (forceRefresh) {
      controller?.sendToNotch("conversations:changed", {});
    }
    return list;
  });
  ipcMain.handle(
    "constdive:agents-details",
    async (event, id: CliAgentId, forceRefresh?: boolean) => {
      requireAuthorizedSender(event);
      if (id === "const-harness") {
        let harnessProviders = readCachedHubUsage(harnessHomeDir);
        const connected = Boolean(bridgeClient?.isConnected());
        if (connected) {
          try {
            const remote = await bridgeClient!.request<NotchAiUsageResponse>(
              "getAiUsage",
              [Boolean(forceRefresh)],
              10_000,
            );
            if (remote && Array.isArray(remote.providers)) {
              harnessProviders = remote.providers;
            }
          } catch {}
        }
        return await cliAgents!.inspectAgentDetails(id, {
          forceRefresh: Boolean(forceRefresh),
          harnessConnected: connected,
          harnessProviders,
        });
      }
      return await cliAgents!.inspectAgentDetails(id, {
        forceRefresh: Boolean(forceRefresh),
      });
    },
  );
  ipcMain.handle("constdive:agents-install", async (event, id: CliAgentId) => {
    requireAuthorizedSender(event);
    return await cliAgents!.installAgent(id, (chunk) => {
      controller?.sendToSettings("constdive:agent-install-log", { id, chunk });
    });
  });
  ipcMain.handle("constdive:agents-login", (event, id: CliAgentId) => {
    requireAuthorizedSender(event);
    return cliAgents!.openLogin(id);
  });
  ipcMain.handle("constdive:harness-status", (event) => {
    requireAuthorizedSender(event);
    return { connected: Boolean(bridgeClient?.isConnected()) };
  });
  ipcMain.handle("constdive:harness-open", async (event, tab?: string) => {
    requireAuthorizedSender(event);
    if (!bridgeClient?.isConnected()) return false;
    try {
      await bridgeClient.request("openSettings", [tab || "general"]);
      return true;
    } catch {
      return false;
    }
  });

  // Optional Const Account
  ipcMain.handle("constdive:account-get", (event) => {
    requireAuthorizedSender(event);
    return optionalAuth!.getSnapshot();
  });
  ipcMain.handle("constdive:account-sign-in", async (event) => {
    requireAuthorizedSender(event);
    return await optionalAuth!.signIn((snap) => {
      controller?.sendToSettings("constdive:account-updated", snap);
    });
  });
  ipcMain.handle("constdive:account-sign-out", (event) => {
    requireAuthorizedSender(event);
    const snap = optionalAuth!.signOut();
    controller?.sendToSettings("constdive:account-updated", snap);
    return snap;
  });

  // Harness + Standalone CLI Chat forwarding channels
  ipcMain.handle("conversations:get", async (event, id: string) => {
    requireAuthorizedSender(event);
    if (!id) return null;
    const localConvo = cliChatRunner?.getConversation(id);
    if (localConvo) return localConvo;
    if (!bridgeClient?.isConnected()) return null;
    try {
      return await bridgeClient.request("getConversation", [id]);
    } catch {
      return null;
    }
  });
  ipcMain.handle("conversations:save", async (event, convo: unknown) => {
    requireAuthorizedSender(event);
    if (
      convo &&
      typeof convo === "object" &&
      typeof (convo as any).id === "string" &&
      (cliChatRunner?.hasConversation((convo as any).id) ||
        ((convo as any).agentId && (convo as any).agentId !== "const-harness"))
    ) {
      return cliChatRunner?.saveConversation(convo as any) ?? false;
    }
    if (!bridgeClient?.isConnected()) return false;
    try {
      return await bridgeClient.request("saveConversation", [convo]);
    } catch {
      return false;
    }
  });
  ipcMain.handle(
    "agent:get-session-snapshot",
    async (event, conversationId: string, options?: { hydrate?: boolean }) => {
      requireAuthorizedSender(event);
      if (!conversationId) return null;
      const localSnap = cliChatRunner?.getSessionSnapshot(conversationId);
      if (localSnap) return localSnap;
      if (!bridgeClient?.isConnected()) return null;
      try {
        return await bridgeClient.request("getSessionSnapshot", [
          conversationId,
          options,
        ]);
      } catch {
        return null;
      }
    },
  );
  ipcMain.handle("agent:steer", async (event, payload: unknown) => {
    requireAuthorizedSender(event);
    if (
      payload &&
      typeof payload === "object" &&
      typeof (payload as any).conversationId === "string" &&
      cliChatRunner?.hasConversation((payload as any).conversationId)
    ) {
      return { success: false, notRunning: true };
    }
    if (!bridgeClient?.isConnected()) return { success: false, notRunning: true };
    try {
      return await bridgeClient.request("steerAgent", [payload]);
    } catch {
      return { success: false, notRunning: true };
    }
  });
  ipcMain.handle("agent:update-mode", async (event, payload: unknown) => {
    requireAuthorizedSender(event);
    if (
      payload &&
      typeof payload === "object" &&
      typeof (payload as any).conversationId === "string" &&
      cliChatRunner?.hasConversation((payload as any).conversationId)
    ) {
      const existing = cliChatRunner.getConversation((payload as any).conversationId);
      if (existing && (payload as any).mode) {
        return cliChatRunner.saveConversation({
          ...existing,
          mode: (payload as any).mode,
        });
      }
      return false;
    }
    if (!bridgeClient?.isConnected()) return false;
    try {
      return await bridgeClient.request("updateMode", [payload]);
    } catch {
      return false;
    }
  });

  ipcMain.handle(
    "file:save-attachment",
    async (
      event,
      payload: {
        conversationId?: string;
        name: string;
        sourcePath?: string;
        base64?: string;
      },
    ) => {
      requireAuthorizedSender(event);
      if (bridgeClient?.isConnected()) {
        try {
          return await bridgeClient.request("saveAttachment", [payload]);
        } catch {}
      }
      try {
        const dir = path.join(diveHomeDir, "attachments", payload.conversationId || "drafts");
        fs.mkdirSync(dir, { recursive: true });
        const safeName = path.basename(payload.name || "attachment").replace(/[^\w.\-]/g, "_");
        const target = path.join(dir, `${Date.now()}_${safeName}`);
        if (payload.sourcePath && fs.existsSync(payload.sourcePath)) {
          fs.copyFileSync(payload.sourcePath, target);
          return { success: true, path: target, filename: safeName };
        }
        if (payload.base64) {
          const raw = payload.base64.replace(/^data:[^;]+;base64,/, "");
          fs.writeFileSync(target, Buffer.from(raw, "base64"));
          return { success: true, path: target, filename: safeName };
        }
        return { success: false };
      } catch {
        return { success: false };
      }
    },
  );
  ipcMain.handle("file:extract-document-text", async (event, payload: unknown) => {
    requireAuthorizedSender(event);
    if (!bridgeClient?.isConnected()) return { success: false };
    try {
      return await bridgeClient.request("extractDocumentText", [payload]);
    } catch {
      return { success: false };
    }
  });
  ipcMain.handle("file:extract-pdf-text", async (event, payload: unknown) => {
    requireAuthorizedSender(event);
    if (!bridgeClient?.isConnected()) return { success: false };
    try {
      return await bridgeClient.request("extractPdfText", [payload]);
    } catch {
      return { success: false };
    }
  });
  ipcMain.handle("shell:open-path", async (event, targetPath: string) => {
    requireAuthorizedSender(event);
    if (typeof targetPath === "string" && targetPath.trim()) {
      return await shell.openPath(targetPath.trim());
    }
    return "";
  });
  ipcMain.handle("shell:open-external", async (event, url: string) => {
    requireAuthorizedSender(event);
    try {
      const parsed = new URL(String(url || "").trim());
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        await shell.openExternal(parsed.toString());
        return true;
      }
    } catch {}
    return false;
  });

  nativeTheme.on("updated", () => {
    controller?.syncTheme(nativeTheme.shouldUseDarkColors);
    skydiveController?.syncTheme(nativeTheme.shouldUseDarkColors ? "dark" : "light");
  });

  controller.init();
  skydiveController.init();
  bridgeClient.start();

  // Open Settings only if notch is explicitly disabled at startup so user has a visible surface.
  if (!controller.getConfig().enabled) {
    controller.openSettingsWindow("overview");
  }
});

app.on("window-all-closed", () => {
  // ConstDive stays alive in Tray / Notch until user chooses Quit ConstDive.
  if (isQuitting) {
    app.quit();
  }
});

app.on("before-quit", () => {
  isQuitting = true;
  cliChatRunner?.dispose();
  bridgeClient?.stop();
  optionalAuth?.dispose();
  void skydiveController?.shutdown();
  controller?.shutdown();
});
