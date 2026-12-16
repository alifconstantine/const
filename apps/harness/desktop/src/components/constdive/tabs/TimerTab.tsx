import { Pause, Play, RotateCcw } from "lucide-react";
import { useTranslation } from "../../../lib/i18n";

export type NotchTimerMode = "focus" | "countdown" | "stopwatch";

export interface NotchTimerState {
  mode: NotchTimerMode;
  running: boolean;
  durationSecs: number;
  remainingSecs: number;
  elapsedSecs: number;
}

export function formatTimerSeconds(totalSecs: number): string {
  const s = Math.max(0, Math.floor(totalSecs));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function TimerTab({
  state,
  dark,
  onSetMode,
  onSetDuration,
  onToggleRun,
  onReset,
}: {
  state: NotchTimerState;
  dark: boolean;
  onSetMode: (mode: NotchTimerMode) => void;
  onSetDuration: (mins: number) => void;
  onToggleRun: () => void;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  const cardBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";
  const chipBg = dark ? "bg-[#2b2b2b] hover:bg-[#383838]" : "bg-[#f1f1f3] hover:bg-[#e5e5e8]";

  const displaySecs =
    state.mode === "stopwatch" ? state.elapsedSecs : state.remainingSecs;
  const fraction =
    state.mode === "stopwatch"
      ? (state.elapsedSecs % 60) / 60
      : state.durationSecs > 0
        ? state.remainingSecs / state.durationSecs
        : 0;

  const r = 46;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - Math.max(0, Math.min(1, fraction)));

  return (
    <div
      className={`h-full rounded-2xl ${cardBg} p-4 flex items-center justify-between gap-5`}
    >
      {/* Ring */}
      <div className="relative size-32 flex items-center justify-center shrink-0 ml-2">
        <svg viewBox="0 0 112 112" className="size-32 -rotate-90">
          <circle
            cx="56"
            cy="56"
            r={r}
            fill="none"
            stroke={dark ? "#2b2b2b" : "#e5e5e8"}
            strokeWidth="6"
          />
          <circle
            cx="56"
            cy="56"
            r={r}
            fill="none"
            stroke="#0066ff"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-300"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={`text-xl font-medium tabular-nums ${textPrimary}`}>
            {formatTimerSeconds(displaySecs)}
          </span>
        </div>
      </div>

      {/* Controls */}
      <div className="flex-1 flex flex-col justify-between h-full py-1 min-w-0">
        <div className="flex items-center gap-1">
          {(
            [
              ["focus", t("constDive.timerFocus")],
              ["countdown", t("constDive.timerCountdown")],
              ["stopwatch", t("constDive.timerStopwatch")],
            ] as const
          ).map(([mode, label]) => {
            const active = state.mode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onSetMode(mode)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer outline-none ${
                  active
                    ? dark
                      ? "bg-[#383838] text-white"
                      : "bg-[#161616] text-white"
                    : `${textMuted} ${dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#e5e5e8]"}`
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {state.mode !== "stopwatch" && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {[5, 15, 25, 50].map((mins) => {
              const selected = Math.round(state.durationSecs / 60) === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  onClick={() => onSetDuration(mins)}
                  className={`px-2.5 py-1 rounded-lg text-xs tabular-nums transition-colors cursor-pointer outline-none ${
                    selected
                      ? "bg-[#0066ff] text-white"
                      : `${chipBg} ${textPrimary}`
                  }`}
                >
                  {mins}m
                </button>
              );
            })}
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleRun}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-[#0066ff] text-white hover:opacity-90 transition-opacity cursor-pointer outline-none"
          >
            {state.running ? (
              <>
                <Pause className="size-3.5 fill-current" />
                <span>{t("constDive.timerPause")}</span>
              </>
            ) : (
              <>
                <Play className="size-3.5 fill-current" />
                <span>{t("constDive.timerStart")}</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onReset}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer outline-none ${chipBg} ${textPrimary}`}
          >
            <RotateCcw className="size-3.5" />
            <span>{t("constDive.timerReset")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
