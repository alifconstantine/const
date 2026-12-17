import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollArea } from "@const/ui";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eraser,
  Keyboard,
  LayoutGrid,
  Loader2,
  Mic,
  MicOff,
  MousePointerClick,
  Pause,
  Settings2,
  Square,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import type {
  SkydiveConfig,
  SkydiveMode,
  SkydiveSessionState,
  SkydiveWindowEntry,
} from "../../../electron/skydive/types";
import { useTranslation } from "../../lib/i18n";
import type { SkydiveMicController } from "../skydive/useSkydiveMic";

export interface DivePanelProps {
  state: SkydiveSessionState;
  config: SkydiveConfig;
  dark: boolean;
  mic: SkydiveMicController;
  onBackToNotch: () => void;
  onSuspendBlurCollapse?: (suspended: boolean) => void;
  onDropdownOpenChange?: (open: boolean) => void;
}

function formatClockTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function formatDurationMs(ms?: number): string {
  if (!ms || ms <= 0) return "";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

export function DivePanel({
  state,
  config,
  dark,
  mic,
  onBackToNotch,
  onSuspendBlurCollapse,
  onDropdownOpenChange,
}: DivePanelProps) {
  const { t } = useTranslation();
  const [command, setCommand] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openTraceIds, setOpenTraceIds] = useState<Record<string, boolean>>({});
  const [windowPickerOpen, setWindowPickerOpen] = useState(false);
  const [windowsList, setWindowsList] = useState<SkydiveWindowEntry[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const feedEndRef = useRef<HTMLDivElement>(null);
  const windowPickerRef = useRef<HTMLDivElement>(null);

  // Focus text input whenever Dive opens inside Notch
  useEffect(() => {
    if (state.active) {
      const id = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(id);
    }
  }, [state.active]);

  // Auto-scroll Dive feed when turns or live steps change
  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [state.turns.length, state.steps.length, state.answerText, state.pendingApproval?.id]);

  // Keyboard shortcuts for SafetyGate confirmation (Enter = Allow Once, Esc = Deny)
  useEffect(() => {
    const approval = state.pendingApproval;
    if (!approval) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void window.electron?.skydive?.resolveApproval?.(approval.id, false);
      } else if (e.key === "Enter" && !command.trim()) {
        e.preventDefault();
        void window.electron?.skydive?.resolveApproval?.(approval.id, true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.pendingApproval, command]);

  // Suspend blur-collapse & expand height while target window picker is open; close on click-outside
  useEffect(() => {
    onSuspendBlurCollapse?.(windowPickerOpen);
    onDropdownOpenChange?.(windowPickerOpen);
    if (!windowPickerOpen) {
      return () => {
        onSuspendBlurCollapse?.(false);
        onDropdownOpenChange?.(false);
      };
    }
    const handleOutside = (e: MouseEvent) => {
      if (windowPickerRef.current && !windowPickerRef.current.contains(e.target as Node)) {
        setWindowPickerOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      onSuspendBlurCollapse?.(false);
      onDropdownOpenChange?.(false);
    };
  }, [windowPickerOpen, onSuspendBlurCollapse, onDropdownOpenChange]);

  const openWindowPicker = useCallback(async () => {
    if (windowPickerOpen) {
      setWindowPickerOpen(false);
      return;
    }
    const list = await window.electron?.skydive?.listWindows?.().catch(() => []);
    setWindowsList(list || []);
    setWindowPickerOpen(true);
  }, [windowPickerOpen]);

  const handleSubmit = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      const trimmed = command.trim();
      if (!trimmed) return;
      setCommand("");
      await window.electron?.skydive?.runCommand?.(trimmed);
    },
    [command],
  );

  const handleCopy = useCallback(async (id: string, text: string) => {
    if (!text) return;
    await navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  }, []);

  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";
  const surfaceBox = dark ? "bg-[#222222] text-white" : "bg-[#f4f4f6] text-[#161616]";
  const userBubble = dark ? "bg-[#2b2b2b] text-white" : "bg-[#ececef] text-[#161616]";
  const chipBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-[#d4d4d4]"
    : "bg-[#ececef] hover:bg-[#e2e2e6] text-[#161616]";
  const activePill = dark ? "bg-white text-[#161616]" : "bg-[#161616] text-white";
  const dropdownPanel = dark
    ? "bg-[#1e1e1e] border border-[#383838] text-white shadow-xl"
    : "bg-white border border-[#e4e4e7] text-[#161616] shadow-xl";

  const modes: { id: SkydiveMode; label: string }[] = [
    { id: "guide", label: t("constDive.skydiveModeGuide") },
    { id: "background", label: t("constDive.skydiveModeBackground") },
    { id: "drive", label: t("constDive.skydiveModeDrive") },
  ];

  const hasBody = Boolean(
    state.pendingApproval ||
      state.missingConfig ||
      state.turns.length > 0 ||
      state.answerText ||
      state.steps.length > 0 ||
      state.lastCommand ||
      mic.micError,
  );

  const bars = [0.45, 0.9, 0.65, 1.0];

  return (
    <div className="w-full h-full flex flex-col gap-2 min-h-0 relative">
      {/* Top Row: Identity + Target App Picker + Mode Switcher + Actions */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div ref={windowPickerRef} className="flex items-center gap-1.5 min-w-0 relative">
          <span
            className={`size-2 rounded-full shrink-0 ${
              state.working
                ? "bg-white animate-pulse"
                : state.paused
                  ? "bg-neutral-400"
                  : "bg-emerald-500"
            }`}
          />
          <MousePointerClick className={`size-3.5 shrink-0 ${textPrimary}`} />
          <span className={`text-xs font-medium tracking-tight ${textPrimary}`}>
            {t("constDive.diveTitle")}
          </span>

          <button
            type="button"
            onClick={() => void openWindowPicker()}
            title={t("constDive.diveTargetWindowTooltip")}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] max-w-[125px] transition-colors cursor-pointer outline-none ${
              dark
                ? "bg-[#222222] hover:bg-[#2b2b2b] text-[#d4d4d4]"
                : "bg-[#f4f4f6] hover:bg-[#ececef] text-[#161616]"
            }`}
          >
            <span className="truncate">
              {state.targetApp
                ? state.targetApp.processName.replace(/\.exe$/i, "")
                : t("constDive.diveTargetAuto")}
            </span>
            <ChevronDown className="size-2.5 shrink-0 opacity-70" />
          </button>

          {state.paused && (
            <span className={`inline-flex items-center gap-1 text-[10px] ${textMuted}`}>
              <Pause className="size-2.5" />
            </span>
          )}

          {windowPickerOpen && (
            <div
              className={`absolute left-0 top-7 z-40 w-60 rounded-xl p-1.5 ${dropdownPanel}`}
            >
              <button
                type="button"
                onClick={() => {
                  setWindowPickerOpen(false);
                  void window.electron?.skydive?.pinTargetWindow?.(null);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-[11px] cursor-pointer outline-none ${
                  !state.pinnedTargetHwnd ? activePill : `hover:bg-white/5 ${textPrimary}`
                }`}
              >
                <span>{t("constDive.diveTargetAuto")}</span>
                {!state.pinnedTargetHwnd && <Check className="size-3" />}
              </button>
              <ScrollArea className="max-h-40 mt-1" scrollBarClassName="w-1">
                <div className="space-y-0.5">
                  {windowsList.map((w) => {
                    const isPinned = state.pinnedTargetHwnd === w.hwnd;
                    return (
                      <button
                        key={w.hwnd}
                        type="button"
                        onClick={() => {
                          setWindowPickerOpen(false);
                          void window.electron?.skydive?.pinTargetWindow?.(w.hwnd);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left text-[11px] cursor-pointer outline-none ${
                          isPinned ? activePill : chipBg
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium truncate">
                            {w.process_name.replace(/\.exe$/i, "")}
                          </div>
                          {w.title && (
                            <div className="text-[10px] opacity-70 truncate">{w.title}</div>
                          )}
                        </div>
                        {isPinned && <Check className="size-3 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </ScrollArea>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div
            className={`inline-flex items-center rounded-xl p-0.5 gap-0.5 ${
              dark ? "bg-[#222222]" : "bg-[#f4f4f6]"
            }`}
          >
            {modes.map((m) => {
              const isAct = state.mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => void window.electron?.skydive?.setMode?.(m.id)}
                  className={`px-2 py-1 rounded-[9px] text-[10.5px] font-medium transition-colors cursor-pointer outline-none ${
                    isAct
                      ? activePill
                      : dark
                        ? "text-[#969696] hover:text-white"
                        : "text-[#737373] hover:text-[#161616]"
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          {state.annotations.length > 0 && (
            <button
              type="button"
              onClick={() => void window.electron?.skydive?.clearAnnotations?.()}
              title={t("constDive.diveClearMarkers")}
              className={`size-7 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
            >
              <Eraser className="size-3.5" />
            </button>
          )}

          {state.turns.length > 0 && (
            <button
              type="button"
              onClick={() => void window.electron?.skydive?.clearResponse?.()}
              title={t("constDive.diveClearHistory")}
              className={`size-7 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
            >
              <Trash2 className="size-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onBackToNotch}
            title={t("constDive.diveBackToNotch")}
            className={`size-7 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            <LayoutGrid className="size-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              void mic.stop(false);
              void window.electron?.skydive?.stopSession?.("user_close");
            }}
            title={t("constDive.skydiveStopEscBtn")}
            className={`size-7 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Expandable Chat-Style Feed: Errors, Turns (User + Working Process + AI Output) & Approvals */}
      {hasBody && (
        <ScrollArea className="flex-1 min-h-0" scrollBarClassName="w-1.5">
          <div className="space-y-2.5 pr-1">
            {mic.micError && (
              <div
                className={`rounded-xl px-3 py-2 text-[11px] flex items-center justify-between gap-2 ${surfaceBox}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MicOff className="size-3.5 shrink-0" />
                  <span className="truncate">{mic.micError}</span>
                </div>
                <button
                  type="button"
                  onClick={mic.clearError}
                  className={`p-0.5 rounded-md cursor-pointer outline-none ${chipBg}`}
                >
                  <X className="size-3" />
                </button>
              </div>
            )}

            {state.turns.map((turn) => {
              if (turn.role === "user") {
                return (
                  <div key={turn.id} className="group flex justify-end">
                    <div
                      className={`max-w-[85%] rounded-2xl px-3 py-1.5 text-xs flex items-center gap-2 ${userBubble}`}
                    >
                      {turn.source === "voice" ? (
                        <Mic className={`size-3 shrink-0 ${textMuted}`} />
                      ) : (
                        <Keyboard className={`size-3 shrink-0 ${textMuted}`} />
                      )}
                      <span className="whitespace-pre-wrap break-words select-text">
                        {turn.text}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(turn.id, turn.text)}
                        title={t("constDive.diveCopyAnswer")}
                        className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded cursor-pointer outline-none"
                      >
                        {copiedId === turn.id ? (
                          <Check className="size-3" />
                        ) : (
                          <Copy className="size-3" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              }

              const isRunning = turn.status === "running";
              const traceOpen =
                openTraceIds[turn.id] !== undefined ? openTraceIds[turn.id] : isRunning;
              const steps = turn.steps || [];

              return (
                <div
                  key={turn.id}
                  className={`rounded-2xl px-3 py-2 space-y-2 ${surfaceBox}`}
                >
                  {(isRunning || steps.length > 0) && (
                    <div>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenTraceIds((prev) => ({
                            ...prev,
                            [turn.id]: !traceOpen,
                          }))
                        }
                        className={`inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer outline-none ${
                          dark
                            ? "text-[#969696] hover:text-white"
                            : "text-[#737373] hover:text-[#161616]"
                        }`}
                      >
                        {isRunning ? (
                          <Loader2 className="size-3 animate-spin shrink-0" />
                        ) : traceOpen ? (
                          <ChevronDown className="size-3 shrink-0" />
                        ) : (
                          <ChevronRight className="size-3 shrink-0" />
                        )}
                        <span>
                          {isRunning
                            ? state.liveActionLabel || t("constDive.diveWorking")
                            : t("constDive.diveWorkingProcess")}
                        </span>
                        {steps.length > 0 && (
                          <span className="text-[10px] opacity-70 tabular-nums">
                            ({steps.length})
                          </span>
                        )}
                      </button>

                      {traceOpen && steps.length > 0 && (
                        <div className="mt-1.5 pl-2.5 space-y-1">
                          {steps.map((st) => (
                            <div
                              key={st.id}
                              className={`flex items-center justify-between gap-2 text-[11px] ${
                                st.kind === "error"
                                  ? textPrimary
                                  : textMuted
                              }`}
                            >
                              <span className="truncate">{st.text}</span>
                              {st.durationMs && (
                                <span className="text-[10px] opacity-65 tabular-nums shrink-0">
                                  {formatDurationMs(st.durationMs)}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {turn.text && (
                    <p className="text-xs leading-relaxed whitespace-pre-wrap select-text">
                      {turn.text}
                    </p>
                  )}

                  {(turn.text || turn.missingConfig) && (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      {turn.missingConfig ? (
                        <button
                          type="button"
                          onClick={() =>
                            void window.electron?.skydive?.openSettings?.(
                              turn.missingConfig === "stt" ? "voice" : "skydive",
                            )
                          }
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer outline-none ${activePill}`}
                        >
                          <Settings2 className="size-3" />
                          <span>
                            {turn.missingConfig === "stt"
                              ? t("constDive.diveDownloadStt")
                              : t("constDive.diveConfigureAi")}
                          </span>
                        </button>
                      ) : (
                        <span className={`text-[10px] tabular-nums ${textMuted}`}>
                          {formatClockTime(turn.timestamp)}
                        </span>
                      )}

                      {turn.text && (
                        <div className="flex items-center gap-1">
                          {config.ttsEngine !== "off" && (
                            <button
                              type="button"
                              onClick={() =>
                                void window.electron?.skydive?.speakText?.(turn.text)
                              }
                              title={t("constDive.diveReplaySpeech")}
                              className={`p-1 rounded-md cursor-pointer outline-none ${chipBg}`}
                            >
                              <Volume2 className="size-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopy(turn.id, turn.text)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] cursor-pointer outline-none ${chipBg}`}
                          >
                            {copiedId === turn.id ? (
                              <Check className="size-3" />
                            ) : (
                              <Copy className="size-3" />
                            )}
                            <span>
                              {copiedId === turn.id
                                ? t("constDive.diveCopied")
                                : t("constDive.diveCopyAnswer")}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {state.pendingApproval && (
              <div className={`rounded-2xl p-2.5 space-y-2 ${surfaceBox}`}>
                <div className="space-y-0.5">
                  <p className="text-xs font-medium">{state.pendingApproval.title}</p>
                  <p className={`text-[11px] ${textMuted}`}>
                    {state.pendingApproval.reason}
                  </p>
                  {state.pendingApproval.detail && (
                    <p className={`text-[11px] font-mono truncate ${textMuted}`}>
                      {state.pendingApproval.detail}
                    </p>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-[10px] ${textMuted}`}>
                    {t("constDive.diveApprovalShortcutHint")}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void window.electron?.skydive?.resolveApproval?.(
                          state.pendingApproval!.id,
                          false,
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer outline-none ${chipBg}`}
                    >
                      {t("constDive.skydiveApprovalDeny")}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void window.electron?.skydive?.resolveApproval?.(
                          state.pendingApproval!.id,
                          true,
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer outline-none ${activePill}`}
                    >
                      {t("constDive.skydiveApprovalAllow")}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div ref={feedEndRef} />
          </div>
        </ScrollArea>
      )}

      {/* Main Command + Voice Bar */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className={`flex items-center gap-1.5 rounded-2xl px-2 py-1.5 shrink-0 ${surfaceBox}`}
      >
        {config.voiceActivation === "push_to_talk" ? (
          <button
            type="button"
            onPointerDown={() => void mic.start()}
            onPointerUp={() => void mic.stop(true)}
            onPointerLeave={() => {
              if (mic.listening) void mic.stop(true);
            }}
            title={t("constDive.diveMicHold")}
            className={`size-7 rounded-xl inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none ${
              mic.listening ? activePill : chipBg
            }`}
          >
            {mic.listening ? (
              <div className="flex items-end gap-[2px] h-3">
                {bars.map((mult, idx) => (
                  <span
                    key={idx}
                    className={`w-[2px] rounded-full transition-all duration-75 ${
                      dark ? "bg-[#161616]" : "bg-white"
                    }`}
                    style={{
                      height: `${Math.max(3, Math.round((0.25 + mic.level * mult) * 12))}px`,
                    }}
                  />
                ))}
              </div>
            ) : (
              <Mic className="size-3.5" />
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void mic.toggle()}
            title={
              mic.listening ? t("constDive.diveMicStop") : t("constDive.diveMicStart")
            }
            className={`relative size-7 rounded-xl inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none ${
              mic.listening ? activePill : chipBg
            }`}
          >
            {mic.listening ? (
              <div className="flex items-end gap-[2px] h-3">
                {bars.map((mult, idx) => (
                  <span
                    key={idx}
                    className={`w-[2px] rounded-full transition-all duration-75 ${
                      dark ? "bg-[#161616]" : "bg-white"
                    }`}
                    style={{
                      height: `${Math.max(3, Math.round((0.25 + mic.level * mult) * 12))}px`,
                    }}
                  />
                ))}
              </div>
            ) : (
              <Mic className="size-3.5" />
            )}
          </button>
        )}

        <input
          ref={inputRef}
          type="text"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder={
            mic.listening
              ? t("constDive.diveListening")
              : state.working
                ? state.liveActionLabel || t("constDive.diveWorking")
                : t("constDive.diveAskPlaceholder")
          }
          className={`flex-1 min-w-0 bg-transparent px-1.5 py-1 text-xs outline-none ${
            dark
              ? "text-white placeholder:text-[#7a7a7a]"
              : "text-[#161616] placeholder:text-[#8a8a93]"
          }`}
        />

        {state.working ? (
          <button
            type="button"
            onClick={() => void window.electron?.skydive?.abortRun?.()}
            className={`size-7 rounded-xl inline-flex items-center justify-center shrink-0 cursor-pointer outline-none ${activePill}`}
          >
            <Square className="size-3" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!command.trim()}
            className={`size-7 rounded-xl inline-flex items-center justify-center shrink-0 disabled:opacity-35 transition-colors cursor-pointer outline-none ${activePill}`}
          >
            <ArrowUp className="size-3.5" />
          </button>
        )}
      </form>
    </div>
  );
}
