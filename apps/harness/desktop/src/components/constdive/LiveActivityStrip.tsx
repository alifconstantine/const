import {
  BatteryCharging,
  BatteryLow,
  Bluetooth,
  Bot,
  CalendarClock,
  Camera,
  Check,
  Download,
  Loader2,
  Lock,
  Mic,
  Music2,
  PhoneCall,
  Timer,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import type {
  NotchSnapshot,
  NotchTabId,
} from "../../../electron/constdive/types";
import { useTranslation } from "../../lib/i18n";

export interface CollapsedTimerInfo {
  running: boolean;
  label: string;
}

export interface LiveActivityStripProps {
  snapshot: NotchSnapshot;
  dark: boolean;
  timerInfo: CollapsedTimerInfo | null;
  onExpand: () => void;
  onExpandToTab?: (tab?: NotchTabId) => void;
  onApprove: (
    conversationId: string,
    approvalId: string,
    decision: "allow_once" | "deny",
  ) => void;
  onRevealFile: (filePath: string) => void;
  onDismissBanner: () => void;
}

function formatClock(use24h: boolean): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: !use24h,
  });
}

function formatDate(lang: string, compact = false): string {
  try {
    return new Intl.DateTimeFormat(
      lang || "en",
      compact
        ? { day: "numeric", month: "short" }
        : { weekday: "short", day: "numeric", month: "short" },
    ).format(new Date());
  } catch {
    return new Date().toLocaleDateString();
  }
}

function renderBannerIcon(kind: string, dark: boolean) {
  const cls = dark
    ? "size-3.5 text-white shrink-0"
    : "size-3.5 text-[#161616] shrink-0";
  switch (kind) {
    case "songs":
      return <Music2 className="size-3.5 text-[#0066ff] shrink-0" />;
    case "wifi":
      return <Wifi className="size-3.5 text-[#0066ff] shrink-0" />;
    case "bluetooth":
      return <Bluetooth className="size-3.5 text-[#0066ff] shrink-0" />;
    case "charging":
      return <BatteryCharging className="size-3.5 text-[#22c55e] shrink-0" />;
    case "reminders":
      return <CalendarClock className="size-3.5 text-[#0066ff] shrink-0" />;
    case "downloads":
      return <Download className="size-3.5 text-[#0066ff] shrink-0" />;
    case "calls":
      return <PhoneCall className="size-3.5 text-[#ef4444] shrink-0" />;
    case "lock_keys":
      return <Lock className={cls} />;
    default:
      return <Bot className="size-3.5 text-[#0066ff] shrink-0" />;
  }
}

export function computeCollapsedWidth(
  snapshot: NotchSnapshot,
  timerInfo: CollapsedTimerInfo | null,
): number {
  const harnessAgents = snapshot.config.liveActivities.coding_agents
    ? snapshot.codingAgents.filter((a) => a.source === "harness")
    : [];

  if (harnessAgents.some((a) => a.pendingApproval)) {
    return 350;
  }
  if (snapshot.activeBanner) {
    return snapshot.activeBanner.filePath ? 330 : 290;
  }
  if (
    snapshot.config.liveActivities.calls &&
    (snapshot.callsPrivacy.callActive ||
      snapshot.callsPrivacy.micActive ||
      snapshot.callsPrivacy.camActive)
  ) {
    return 250;
  }
  if (harnessAgents.length > 0) {
    return 272;
  }
  if (
    snapshot.config.liveActivities.songs &&
    snapshot.media.active &&
    snapshot.media.playing
  ) {
    return 252;
  }
  if (timerInfo?.running) {
    return 206;
  }
  if (snapshot.config.showClockInCollapsed) {
    return snapshot.config.use24hClock ? 184 : 204;
  }
  return 108;
}

export function LiveActivityStrip({
  snapshot,
  dark,
  timerInfo,
  onExpand,
  onExpandToTab,
  onApprove,
  onRevealFile,
  onDismissBanner,
}: LiveActivityStripProps) {
  const { t, language } = useTranslation();
  const { config } = snapshot;

  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";
  const chipBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838]"
    : "bg-[#f1f1f3] hover:bg-[#e5e5e8]";

  const harnessAgents = config.liveActivities.coding_agents
    ? snapshot.codingAgents.filter((a) => a.source === "harness")
    : [];
  const pendingAgent = harnessAgents.find(
    (a) => a.pendingApproval && a.conversationId,
  );

  const openTabOrExpand = (tab?: NotchTabId) => {
    if (onExpandToTab) {
      onExpandToTab(tab);
    } else {
      onExpand();
    }
  };

  // 1. Highest priority: Pending Const Harness agent approval
  if (pendingAgent && pendingAgent.pendingApproval && pendingAgent.conversationId) {
    const approval = pendingAgent.pendingApproval;
    return (
      <div
        onClick={() => openTabOrExpand()}
        className="w-full h-full px-3 flex items-center justify-between gap-2 cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="size-2 rounded-full bg-[#f59e0b] animate-pulse shrink-0" />
          <span className={`text-xs font-medium truncate ${textPrimary}`}>
            {approval.toolName}
          </span>
        </div>
        <div
          className="flex items-center gap-1 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() =>
              onApprove(
                pendingAgent.conversationId!,
                approval.approvalId,
                "allow_once",
              )
            }
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#0066ff] text-white hover:opacity-90 transition-opacity cursor-pointer"
          >
            <Check className="size-3" />
            <span>{t("constDive.allowOnce")}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onApprove(
                pendingAgent.conversationId!,
                approval.approvalId,
                "deny",
              )
            }
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${chipBg} ${textPrimary} transition-colors cursor-pointer`}
          >
            <X className="size-3" />
          </button>
        </div>
      </div>
    );
  }

  // 2. Transient arrival banner (Songs, Wi-Fi, Bluetooth+Battery, Charging, Reminders, Downloads, Lock Keys)
  if (snapshot.activeBanner) {
    const banner = snapshot.activeBanner;
    const bannerTitle = banner.title.startsWith("constDive.")
      ? t(banner.title as any)
      : banner.title;
    const bannerSubtitle = banner.subtitle?.startsWith("constDive.")
      ? t(banner.subtitle as any)
      : banner.subtitle;
    return (
      <div
        onClick={() =>
          openTabOrExpand(banner.kind === "songs" ? "media" : undefined)
        }
        className="w-full h-full px-3 flex items-center justify-between gap-2 cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {banner.kind === "songs" && snapshot.media.artworkDataUrl ? (
            <img
              src={snapshot.media.artworkDataUrl}
              alt=""
              className="size-5 rounded-md object-cover shrink-0"
            />
          ) : banner.kind === "wifi" && banner.badge === "OFF" ? (
            <WifiOff className={`size-3.5 shrink-0 ${textMuted}`} />
          ) : banner.kind === "charging" &&
            banner.title === "constDive.bannerLowBattery" ? (
            <BatteryLow className="size-3.5 text-[#ef4444] shrink-0" />
          ) : (
            renderBannerIcon(banner.kind, dark)
          )}
          <span className={`text-xs font-medium truncate ${textPrimary}`}>
            {bannerTitle}
          </span>
          {bannerSubtitle && (
            <span className={`text-[11px] truncate ${textMuted}`}>
              {bannerSubtitle}
            </span>
          )}
        </div>
        <div
          className="flex items-center gap-1.5 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          {banner.badge && (
            <span className={`text-[11px] font-medium tabular-nums ${textMuted}`}>
              {banner.badge}
            </span>
          )}
          {banner.filePath && (
            <button
              type="button"
              onClick={() => onRevealFile(banner.filePath!)}
              className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#0066ff] text-white hover:opacity-90 cursor-pointer"
            >
              {t("constDive.reveal")}
            </button>
          )}
          {banner.kind === "reminders" && (
            <button
              type="button"
              onClick={onDismissBanner}
              className={`p-0.5 rounded-full ${chipBg} ${textMuted} cursor-pointer`}
              aria-label={t("constDive.dismiss")}
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </div>
    );
  }

  // 3. Active Call or Mic/Camera indicator
  if (
    config.liveActivities.calls &&
    (snapshot.callsPrivacy.callActive ||
      snapshot.callsPrivacy.micActive ||
      snapshot.callsPrivacy.camActive)
  ) {
    const label =
      snapshot.callsPrivacy.callApp ||
      snapshot.callsPrivacy.camApps[0] ||
      snapshot.callsPrivacy.micApps[0] ||
      t("constDive.callActiveLabel");
    return (
      <button
        type="button"
        onClick={() => openTabOrExpand()}
        className="w-full h-full px-3 flex items-center justify-between gap-2 cursor-pointer outline-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="size-2 rounded-full bg-[#ef4444] animate-pulse shrink-0" />
          {snapshot.callsPrivacy.camActive && (
            <Camera className="size-3.5 text-[#22c55e] shrink-0" />
          )}
          {snapshot.callsPrivacy.micActive && (
            <Mic className="size-3.5 text-[#ef4444] shrink-0" />
          )}
          <span className={`text-xs font-medium truncate ${textPrimary}`}>
            {label}
          </span>
        </div>
        {config.showClockInCollapsed && (
          <span className={`text-[11px] tabular-nums shrink-0 ${textMuted}`}>
            {formatClock(config.use24hClock)}
          </span>
        )}
      </button>
    );
  }

  // 4. Running Const Harness Agent: Clock + Compact Date on left, Agent status badge on right of clock
  if (harnessAgents.length > 0) {
    const topAgent = harnessAgents[0]!;
    return (
      <button
        type="button"
        onClick={() => openTabOrExpand()}
        className="w-full h-full px-3.5 flex items-center justify-between gap-2.5 cursor-pointer outline-none"
      >
        <div className="flex items-center gap-1.5 shrink-0">
          {config.showClockInCollapsed && (
            <span className={`text-xs font-medium tabular-nums ${textPrimary}`}>
              {formatClock(config.use24hClock)}
            </span>
          )}
          <span className={`text-[11px] tabular-nums ${textMuted}`}>
            {formatDate(language, true)}
          </span>
        </div>
        <div className="flex items-center gap-1.5 min-w-0">
          <Loader2 className="size-3 text-[#0066ff] animate-spin shrink-0" />
          <span className={`text-[11px] font-medium truncate ${textPrimary}`}>
            {topAgent.activeTool || t("constDive.agentRunningShort")}
          </span>
          {harnessAgents.length > 1 && (
            <span className={`text-[11px] tabular-nums shrink-0 ${textMuted}`}>
              +{harnessAgents.length - 1}
            </span>
          )}
        </div>
      </button>
    );
  }

  // 5. Actively Playing Music Pill
  if (config.liveActivities.songs && snapshot.media.active && snapshot.media.playing) {
    return (
      <button
        type="button"
        onClick={() => openTabOrExpand("media")}
        className="w-full h-full px-3 flex items-center justify-between gap-2 cursor-pointer outline-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          {snapshot.media.artworkDataUrl ? (
            <img
              src={snapshot.media.artworkDataUrl}
              alt=""
              className="size-5 rounded-[5px] object-cover shrink-0 shadow-xs"
            />
          ) : (
            <span
              className={`size-5 rounded-[5px] flex items-center justify-center shrink-0 ${
                dark ? "bg-[#2b2b2b]" : "bg-[#e5e5e8]"
              }`}
            >
              <Music2 className={`size-3 ${textMuted}`} />
            </span>
          )}
          <span className={`text-xs font-medium truncate ${textPrimary}`}>
            {snapshot.media.title || snapshot.media.sourceApp}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="flex items-end gap-[2px] h-3" aria-hidden="true">
            {[
              { dur: "0.68s", delay: "0s", h: "h-2" },
              { dur: "0.52s", delay: "0.14s", h: "h-3" },
              { dur: "0.80s", delay: "0.28s", h: "h-1.5" },
              { dur: "0.60s", delay: "0.08s", h: "h-2.5" },
            ].map((bar, idx) => (
              <span
                key={idx}
                className={`w-[2px] ${bar.h} bg-[#0066ff] rounded-full ${
                  config.reduceMotion ? "" : "constdive-eq-bar"
                }`}
                style={
                  config.reduceMotion
                    ? undefined
                    : ({
                        "--eq-dur": bar.dur,
                        "--eq-delay": bar.delay,
                      } as React.CSSProperties)
                }
              />
            ))}
          </span>
        </div>
      </button>
    );
  }

  // 6. Active Timer in collapsed pill
  if (timerInfo?.running) {
    return (
      <button
        type="button"
        onClick={() => openTabOrExpand("timer")}
        className="w-full h-full px-3 flex items-center justify-between gap-2 cursor-pointer outline-none"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Timer className="size-3.5 text-[#0066ff] shrink-0" />
          <span className={`text-xs font-medium tabular-nums ${textPrimary}`}>
            {timerInfo.label}
          </span>
        </div>
        {config.showClockInCollapsed && (
          <span className={`text-[11px] tabular-nums ${textMuted}`}>
            {formatClock(config.use24hClock)}
          </span>
        )}
      </button>
    );
  }

  // 7. Resting Idle Pill: clean Clock + Date only (no Const text / no dot), or minimal capsule if clock hidden
  if (!config.showClockInCollapsed) {
    return (
      <button
        type="button"
        onClick={() => openTabOrExpand()}
        aria-label={t("constDive.navTitle")}
        className="w-full h-full flex items-center justify-center cursor-pointer outline-none"
      >
        <span className={`w-7 h-[3px] rounded-full opacity-30 ${dark ? "bg-white" : "bg-[#161616]"}`} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => openTabOrExpand()}
      className="w-full h-full px-3.5 flex items-center justify-center gap-2 cursor-pointer outline-none"
    >
      <span className={`text-xs font-medium tabular-nums ${textPrimary}`}>
        {formatClock(config.use24hClock)}
      </span>
      <span
        aria-hidden="true"
        className={`size-1 rounded-full shrink-0 opacity-30 ${dark ? "bg-white" : "bg-[#161616]"}`}
      />
      <span className={`text-[11px] font-medium truncate ${textMuted}`}>
        {formatDate(language, false)}
      </span>
    </button>
  );
}
