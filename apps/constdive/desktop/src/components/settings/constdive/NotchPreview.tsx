import { motion } from "motion/react";
import type {
  NotchPosition,
  NotchShape,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";
import { buildNotchSvgPath } from "../../constdive/NotchShell";

export function NotchPreview({
  enabled,
  shape,
  position,
  use24hClock,
  showClockInCollapsed,
}: {
  enabled: boolean;
  shape: NotchShape;
  position: NotchPosition;
  use24hClock: boolean;
  showClockInCollapsed: boolean;
}) {
  const { t, language } = useTranslation();

  const w = showClockInCollapsed ? (use24hClock ? 168 : 186) : 96;
  const h = 28;
  const leftEar = shape === "notch" && position !== "top_left" ? 12 : 0;
  const rightEar = shape === "notch" && position !== "top_right" ? 12 : 0;
  const totalW = w + leftEar + rightEar;

  const justify =
    position === "top_left"
      ? "justify-start"
      : position === "top_right"
        ? "justify-end"
        : "justify-center";

  const clockLabel = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: !use24hClock,
  });
  const dateLabel = new Intl.DateTimeFormat(language || "en", {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date());

  return (
    <div className="rounded-2xl border border-neutral-200/80 bg-neutral-100/80 dark:border-[#383838]/70 dark:bg-[#1b1b1b] overflow-hidden select-none">
      <div
        className={`relative h-24 w-full flex items-start ${justify} ${
          shape === "pill" ? "pt-2.5 px-3" : ""
        }`}
      >
        <motion.div
          layout
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
          className="relative flex items-center"
          style={{
            width: shape === "notch" ? totalW : w,
            height: h,
            opacity: enabled ? 1 : 0.42,
          }}
        >
          {shape === "notch" ? (
            <svg
              viewBox={`0 0 ${totalW} ${h}`}
              width={totalW}
              height={h}
              className="absolute inset-0 block pointer-events-none"
            >
              <path
                d={buildNotchSvgPath(w, h, 13, leftEar, rightEar)}
                className="fill-[#161616] dark:fill-[#0c0c0c]"
                stroke="none"
              />
            </svg>
          ) : (
            <div className="absolute inset-0 rounded-full bg-[#161616] dark:bg-[#0c0c0c] border border-[#383838]" />
          )}

          <div
            className="relative z-10 w-full h-full flex items-center justify-center gap-1.5 text-[11px] font-medium text-white"
            style={{
              paddingLeft: shape === "notch" ? leftEar + 10 : 10,
              paddingRight: shape === "notch" ? rightEar + 10 : 10,
            }}
          >
            {showClockInCollapsed ? (
              <>
                <span className="tabular-nums">{clockLabel}</span>
                <span className="size-1 rounded-full bg-white/30 shrink-0" />
                <span className="text-[10px] text-[#969696] truncate">
                  {dateLabel}
                </span>
              </>
            ) : (
              <span className="w-6 h-[2.5px] rounded-full bg-white/30" />
            )}
          </div>
        </motion.div>

        <span className="absolute bottom-2.5 left-4 text-[11px] text-neutral-500 dark:text-[#969696]">
          {t("constDive.previewCaption")}
        </span>
      </div>
    </div>
  );
}
