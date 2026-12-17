import {
  globalShortcut,
  ipcMain,
  shell,
  type IpcMainInvokeEvent,
} from "electron";
import { SkydiveActionLogger } from "./action-logger";
import { openDesktopTarget } from "./app-opener";
import {
  buildPlannerSystemPrompt,
  buildPlannerUserPrompt,
  callVisionPlanner,
  isGuideAllowedCommand,
  isLoopbackEndpoint,
  mapImageToPhysical,
  mapPhysicalToOverlayDip,
  mapRectPhysicalToOverlayDip,
  parseDiveCommands,
  resolveChatUrl,
  runDecisionPrecheck,
  type DiveParsedCommand,
} from "./brain";
import { SkydiveConfigStore } from "./config-store";
import {
  sampleCirclePolyline,
  sampleRectPolyline,
  sampleSvgPathToPolylines,
} from "./drawing";
import {
  InstantCommandSession,
  resolveNumberedElement,
} from "./instant-commands";
import { SkydiveLiveClient } from "./live-client";
import { SkydiveModelManager } from "./model-manager";
import { SkydiveNativeEngine } from "./native-engine";
import { SkydiveOverlayManager } from "./overlay-manager";
import { evaluateSafetyGate } from "./safety-gate";
import type {
  SkydiveActionLogEntry,
  SkydiveCaptureOutput,
  SkydiveChatTurn,
  SkydiveCompletionNotice,
  SkydiveConfig,
  SkydiveHookEvent,
  SkydiveInputStep,
  SkydiveMode,
  SkydiveModelInstallState,
  SkydiveOverlayAnnotation,
  SkydivePendingApproval,
  SkydiveSecretSlot,
  SkydiveSecretsStatus,
  SkydiveSessionState,
  SkydiveStepLog,
  SkydiveTargetApp,
  SkydiveTtsEngine,
  SkydiveTtsVoiceOption,
  SkydiveUiaElement,
  SkydiveWindowEntry,
} from "./types";
import {
  SkydiveVoiceRuntime,
  type TtsSynthesisResult,
  type VoiceRuntimeStatus,
} from "./voice-runtime";

export interface SkydiveControllerDeps {
  diveHomeDir: string;
  getTheme: () => "dark" | "light";
  getLanguage: () => string;
  broadcastToApp: (channel: string, payload: unknown) => void;
  onFocusNotch?: () => void;
  onBlurNotch?: () => void;
  onOpenSettings?: (tab?: string) => void;
}

const DEFAULT_MAX_BRAIN_TURNS = 15;
const MAX_STEP_LOGS = 16;
const MAX_CHAT_TURNS = 30;
const CHROMIUM_LIKE_PROCESS_RE =
  /^(?:chrome|brave|msedge|opera|vivaldi|arc|chromium|electron|spotify|discord|slack|code|notion|figma|cursor|whatsapp)(?:\.exe)?$/i;

interface TurnExecutionContext {
  newAnnotations: SkydiveOverlayAnnotation[];
  finished: boolean;
  halted: boolean;
  mutated: boolean;
  needsInput: boolean;
  sessionStopped: boolean;
  answerSpeech: string;
  saySpeech: string;
  doneSpeech: string;
  summary: string;
  actionSigs: string[];
}
const VOICE_APPROVE_RE =
  /^(?:ya|iya|oke|ok|okay|lanjut|lanjutkan|izinkan|boleh|setuju|jalan|yes|yeah|allow|approve|confirm|go ahead)(?:\s+(?:sekali|once))?$/i;
const VOICE_DENY_RE =
  /^(?:tidak|nggak|enggak|gak|jangan|batal|batalkan|tolak|no|nope|cancel|deny|reject|stop|abort)$/i;

export class SkydiveController {
  private readonly configStore: SkydiveConfigStore;
  private readonly modelManager: SkydiveModelManager;
  private readonly voiceRuntime: SkydiveVoiceRuntime;
  private readonly overlay: SkydiveOverlayManager;
  private readonly actionLogger: SkydiveActionLogger;
  private readonly instantSession = new InstantCommandSession();
  private readonly engine: SkydiveNativeEngine;
  private readonly liveClient: SkydiveLiveClient;

  private config: SkydiveConfig;
  private state: SkydiveSessionState;
  private rawUiaElements: SkydiveUiaElement[] = [];
  private primaryPhysicalRect: [number, number, number, number] | null = null;
  private activeAssistantTurnId: string | null = null;
  private lastStepTimestamp = 0;
  private registeredHotkey: string | null = null;
  private annotationCleanupTimer: NodeJS.Timeout | null = null;
  private activeRunAbort: AbortController | null = null;
  private pendingApprovalResolve: ((allow: boolean) => void) | null = null;

  constructor(private readonly deps: SkydiveControllerDeps) {
    this.configStore = new SkydiveConfigStore(deps.diveHomeDir);
    this.modelManager = new SkydiveModelManager(deps.diveHomeDir);
    this.voiceRuntime = new SkydiveVoiceRuntime(this.modelManager, this.configStore);
    this.overlay = new SkydiveOverlayManager();
    this.actionLogger = new SkydiveActionLogger(deps.diveHomeDir);
    this.config = this.configStore.loadConfig();

    const metrics = this.overlay.getPrimaryDisplayMetrics();
    this.state = {
      active: false,
      paused: false,
      working: false,
      listening: false,
      continuousVoice: this.config.continuousVoice,
      mode: this.config.defaultMode,
      statusText: "",
      liveActionLabel: "",
      lastCommand: "",
      answerText: "",
      steps: [],
      turns: [],
      targetApp: null,
      pinnedTargetHwnd: null,
      missingConfig: null,
      ttsAudioUrl: null,
      completionNotice: null,
      displayOrigin: metrics.origin,
      scaleFactor: metrics.scaleFactor,
      showNumbers: false,
      uiaElements: [],
      annotations: [],
      pendingApproval: null,
      engineConnected: false,
      theme: deps.getTheme(),
      language: deps.getLanguage(),
    };

    this.liveClient = new SkydiveLiveClient({
      onTranscript: (text, final) => {
        const clean = text.trim();
        if (!clean) return;
        this.state.lastCommand = clean;
        if (final) {
          if (!this.activeAssistantTurnId) {
            this.beginUserAndAssistantTurns(clean, "voice");
          }
          this.pushStep("info", clean);
        }
        this.emitState();
      },
      onTextDelta: () => {
        this.state.liveActionLabel = "Streaming response...";
        this.emitState();
      },
      onTextDone: (full) => {
        void this.handleLiveReply(full);
      },
      onStatus: (msg) => {
        this.state.statusText = msg;
        this.emitState();
      },
      onError: (msg) => {
        this.state.working = false;
        this.state.liveActionLabel = "";
        this.pushStep("error", msg);
        this.finalizeAssistantTurn("error", msg);
        this.state.statusText = msg;
        this.emitState();
      },
      onClose: () => {
        this.state.working = false;
        this.state.liveActionLabel = "";
        this.emitState();
      },
    });

    this.engine = new SkydiveNativeEngine({
      onHookEvent: (event) => this.handleHookEvent(event),
      onExit: () => {
        this.state.engineConnected = false;
        if (this.state.active) {
          this.state.statusText = "Native engine disconnected";
          this.emitState();
        }
      },
    });
  }

  public init(): void {
    this.syncHotkey();
  }

  public getConfig(): SkydiveConfig {
    return { ...this.config };
  }

  public updateConfig(patch: Partial<SkydiveConfig>): SkydiveConfig {
    const prevHotkey = this.config.hotkey;
    const prevEnabled = this.config.enabled;
    this.config = this.configStore.saveConfig(patch);

    if (patch.defaultMode && !this.state.active) {
      this.state.mode = this.config.defaultMode;
    }
    if (patch.continuousVoice !== undefined) {
      this.state.continuousVoice = this.config.continuousVoice;
    }

    if (prevEnabled !== this.config.enabled || prevHotkey !== this.config.hotkey) {
      this.syncHotkey();
    }

    if (patch.enabled === false && this.state.active) {
      void this.stopSession("disabled");
    }

    if (this.state.active && this.engine.isRunning()) {
      void this.engine.armHooks(
        Boolean(this.config.escTwiceKill || this.config.takeoverOnMouseMove),
        this.state.mode === "drive" && this.state.working,
      );
    }

    this.deps.broadcastToApp("skydive:config-updated", this.getConfig());
    return this.getConfig();
  }

  public getSecretsStatus(): SkydiveSecretsStatus {
    return this.configStore.getSecretsStatus();
  }

  public setSecret(slot: SkydiveSecretSlot, value: string): SkydiveSecretsStatus {
    return this.configStore.setSecret(slot, value);
  }

  public listModels(): SkydiveModelInstallState[] {
    return this.modelManager.listModels();
  }

  public async downloadModel(id: string): Promise<SkydiveModelInstallState> {
    return await this.modelManager.downloadModel(id, (progressState) => {
      this.deps.broadcastToApp("skydive:model-progress", progressState);
    });
  }

  public cancelDownload(id: string): boolean {
    return this.modelManager.cancelDownload(id);
  }

  public deleteModel(id: string): boolean {
    return this.modelManager.deleteModel(id);
  }

  public getVoiceStatus(): VoiceRuntimeStatus {
    return this.voiceRuntime.getRuntimeStatus();
  }

  public async listTtsVoices(override?: {
    engine?: SkydiveTtsEngine;
    model?: string;
  }): Promise<SkydiveTtsVoiceOption[]> {
    return await this.voiceRuntime.listTtsVoices(this.config, override);
  }

  public async testTts(text: string): Promise<TtsSynthesisResult> {
    return await this.voiceRuntime.synthesizeText(text, this.config);
  }

  public syncTheme(theme: "dark" | "light"): void {
    this.state.theme = theme;
    if (this.state.active) {
      this.emitState();
    }
  }

  public syncLanguage(language: string): void {
    this.state.language = language;
    if (this.state.active) {
      this.emitState();
    }
  }

  public getState(): SkydiveSessionState {
    return {
      ...this.state,
      steps: [...this.state.steps],
      turns: this.state.turns.map((turn) => ({
        ...turn,
        steps: turn.steps ? [...turn.steps] : undefined,
      })),
      uiaElements: [...this.state.uiaElements],
      annotations: [...this.state.annotations],
    };
  }

  public isOverlaySender(event: IpcMainInvokeEvent): boolean {
    const win = this.overlay.getWindow();
    return Boolean(
      win &&
        !win.isDestroyed() &&
        win.webContents === event.sender &&
        event.senderFrame === event.sender.mainFrame,
    );
  }

  public async startSession(): Promise<SkydiveSessionState> {
    this.instantSession.reset();
    this.abortRunInternal();
    this.primaryPhysicalRect = null;
    const metrics = this.overlay.getPrimaryDisplayMetrics();

    this.state = {
      ...this.state,
      active: true,
      paused: false,
      working: false,
      listening: false,
      continuousVoice: this.config.continuousVoice,
      mode: this.config.defaultMode,
      statusText: "",
      liveActionLabel: "",
      missingConfig: null,
      ttsAudioUrl: null,
      completionNotice: null,
      displayOrigin: metrics.origin,
      scaleFactor: metrics.scaleFactor,
      pendingApproval: null,
      theme: this.deps.getTheme(),
      language: this.deps.getLanguage(),
    };

    try {
      await this.engine.ensureStarted();
      await this.engine.setMode(this.state.mode);
      if (this.config.escTwiceKill || this.config.takeoverOnMouseMove) {
        await this.engine.armHooks(true, false).catch(() => {});
      }
      const phys = await this.getPrimaryPhysicalMetrics();
      this.state.displayOrigin = phys.origin;
      this.state.scaleFactor = phys.scaleFactor;
      this.state.engineConnected = true;
      await this.refreshTargetApp();
      this.actionLogger.log({
        event: "session_started",
        mode: this.state.mode,
        detail: `Display ${phys.bounds.join("x")} scale=${phys.scaleFactor}`,
        ok: true,
      });
    } catch (err) {
      this.state.engineConnected = false;
      this.state.statusText =
        err instanceof Error ? err.message : "Native Skydive engine unavailable";
      this.actionLogger.log({
        event: "session_start_error",
        mode: this.state.mode,
        detail: this.state.statusText,
        ok: false,
      });
    }

    this.overlay.open(this.getState());
    this.emitState();
    this.deps.onFocusNotch?.();
    return this.getState();
  }

  public async stopSession(reason?: string): Promise<SkydiveSessionState> {
    this.instantSession.reset();
    this.abortRunInternal();
    this.voiceRuntime.stopSpeaking();
    this.deps.broadcastToApp("skydive:sapi-speaking", false);
    this.deps.broadcastToApp("skydive:stop-listening", true);
    this.liveClient.close();
    this.clearAnnotationTimer();
    this.resolvePendingApproval(false);
    this.primaryPhysicalRect = null;
    if (this.activeAssistantTurnId) {
      this.finalizeAssistantTurn("stopped", "Session closed");
    }
    this.activeAssistantTurnId = null;

    if (this.engine.isRunning()) {
      await this.engine.releaseAll().catch(() => {});
      await this.engine.armHooks(false, false).catch(() => {});
      await this.engine.stop().catch(() => {});
    }

    this.actionLogger.log({
      event: "session_stopped",
      mode: this.state.mode,
      detail: reason || "user",
      ok: true,
    });

    this.overlay.close();
    this.rawUiaElements = [];
    this.state = {
      ...this.state,
      active: false,
      paused: false,
      working: false,
      listening: false,
      showNumbers: false,
      pinnedTargetHwnd: null,
      uiaElements: [],
      annotations: [],
      pendingApproval: null,
      missingConfig: null,
      ttsAudioUrl: null,
      liveActionLabel: "",
      engineConnected: false,
      lastEvent: reason,
      statusText: "",
    };
    this.deps.broadcastToApp("skydive:stop-listening", true);
    this.emitState();
    return this.getState();
  }

  public async toggleSession(): Promise<SkydiveSessionState> {
    if (this.state.active) {
      return await this.stopSession("toggle_off");
    }
    return await this.startSession();
  }

  public async setMode(mode: SkydiveMode): Promise<SkydiveSessionState> {
    this.state.mode = mode;
    this.state.paused = false;
    // Persist chosen mode so reopening Dive or restarting never snaps back to Guide.
    this.config = this.configStore.saveConfig({ defaultMode: mode });
    this.deps.broadcastToApp("skydive:config-updated", this.getConfig());
    if (this.engine.isRunning()) {
      await this.engine.setMode(mode).catch(() => {});
      await this.engine
        .armHooks(
          Boolean(this.config.escTwiceKill || this.config.takeoverOnMouseMove),
          mode === "drive" && this.state.working,
        )
        .catch(() => {});
    }
    this.pushStep("info", `Mode: ${mode}`);
    this.actionLogger.log({ event: "mode_changed", mode, ok: true });
    this.emitState();
    return this.getState();
  }

  public setListening(listening: boolean): SkydiveSessionState {
    const next = Boolean(listening);
    this.state.listening = next;
    this.emitState();
    if (next && this.config.aiPath === "live" && !this.liveClient.isConnected()) {
      void this.ensureLiveConnectedForVoice();
    }
    return this.getState();
  }

  private async ensureLiveConnectedForVoice(): Promise<void> {
    const apiKey = this.configStore.getSecret("liveApiKey");
    if (!this.config.liveModel.trim() || !apiKey) return;
    try {
      await this.engine.ensureStarted();
      const phys = await this.getPrimaryPhysicalMetrics();
      const capWidth = Math.min(1280, phys.bounds[2]);
      const capHeight = Math.round((phys.bounds[3] * capWidth) / Math.max(1, phys.bounds[2]));
      const sys = buildPlannerSystemPrompt(
        this.state.mode,
        capWidth,
        capHeight,
        this.deps.getLanguage(),
      );
      await this.liveClient.connect(this.config, apiKey, sys);
      const cap = await this.engine.capture({
        display: 1,
        maxWidth: 1280,
        quality: 0.65,
        force: true,
        privatePid: this.config.privateAppPid ?? undefined,
      });
      if (cap.jpeg_base64) {
        this.liveClient.sendFrame(cap.jpeg_base64);
      }
    } catch (err) {
      this.pushStep("error", err instanceof Error ? err.message : String(err));
      this.emitState();
    }
  }

  public setContinuousVoice(enabled: boolean): SkydiveSessionState {
    const clean = Boolean(enabled);
    this.state.continuousVoice = clean;
    this.config = this.configStore.saveConfig({ continuousVoice: clean });
    this.deps.broadcastToApp("skydive:config-updated", this.getConfig());
    this.emitState();
    return this.getState();
  }

  public async pinTargetWindow(hwnd: number | null): Promise<SkydiveSessionState> {
    this.state.pinnedTargetHwnd = hwnd && Number.isFinite(hwnd) ? hwnd : null;
    await this.refreshTargetApp();
    this.actionLogger.log({
      event: "target_window_pinned",
      mode: this.state.mode,
      detail: this.state.targetApp
        ? `${this.state.targetApp.processName} (HWND ${this.state.targetApp.hwnd})`
        : "Auto",
      ok: true,
    });
    this.emitState();
    return this.getState();
  }

  public async speakText(text: string): Promise<boolean> {
    const clean = text.trim();
    if (!clean || this.config.ttsEngine === "off") return false;
    await this.dispatchSpeech(clean);
    return true;
  }

  public stopSpeaking(): boolean {
    this.voiceRuntime.stopSpeaking();
    this.deps.broadcastToApp("skydive:sapi-speaking", false);
    this.deps.broadcastToApp("skydive:stop-audio", true);
    return true;
  }

  public getRecentLogs(limit = 30): SkydiveActionLogEntry[] {
    return this.actionLogger.getRecent(limit);
  }

  public async openLogFile(): Promise<string> {
    const logPath = this.actionLogger.ensureExists();
    await shell.openPath(logPath);
    return logPath;
  }

  public sendLiveAudio(pcm16Base64: string, sampleRate = 16000): boolean {
    if (this.config.aiPath !== "live" || !this.liveClient.isConnected()) {
      return false;
    }
    this.liveClient.sendPcm16Audio(pcm16Base64, sampleRate);
    return true;
  }

  public async transcribeAudio(
    samplesInput: Float32Array | number[],
    sampleRate = 16000,
  ): Promise<SkydiveSessionState> {
    const samples =
      samplesInput instanceof Float32Array
        ? samplesInput
        : new Float32Array(samplesInput);
    if (samples.length < 800) {
      if (!this.state.continuousVoice) {
        this.state.listening = false;
      }
      this.emitState();
      return this.getState();
    }

    if (
      this.config.sttEngine === "sherpa-onnx" &&
      !this.modelManager.getInstalledModelDir(this.config.sttModel)
    ) {
      this.state.listening = false;
      this.state.missingConfig = "stt";
      const msg =
        "Local speech model is not downloaded yet. Open Voice Settings to download Whisper/Zipformer (or switch STT to Cloud API).";
      this.state.answerText = msg;
      this.pushAssistantMessage(msg, "error", "stt");
      this.pushStep("error", "Local STT model not installed");
      this.emitNotice("error", "STT", msg);
      this.emitState();
      return this.getState();
    }

    const wasWorking = this.state.working;
    this.state.working = true;
    this.state.statusText = "Transcribing audio...";
    this.state.liveActionLabel = "Transcribing voice...";
    this.emitState();

    const sttRes = await this.voiceRuntime.transcribePcm16(
      samples,
      sampleRate,
      this.config,
    );
    if (!sttRes.ok) {
      this.state.working = wasWorking;
      this.state.liveActionLabel = "";
      const errMsg = sttRes.error || "Speech recognition failed";
      this.state.answerText = errMsg;
      this.pushAssistantMessage(errMsg, "error");
      this.pushStep("error", errMsg);
      this.emitNotice("error", "STT", errMsg);
      this.actionLogger.log({ event: "stt_error", detail: errMsg, ok: false });
      this.emitState();
      return this.getState();
    }

    const transcript = sttRes.text.trim();
    if (!transcript) {
      this.state.working = wasWorking;
      this.state.liveActionLabel = "";
      this.state.statusText = "No speech detected";
      this.emitState();
      return this.getState();
    }

    // Voice confirmation shortcuts when SafetyGate approval card is pending
    const normalizedVoice = transcript.replace(/[.!?,]+$/g, "").trim();
    if (this.state.pendingApproval) {
      if (VOICE_APPROVE_RE.test(normalizedVoice)) {
        this.state.working = wasWorking;
        this.state.liveActionLabel = "";
        this.actionLogger.log({ event: "voice_approval", detail: `Allowed: ${transcript}`, ok: true });
        return await this.resolveApproval(this.state.pendingApproval.id, true);
      }
      if (VOICE_DENY_RE.test(normalizedVoice)) {
        this.state.working = false;
        this.state.liveActionLabel = "";
        this.actionLogger.log({ event: "voice_approval", detail: `Denied: ${transcript}`, ok: true });
        return await this.resolveApproval(this.state.pendingApproval.id, false);
      }
    }

    this.state.lastCommand = transcript;
    this.state.working = false;
    this.actionLogger.log({ event: "voice_transcript", mode: this.state.mode, detail: transcript, ok: true });
    this.emitState();

    return await this.runCommand(transcript, "voice");
  }

  public async showNumbers(visible?: boolean): Promise<SkydiveSessionState> {
    const nextVisible = visible ?? !this.state.showNumbers;
    if (!nextVisible) {
      this.state.showNumbers = false;
      this.rawUiaElements = [];
      this.state.uiaElements = [];
      this.emitState();
      return this.getState();
    }

    try {
      await this.engine.ensureStarted();
      const target = await this.refreshTargetApp();
      const els = await this.engine.uiaSnapshot({
        maxNodes: 48,
        includeValues: false,
        privatePid: this.config.privateAppPid ?? undefined,
        excludePid: process.pid,
        targetHwnd: target?.hwnd,
      });
      this.rawUiaElements = els;
      const phys = await this.getPrimaryPhysicalMetrics();
      this.state.displayOrigin = phys.origin;
      this.state.scaleFactor = phys.scaleFactor;
      this.state.uiaElements = els.map((el) => ({
        ...el,
        rect: mapRectPhysicalToOverlayDip(el.rect, phys.origin, phys.scaleFactor),
      }));
      this.state.engineConnected = true;
      this.state.showNumbers = true;
      this.pushStep("info", `#1..#${els.length} UI elements`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.pushStep("error", msg);
      this.state.statusText = msg;
    }

    if (this.state.active) {
      this.overlay.open(this.getState());
    }
    this.emitState();
    return this.getState();
  }

  public annotate(items: SkydiveOverlayAnnotation[]): SkydiveSessionState {
    const now = Date.now();
    this.state.annotations = items.map((a) => ({
      ...a,
      expiresAt: a.expiresAt ?? now + 8000,
    }));
    this.scheduleAnnotationCleanup();
    if (this.state.active) {
      this.overlay.open(this.getState());
    }
    this.emitState();
    return this.getState();
  }

  public clearAnnotations(): SkydiveSessionState {
    this.clearAnnotationTimer();
    this.state.annotations = [];
    this.emitState();
    return this.getState();
  }

  public clearResponse(): SkydiveSessionState {
    this.activeAssistantTurnId = null;
    this.state.answerText = "";
    this.state.steps = [];
    this.state.turns = [];
    this.state.missingConfig = null;
    this.state.ttsAudioUrl = null;
    this.state.completionNotice = null;
    this.state.liveActionLabel = "";
    this.state.statusText = "";
    this.emitState();
    return this.getState();
  }

  public abortRun(): SkydiveSessionState {
    this.abortRunInternal();
    this.voiceRuntime.stopSpeaking();
    this.deps.broadcastToApp("skydive:sapi-speaking", false);
    this.deps.broadcastToApp("skydive:stop-audio", true);
    this.resolvePendingApproval(false);
    this.state.working = false;
    this.state.liveActionLabel = "";
    this.state.statusText = "Stopped";
    if (this.activeAssistantTurnId) {
      this.finalizeAssistantTurn("stopped", "Stopped");
      this.activeAssistantTurnId = null;
    }
    void this.setHooksBusy(false);
    if (this.engine.isRunning()) {
      void this.engine.releaseAll().catch(() => {});
    }
    this.actionLogger.log({ event: "run_aborted", mode: this.state.mode, ok: true });
    this.emitState();
    return this.getState();
  }

  public openSettings(tab = "skydive"): boolean {
    this.deps.onOpenSettings?.(tab);
    return true;
  }

  public async runCommand(
    rawText: string,
    source: "text" | "voice" = "text",
  ): Promise<SkydiveSessionState> {
    const text = rawText.trim();
    if (!text) return this.getState();

    if (!this.state.active) {
      await this.startSession();
    }

    // Stop any previous active run & speech before starting the new turn
    this.abortRunInternal();
    if (this.activeAssistantTurnId) {
      this.finalizeAssistantTurn("stopped", "Interrupted");
    }
    this.voiceRuntime.stopSpeaking();
    this.deps.broadcastToApp("skydive:sapi-speaking", false);
    this.deps.broadcastToApp("skydive:stop-audio", true);

    this.state.lastCommand = text;
    this.state.missingConfig = null;
    this.state.ttsAudioUrl = null;
    this.state.completionNotice = null;
    this.state.paused = false;
    this.actionLogger.log({
      event: "command_received",
      mode: this.state.mode,
      detail: `[${source}] ${text}`,
      ok: true,
    });

    const parsed = this.instantSession.parse(text);
    if (parsed) {
      this.beginUserAndAssistantTurns(text, source);
      this.emitState();
      return await this.executeInstantCommand(parsed);
    }

    this.beginUserAndAssistantTurns(text, source);
    this.emitState();

    // Full AI Dive execution (Live WebSocket or Modular Vision+UIA Planner)
    const abort = new AbortController();
    this.activeRunAbort = abort;

    if (this.config.aiPath === "live") {
      return await this.runLiveTurn(text, abort.signal);
    }
    return await this.runModularBrainLoop(text, abort.signal);
  }

  public async resolveApproval(id: string, allow: boolean): Promise<SkydiveSessionState> {
    const pending = this.state.pendingApproval;
    if (!pending || pending.id !== id) {
      this.emitState();
      return this.getState();
    }
    this.resolvePendingApproval(allow);
    this.emitState();
    return this.getState();
  }

  public async pingEngine(): Promise<{ ok: boolean; mode: SkydiveMode }> {
    const res = await this.engine.ping();
    this.state.engineConnected = res.ok;
    return res;
  }

  public async listWindows(): Promise<SkydiveWindowEntry[]> {
    return await this.engine.listWindows();
  }

  public async testCapture(): Promise<SkydiveCaptureOutput> {
    return await this.engine.capture({
      display: 1,
      force: true,
      privatePid: this.config.privateAppPid ?? undefined,
    });
  }

  public async testUiaSnapshot(): Promise<SkydiveUiaElement[]> {
    const target = await this.refreshTargetApp();
    return await this.engine.uiaSnapshot({
      maxNodes: 40,
      includeValues: false,
      privatePid: this.config.privateAppPid ?? undefined,
      excludePid: process.pid,
      targetHwnd: target?.hwnd,
    });
  }

  public async shutdown(): Promise<void> {
    this.unregisterHotkey();
    this.clearAnnotationTimer();
    this.voiceRuntime.dispose();
    await this.stopSession("shutdown");
  }

  private async getPrimaryPhysicalMetrics(): Promise<{
    bounds: [number, number, number, number];
    origin: [number, number];
    scaleFactor: number;
  }> {
    const dipMetrics = this.overlay.getPrimaryDisplayMetrics();
    if (!this.primaryPhysicalRect && this.engine.isRunning()) {
      try {
        const monitors = await this.engine.listMonitors();
        const primary = monitors.find((m) => m.primary) || monitors[0];
        if (primary && primary.rect[2] > 0 && primary.rect[3] > 0) {
          this.primaryPhysicalRect = primary.rect;
        }
      } catch {}
    }
    const bounds = this.primaryPhysicalRect || dipMetrics.physicalBounds;
    return {
      bounds,
      origin: [bounds[0], bounds[1]],
      scaleFactor: dipMetrics.scaleFactor,
    };
  }

  private async refreshTargetApp(): Promise<SkydiveTargetApp | null> {
    if (!this.engine.isRunning()) return this.state.targetApp;
    try {
      if (this.state.pinnedTargetHwnd) {
        const windows = await this.engine.listWindows().catch(() => [] as SkydiveWindowEntry[]);
        const pinned = windows.find((w) => w.hwnd === this.state.pinnedTargetHwnd);
        if (pinned) {
          this.state.targetApp = {
            hwnd: pinned.hwnd,
            pid: pinned.pid,
            title: pinned.title || pinned.process_name,
            processName: pinned.process_name,
            rect: pinned.rect,
          };
          return this.state.targetApp;
        }
        this.state.pinnedTargetHwnd = null;
      }

      const entry = await this.engine.activeTarget({
        excludePid: process.pid,
        privatePid: this.config.privateAppPid ?? undefined,
      });
      if (entry) {
        this.state.targetApp = {
          hwnd: entry.hwnd,
          pid: entry.pid,
          title: entry.title || entry.process_name,
          processName: entry.process_name,
          rect: entry.rect,
        };
      }
      return this.state.targetApp;
    } catch {
      return this.state.targetApp;
    }
  }

  private async executeInstantCommand(
    parsed: NonNullable<ReturnType<InstantCommandSession["parse"]>>,
  ): Promise<SkydiveSessionState> {
    if (parsed.kind === "stop") {
      return await this.stopSession("user_stop");
    }
    if (parsed.kind === "mode") {
      await this.setMode(parsed.mode);
      this.finalizeAssistantTurn("done", parsed.summary);
      this.emitState();
      return this.getState();
    }
    if (parsed.kind === "show_numbers") {
      await this.showNumbers(parsed.visible);
      this.finalizeAssistantTurn("done", parsed.summary);
      this.emitState();
      return this.getState();
    }

    if (parsed.kind === "click_number") {
      if (this.rawUiaElements.length === 0) {
        await this.showNumbers(true);
      }
      const target = resolveNumberedElement(this.rawUiaElements, parsed.index);
      if (!target) {
        this.state.statusText = `Control #${parsed.index} not found`;
        this.pushStep("error", this.state.statusText);
        this.finalizeAssistantTurn("error", this.state.statusText);
        this.emitState();
        return this.getState();
      }
      const cx = Math.round(target.rect[0] + target.rect[2] / 2);
      const cy = Math.round(target.rect[1] + target.rect[3] / 2);

      if (this.state.mode === "guide" || this.state.mode === "dry_run") {
        const dip = mapPhysicalToOverlayDip(
          cx,
          cy,
          this.state.displayOrigin,
          this.state.scaleFactor,
        );
        const radius = Math.max(
          20,
          Math.min(44, Math.round(Math.max(target.rect[2], target.rect[3]) / (2 * this.state.scaleFactor)) + 8),
        );
        this.annotate([
          {
            id: `guide-${Date.now()}`,
            kind: "circle",
            x: dip.x,
            y: dip.y,
            radius,
            label: `#${parsed.index} ${target.name || target.role}`,
          },
        ]);
        const guideMsg = `Highlighted #${parsed.index} (${target.name || target.role})`;
        this.pushStep("guide", guideMsg);
        this.finalizeAssistantTurn("done", guideMsg);
        this.emitState();
        return this.getState();
      }

      const gate = evaluateSafetyGate(
        {
          mode: this.state.mode,
          actionKind: this.state.mode === "background" ? "uia_act" : "input_steps",
          uiaAction: "invoke",
          targetName: target.name || target.role,
          steps: [{ type: "click", x: cx, y: cy }],
        },
        this.config,
      );
      if (gate.decision === "deny") {
        this.pushStep("error", gate.reason);
        this.finalizeAssistantTurn("error", gate.reason);
        this.emitState();
        return this.getState();
      }
      if (gate.decision === "confirm") {
        const allowed = await this.waitForApproval(
          `Confirm action on #${parsed.index}`,
          gate.reason,
          target.name || target.role,
        );
        if (!allowed) {
          this.pushStep("info", "Cancelled");
          this.finalizeAssistantTurn("stopped", "Cancelled");
          this.emitState();
          return this.getState();
        }
      }

      try {
        if (this.state.mode === "background") {
          await this.engine.uiaAct(target.handle, "invoke");
        } else {
          await this.executeDriveInput([{ type: "click", x: cx, y: cy, button: "left" }]);
        }
        const okMsg = `Activated #${parsed.index} (${target.name || target.role})`;
        this.pushStep("action", okMsg);
        this.finalizeAssistantTurn("done", okMsg);
        this.emitNotice("done", "Dive", okMsg);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.pushStep("error", errMsg);
        this.finalizeAssistantTurn("error", errMsg);
        this.emitNotice("error", "Dive", errMsg);
      }
      this.state.liveActionLabel = "";
      this.emitState();
      return this.getState();
    }

    // Background mode uses non-intrusive UIA (#N) controls and does not send cursor/keyboard shortcuts.
    if (this.state.mode === "background") {
      const msg =
        "Background mode uses #N UI controls without moving your cursor. Switch to Drive mode to send scroll or keyboard shortcuts.";
      this.state.answerText = msg;
      this.pushStep("guide", parsed.summary);
      this.finalizeAssistantTurn("done", msg);
      this.emitState();
      return this.getState();
    }

    // Scroll / zoom / tab / edit
    await this.refreshTargetApp();
    let steps: SkydiveInputStep[];
    let targetName = parsed.summary;
    if (parsed.kind === "scroll") {
      const targetRect = this.state.targetApp?.rect || [0, 0, 1920, 1080];
      const cx = Math.round(targetRect[0] + targetRect[2] / 2);
      const cy = Math.round(targetRect[1] + targetRect[3] / 2);
      steps = [{ type: "scroll", x: cx, y: cy, dy: parsed.dy }];
      targetName = parsed.targetName;
    } else {
      steps = parsed.steps;
      if (parsed.kind === "tab" && parsed.targetName) {
        targetName = parsed.targetName;
      }
    }

    const gate = evaluateSafetyGate(
      {
        mode: this.state.mode,
        actionKind: "input_steps",
        targetName,
        steps,
      },
      this.config,
    );

    if (gate.decision === "deny") {
      const msg =
        gate.reason === "GUIDE_MODE_INPUT_BLOCKED"
          ? `Guide mode blocks OS input for "${parsed.summary}". Switch to Drive to send shortcuts/scroll.`
          : gate.reason;
      this.state.answerText = msg;
      this.pushStep("guide", parsed.summary);
      this.finalizeAssistantTurn("done", msg);
      this.emitState();
      return this.getState();
    }

    if (gate.decision === "confirm") {
      const allowed = await this.waitForApproval(parsed.summary, gate.reason, targetName);
      if (!allowed) {
        this.pushStep("info", "Cancelled");
        this.finalizeAssistantTurn("stopped", "Cancelled");
        this.emitState();
        return this.getState();
      }
    }

    try {
      this.state.liveActionLabel = parsed.summary;
      await this.executeDriveInput(steps);
      this.pushStep("action", parsed.summary);
      this.finalizeAssistantTurn("done", parsed.summary);
      this.emitNotice("done", "Dive", parsed.summary);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.pushStep("error", errMsg);
      this.finalizeAssistantTurn("error", errMsg);
      this.emitNotice("error", "Dive", errMsg);
    }
    this.state.liveActionLabel = "";
    this.emitState();
    return this.getState();
  }

  private async runLiveTurn(text: string, signal: AbortSignal): Promise<SkydiveSessionState> {
    const apiKey = this.configStore.getSecret("liveApiKey");
    if (!this.config.liveModel.trim() || !apiKey) {
      this.state.missingConfig = "ai";
      const msg =
        "Configure your Live WebSocket model and API key in Settings → Skydive & AI.";
      this.state.answerText = msg;
      this.pushStep("error", "Missing Live model or API key");
      this.finalizeAssistantTurn("error", msg, "ai");
      this.emitState();
      return this.getState();
    }

    this.state.working = true;
    this.state.answerText = "";
    this.state.steps = [];
    this.state.liveActionLabel = "Connecting Live session...";
    this.emitState();

    try {
      await this.engine.ensureStarted();
      const phys = await this.getPrimaryPhysicalMetrics();
      if (!this.liveClient.isConnected()) {
        const capWidth = Math.min(1280, phys.bounds[2]);
        const capHeight = Math.round((phys.bounds[3] * capWidth) / Math.max(1, phys.bounds[2]));
        const sys = buildPlannerSystemPrompt(
          this.state.mode,
          capWidth,
          capHeight,
          this.deps.getLanguage(),
        );
        this.pushStep("info", "Connecting Live session...");
        this.emitState();
        await this.liveClient.connect(this.config, apiKey, sys);
      }
      if (signal.aborted) return this.getState();

      this.state.liveActionLabel = "Streaming screen & audio...";
      const cap = await this.engine.capture({
        display: 1,
        maxWidth: 1280,
        quality: 0.65,
        force: true,
        privatePid: this.config.privateAppPid ?? undefined,
      });
      if (cap.jpeg_base64) {
        this.liveClient.sendFrame(cap.jpeg_base64);
      }
      this.liveClient.sendText(text);
      this.pushStep("info", "Sent to Live stream");
    } catch (err) {
      this.state.working = false;
      this.state.liveActionLabel = "";
      const msg = err instanceof Error ? err.message : String(err);
      this.state.answerText = msg;
      this.pushStep("error", msg);
      this.finalizeAssistantTurn("error", msg);
      this.emitNotice("error", "Dive", msg);
    }

    this.emitState();
    return this.getState();
  }

  private async handleLiveReply(raw: string): Promise<void> {
    this.state.working = false;
    this.state.liveActionLabel = "";
    this.state.answerText = "";
    const cmds = parseDiveCommands(raw);
    const phys = await this.getPrimaryPhysicalMetrics();
    const capWidth = Math.min(1280, phys.bounds[2]);
    const capHeight = Math.round((phys.bounds[3] * capWidth) / Math.max(1, phys.bounds[2]));
    const outcome = await this.applyCommands(
      cmds,
      capWidth,
      capHeight,
      phys.bounds,
      phys.origin,
      phys.scaleFactor,
    );
    this.finalizeAssistantTurn("done", this.state.answerText || outcome.summary || "Done");
    this.emitNotice("done", "Dive", this.state.answerText || outcome.summary || "Done");
    this.emitState();
  }

  private async runModularBrainLoop(
    userQuery: string,
    signal: AbortSignal,
  ): Promise<SkydiveSessionState> {
    const model = this.config.plannerModel.trim();
    const apiKey = this.configStore.getSecret("plannerApiKey");
    const endpoint = resolveChatUrl(this.config.plannerProvider, this.config.plannerEndpoint);
    const needsKey = endpoint ? !isLoopbackEndpoint(endpoint) : true;

    if (!model || (!apiKey && needsKey) || !endpoint) {
      this.state.missingConfig = "ai";
      const msg = !model
        ? "No AI planner model is set yet. Click Configure AI below to enter a model name and API key."
        : "Planner API key is missing. Click Configure AI below to save your encrypted API key.";
      this.state.answerText = msg;
      this.pushStep("error", "AI planner not configured");
      this.finalizeAssistantTurn("error", msg, "ai");
      this.emitNotice("error", "Dive", msg);
      this.emitState();
      return this.getState();
    }

    this.state.working = true;
    this.state.answerText = "";
    this.state.steps = [];
    this.state.liveActionLabel = "Preparing...";
    await this.setHooksBusy(this.state.mode === "drive");
    this.emitState();

    const historyNotes: string[] = [];
    let finalSummary = "";
    let turnStatus: "done" | "error" | "stopped" | "needs_input" = "done";

    try {
      if (this.config.decisionAiEnabled) {
        const decisionKey = this.configStore.getSecret("decisionApiKey") || apiKey;
        const pre = await runDecisionPrecheck(userQuery, this.config, decisionKey, signal);
        if (!pre.forAssistant) {
          this.state.working = false;
          this.state.liveActionLabel = "";
          this.pushStep("info", pre.reason || "Skipped");
          this.finalizeAssistantTurn("done", pre.reason || "Skipped");
          this.emitState();
          return this.getState();
        }
      }

      await this.engine.ensureStarted();
      const phys = await this.getPrimaryPhysicalMetrics();
      this.state.displayOrigin = phys.origin;
      this.state.scaleFactor = phys.scaleFactor;

      const maxTurns = Math.max(
        4,
        Math.min(40, Math.round(this.config.maxBrainTurns || DEFAULT_MAX_BRAIN_TURNS)),
      );
      const recentConversation = this.buildRecentConversation();
      let prevTurnSig = "";
      let repeatTurnCount = 0;

      for (let turn = 0; turn < maxTurns; turn++) {
        if (signal.aborted || !this.state.active || this.state.paused) {
          turnStatus = "stopped";
          break;
        }

        const target = await this.refreshTargetApp();
        this.state.liveActionLabel =
          turn === 0 ? "Reading screen..." : `Step ${turn + 1}: Capturing...`;
        this.pushStep("info", this.state.liveActionLabel);
        this.emitState();

        const [cap, uia] = await Promise.all([
          this.engine.capture({
            display: 1,
            maxWidth: 1280,
            quality: 0.65,
            force: true,
            privatePid: this.config.privateAppPid ?? undefined,
          }),
          this.engine
            .uiaSnapshot({
              maxNodes: 60,
              includeValues: false,
              privatePid: this.config.privateAppPid ?? undefined,
              excludePid: process.pid,
              targetHwnd: target?.hwnd,
            })
            .catch(() => [] as SkydiveUiaElement[]),
        ]);

        if (signal.aborted) {
          turnStatus = "stopped";
          break;
        }
        if (!cap.jpeg_base64) {
          throw new Error("Screen capture returned no frame");
        }

        this.rawUiaElements = uia;
        this.state.uiaElements = uia.map((el) => ({
          ...el,
          rect: mapRectPhysicalToOverlayDip(el.rect, phys.origin, phys.scaleFactor),
        }));

        const sysPrompt = buildPlannerSystemPrompt(
          this.state.mode,
          cap.width,
          cap.height,
          this.deps.getLanguage(),
        );
        const usrPrompt = buildPlannerUserPrompt(
          userQuery,
          target,
          uia,
          historyNotes,
          phys.bounds,
          cap.width,
          cap.height,
          recentConversation,
        );

        this.state.liveActionLabel = "Thinking...";
        this.emitState();

        const ctx = this.createTurnContext();
        let streamedCmdCount = 0;
        let streamQueue = Promise.resolve();
        let plannerError: unknown = null;

        let rawReply = "";
        try {
          rawReply = await callVisionPlanner({
            config: this.config,
            apiKey,
            systemPrompt: sysPrompt,
            userPrompt: usrPrompt,
            jpegBase64: cap.jpeg_base64,
            signal,
            onLine: (_line, cmd) => {
              if (!cmd || signal.aborted) return;
              streamedCmdCount += 1;
              const liveLabel = describeCommandShort(cmd);
              if (liveLabel) {
                this.state.liveActionLabel = liveLabel;
                this.emitState();
              }
              streamQueue = streamQueue
                .then(async () => {
                  if (ctx.halted || ctx.sessionStopped || signal.aborted) return;
                  await this.executeSingleCommand(
                    cmd,
                    ctx,
                    cap.width,
                    cap.height,
                    phys.bounds,
                    phys.origin,
                    phys.scaleFactor,
                    historyNotes,
                    signal,
                  );
                  if (ctx.newAnnotations.length > 0) {
                    this.annotate([...ctx.newAnnotations]);
                  }
                })
                .catch((err) => {
                  const errMsg = err instanceof Error ? err.message : String(err);
                  this.pushStep("error", errMsg);
                  historyNotes.push(`Stream command error: ${errMsg}`);
                });
            },
          });
        } catch (err) {
          plannerError = err;
        }

        // Always drain queued streamed commands before handling errors or continuing
        await streamQueue;
        if (plannerError) {
          throw plannerError;
        }

        if (signal.aborted) {
          turnStatus = "stopped";
          break;
        }

        this.actionLogger.log({
          event: "planner_reply",
          mode: this.state.mode,
          detail: rawReply.slice(0, 400),
          ok: true,
        });

        let outcome: {
          finished: boolean;
          mutated: boolean;
          needsInput?: boolean;
          sessionStopped?: boolean;
          summary?: string;
        };

        if (streamedCmdCount === 0) {
          const cmds = parseDiveCommands(rawReply);
          if (cmds.length === 0) break;
          outcome = await this.applyCommands(
            cmds,
            cap.width,
            cap.height,
            phys.bounds,
            phys.origin,
            phys.scaleFactor,
            historyNotes,
            signal,
            ctx,
          );
        } else {
          if (!ctx.sessionStopped) {
            const speechText = ctx.answerSpeech || ctx.saySpeech || ctx.doneSpeech;
            if (speechText && this.config.ttsEngine !== "off") {
              void this.dispatchSpeech(speechText);
            }
          }
          outcome = {
            finished: ctx.finished || ctx.halted,
            mutated: ctx.mutated,
            needsInput: ctx.needsInput,
            sessionStopped: ctx.sessionStopped,
            summary: ctx.summary,
          };
        }

        if (outcome.summary) finalSummary = outcome.summary;
        if (outcome.needsInput) turnStatus = "needs_input";

        if (outcome.sessionStopped) {
          return this.getState();
        }

        if (outcome.finished || this.state.mode === "guide" || this.state.mode === "dry_run") {
          break;
        }

        const curSig = ctx.actionSigs.join(";");
        if (curSig && curSig === prevTurnSig) {
          repeatTurnCount += 1;
          if (repeatTurnCount >= 1) {
            historyNotes.push(
              "Notice: Same action repeated without completing the goal. Switch tactics (click field directly, keyboard shortcut, or address bar).",
            );
          }
        } else {
          prevTurnSig = curSig;
          repeatTurnCount = 0;
        }

        // Wait briefly so the target app settles its visual state before next capture
        if (outcome.mutated && turn + 1 < maxTurns && !signal.aborted) {
          await this.sleepAbortable(120, signal);
        }
      }

      if (turnStatus === "needs_input") {
        this.finalizeAssistantTurn("needs_input", this.state.answerText || finalSummary);
      } else if (turnStatus === "stopped") {
        this.finalizeAssistantTurn("stopped", this.state.answerText || "Stopped");
      } else {
        const displayOut = this.state.answerText || finalSummary || "Done";
        this.finalizeAssistantTurn("done", displayOut);
        this.emitNotice("done", "Dive", displayOut);
      }
    } catch (err) {
      if (!signal.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        this.state.answerText = msg;
        this.pushStep("error", msg);
        this.finalizeAssistantTurn("error", msg);
        this.emitNotice("error", "Dive", msg);
        this.actionLogger.log({
          event: "planner_error",
          mode: this.state.mode,
          detail: msg,
          ok: false,
        });
      }
    } finally {
      const isCurrent = this.activeRunAbort?.signal === signal;
      if (isCurrent) {
        this.activeRunAbort = null;
        this.state.working = false;
        this.state.liveActionLabel = "";
        await this.setHooksBusy(false);
        this.emitState();
      }
    }

    return this.getState();
  }

  private async applyCommands(
    cmds: readonly DiveParsedCommand[],
    imgWidth: number,
    imgHeight: number,
    displayBounds: readonly [number, number, number, number],
    displayOrigin: readonly [number, number],
    scaleFactor: number,
    historyNotes: string[] = [],
    signal?: AbortSignal,
    existingCtx?: TurnExecutionContext,
  ): Promise<{
    finished: boolean;
    mutated: boolean;
    needsInput?: boolean;
    sessionStopped?: boolean;
    summary?: string;
  }> {
    const ctx = existingCtx ?? this.createTurnContext();

    for (const cmd of cmds) {
      if (ctx.halted || ctx.sessionStopped || signal?.aborted) break;
      await this.executeSingleCommand(
        cmd,
        ctx,
        imgWidth,
        imgHeight,
        displayBounds,
        displayOrigin,
        scaleFactor,
        historyNotes,
        signal,
      );
    }

    if (ctx.newAnnotations.length > 0 && !ctx.sessionStopped) {
      this.annotate(ctx.newAnnotations);
    }

    if (!ctx.sessionStopped) {
      const speechText = ctx.answerSpeech || ctx.saySpeech || ctx.doneSpeech;
      if (speechText && this.config.ttsEngine !== "off") {
        void this.dispatchSpeech(speechText);
      }
    }

    return {
      finished: ctx.finished || ctx.halted,
      mutated: ctx.mutated,
      needsInput: ctx.needsInput,
      sessionStopped: ctx.sessionStopped,
      summary: ctx.summary,
    };
  }

  private async executeSingleCommand(
    cmd: DiveParsedCommand,
    ctx: TurnExecutionContext,
    imgWidth: number,
    imgHeight: number,
    displayBounds: readonly [number, number, number, number],
    displayOrigin: readonly [number, number],
    scaleFactor: number,
    historyNotes: string[],
    signal?: AbortSignal,
  ): Promise<void> {
    if (ctx.halted || ctx.sessionStopped || signal?.aborted) return;

    const toDip = (ix: number, iy: number) => {
      const phys = mapImageToPhysical(ix, iy, imgWidth, imgHeight, displayBounds);
      return {
        phys,
        dip: mapPhysicalToOverlayDip(phys.x, phys.y, displayOrigin, scaleFactor),
      };
    };

    if ((this.state.mode === "guide" || this.state.mode === "dry_run") && !isGuideAllowedCommand(cmd)) {
      const skipMsg = `Skipped "${cmd.verb}" (Guide mode lock)`;
      this.pushStep("guide", skipMsg);
      historyNotes.push(skipMsg);
      return;
    }

    if (cmd.verb === "clear") {
      this.clearAnnotations();
      return;
    }

    if (cmd.verb === "stop_listening") {
      this.state.listening = false;
      this.state.continuousVoice = false;
      this.config = this.configStore.saveConfig({ continuousVoice: false });
      this.deps.broadcastToApp("skydive:stop-listening", true);
      const note = cmd.text.trim() || "Voice paused";
      this.pushStep("info", note);
      ctx.saySpeech = note;
      ctx.summary = note;
      this.actionLogger.log({ event: "stop_listening", mode: this.state.mode, detail: note, ok: true });
      ctx.finished = true;
      return;
    }

    if (cmd.verb === "stop_session") {
      const bye = cmd.text.trim() || "Session closed";
      this.state.answerText = bye;
      this.pushStep("info", bye);
      this.finalizeAssistantTurn("done", bye);
      this.emitNotice("done", "Dive", bye);
      if (this.config.ttsEngine !== "off") {
        void this.dispatchSpeech(bye);
      }
      ctx.finished = true;
      ctx.halted = true;
      ctx.sessionStopped = true;
      setTimeout(() => {
        void this.stopSession("ai_stop_session");
      }, 250);
      return;
    }

    if (cmd.verb === "ask_user") {
      const q = cmd.text.trim();
      if (q) {
        this.state.answerText = this.state.answerText
          ? `${this.state.answerText}\n${q}`
          : q;
        ctx.answerSpeech = q;
        ctx.summary = q;
        this.pushStep("info", q);
        this.emitNotice("approval", "Dive", q);
      }
      ctx.needsInput = true;
      ctx.finished = true;
      ctx.halted = true;
      return;
    }

    if (cmd.verb === "switch_mode") {
      if (cmd.mode === "drive" && this.state.mode !== "drive") {
        const ok = await this.waitForApproval(
          "Switch to Drive mode",
          "Model requested permission to control mouse & keyboard (Drive mode).",
          cmd.mode,
        );
        if (!ok) {
          historyNotes.push("User denied switching to Drive mode");
          ctx.finished = true;
          ctx.halted = true;
          return;
        }
      }
      await this.setMode(cmd.mode);
      historyNotes.push(`Switched mode to ${cmd.mode}`);
      return;
    }

    if (cmd.verb === "focus_app") {
      this.state.liveActionLabel = `Focusing ${cmd.target}...`;
      this.emitState();
      const wins = await this.engine.listWindows().catch(() => [] as SkydiveWindowEntry[]);
      const q = cmd.target.trim().toLowerCase();
      const match = wins.find(
        (w) =>
          w.pid !== process.pid &&
          (w.process_name.toLowerCase().includes(q) || w.title.toLowerCase().includes(q)),
      );
      if (match) {
        this.state.pinnedTargetHwnd = match.hwnd;
        await this.refreshTargetApp();
        if (this.state.mode === "drive") {
          await this.executeDriveInput([{ type: "focus_window", hwnd: match.hwnd }]).catch(
            () => {},
          );
        }
        const msg = `Focused ${match.process_name} — "${match.title}"`;
        this.pushStep("action", msg);
        historyNotes.push(msg);
        ctx.mutated = true;
      } else {
        const miss = `Window "${cmd.target}" not found`;
        this.pushStep("error", miss);
        historyNotes.push(miss);
      }
      return;
    }

    if (cmd.verb === "open") {
      this.state.liveActionLabel = `Opening ${cmd.target}...`;
      this.emitState();
      const gate = evaluateSafetyGate(
        {
          mode: this.state.mode,
          actionKind: "input_steps",
          targetName: `Open ${cmd.target}`,
          steps: [],
        },
        this.config,
      );
      if (gate.decision === "deny") {
        this.pushStep("error", gate.reason);
        historyNotes.push(`Blocked open "${cmd.target}": ${gate.reason}`);
        ctx.finished = true;
        ctx.halted = true;
        return;
      }
      if (gate.decision === "confirm") {
        const ok = await this.waitForApproval(`Open ${cmd.target}`, gate.reason, cmd.target);
        if (!ok) {
          historyNotes.push(`User cancelled opening ${cmd.target}`);
          ctx.finished = true;
          ctx.halted = true;
          return;
        }
      }
      const openRes = await openDesktopTarget(cmd.target);
      if (openRes.ok) {
        this.pushStep("action", openRes.detail);
        historyNotes.push(openRes.detail);
        ctx.summary = openRes.detail;
        ctx.mutated = true;
        ctx.actionSigs.push(`open:${cmd.target.toLowerCase()}`);
        await this.smartWait(900, signal);
        await this.refreshTargetApp();
      } else {
        this.pushStep("error", openRes.detail);
        historyNotes.push(`Failed open "${cmd.target}": ${openRes.detail}`);
      }
      this.actionLogger.log({
        event: "open_target",
        mode: this.state.mode,
        detail: openRes.detail,
        ok: openRes.ok,
      });
      return;
    }

    if (cmd.verb === "answer" || cmd.verb === "say" || cmd.verb === "done") {
      const cleanText = cmd.text.trim();
      if (cleanText) {
        const isGenericDone =
          cmd.verb === "done" &&
          Boolean(this.state.answerText) &&
          /^(?:done|selesai|finished|ok|completed)[.!]*$/i.test(cleanText);

        if (!isGenericDone) {
          this.state.answerText = this.state.answerText
            ? `${this.state.answerText}\n${cleanText}`
            : cleanText;
        }

        if (cmd.verb === "answer") ctx.answerSpeech = cleanText;
        else if (cmd.verb === "say") ctx.saySpeech = cleanText;
        else ctx.doneSpeech = cleanText;

        ctx.summary = cleanText;
        this.pushStep(this.state.mode === "guide" ? "guide" : "info", cleanText);
      }
      if (cmd.verb === "done") ctx.finished = true;
      return;
    }

    if (cmd.verb === "circle" || cmd.verb === "point") {
      const { dip } = toDip(cmd.x, cmd.y);
      const radius =
        cmd.verb === "circle"
          ? Math.max(12, Math.round((cmd.radius * displayBounds[2]) / (Math.max(1, imgWidth) * scaleFactor)))
          : 22;
      ctx.newAnnotations.push({
        id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: cmd.verb === "point" ? "cursor" : "circle",
        x: dip.x,
        y: dip.y,
        radius,
        label: cmd.label,
      });
      const desc = cmd.label || "Highlighted target";
      this.state.liveActionLabel = desc;
      this.pushStep("guide", desc);
      historyNotes.push(`Highlighted "${desc}"`);
      return;
    }

    if (cmd.verb === "point_el") {
      const el = resolveNumberedElement(this.rawUiaElements, cmd.index);
      if (el) {
        const rectDip = mapRectPhysicalToOverlayDip(el.rect, displayOrigin, scaleFactor);
        ctx.newAnnotations.push({
          id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: "box",
          x: rectDip[0],
          y: rectDip[1],
          width: rectDip[2],
          height: rectDip[3],
          label: cmd.label || el.name || `#${cmd.index}`,
        });
        const desc = cmd.label || `#${cmd.index} ${el.name || el.role}`;
        this.state.liveActionLabel = desc;
        this.pushStep("guide", desc);
      }
      return;
    }

    if (cmd.verb === "box") {
      const tl = toDip(cmd.x, cmd.y).dip;
      const br = toDip(cmd.x + cmd.width, cmd.y + cmd.height).dip;
      ctx.newAnnotations.push({
        id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: "box",
        x: tl.x,
        y: tl.y,
        width: Math.max(12, br.x - tl.x),
        height: Math.max(12, br.y - tl.y),
        label: cmd.label,
      });
      this.pushStep("guide", cmd.label || "Boxed area");
      return;
    }

    if (cmd.verb === "arrow" || cmd.verb === "line") {
      const p1 = toDip(cmd.x1, cmd.y1).dip;
      const p2 = toDip(cmd.x2, cmd.y2).dip;
      ctx.newAnnotations.push({
        id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: cmd.verb,
        x: p1.x,
        y: p1.y,
        x2: p2.x,
        y2: p2.y,
        label: cmd.verb === "arrow" ? cmd.label : undefined,
      });
      if (cmd.verb === "arrow" && cmd.label) {
        this.pushStep("guide", cmd.label);
      }
      return;
    }

    if (cmd.verb === "step" || cmd.verb === "label") {
      const { dip } = toDip(cmd.x, cmd.y);
      ctx.newAnnotations.push({
        id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: cmd.verb,
        x: dip.x,
        y: dip.y,
        stepNumber: cmd.verb === "step" ? cmd.step : undefined,
        label: cmd.verb === "step" ? cmd.label : cmd.text,
      });
      this.pushStep("guide", cmd.verb === "step" ? `${cmd.step}. ${cmd.label}` : cmd.text);
      return;
    }

    if (cmd.verb === "wait") {
      this.state.liveActionLabel = `Waiting up to ${cmd.ms}ms...`;
      this.emitState();
      await this.smartWait(cmd.ms, signal);
      return;
    }

    // Mutating UIA / Input actions (Background & Drive modes only)
    if (cmd.verb === "click_el" || cmd.verb === "type_el") {
      const el = resolveNumberedElement(this.rawUiaElements, cmd.index);
      if (!el) {
        const miss = `Element #${cmd.index} not found`;
        this.pushStep("error", miss);
        historyNotes.push(miss);
        return;
      }
      const gate = evaluateSafetyGate(
        {
          mode: this.state.mode,
          actionKind: "uia_act",
          uiaAction: cmd.verb === "type_el" ? "set_value" : "invoke",
          targetName: el.name || el.role,
        },
        this.config,
      );
      if (gate.decision === "deny") {
        this.pushStep("error", gate.reason);
        historyNotes.push(`Refused #${cmd.index}: ${gate.reason}`);
        ctx.finished = true;
        ctx.halted = true;
        return;
      }
      if (gate.decision === "confirm") {
        const ok = await this.waitForApproval(
          cmd.verb === "type_el" ? `Type into #${cmd.index}` : `Click #${cmd.index}`,
          gate.reason,
          el.name || el.role,
        );
        if (!ok) {
          historyNotes.push(`User denied #${cmd.index}`);
          ctx.finished = true;
          ctx.halted = true;
          return;
        }
      }

      // Chromium/Electron/React controlled inputs ignore UIA SetValue silently.
      // In Drive mode, click & type directly via SendInput for instant, reliable input!
      const useDirectDriveType =
        cmd.verb === "type_el" &&
        this.state.mode === "drive" &&
        el.rect[2] > 0 &&
        el.rect[3] > 0 &&
        (CHROMIUM_LIKE_PROCESS_RE.test(this.state.targetApp?.processName || "") ||
          !el.patterns.includes("Value"));

      if (useDirectDriveType && cmd.verb === "type_el") {
        const cx = Math.round(el.rect[0] + el.rect[2] / 2);
        const cy = Math.round(el.rect[1] + el.rect[3] / 2);
        this.state.liveActionLabel = `Typing into ${el.name || `#${cmd.index}`}...`;
        this.emitState();
        try {
          await this.executeDriveInput(
            [
              { type: "click", x: cx, y: cy, button: "left", count: 1 },
              { type: "wait", ms: 40 },
              { type: "key", key: "a", modifiers: ["ctrl"] },
              { type: "type", text: cmd.text, pacing_ms: 4 },
            ],
            false,
          );
          const desc = `Clicked & typed into #${cmd.index} (${el.name || el.role})`;
          this.pushStep("action", desc);
          historyNotes.push(desc);
          ctx.summary = desc;
          ctx.mutated = true;
          ctx.actionSigs.push(`type_el:${cmd.index}:${cmd.text}`);
          this.actionLogger.log({ event: "drive_type_el", mode: this.state.mode, detail: desc, ok: true });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          this.pushStep("error", errMsg);
          historyNotes.push(`Failed #${cmd.index}: ${errMsg}`);
        }
        return;
      }

      try {
        const actionLabel =
          cmd.verb === "type_el"
            ? `Typing into ${el.name || `#${cmd.index}`}...`
            : `Pressing ${el.name || `#${cmd.index}`}...`;
        this.state.liveActionLabel = actionLabel;
        this.emitState();
        await this.engine.uiaAct(
          el.handle,
          cmd.verb === "type_el" ? "set_value" : "invoke",
          cmd.verb === "type_el" ? cmd.text : undefined,
        );
        const desc =
          cmd.verb === "type_el"
            ? `Typed into #${cmd.index} (${el.name || el.role})`
            : `Pressed #${cmd.index} (${el.name || el.role})`;
        this.pushStep("action", desc);
        historyNotes.push(desc);
        ctx.summary = desc;
        ctx.mutated = true;
        ctx.actionSigs.push(`${cmd.verb}:${cmd.index}`);
        this.actionLogger.log({ event: "uia_act", mode: this.state.mode, detail: desc, ok: true });
      } catch (err) {
        if (this.state.mode === "drive" && el.rect[2] > 0 && el.rect[3] > 0) {
          const cx = Math.round(el.rect[0] + el.rect[2] / 2);
          const cy = Math.round(el.rect[1] + el.rect[3] / 2);
          const fallbackSteps: SkydiveInputStep[] =
            cmd.verb === "type_el"
              ? [
                  { type: "click", x: cx, y: cy, button: "left", count: 1 },
                  { type: "wait", ms: 40 },
                  { type: "key", key: "a", modifiers: ["ctrl"] },
                  { type: "type", text: cmd.text, pacing_ms: 4 },
                ]
              : [{ type: "click", x: cx, y: cy, button: "left", count: 1 }];
          try {
            await this.executeDriveInput(fallbackSteps, false);
            const desc =
              cmd.verb === "type_el"
                ? `Clicked & typed into #${cmd.index} (${el.name || el.role})`
                : `Clicked #${cmd.index} (${el.name || el.role})`;
            this.pushStep("action", desc);
            historyNotes.push(desc);
            ctx.summary = desc;
            ctx.mutated = true;
            ctx.actionSigs.push(`${cmd.verb}:${cmd.index}`);
            this.actionLogger.log({ event: "uia_fallback_input", mode: this.state.mode, detail: desc, ok: true });
            return;
          } catch (fallbackErr) {
            const errMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
            this.pushStep("error", errMsg);
            historyNotes.push(`Failed #${cmd.index}: ${errMsg}`);
            return;
          }
        }
        const errMsg = err instanceof Error ? err.message : String(err);
        this.pushStep("error", errMsg);
        historyNotes.push(`Failed #${cmd.index}: ${errMsg}`);
        this.actionLogger.log({ event: "uia_act_error", mode: this.state.mode, detail: errMsg, ok: false });
      }
      return;
    }

    if (this.state.mode === "background") {
      const note = `Skipped "${cmd.verb}" (Background mode only uses #N UI controls or open/focus_app; switch to Drive mode for cursor/key input).`;
      this.pushStep("guide", note);
      historyNotes.push(note);
      return;
    }

    // Direct SendInput actions (Drive mode)
    let steps: SkydiveInputStep[] = [];
    let labelDesc = "";
    if (cmd.verb === "click") {
      const { phys } = toDip(cmd.x, cmd.y);
      steps = [{ type: "click", x: phys.x, y: phys.y, button: cmd.button, count: cmd.count }];
      labelDesc = `Click (${phys.x}, ${phys.y})`;
    } else if (cmd.verb === "drag") {
      const p1 = toDip(cmd.x1, cmd.y1).phys;
      const p2 = toDip(cmd.x2, cmd.y2).phys;
      steps = [{ type: "drag", x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }];
      labelDesc = `Drag (${p1.x},${p1.y}) → (${p2.x},${p2.y})`;
    } else if (cmd.verb === "draw_path") {
      const polylines = sampleSvgPathToPolylines(cmd.d);
      steps = polylines.map((poly) => ({
        type: "stroke",
        points: poly.map(([ix, iy]) => {
          const p = toDip(ix, iy).phys;
          return [p.x, p.y] as [number, number];
        }),
        step_px: 4,
        step_ms: 5,
      }));
      labelDesc = `Draw SVG path (${steps.length} stroke${steps.length === 1 ? "" : "s"})`;
    } else if (cmd.verb === "draw_poly") {
      const pts = cmd.points.map(([ix, iy]) => {
        const p = toDip(ix, iy).phys;
        return [p.x, p.y] as [number, number];
      });
      if (pts.length >= 2) {
        steps = [{ type: "stroke", points: pts, step_px: 4, step_ms: 5 }];
      }
      labelDesc = `Draw polyline (${pts.length} pts)`;
    } else if (cmd.verb === "draw_circle") {
      const rawCircle = sampleCirclePolyline(cmd.x, cmd.y, cmd.radius);
      const pts = rawCircle.map(([ix, iy]) => {
        const p = toDip(ix, iy).phys;
        return [p.x, p.y] as [number, number];
      });
      steps = [{ type: "stroke", points: pts, step_px: 4, step_ms: 5 }];
      labelDesc = `Draw circle (${cmd.x},${cmd.y}, r=${cmd.radius})`;
    } else if (cmd.verb === "draw_rect") {
      const rawRect = sampleRectPolyline(cmd.x, cmd.y, cmd.width, cmd.height);
      const pts = rawRect.map(([ix, iy]) => {
        const p = toDip(ix, iy).phys;
        return [p.x, p.y] as [number, number];
      });
      steps = [{ type: "stroke", points: pts, step_px: 4, step_ms: 5 }];
      labelDesc = `Draw rect (${cmd.x},${cmd.y} ${cmd.width}×${cmd.height})`;
    } else if (cmd.verb === "scroll") {
      const { phys } = toDip(cmd.x, cmd.y);
      steps = [{ type: "scroll", x: phys.x, y: phys.y, dx: cmd.dx, dy: cmd.dy }];
      labelDesc = "Scroll";
    } else if (cmd.verb === "type") {
      const isNotepad = /notepad/i.test(this.state.targetApp?.processName || "");
      steps = [{ type: "type", text: cmd.text, pacing_ms: isNotepad ? 8 : 4 }];
      labelDesc = `Type "${cmd.text.slice(0, 24)}"`;
    } else if (cmd.verb === "press_key") {
      steps = [{ type: "key", key: cmd.key, modifiers: cmd.modifiers }];
      labelDesc = `Key ${[...cmd.modifiers, cmd.key].join("+")}`;
    }

    if (steps.length > 0) {
      const gate = evaluateSafetyGate(
        {
          mode: this.state.mode,
          actionKind: "input_steps",
          targetName: labelDesc,
          steps,
        },
        this.config,
      );
      if (gate.decision === "deny") {
        this.pushStep("error", gate.reason);
        historyNotes.push(`Refused ${labelDesc}: ${gate.reason}`);
        ctx.finished = true;
        ctx.halted = true;
        return;
      }
      if (gate.decision === "confirm") {
        const ok = await this.waitForApproval(labelDesc, gate.reason, labelDesc);
        if (!ok) {
          historyNotes.push(`User denied ${labelDesc}`);
          ctx.finished = true;
          ctx.halted = true;
          return;
        }
      }
      this.state.liveActionLabel = labelDesc;
      this.emitState();
      try {
        const needsFocusTarget =
          cmd.verb !== "click" &&
          cmd.verb !== "drag" &&
          !cmd.verb.startsWith("draw_");
        await this.executeDriveInput(steps, needsFocusTarget);
        this.pushStep("action", labelDesc);
        historyNotes.push(labelDesc);
        ctx.summary = labelDesc;
        ctx.mutated = true;
        ctx.actionSigs.push(labelDesc);
        this.actionLogger.log({ event: "drive_input", mode: this.state.mode, detail: labelDesc, ok: true });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.pushStep("error", errMsg);
        historyNotes.push(`Failed ${labelDesc}: ${errMsg}`);
        this.actionLogger.log({ event: "drive_input_error", mode: this.state.mode, detail: errMsg, ok: false });
      }
    }
  }

  private async executeDriveInput(
    steps: SkydiveInputStep[],
    focusTarget = false,
  ): Promise<void> {
    this.deps.onBlurNotch?.();
    await new Promise((r) => setTimeout(r, 35));
    const fullSteps: SkydiveInputStep[] = [];
    if (focusTarget && this.state.targetApp?.hwnd) {
      fullSteps.push({ type: "focus_window", hwnd: this.state.targetApp.hwnd });
    }
    fullSteps.push(...steps);
    await this.engine.input(fullSteps);
  }

  private async dispatchSpeech(text: string): Promise<void> {
    const clean = text.trim();
    if (!clean || this.config.ttsEngine === "off") return;
    const isSapi = this.config.ttsEngine === "sapi";
    if (isSapi) {
      this.deps.broadcastToApp("skydive:sapi-speaking", true);
    }
    try {
      const ttsRes = await this.voiceRuntime.synthesizeText(clean, this.config);
      if (!ttsRes.ok) {
        if (ttsRes.error) {
          this.pushStep("error", `TTS: ${ttsRes.error}`);
          this.actionLogger.log({ event: "tts_error", detail: ttsRes.error, ok: false });
          this.emitState();
        }
        return;
      }
      if (ttsRes.audioDataUrl) {
        this.deps.broadcastToApp("skydive:play-audio", {
          id: `tts-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: ttsRes.audioDataUrl,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.pushStep("error", `TTS: ${msg}`);
      this.actionLogger.log({ event: "tts_error", detail: msg, ok: false });
      this.emitState();
    } finally {
      if (isSapi) {
        this.deps.broadcastToApp("skydive:sapi-speaking", false);
      }
    }
  }

  private beginUserAndAssistantTurns(text: string, source: "text" | "voice"): void {
    const now = Date.now();
    this.lastStepTimestamp = now;
    const userTurn: SkydiveChatTurn = {
      id: `user-${now}-${Math.random().toString(36).slice(2, 6)}`,
      role: "user",
      source,
      text,
      timestamp: now,
    };
    const assistantTurn: SkydiveChatTurn = {
      id: `asst-${now}-${Math.random().toString(36).slice(2, 6)}`,
      role: "assistant",
      text: "",
      steps: [],
      timestamp: now,
      status: "running",
    };
    this.activeAssistantTurnId = assistantTurn.id;
    this.state.turns = [...this.state.turns, userTurn, assistantTurn].slice(-MAX_CHAT_TURNS);
  }

  private finalizeAssistantTurn(
    status: "done" | "error" | "stopped" | "needs_input",
    text: string,
    missingConfig?: "ai" | "stt" | null,
  ): void {
    const tid = this.activeAssistantTurnId;
    if (!tid) {
      if (text.trim()) {
        this.pushAssistantMessage(text, status, missingConfig);
      }
      return;
    }
    this.state.turns = this.state.turns.map((turn) =>
      turn.id === tid
        ? {
            ...turn,
            text: text.trim() || turn.text,
            status,
            ...(missingConfig !== undefined ? { missingConfig } : {}),
          }
        : turn,
    );
    if (status !== "stopped") {
      this.activeAssistantTurnId = null;
    }
  }

  private pushAssistantMessage(
    text: string,
    status: "done" | "error" | "stopped" | "needs_input" = "done",
    missingConfig?: "ai" | "stt" | null,
  ): void {
    const now = Date.now();
    const msgTurn: SkydiveChatTurn = {
      id: `asst-${now}-${Math.random().toString(36).slice(2, 6)}`,
      role: "assistant",
      text,
      timestamp: now,
      status,
      missingConfig,
    };
    this.state.turns = [...this.state.turns, msgTurn].slice(-MAX_CHAT_TURNS);
  }

  private emitNotice(
    kind: SkydiveCompletionNotice["kind"],
    title: string,
    summary: string,
  ): void {
    const clean = summary.trim().replace(/\s+/g, " ").slice(0, 120);
    this.state.completionNotice = {
      id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind,
      title,
      summary: clean,
      at: Date.now(),
    };
  }

  private async waitForApproval(
    title: string,
    reason: string,
    detail: string,
  ): Promise<boolean> {
    this.resolvePendingApproval(false);
    const approval: SkydivePendingApproval = {
      id: `appr-${Date.now()}`,
      title,
      reason,
      detail,
      risk: "confirm",
      createdAt: Date.now(),
    };
    this.state.pendingApproval = approval;
    this.emitNotice("approval", title, reason);
    this.emitState();
    this.deps.onFocusNotch?.();

    return await new Promise<boolean>((resolve) => {
      this.pendingApprovalResolve = resolve;
    });
  }

  private resolvePendingApproval(allow: boolean): void {
    this.state.pendingApproval = null;
    if (this.pendingApprovalResolve) {
      const fn = this.pendingApprovalResolve;
      this.pendingApprovalResolve = null;
      fn(allow);
    }
  }

  private pushStep(kind: SkydiveStepLog["kind"], text: string): void {
    const clean = text.trim();
    if (!clean) return;
    const now = Date.now();
    const durationMs =
      this.lastStepTimestamp > 0 ? Math.max(1, now - this.lastStepTimestamp) : undefined;
    this.lastStepTimestamp = now;
    const entry: SkydiveStepLog = {
      id: `step-${now}-${Math.random().toString(36).slice(2, 6)}`,
      kind,
      text: clean,
      at: now,
      durationMs,
    };
    this.state.steps = [...this.state.steps, entry].slice(-MAX_STEP_LOGS);
    if (this.activeAssistantTurnId) {
      this.state.turns = this.state.turns.map((turn) =>
        turn.id === this.activeAssistantTurnId
          ? {
              ...turn,
              steps: [...(turn.steps || []), entry].slice(-MAX_STEP_LOGS),
            }
          : turn,
      );
    }
  }

  private createTurnContext(): TurnExecutionContext {
    return {
      newAnnotations: [],
      finished: false,
      halted: false,
      mutated: false,
      needsInput: false,
      sessionStopped: false,
      answerSpeech: "",
      saySpeech: "",
      doneSpeech: "",
      summary: "",
      actionSigs: [],
    };
  }

  private buildRecentConversation(): { role: "user" | "assistant"; text: string }[] {
    // Exclude the trailing in-progress pair pushed by beginUserAndAssistantTurns
    const prior = this.state.turns.length >= 2 ? this.state.turns.slice(0, -2) : [];
    return prior
      .filter((t) => Boolean(t.text && t.text.trim()))
      .slice(-6)
      .map((t) => ({ role: t.role, text: t.text }));
  }

  private async sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0 || signal?.aborted) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  /**
   * Smart visual wait: monitors WGC FrameGate pixel changes and resumes early
   * as soon as the screen updates and settles, instead of sleeping blindly.
   */
  private async smartWait(ms: number, signal?: AbortSignal): Promise<number> {
    const budgetMs = Math.max(50, Math.min(4000, Math.round(ms)));
    const t0 = Date.now();
    if (signal?.aborted) return 0;

    if (budgetMs < 450 || !this.engine.isRunning()) {
      await this.sleepAbortable(budgetMs, signal);
      return Date.now() - t0;
    }

    const pollMs = 160;
    let sawChange = false;
    while (!signal?.aborted && Date.now() - t0 < budgetMs) {
      const remaining = budgetMs - (Date.now() - t0);
      await this.sleepAbortable(Math.min(pollMs, remaining), signal);
      if (signal?.aborted || Date.now() - t0 >= budgetMs) break;

      const cap = await this.engine
        .capture({
          display: 1,
          maxWidth: 640,
          quality: 0.4,
          force: false,
          privatePid: this.config.privateAppPid ?? undefined,
        })
        .catch(() => null);
      if (!cap) break;

      if (cap.changed) {
        sawChange = true;
      } else if (sawChange && cap.mad < 2.0) {
        break;
      }
    }
    return Date.now() - t0;
  }

  private async setHooksBusy(busy: boolean): Promise<void> {
    if (!this.engine.isRunning()) return;
    await this.engine
      .armHooks(Boolean(this.config.escTwiceKill || this.config.takeoverOnMouseMove), busy)
      .catch(() => {});
  }

  private abortRunInternal(): void {
    if (this.activeRunAbort) {
      this.activeRunAbort.abort();
      this.activeRunAbort = null;
    }
  }

  private handleHookEvent(event: SkydiveHookEvent): void {
    if (event.kind === "kill_all") {
      void this.stopSession(event.reason || "esc_twice_kill");
      return;
    }
    if (event.kind === "interrupt" && this.config.takeoverOnMouseMove) {
      this.abortRunInternal();
      this.voiceRuntime.stopSpeaking();
      this.deps.broadcastToApp("skydive:stop-audio", true);
      this.resolvePendingApproval(false);
      this.state.paused = true;
      this.state.working = false;
      this.state.liveActionLabel = "";
      this.state.statusText = "Paused — Human Takeover";
      this.state.lastEvent = event.reason;
      this.pushStep("info", "Paused — human took over control");
      this.finalizeAssistantTurn("stopped", this.state.answerText || "Paused — Human Takeover");
      this.actionLogger.log({
        event: "human_takeover",
        mode: this.state.mode,
        detail: event.reason || "mouse_or_key",
        ok: true,
      });
      void this.engine.releaseAll().catch(() => {});
      this.emitState();
    }
  }

  private emitState(): void {
    const snap = this.getState();
    this.overlay.sendState(snap);
    this.deps.broadcastToApp("skydive:state-updated", snap);
  }

  private syncHotkey(): void {
    this.unregisterHotkey();
    if (!this.config.enabled) return;
    const accel = (this.config.hotkey || "CommandOrControl+Alt+Space").trim();
    if (!accel) return;
    try {
      const ok = globalShortcut.register(accel, () => {
        void this.toggleSession();
      });
      if (ok) {
        this.registeredHotkey = accel;
      }
    } catch {
      // Invalid or busy accelerator; user can edit in Settings
    }
  }

  private unregisterHotkey(): void {
    if (!this.registeredHotkey) return;
    try {
      globalShortcut.unregister(this.registeredHotkey);
    } catch {}
    this.registeredHotkey = null;
  }

  private clearAnnotationTimer(): void {
    if (this.annotationCleanupTimer) {
      clearTimeout(this.annotationCleanupTimer);
      this.annotationCleanupTimer = null;
    }
  }

  private scheduleAnnotationCleanup(): void {
    this.clearAnnotationTimer();
    const soonest = this.state.annotations.reduce(
      (min, a) => (a.expiresAt && a.expiresAt < min ? a.expiresAt : min),
      Infinity,
    );
    if (!Number.isFinite(soonest)) return;
    const delay = Math.max(150, soonest - Date.now() + 50);
    this.annotationCleanupTimer = setTimeout(() => {
      const now = Date.now();
      const remaining = this.state.annotations.filter(
        (a) => !a.expiresAt || a.expiresAt > now,
      );
      if (remaining.length !== this.state.annotations.length) {
        this.state.annotations = remaining;
        this.emitState();
      }
      if (remaining.length > 0) {
        this.scheduleAnnotationCleanup();
      }
    }, delay);
  }
}

function describeCommandShort(cmd: DiveParsedCommand): string {
  switch (cmd.verb) {
    case "click":
      return "Clicking target...";
    case "click_el":
      return `Pressing #${cmd.index}...`;
    case "drag":
      return "Dragging...";
    case "draw_path":
    case "draw_poly":
    case "draw_circle":
    case "draw_rect":
      return "Drawing with mouse...";
    case "type":
    case "type_el":
      return "Typing text...";
    case "press_key":
      return `Pressing ${[...cmd.modifiers, cmd.key].join("+")}...`;
    case "scroll":
      return "Scrolling...";
    case "open":
      return `Opening ${cmd.target}...`;
    case "focus_app":
      return `Focusing ${cmd.target}...`;
    case "circle":
    case "point":
    case "point_el":
    case "box":
    case "arrow":
      return cmd.label || "Highlighting target...";
    case "answer":
    case "say":
      return "Preparing reply...";
    default:
      return "";
  }
}

export function registerSkydiveIpc(
  skydive: SkydiveController,
  isAllowedSender: (event: IpcMainInvokeEvent) => boolean,
): void {
  const guard = (event: IpcMainInvokeEvent) => {
    if (!isAllowedSender(event)) {
      throw new Error("CONST_DIVE_UNAUTHORIZED_SENDER");
    }
  };

  ipcMain.handle("skydive:get-config", (e) => {
    guard(e);
    return skydive.getConfig();
  });
  ipcMain.handle("skydive:update-config", (e, patch: Partial<SkydiveConfig>) => {
    guard(e);
    return skydive.updateConfig(patch || {});
  });
  ipcMain.handle("skydive:get-secrets-status", (e) => {
    guard(e);
    return skydive.getSecretsStatus();
  });
  ipcMain.handle("skydive:set-secret", (e, slot: SkydiveSecretSlot, value: string) => {
    guard(e);
    return skydive.setSecret(slot, String(value || ""));
  });

  ipcMain.handle("skydive:list-models", (e) => {
    guard(e);
    return skydive.listModels();
  });
  ipcMain.handle("skydive:download-model", async (e, id: string) => {
    guard(e);
    return await skydive.downloadModel(String(id || ""));
  });
  ipcMain.handle("skydive:cancel-download", (e, id: string) => {
    guard(e);
    return skydive.cancelDownload(String(id || ""));
  });
  ipcMain.handle("skydive:delete-model", (e, id: string) => {
    guard(e);
    return skydive.deleteModel(String(id || ""));
  });
  ipcMain.handle("skydive:voice-status", (e) => {
    guard(e);
    return skydive.getVoiceStatus();
  });
  ipcMain.handle(
    "skydive:list-tts-voices",
    async (e, override?: { engine?: SkydiveTtsEngine; model?: string }) => {
      guard(e);
      return await skydive.listTtsVoices(override);
    },
  );
  ipcMain.handle("skydive:test-tts", async (e, text: string) => {
    guard(e);
    return await skydive.testTts(String(text || ""));
  });

  ipcMain.handle("skydive:get-state", (e) => {
    guard(e);
    return skydive.getState();
  });
  ipcMain.handle("skydive:start-session", async (e) => {
    guard(e);
    return await skydive.startSession();
  });
  ipcMain.handle("skydive:stop-session", async (e, reason?: string) => {
    guard(e);
    return await skydive.stopSession(reason);
  });
  ipcMain.handle("skydive:toggle-session", async (e) => {
    guard(e);
    return await skydive.toggleSession();
  });
  ipcMain.handle("skydive:set-mode", async (e, mode: SkydiveMode) => {
    guard(e);
    return await skydive.setMode(mode);
  });
  ipcMain.handle("skydive:set-listening", (e, listening: boolean) => {
    guard(e);
    return skydive.setListening(Boolean(listening));
  });
  ipcMain.handle(
    "skydive:send-live-audio",
    (e, pcm16Base64: string, sampleRate?: number) => {
      guard(e);
      return skydive.sendLiveAudio(String(pcm16Base64 || ""), sampleRate);
    },
  );
  ipcMain.handle(
    "skydive:transcribe-audio",
    async (e, samples: number[] | Float32Array, sampleRate?: number) => {
      guard(e);
      return await skydive.transcribeAudio(samples, sampleRate);
    },
  );
  ipcMain.handle("skydive:run-command", async (e, text: string) => {
    guard(e);
    return await skydive.runCommand(String(text || ""));
  });
  ipcMain.handle("skydive:abort-run", (e) => {
    guard(e);
    return skydive.abortRun();
  });
  ipcMain.handle("skydive:clear-response", (e) => {
    guard(e);
    return skydive.clearResponse();
  });
  ipcMain.handle("skydive:open-settings", (e, tab?: string) => {
    guard(e);
    return skydive.openSettings(tab);
  });
  ipcMain.handle("skydive:resolve-approval", async (e, id: string, allow: boolean) => {
    guard(e);
    return await skydive.resolveApproval(String(id || ""), Boolean(allow));
  });
  ipcMain.handle("skydive:show-numbers", async (e, visible?: boolean) => {
    guard(e);
    return await skydive.showNumbers(visible);
  });
  ipcMain.handle("skydive:clear-annotations", (e) => {
    guard(e);
    return skydive.clearAnnotations();
  });

  ipcMain.handle("skydive:ping-engine", async (e) => {
    guard(e);
    return await skydive.pingEngine();
  });
  ipcMain.handle("skydive:list-windows", async (e) => {
    guard(e);
    return await skydive.listWindows();
  });
  ipcMain.handle("skydive:test-capture", async (e) => {
    guard(e);
    return await skydive.testCapture();
  });
  ipcMain.handle("skydive:test-uia", async (e) => {
    guard(e);
    return await skydive.testUiaSnapshot();
  });
  ipcMain.handle("skydive:pin-target-window", async (e, hwnd: number | null) => {
    guard(e);
    return await skydive.pinTargetWindow(hwnd);
  });
  ipcMain.handle("skydive:set-continuous-voice", (e, enabled: boolean) => {
    guard(e);
    return skydive.setContinuousVoice(Boolean(enabled));
  });
  ipcMain.handle("skydive:speak-text", async (e, text: string) => {
    guard(e);
    return await skydive.speakText(String(text || ""));
  });
  ipcMain.handle("skydive:stop-speaking", (e) => {
    guard(e);
    return skydive.stopSpeaking();
  });
  ipcMain.handle("skydive:get-recent-logs", (e, limit?: number) => {
    guard(e);
    return skydive.getRecentLogs(limit);
  });
  ipcMain.handle("skydive:open-log-file", async (e) => {
    guard(e);
    return await skydive.openLogFile();
  });
}
