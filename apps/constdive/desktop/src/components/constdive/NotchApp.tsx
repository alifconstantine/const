import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  Activity,
  Bluetooth,
  Bot,
  Calendar,
  Check,
  ChevronUp,
  Clipboard,
  FolderKanban,
  Gauge,
  MessageSquare,
  MousePointerClick,
  Music2,
  Settings,
  Settings2,
  StickyNote,
  Timer,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import type {
  NotchSnapshot,
  NotchTabId,
} from "../../../electron/constdive/types";
import {
  createDefaultSkydiveConfig,
  type SkydiveConfig,
  type SkydiveSessionState,
} from "../../../electron/skydive/types";
import {
  createDefaultConstDiveConfig,
  createDefaultSystemControlsState,
} from "../../../electron/constdive/types";
import { useTranslation, type SupportedLanguage } from "../../lib/i18n";
import { useSkydiveMic } from "../skydive/useSkydiveMic";
import { playDiveChime } from "./dive-chime";
import { DivePanel } from "./DivePanel";
import {
  computeCollapsedWidth,
  LiveActivityStrip,
} from "./LiveActivityStrip";
import { NotchShell } from "./NotchShell";
import { CalendarTab } from "./tabs/CalendarTab";
import { ChatTab } from "./tabs/ChatTab";
import { ClipboardTab } from "./tabs/ClipboardTab";
import { ControlsTab } from "./tabs/ControlsTab";
import { NotesTab } from "./tabs/NotesTab";
import { NowPlayingTab } from "./tabs/NowPlayingTab";
import { ShelfTab } from "./tabs/ShelfTab";
import { SystemMonitorTab } from "./tabs/SystemMonitorTab";
import {
  formatTimerSeconds,
  TimerTab,
  type NotchTimerMode,
  type NotchTimerState,
} from "./tabs/TimerTab";
import { UsageTab } from "./tabs/UsageTab";

const EXPANDED_WIDTH = 620;
const EXPANDED_HEIGHT = 248;
const CHAT_EXPANDED_HEIGHT = 480;
const DIVE_EXPANDED_WIDTH = 560;
const DIVE_COMPACT_HEIGHT = 114;
const DIVE_FULL_HEIGHT = 340;
const COLLAPSED_HEIGHT = 34;

const INITIAL_SNAPSHOT: NotchSnapshot = {
  config: { ...createDefaultConstDiveConfig(), enabled: true },
  theme: "dark",
  language: "en",
  fullscreenActive: false,
  media: {
    active: false,
    playing: false,
    title: "",
    artist: "",
    album: "",
    sourceApp: "",
    positionSecs: 0,
    durationSecs: 0,
    canNext: false,
    canPrev: false,
    canSeek: false,
  },
  wifi: { connected: false },
  bluetoothDevices: [],
  power: {
    present: false,
    percent: 0,
    charging: false,
    acOnline: false,
    energySaver: false,
  },
  callsPrivacy: {
    micActive: false,
    camActive: false,
    micApps: [],
    camApps: [],
    callActive: false,
  },
  lockKeys: { capsLock: false, numLock: false },
  system: {
    cpuPercent: 0,
    memUsedMb: 0,
    memTotalMb: 0,
    memPercent: 0,
    diskUsedPercent: 0,
    netRxKbps: 0,
    netTxKbps: 0,
    uptimeSecs: 0,
    cpuHistory: [],
    memHistory: [],
    netHistory: [],
  },
  controls: createDefaultSystemControlsState(),
  codingAgents: [],
  activeBanner: null,
  notes: [],
  clipboardHistory: [],
  shelfItems: [],
  calendarEvents: [],
  sensors: {
    platform: "win32",
    nativeHelperSupported: true,
    nativeHelperConnected: false,
  },
};

const TAB_ITEMS: ReadonlyArray<{
  id: NotchTabId;
  icon: typeof Music2;
  labelKey: string;
}> = [
  { id: "chat", icon: MessageSquare, labelKey: "constDive.tabChat" },
  { id: "usage", icon: Gauge, labelKey: "constDive.tabUsage" },
  { id: "controls", icon: Settings2, labelKey: "constDive.tabControls" },
  { id: "media", icon: Music2, labelKey: "constDive.tabMedia" },
  { id: "system", icon: Activity, labelKey: "constDive.tabSystem" },
  { id: "timer", icon: Timer, labelKey: "constDive.tabTimer" },
  { id: "notes", icon: StickyNote, labelKey: "constDive.tabNotes" },
  { id: "clipboard", icon: Clipboard, labelKey: "constDive.tabClipboard" },
  { id: "shelf", icon: FolderKanban, labelKey: "constDive.tabShelf" },
  { id: "calendar", icon: Calendar, labelKey: "constDive.tabCalendar" },
];

export default function NotchApp() {
  const { t, setLanguage } = useTranslation();
  const [snapshot, setSnapshot] = useState<NotchSnapshot>(INITIAL_SNAPSHOT);
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<NotchTabId>("controls");
  const [chatMounted, setChatMounted] = useState(false);
  const [skydiveState, setSkydiveState] = useState<SkydiveSessionState | null>(null);
  const [skydiveConfig, setSkydiveConfig] = useState<SkydiveConfig>(() =>
    createDefaultSkydiveConfig(),
  );
  const [diveViewActive, setDiveViewActive] = useState(false);
  const prevSkydiveActiveRef = useRef(false);
  const [autoRevealed, setAutoRevealed] = useState(false);
  const [showAgentsStrip, setShowAgentsStrip] = useState(false);
  const [timer, setTimer] = useState<NotchTimerState>({
    mode: "timer",
    running: false,
    hasStarted: false,
    durationSecs: 4 * 60,
    remainingSecs: 4 * 60,
    elapsedSecs: 0,
    laps: [],
  });

  const hoverTimerRef = useRef<number | null>(null);
  const suspendBlurCollapseRef = useRef(false);
  const ttsAudioRef = useRef<HTMLAudioElement>(null);
  const echoCooldownTimerRef = useRef<number | null>(null);
  const lastNoticeIdRef = useRef<string | null>(null);
  const noticeDismissTimerRef = useRef<number | null>(null);
  const [ttsAudioPlaying, setTtsAudioPlaying] = useState(false);
  const [sapiSpeaking, setSapiSpeaking] = useState(false);
  const [echoCooldown, setEchoCooldown] = useState(false);
  const [diveDropdownOpen, setDiveDropdownOpen] = useState(false);
  const [diveNotice, setDiveNotice] = useState<SkydiveSessionState["completionNotice"]>(null);
  const dark = snapshot.theme === "dark";

  const micEchoGuarded =
    ttsAudioPlaying ||
    sapiSpeaking ||
    echoCooldown ||
    Boolean(skydiveState?.working && !skydiveState?.pendingApproval);

  const mic = useSkydiveMic({
    aiPath: skydiveConfig.aiPath,
    voiceActivation: skydiveConfig.voiceActivation,
    deviceId: skydiveConfig.micDeviceId,
    continuous: skydiveState?.continuousVoice ?? skydiveConfig.continuousVoice,
    trailingSilenceMs: skydiveConfig.vadSilenceMs,
    pausedForPlayback: micEchoGuarded,
  });

  const holdEchoCooldown = (durationMs: number) => {
    setEchoCooldown(true);
    if (echoCooldownTimerRef.current) {
      window.clearTimeout(echoCooldownTimerRef.current);
    }
    echoCooldownTimerRef.current = window.setTimeout(() => {
      setEchoCooldown(false);
      echoCooldownTimerRef.current = null;
    }, durationMs);
  };

  // Sync Tailwind dark class inside Notch window
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  // Subscribe to snapshot, theme, and language updates from Electron main process
  useEffect(() => {
    const api = window.electron?.constdive;
    if (!api) return;

    void api.getSnapshot().then((snap) => {
      if (!snap) return;
      setSnapshot(snap);
      if (snap.language) {
        setLanguage(snap.language as SupportedLanguage);
      }
    });

    const offSnap = api.onSnapshot((snap) => {
      setSnapshot(snap);
    });
    const offTheme = api.onThemeUpdated((theme) => {
      setSnapshot((prev) => ({ ...prev, theme }));
    });
    const offLang = api.onLanguageUpdated((lang) => {
      setLanguage(lang as SupportedLanguage);
    });

    const skyApi = window.electron?.skydive;
    const handleSkyState = (st?: SkydiveSessionState | null) => {
      if (!st) return;
      setSkydiveState(st);
      const wasActive = prevSkydiveActiveRef.current;
      prevSkydiveActiveRef.current = st.active;
      if (!wasActive && st.active) {
        setDiveViewActive(true);
        setExpanded(true);
      } else if (wasActive && !st.active) {
        setDiveViewActive(false);
        void mic.stop(false);
      }
    };
    void skyApi?.getState?.().then(handleSkyState);
    void skyApi?.getConfig?.().then((cfg) => {
      if (cfg) setSkydiveConfig(cfg);
    });
    const offSky = skyApi?.onStateUpdated?.(handleSkyState);
    const offSkyCfg = skyApi?.onConfigUpdated?.((cfg) => {
      if (cfg) setSkydiveConfig(cfg);
    });
    const offPlayAudio = skyApi?.onPlayAudio?.((ev) => {
      if (!ev?.dataUrl || !ttsAudioRef.current) return;
      setTtsAudioPlaying(true);
      ttsAudioRef.current.src = ev.dataUrl;
      void ttsAudioRef.current.play().catch(() => {
        setTtsAudioPlaying(false);
        holdEchoCooldown(300);
      });
    });
    const offStopAudio = skyApi?.onStopAudio?.(() => {
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current.currentTime = 0;
      }
      setTtsAudioPlaying(false);
      holdEchoCooldown(150);
    });
    const offSapiSpeaking = skyApi?.onSapiSpeaking?.((speaking) => {
      setSapiSpeaking(speaking);
      if (!speaking) {
        holdEchoCooldown(300);
      }
    });
    const offStopListening = skyApi?.onStopListening?.(() => {
      void mic.stop(false);
    });

    return () => {
      offSnap?.();
      offTheme?.();
      offLang?.();
      offSky?.();
      offSkyCfg?.();
      offPlayAudio?.();
      offStopAudio?.();
      offSapiSpeaking?.();
      offStopListening?.();
      if (echoCooldownTimerRef.current) {
        window.clearTimeout(echoCooldownTimerRef.current);
      }
      if (noticeDismissTimerRef.current) {
        window.clearTimeout(noticeDismissTimerRef.current);
      }
    };
  }, [setLanguage, mic.stop]);

  // Surface mic errors even when Notch is collapsed
  useEffect(() => {
    if (!mic.micError) return;
    setDiveNotice({
      id: `mic-err-${Date.now()}`,
      kind: "error",
      title: "Microphone",
      summary: mic.micError,
      at: Date.now(),
    });
    if (noticeDismissTimerRef.current) {
      window.clearTimeout(noticeDismissTimerRef.current);
    }
    noticeDismissTimerRef.current = window.setTimeout(() => {
      setDiveNotice(null);
    }, 5500);
  }, [mic.micError]);

  // Play completion sound chime & show transient collapsed banner whenever a new notice arrives
  useEffect(() => {
    const notice = skydiveState?.completionNotice;
    if (!notice || notice.id === lastNoticeIdRef.current) return;
    lastNoticeIdRef.current = notice.id;
    setDiveNotice(notice);
    if (noticeDismissTimerRef.current) {
      window.clearTimeout(noticeDismissTimerRef.current);
    }
    noticeDismissTimerRef.current = window.setTimeout(() => {
      setDiveNotice(null);
    }, 4500);

    if (skydiveConfig.completionSound !== false) {
      const dur = playDiveChime(notice.kind);
      if (dur > 0) holdEchoCooldown(dur + 250);
    }
  }, [skydiveState?.completionNotice?.id, skydiveConfig.completionSound]);

  // Ensure activeTab stays on an enabled tab
  const enabledTabs = useMemo(
    () => TAB_ITEMS.filter((item) => snapshot.config.tabs[item.id] !== false),
    [snapshot.config.tabs],
  );

  useEffect(() => {
    if (enabledTabs.length > 0 && !enabledTabs.some((t) => t.id === activeTab)) {
      setActiveTab(enabledTabs[0]!.id);
    }
  }, [enabledTabs, activeTab]);

  useEffect(() => {
    if (expanded && activeTab === "chat") {
      setChatMounted(true);
    }
  }, [expanded, activeTab]);

  // Background timer tick so collapsed pill countdown stays live across tabs
  useEffect(() => {
    if (!timer.running) return;
    const id = window.setInterval(() => {
      setTimer((prev) => {
        if (!prev.running) return prev;
        if (prev.mode === "stopwatch") {
          return { ...prev, elapsedSecs: prev.elapsedSecs + 1 };
        }
        if (prev.remainingSecs <= 1) {
          return {
            ...prev,
            running: false,
            hasStarted: false,
            remainingSecs: 0,
          };
        }
        return { ...prev, remainingSecs: prev.remainingSecs - 1 };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timer.running]);

  // Collapse on Escape or losing focus when expanded
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        if (diveViewActive && skydiveState?.working) {
          void window.electron?.skydive?.abortRun?.();
          return;
        }
        setExpanded(false);
        setShowAgentsStrip(false);
      }
    };
    const onBlur = () => {
      if (suspendBlurCollapseRef.current) return;
      if (
        diveViewActive &&
        (skydiveState?.pendingApproval ||
          skydiveState?.working ||
          skydiveState?.listening ||
          mic.listening)
      ) {
        return;
      }
      setExpanded(false);
      setShowAgentsStrip(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    expanded,
    diveViewActive,
    skydiveState?.working,
    skydiveState?.pendingApproval,
    skydiveState?.listening,
    mic.listening,
  ]);

  // Keep collapsed clock minute fresh even when idle
  const [, setClockTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setClockTick((v) => v + 1), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const collapsedTimerInfo = timer.running
    ? {
        running: true,
        label: formatTimerSeconds(
          timer.mode === "stopwatch" ? timer.elapsedSecs : timer.remainingSecs,
        ),
      }
    : null;

  const skydiveActive = Boolean(skydiveState?.active);
  const showingDive = expanded && diveViewActive && skydiveState?.active;
  const diveHasBody = Boolean(
    diveDropdownOpen ||
      skydiveState?.pendingApproval ||
      skydiveState?.missingConfig ||
      (skydiveState?.turns?.length || 0) > 0 ||
      skydiveState?.answerText ||
      (skydiveState?.steps?.length || 0) > 0 ||
      skydiveState?.lastCommand ||
      mic.micError,
  );

  const targetWidth = expanded
    ? showingDive
      ? DIVE_EXPANDED_WIDTH
      : EXPANDED_WIDTH
    : computeCollapsedWidth(
        snapshot,
        collapsedTimerInfo,
        skydiveActive || mic.listening,
        Boolean(diveNotice && !skydiveState?.working),
      );
  const targetHeight = expanded
    ? showingDive
      ? diveHasBody
        ? DIVE_FULL_HEIGHT
        : DIVE_COMPACT_HEIGHT
      : activeTab === "chat"
        ? CHAT_EXPANDED_HEIGHT
        : EXPANDED_HEIGHT
    : COLLAPSED_HEIGHT;

  const hasUrgentSignal = Boolean(
    skydiveActive ||
      mic.listening ||
      diveNotice ||
      snapshot.activeBanner ||
      snapshot.codingAgents.some((a) => a.pendingApproval) ||
      snapshot.callsPrivacy.callActive,
  );
  const autoHidden =
    snapshot.config.autoHide && !expanded && !autoRevealed && !hasUrgentSignal;

  const connectedBt = snapshot.bluetoothDevices.find((d) => d.connected);
  const harnessAgents = snapshot.codingAgents.filter((a) => a.source === "harness");
  const pendingAgentsCount = harnessAgents.filter(
    (a) => a.pendingApproval,
  ).length;

  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";
  const chipBg = dark
    ? "bg-[#222222] hover:bg-[#2b2b2b] text-[#d4d4d4]"
    : "bg-[#f4f4f6] hover:bg-[#e5e5e8] text-[#161616]";

  const handleTimerSetMode = (mode: NotchTimerMode) => {
    setTimer((prev) => ({
      ...prev,
      mode,
    }));
  };

  const handleTimerSetDurationSecs = (totalSecs: number) => {
    const safe = Math.max(0, Math.round(totalSecs));
    setTimer((prev) => ({
      ...prev,
      running: false,
      hasStarted: false,
      durationSecs: safe,
      remainingSecs: safe,
    }));
  };

  const handleTimerToggleRun = () => {
    setTimer((prev) => {
      if (prev.mode !== "stopwatch") {
        const baseSecs =
          prev.remainingSecs === 0 ? prev.durationSecs : prev.remainingSecs;
        if (baseSecs <= 0) return prev;
        return {
          ...prev,
          running: !prev.running,
          hasStarted: true,
          remainingSecs: baseSecs,
        };
      }
      return { ...prev, running: !prev.running };
    });
  };

  const handleTimerReset = () => {
    setTimer((prev) => ({
      ...prev,
      running: false,
      hasStarted: false,
      remainingSecs: prev.durationSecs,
      elapsedSecs: 0,
      laps: prev.mode === "stopwatch" ? [] : prev.laps,
    }));
  };

  const handleTimerLap = () => {
    setTimer((prev) => ({
      ...prev,
      laps: [prev.elapsedSecs, ...prev.laps].slice(0, 30),
    }));
  };

  const handleFilesDropped = async (paths: string[]) => {
    if (paths.length === 0) return;
    await window.electron?.constdive?.addShelfPaths?.(paths);
    setExpanded(true);
    if (snapshot.config.tabs.shelf !== false) {
      setActiveTab("shelf");
    }
  };

  return (
    <NotchShell
      shape={snapshot.config.shape}
      position={snapshot.config.position}
      expanded={expanded}
      autoHidden={autoHidden}
      reduceMotion={snapshot.config.reduceMotion}
      dark={dark}
      targetWidth={targetWidth}
      targetHeight={targetHeight}
      onTopEdgeEnter={() => setAutoRevealed(true)}
      onShellPointerEnter={() => {
        if (hoverTimerRef.current) {
          window.clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = null;
        }
        setAutoRevealed(true);
        if (snapshot.config.expandOnHover && !expanded) {
          hoverTimerRef.current = window.setTimeout(() => {
            setExpanded(true);
          }, 160);
        }
      }}
      onShellPointerLeave={() => {
        if (hoverTimerRef.current) {
          window.clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = null;
        }
        setAutoRevealed(false);
      }}
      onInteractiveChange={(interactive) => {
        void window.electron?.constdive?.setInteractive?.(interactive);
      }}
      onFilesDropped={(paths) => void handleFilesDropped(paths)}
    >
      {/* Persistent hidden audio element so TTS never stops when Notch collapses */}
      <audio
        ref={ttsAudioRef}
        className="hidden"
        onPlay={() => setTtsAudioPlaying(true)}
        onEnded={() => {
          setTtsAudioPlaying(false);
          holdEchoCooldown(300);
        }}
        onError={() => {
          setTtsAudioPlaying(false);
          holdEchoCooldown(300);
        }}
      />
      {!expanded && (
        <motion.div
          key="collapsed"
          initial={snapshot.config.reduceMotion ? false : { opacity: 0.7 }}
          animate={{ opacity: 1 }}
          transition={{ duration: snapshot.config.reduceMotion ? 0 : 0.14 }}
          className="w-full h-full"
        >
          <LiveActivityStrip
            snapshot={snapshot}
            dark={dark}
            timerInfo={collapsedTimerInfo}
            skydiveState={skydiveState}
            micListening={mic.listening}
            micLevel={mic.level}
            diveNotice={diveNotice}
            onExpand={() => setExpanded(true)}
            onExpandToTab={(tab) => {
              setDiveViewActive(false);
              if (tab && snapshot.config.tabs[tab] !== false) {
                setActiveTab(tab);
              }
              setExpanded(true);
            }}
            onOpenDive={() => {
              setDiveNotice(null);
              if (!skydiveState?.active) {
                void window.electron?.skydive?.startSession?.();
              }
              setDiveViewActive(true);
              setExpanded(true);
            }}
            onStopDive={() => {
              void mic.stop(false);
              void window.electron?.skydive?.stopSession?.("strip_stop");
            }}
            onAbortDive={() => {
              void window.electron?.skydive?.abortRun?.();
            }}
            onToggleMic={() => {
              void mic.toggle();
            }}
            onDismissDiveNotice={() => setDiveNotice(null)}
            onApprove={(conversationId, approvalId, decision) => {
              void window.electron?.constdive?.respondApproval?.({
                conversationId,
                approvalId,
                decision,
              });
            }}
            onRevealFile={(filePath) => {
              void window.electron?.constdive?.revealShelfItem?.(filePath);
            }}
            onDismissBanner={() => {
              void window.electron?.constdive?.dismissActivity?.();
            }}
          />
        </motion.div>
      )}
      {(expanded || chatMounted) && (
        <motion.div
          key="expanded"
          initial={snapshot.config.reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: expanded ? 1 : 0 }}
          transition={{ duration: snapshot.config.reduceMotion ? 0 : 0.14 }}
          className={expanded ? "w-full h-full px-3.5 pt-2.5 pb-3 flex flex-col gap-2" : "hidden"}
        >
          {showingDive && skydiveState ? (
            <DivePanel
              state={skydiveState}
              config={skydiveConfig}
              dark={dark}
              mic={mic}
              onBackToNotch={() => setDiveViewActive(false)}
              onSuspendBlurCollapse={(suspended) => {
                suspendBlurCollapseRef.current = suspended;
              }}
              onDropdownOpenChange={setDiveDropdownOpen}
            />
          ) : (
            <>
          {/* Header Strip */}
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-0.5 min-w-0">
              {enabledTabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setShowAgentsStrip(false);
                      setActiveTab(tab.id);
                    }}
                    title={t(tab.labelKey as any)}
                    className={`relative px-2 py-1.5 rounded-xl flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer outline-none ${
                      active ? textPrimary : textMuted
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="constdive-notch-tab-pill"
                        transition={
                          snapshot.config.reduceMotion
                            ? { duration: 0 }
                            : { type: "spring", stiffness: 500, damping: 36 }
                        }
                        className={`absolute inset-0 rounded-xl ${
                          dark ? "bg-[#2b2b2b]" : "bg-[#ececef]"
                        }`}
                      />
                    )}
                    <Icon className="relative z-10 size-3.5 shrink-0" />
                  </button>
                );
              })}
            </div>

            {/* Right Status + Settings + Collapse */}
            <div className="flex items-center gap-1.5 shrink-0">
              {snapshot.config.liveActivities.coding_agents &&
                harnessAgents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAgentsStrip((v) => !v)}
                    className={`h-7 px-2 rounded-xl text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer outline-none ${
                      pendingAgentsCount > 0
                        ? "bg-[#f59e0b]/20 text-[#f59e0b]"
                        : chipBg
                    }`}
                    title={t("constDive.codingAgentsTitle")}
                  >
                    <Bot className="size-3.5 text-[#0066ff]" />
                    <span className="tabular-nums">
                      {harnessAgents.length}
                    </span>
                  </button>
                )}

              {snapshot.config.liveActivities.bluetooth &&
                snapshot.controls.bluetoothAvailable &&
                connectedBt && (
                  <button
                    type="button"
                    onClick={() =>
                      void window.electron?.constdive?.openOsSettings?.("bluetooth")
                    }
                    className={`h-7 px-2 rounded-xl text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer outline-none ${chipBg}`}
                    title={connectedBt.name}
                  >
                    <Bluetooth className="size-3 text-[#0066ff]" />
                    {connectedBt.batteryPercent !== undefined && (
                      <span className="tabular-nums">
                        {connectedBt.batteryPercent}%
                      </span>
                    )}
                  </button>
                )}

              {snapshot.config.liveActivities.wifi &&
                snapshot.controls.wifiAvailable && (
                  <button
                    type="button"
                    onClick={() =>
                      void window.electron?.constdive?.openOsSettings?.("wifi")
                    }
                    className={`size-7 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
                    title={
                      snapshot.wifi.connected
                        ? snapshot.wifi.ssid || t("constDive.wifiLabel")
                        : t("constDive.disconnectedLabel")
                    }
                  >
                    {snapshot.wifi.connected ? (
                      <Wifi className="size-3.5 text-[#0066ff]" />
                    ) : (
                      <WifiOff className="size-3.5" />
                    )}
                  </button>
                )}

              <button
                type="button"
                onClick={() => {
                  if (skydiveActive) {
                    setDiveViewActive(true);
                    setExpanded(true);
                  } else {
                    void window.electron?.skydive?.startSession?.();
                  }
                }}
                title={t("constDive.skydiveQuickToggleTitle")}
                className={`relative size-7 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
              >
                <MousePointerClick className="size-3.5" />
                {skydiveActive && (
                  <span
                    className="absolute top-1 right-1 size-1.5 rounded-full bg-emerald-500"
                    aria-hidden="true"
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  void window.electron?.constdive?.openSettings?.("constdive")
                }
                title={t("constDive.settingsButtonTitle")}
                className={`size-7 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
              >
                <Settings className="size-3.5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setExpanded(false);
                  setShowAgentsStrip(false);
                }}
                title={t("constDive.collapseButtonTitle")}
                className={`size-7 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
              >
                <ChevronUp className="size-3.5" />
              </button>
            </div>
          </div>

          {/* Inline Coding Agents Strip (when toggled or pending approval) */}
          {(showAgentsStrip || pendingAgentsCount > 0) &&
            harnessAgents.length > 0 && (
              <div
                className={`rounded-xl px-3 py-2 flex items-center justify-between gap-2 shrink-0 ${
                  dark ? "bg-[#222222]" : "bg-[#f4f4f6]"
                }`}
              >
                {(() => {
                  const agent =
                    harnessAgents.find((a) => a.pendingApproval) ||
                    harnessAgents[0]!;
                  const approval = agent.pendingApproval;
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (agent.conversationId) {
                            void window.electron?.constdive?.focusConversation?.(
                              agent.conversationId,
                            );
                          }
                        }}
                        className="flex items-center gap-2 min-w-0 text-left cursor-pointer outline-none"
                      >
                        <span
                          className={`size-2 rounded-full shrink-0 ${
                            approval
                              ? "bg-[#f59e0b] animate-pulse"
                              : "bg-[#0066ff] animate-pulse"
                          }`}
                        />
                        <span className={`text-xs font-medium truncate ${textPrimary}`}>
                          {agent.name}
                        </span>
                        <span className={`text-[11px] truncate ${textMuted}`}>
                          {approval
                            ? `${approval.toolName}${approval.command ? `: ${approval.command}` : ""}`
                            : agent.activeTool || agent.objective}
                        </span>
                      </button>

                      {approval && agent.conversationId && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void window.electron?.constdive?.respondApproval?.({
                                conversationId: agent.conversationId!,
                                approvalId: approval.approvalId,
                                decision: "allow_once",
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-[#0066ff] text-white hover:opacity-90 cursor-pointer outline-none"
                          >
                            <Check className="size-3" />
                            <span>{t("constDive.allowOnce")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void window.electron?.constdive?.respondApproval?.({
                                conversationId: agent.conversationId!,
                                approvalId: approval.approvalId,
                                decision: "deny",
                              })
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer outline-none ${chipBg}`}
                          >
                            <X className="size-3" />
                            <span>{t("constDive.deny")}</span>
                          </button>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

          {/* Active Tab Content */}
          <div className="flex-1 min-h-0">
            {chatMounted && (
              <div className={expanded && activeTab === "chat" ? "h-full w-full" : "hidden"}>
                <ChatTab
                  dark={dark}
                  onSuspendBlurCollapse={(suspended) => {
                    suspendBlurCollapseRef.current = suspended;
                  }}
                />
              </div>
            )}
            {expanded && activeTab === "usage" && <UsageTab dark={dark} />}
            {expanded && activeTab === "controls" && (
              <ControlsTab
                controls={snapshot.controls}
                wifi={snapshot.wifi}
                bluetoothDevices={snapshot.bluetoothDevices}
                dark={dark}
              />
            )}
            {expanded && activeTab === "media" && (
              <NowPlayingTab media={snapshot.media} dark={dark} />
            )}
            {expanded && activeTab === "system" && (
              <SystemMonitorTab
                system={snapshot.system}
                power={snapshot.power}
                dark={dark}
              />
            )}
            {expanded && activeTab === "timer" && (
              <TimerTab
                state={timer}
                dark={dark}
                use24hClock={snapshot.config.use24hClock}
                onSetMode={handleTimerSetMode}
                onSetDurationSecs={handleTimerSetDurationSecs}
                onToggleRun={handleTimerToggleRun}
                onReset={handleTimerReset}
                onLap={handleTimerLap}
              />
            )}
            {expanded && activeTab === "notes" && (
              <NotesTab notes={snapshot.notes} dark={dark} />
            )}
            {expanded && activeTab === "clipboard" && (
              <ClipboardTab entries={snapshot.clipboardHistory} dark={dark} />
            )}
            {expanded && activeTab === "shelf" && (
              <ShelfTab items={snapshot.shelfItems} dark={dark} />
            )}
            {expanded && activeTab === "calendar" && (
              <CalendarTab events={snapshot.calendarEvents} dark={dark} />
            )}
          </div>
            </>
          )}
        </motion.div>
      )}
    </NotchShell>
  );
}
