import { useEffect, useRef, useState } from "react";
import { ScrollArea } from "@const/ui";
import {
  Clock,
  Flag,
  Globe,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer as TimerIcon,
  X,
} from "lucide-react";
import { useTranslation } from "../../../lib/i18n";

export type NotchTimerMode = "timer" | "world_clock" | "stopwatch";

export interface NotchTimerState {
  mode: NotchTimerMode;
  running: boolean;
  hasStarted: boolean;
  durationSecs: number;
  remainingSecs: number;
  elapsedSecs: number;
  laps: number[];
}

const WORLD_CLOCK_STORAGE_KEY = "constdive_world_clocks";

const CITY_CATALOG: ReadonlyArray<{ label: string; timeZone: string }> = [
  { label: "Jakarta", timeZone: "Asia/Jakarta" },
  { label: "Singapore", timeZone: "Asia/Singapore" },
  { label: "Tokyo", timeZone: "Asia/Tokyo" },
  { label: "Seoul", timeZone: "Asia/Seoul" },
  { label: "Sydney", timeZone: "Australia/Sydney" },
  { label: "Dubai", timeZone: "Asia/Dubai" },
  { label: "London", timeZone: "Europe/London" },
  { label: "Paris", timeZone: "Europe/Paris" },
  { label: "Berlin", timeZone: "Europe/Berlin" },
  { label: "New York", timeZone: "America/New_York" },
  { label: "Chicago", timeZone: "America/Chicago" },
  { label: "Los Angeles", timeZone: "America/Los_Angeles" },
  { label: "Sao Paulo", timeZone: "America/Sao_Paulo" },
  { label: "UTC", timeZone: "UTC" },
];

function getDefaultZones(): string[] {
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const seed = [
    localTz,
    "Asia/Jakarta",
    "Asia/Tokyo",
    "Europe/London",
    "America/New_York",
  ];
  return Array.from(new Set(seed)).slice(0, 4);
}

function loadSavedZones(): string[] {
  try {
    const raw = localStorage.getItem(WORLD_CLOCK_STORAGE_KEY);
    if (!raw) return getDefaultZones();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return getDefaultZones();
    const valid = parsed.filter((z): z is string => typeof z === "string" && z.length > 0);
    return valid.length > 0 ? Array.from(new Set(valid)) : getDefaultZones();
  } catch {
    return getDefaultZones();
  }
}

function cityNameForZone(tz: string): string {
  const found = CITY_CATALOG.find((c) => c.timeZone === tz);
  if (found) return found.label;
  const tail = tz.split("/").pop() || tz;
  return tail.replace(/_/g, " ");
}

function formatOffsetVsLocal(now: Date, timeZone: string, localLabel: string): string {
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (localTz === timeZone) return localLabel;
  try {
    const localDate = new Date(now.toLocaleString("en-US", { timeZone: localTz }));
    const targetDate = new Date(now.toLocaleString("en-US", { timeZone }));
    const diffHours = Math.round(((targetDate.getTime() - localDate.getTime()) / 1_800_000)) / 2;
    if (diffHours === 0) return localLabel;
    const sign = diffHours > 0 ? "+" : "";
    return `${sign}${diffHours}h`;
  } catch {
    return "";
  }
}

export function formatTimerSeconds(totalSecs: number): string {
  const s = Math.max(0, Math.floor(totalSecs));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function wrapValue(val: number, max: number): number {
  const mod = max + 1;
  return ((val % mod) + mod) % mod;
}

function WheelColumn({
  value,
  max,
  ariaLabel,
  dark,
  onChange,
}: {
  value: number;
  max: number;
  ariaLabel: string;
  dark: boolean;
  onChange: (next: number) => void;
}) {
  const colRef = useRef<HTMLDivElement>(null);
  const wheelAccRef = useRef(0);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartValRef = useRef(value);
  const movedRef = useRef(false);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);

  valueRef.current = value;
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = colRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      wheelAccRef.current += e.deltaY;
      const stepPx = 24;
      const steps = Math.trunc(wheelAccRef.current / stepPx);
      if (steps !== 0) {
        wheelAccRef.current -= steps * stepPx;
        onChangeRef.current(wrapValue(valueRef.current + steps, max));
      }
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [max]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.clientY;
    dragStartValRef.current = value;
    movedRef.current = false;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const dy = e.clientY - dragStartYRef.current;
    if (Math.abs(dy) > 4) movedRef.current = true;
    const steps = Math.round(-dy / 20);
    const next = wrapValue(dragStartValRef.current + steps, max);
    if (next !== value) {
      onChange(next);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartYRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const offsets = [-2, -1, 0, 1, 2] as const;

  return (
    <div
      ref={colRef}
      role="spinbutton"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp") {
          e.preventDefault();
          onChange(wrapValue(value - 1, max));
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          onChange(wrapValue(value + 1, max));
        }
      }}
      className="w-12 flex flex-col items-center justify-center gap-0.5 select-none touch-none cursor-ns-resize outline-none"
    >
      {offsets.map((offset) => {
        const displayVal = wrapValue(value + offset, max);
        const abs = Math.abs(offset);
        const sizeClass =
          abs === 0
            ? `text-[24px] leading-tight font-normal ${dark ? "text-white" : "text-[#161616]"}`
            : abs === 1
              ? `text-[15px] leading-tight font-normal ${dark ? "text-[#a3a3a3]/45 hover:text-[#a3a3a3]/75" : "text-[#737373]/55 hover:text-[#737373]/80"}`
              : `text-[11px] leading-tight font-normal ${dark ? "text-[#a3a3a3]/20 hover:text-[#a3a3a3]/45" : "text-[#737373]/30 hover:text-[#737373]/60"}`;
        return (
          <button
            key={offset}
            type="button"
            tabIndex={-1}
            onClick={() => {
              if (movedRef.current) {
                movedRef.current = false;
                return;
              }
              if (offset !== 0) {
                onChange(displayVal);
              }
            }}
            className={`w-full text-center tabular-nums transition-colors cursor-pointer outline-none ${sizeClass}`}
          >
            {String(displayVal).padStart(2, "0")}
          </button>
        );
      })}
    </div>
  );
}

export function TimerTab({
  state,
  dark,
  use24hClock,
  onSetMode,
  onSetDurationSecs,
  onToggleRun,
  onReset,
  onLap,
}: {
  state: NotchTimerState;
  dark: boolean;
  use24hClock: boolean;
  onSetMode: (mode: NotchTimerMode) => void;
  onSetDurationSecs: (totalSecs: number) => void;
  onToggleRun: () => void;
  onReset: () => void;
  onLap: () => void;
}) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => new Date());
  const [zones, setZones] = useState<string[]>(loadSavedZones);
  const [showCityPicker, setShowCityPicker] = useState(false);

  useEffect(() => {
    if (state.mode !== "world_clock") return;
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, [state.mode]);

  const updateZones = (next: string[]) => {
    const unique = Array.from(new Set(next));
    setZones(unique);
    try {
      localStorage.setItem(WORLD_CLOCK_STORAGE_KEY, JSON.stringify(unique));
    } catch {}
  };

  const cardBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const innerBg = dark ? "bg-[#2b2b2b]" : "bg-[#ececef]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";
  const chipBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-[#d4d4d4]"
    : "bg-[#ececef] hover:bg-[#e1e1e6] text-[#161616]";

  const hours = Math.floor(state.durationSecs / 3600);
  const minutes = Math.floor((state.durationSecs % 3600) / 60);
  const seconds = state.durationSecs % 60;
  const fraction =
    state.durationSecs > 0
      ? Math.max(0, Math.min(1, state.remainingSecs / state.durationSecs))
      : 0;
  const showActiveCountdown = state.running || state.hasStarted;

  return (
    <div className={`h-full rounded-2xl ${cardBg} p-2.5 flex flex-col gap-1.5`}>
      {/* Top 3-Menu Switcher */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className={`inline-flex items-center gap-1 p-0.5 rounded-xl ${innerBg}`}>
          {(
            [
              ["timer", TimerIcon, t("constDive.timerTabTimer")],
              ["world_clock", Globe, t("constDive.timerTabWorldClock")],
              ["stopwatch", Clock, t("constDive.timerTabStopwatch")],
            ] as const
          ).map(([mode, Icon, label]) => {
            const active = state.mode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setShowCityPicker(false);
                  onSetMode(mode);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer outline-none ${
                  active
                    ? dark
                      ? "bg-[#383838] text-white"
                      : "bg-white text-[#161616] shadow-xs"
                    : `${textMuted} ${dark ? "hover:text-white" : "hover:text-[#161616]"}`
                }`}
              >
                <Icon className="size-3 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {state.mode === "world_clock" && (
          <button
            type="button"
            onClick={() => setShowCityPicker((v) => !v)}
            className={`h-7 px-2.5 rounded-xl text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            {showCityPicker ? (
              <>
                <X className="size-3" />
                <span>{t("common.close")}</span>
              </>
            ) : (
              <>
                <Plus className="size-3" />
                <span>{t("constDive.worldClockAdd")}</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Mode 1: Rotary Wheel Countdown Timer */}
      {state.mode === "timer" && (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-between py-0.5">
          {!showActiveCountdown ? (
            <>
              <div className="flex-1 min-h-0 flex items-center justify-center gap-10">
                <WheelColumn
                  value={hours}
                  max={23}
                  ariaLabel={t("constDive.timerHours")}
                  dark={dark}
                  onChange={(nextH) =>
                    onSetDurationSecs(nextH * 3600 + minutes * 60 + seconds)
                  }
                />
                <WheelColumn
                  value={minutes}
                  max={59}
                  ariaLabel={t("constDive.timerMinutes")}
                  dark={dark}
                  onChange={(nextM) =>
                    onSetDurationSecs(hours * 3600 + nextM * 60 + seconds)
                  }
                />
                <WheelColumn
                  value={seconds}
                  max={59}
                  ariaLabel={t("constDive.timerSeconds")}
                  dark={dark}
                  onChange={(nextS) =>
                    onSetDurationSecs(hours * 3600 + minutes * 60 + nextS)
                  }
                />
              </div>

              <button
                type="button"
                disabled={state.durationSecs === 0}
                onClick={onToggleRun}
                aria-label={t("constDive.timerStart")}
                className={`w-16 h-8 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer outline-none disabled:opacity-35 ${
                  dark
                    ? "bg-[#2b2b2b] hover:bg-[#383838]"
                    : "bg-[#e5e5e8] hover:bg-[#d9d9df]"
                }`}
              >
                <Play className="size-3.5 text-[#0066ff] fill-[#0066ff] translate-x-px" />
              </button>
            </>
          ) : (
            <div className="flex-1 min-h-0 w-full flex flex-col items-center justify-center gap-3">
              <div className={`text-3xl font-normal tabular-nums tracking-tight ${textPrimary}`}>
                {formatTimerSeconds(state.remainingSecs)}
              </div>

              <div
                className={`w-56 h-1 rounded-full overflow-hidden ${
                  dark ? "bg-[#2b2b2b]" : "bg-[#e5e5e8]"
                }`}
              >
                <div
                  className="h-full bg-[#0066ff] rounded-full transition-[width] duration-300"
                  style={{ width: `${Math.round(fraction * 100)}%` }}
                />
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onToggleRun}
                  aria-label={
                    state.running
                      ? t("constDive.timerPause")
                      : t("constDive.timerStart")
                  }
                  className={`w-16 h-8 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${
                    dark
                      ? "bg-[#2b2b2b] hover:bg-[#383838]"
                      : "bg-[#e5e5e8] hover:bg-[#d9d9df]"
                  }`}
                >
                  {state.running ? (
                    <Pause className="size-3.5 text-[#0066ff] fill-[#0066ff]" />
                  ) : (
                    <Play className="size-3.5 text-[#0066ff] fill-[#0066ff] translate-x-px" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={onReset}
                  aria-label={t("constDive.timerReset")}
                  className={`size-8 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
                >
                  <RotateCcw className="size-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mode 2: World Clock */}
      {state.mode === "world_clock" && (
        <div className="flex-1 min-h-0">
          {showCityPicker ? (
            <ScrollArea
              className="h-full w-full"
              thumbClassName={
                dark
                  ? "bg-white/20 hover:bg-white/30"
                  : "bg-black/15 hover:bg-black/25"
              }
            >
              <div className="grid grid-cols-3 gap-1.5 pr-2">
                {CITY_CATALOG.map((city) => {
                  const added = zones.includes(city.timeZone);
                  return (
                    <button
                      key={city.timeZone}
                      type="button"
                      onClick={() => {
                        if (added) {
                          updateZones(zones.filter((z) => z !== city.timeZone));
                        } else {
                          updateZones([...zones, city.timeZone]);
                        }
                      }}
                      className={`px-2.5 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer outline-none flex items-center justify-between gap-1 ${
                        added
                          ? "bg-[#0066ff] text-white font-medium"
                          : dark
                            ? "bg-[#2b2b2b]/70 hover:bg-[#2b2b2b] text-[#d4d4d4]"
                            : "bg-white hover:bg-[#ececef] text-[#161616]"
                      }`}
                    >
                      <span className="truncate">{city.label}</span>
                      {added && <X className="size-3 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </ScrollArea>
          ) : (
            <ScrollArea
              className="h-full w-full"
              thumbClassName={
                dark
                  ? "bg-white/20 hover:bg-white/30"
                  : "bg-black/15 hover:bg-black/25"
              }
            >
              {zones.length === 0 ? (
                <div className={`py-8 text-center text-xs ${textMuted}`}>
                  {t("constDive.worldClockEmpty")}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5 pr-2">
                  {zones.map((tz) => {
                    let formattedTime = "--:--";
                    try {
                      formattedTime = now.toLocaleTimeString([], {
                        timeZone: tz,
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                        hour12: !use24hClock,
                      });
                    } catch {}
                    const offset = formatOffsetVsLocal(
                      now,
                      tz,
                      t("constDive.worldClockLocal"),
                    );
                    return (
                      <div
                        key={tz}
                        className={`group rounded-xl px-3 py-2 flex items-center justify-between gap-2 ${
                          dark ? "bg-[#2b2b2b]/65" : "bg-white"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className={`text-xs font-medium truncate ${textPrimary}`}>
                            {cityNameForZone(tz)}
                          </div>
                          <div className={`text-[10px] tabular-nums ${textMuted}`}>
                            {offset}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className={`text-sm font-medium tabular-nums ${textPrimary}`}>
                            {formattedTime}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateZones(zones.filter((z) => z !== tz))
                            }
                            className={`p-0.5 rounded-md opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer outline-none ${textMuted} hover:text-[#ef4444]`}
                            aria-label={t("common.clear")}
                          >
                            <X className="size-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          )}
        </div>
      )}

      {/* Mode 3: Stopwatch + Laps */}
      {state.mode === "stopwatch" && (
        <div className="flex-1 min-h-0 grid grid-cols-12 gap-2.5">
          <div className="col-span-6 flex flex-col justify-center gap-3 px-2">
            <div className={`text-3xl font-medium tabular-nums tracking-tight ${textPrimary}`}>
              {formatTimerSeconds(state.elapsedSecs)}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleRun}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[#0066ff] text-white hover:opacity-90 transition-opacity cursor-pointer outline-none"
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
                onClick={onLap}
                disabled={!state.running && state.elapsedSecs === 0}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium disabled:opacity-35 transition-colors cursor-pointer outline-none ${chipBg}`}
              >
                <Flag className="size-3.5" />
                <span>{t("constDive.timerLap")}</span>
              </button>
              <button
                type="button"
                onClick={onReset}
                aria-label={t("constDive.timerReset")}
                className={`size-8 rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
              >
                <RotateCcw className="size-3.5" />
              </button>
            </div>
          </div>

          <div
            className={`col-span-6 rounded-xl p-2 flex flex-col min-h-0 ${
              dark ? "bg-[#2b2b2b]/55" : "bg-white"
            }`}
          >
            <ScrollArea
              className="flex-1 min-h-0 w-full"
              thumbClassName={
                dark
                  ? "bg-white/20 hover:bg-white/30"
                  : "bg-black/15 hover:bg-black/25"
              }
            >
              {state.laps.length === 0 ? (
                <div className={`py-8 text-center text-[11px] ${textMuted}`}>
                  {t("constDive.timerNoLaps")}
                </div>
              ) : (
                <div className="flex flex-col gap-1 pr-2">
                  {state.laps.map((lapTotal, idx) => {
                    const lapNum = state.laps.length - idx;
                    const prevTotal =
                      idx < state.laps.length - 1 ? state.laps[idx + 1]! : 0;
                    const delta = Math.max(0, lapTotal - prevTotal);
                    return (
                      <div
                        key={`${lapNum}_${lapTotal}`}
                        className="flex items-center justify-between text-[11px] tabular-nums py-1 px-1.5"
                      >
                        <span className={textMuted}>#{lapNum}</span>
                        <span className={textMuted}>
                          +{formatTimerSeconds(delta)}
                        </span>
                        <span className={`font-medium ${textPrimary}`}>
                          {formatTimerSeconds(lapTotal)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          </div>
        </div>
      )}
    </div>
  );
}
