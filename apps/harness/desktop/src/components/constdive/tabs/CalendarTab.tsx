import { useMemo, useState } from "react";
import { ScrollArea } from "@const/ui";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import type { CalendarEvent } from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function CalendarTab({
  events,
  dark,
}: {
  events: CalendarEvent[];
  dark: boolean;
}) {
  const { t, language } = useTranslation();
  const todayIso = toIsoDate(new Date());
  const [cursorMonth, setCursorMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftTime, setDraftTime] = useState("");

  const cardBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const inputBg = dark
    ? "bg-[#2b2b2b] text-white placeholder:text-[#5d5d5d]"
    : "bg-white text-[#161616] placeholder:text-[#969696]";
  const btnBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-[#d4d4d4]"
    : "bg-[#f1f1f3] hover:bg-[#e5e5e8] text-[#161616]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";

  const eventDates = useMemo(() => {
    const set = new Set<string>();
    for (const ev of events) set.add(ev.date);
    return set;
  }, [events]);

  const monthCells = useMemo(() => {
    const year = cursorMonth.getFullYear();
    const month = cursorMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ iso: string | null; day: number | null }> = [];
    for (let i = 0; i < firstWeekday; i++) cells.push({ iso: null, day: null });
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        iso: `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        day: d,
      });
    }
    while (cells.length < 42) cells.push({ iso: null, day: null });
    return cells;
  }, [cursorMonth]);

  const dayEvents = useMemo(
    () => events.filter((e) => e.date === selectedDate),
    [events, selectedDate],
  );

  const monthLabel = cursorMonth.toLocaleDateString(language, {
    month: "short",
    year: "numeric",
  });

  const handleAdd = async () => {
    const title = draftTitle.trim();
    if (!title) return;
    setDraftTitle("");
    await window.electron?.constdive?.addCalendarEvent?.({
      date: selectedDate,
      time: draftTime,
      title,
    });
    setDraftTime("");
  };

  return (
    <div className="h-full grid grid-cols-12 gap-2.5">
      {/* Left: 6x7 Month Grid */}
      <div className={`col-span-5 rounded-2xl ${cardBg} p-2.5 flex flex-col justify-between`}>
        <div className="flex items-center justify-between">
          <span className={`text-xs font-medium ${textPrimary}`}>
            {monthLabel}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                setCursorMonth(
                  (d) => new Date(d.getFullYear(), d.getMonth() - 1, 1),
                )
              }
              className={`p-1 rounded-lg transition-colors cursor-pointer outline-none ${btnBg}`}
            >
              <ChevronLeft className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                setCursorMonth(
                  (d) => new Date(d.getFullYear(), d.getMonth() + 1, 1),
                )
              }
              className={`p-1 rounded-lg transition-colors cursor-pointer outline-none ${btnBg}`}
            >
              <ChevronRight className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-0.5 text-center my-1">
          {Array.from({ length: 7 }, (_, idx) => {
            const label = new Intl.DateTimeFormat(language, {
              weekday: "narrow",
            }).format(new Date(2024, 0, 7 + idx));
            return (
              <span key={idx} className={`text-[10px] ${textMuted}`}>
                {label}
              </span>
            );
          })}
        </div>

        <div className="grid grid-cols-7 gap-0.5 flex-1">
          {monthCells.map((cell, idx) => {
            if (!cell.iso || !cell.day) {
              return <div key={idx} />;
            }
            const isSelected = cell.iso === selectedDate;
            const isToday = cell.iso === todayIso;
            const hasEvents = eventDates.has(cell.iso);
            return (
              <button
                key={cell.iso}
                type="button"
                onClick={() => setSelectedDate(cell.iso!)}
                className={`relative rounded-md text-[10px] tabular-nums flex flex-col items-center justify-center transition-colors cursor-pointer outline-none ${
                  isSelected
                    ? "bg-[#0066ff] text-white font-medium"
                    : isToday
                      ? dark
                        ? "bg-[#383838] text-white"
                        : "bg-[#e5e5e8] text-[#161616]"
                      : `${textPrimary} ${dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#e5e5e8]"}`
                }`}
              >
                <span>{cell.day}</span>
                {hasEvents && (
                  <span
                    className={`size-1 rounded-full ${
                      isSelected ? "bg-white" : "bg-[#0066ff]"
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Day Agenda + Import .ics */}
      <div className={`col-span-7 rounded-2xl ${cardBg} p-2.5 flex flex-col gap-1.5`}>
        <div className="flex items-center justify-between gap-2 shrink-0">
          <span className={`text-xs font-medium tabular-nums ${textPrimary}`}>
            {selectedDate}
          </span>
          <button
            type="button"
            onClick={() => void window.electron?.constdive?.importIcs?.()}
            className={`h-7 px-2.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer outline-none ${btnBg}`}
          >
            <Upload className="size-3" />
            <span>{t("constDive.importIcsButton")}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <input
            type="time"
            value={draftTime}
            onChange={(e) => setDraftTime(e.target.value)}
            className={`w-20 h-8 rounded-xl px-2 text-[11px] tabular-nums outline-none focus:outline-none ${inputBg}`}
          />
          <input
            type="text"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleAdd();
              }
            }}
            placeholder={t("constDive.calendarEventPlaceholder")}
            className={`flex-1 min-w-0 h-8 rounded-xl px-2.5 text-xs outline-none focus:outline-none ${inputBg}`}
          />
          <button
            type="button"
            onClick={() => void handleAdd()}
            disabled={!draftTitle.trim()}
            className="size-8 rounded-xl bg-[#0066ff] text-white inline-flex items-center justify-center hover:opacity-90 disabled:opacity-40 cursor-pointer outline-none shrink-0"
          >
            <Plus className="size-4" />
          </button>
        </div>

        <ScrollArea
          className="flex-1 min-h-0 w-full"
          thumbClassName={
            dark
              ? "bg-white/20 hover:bg-white/30"
              : "bg-black/15 hover:bg-black/25"
          }
        >
          {dayEvents.length === 0 ? (
            <div className={`py-5 text-center text-xs ${textMuted}`}>
              {t("constDive.calendarEmpty")}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 pr-2">
              {dayEvents.map((ev) => (
                <div
                  key={ev.id}
                  className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-xl transition-colors ${
                    dark ? "bg-[#2b2b2b]/65 hover:bg-[#2b2b2b]" : "bg-white hover:bg-[#f1f1f3]"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className={`text-[11px] font-medium tabular-nums shrink-0 ${textMuted}`}>
                      {ev.time || t("constDive.calendarAllDay")}
                    </span>
                    <span className={`text-xs truncate ${textPrimary}`}>
                      {ev.title}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void window.electron?.constdive?.deleteCalendarEvent?.(ev.id)
                    }
                    className={`p-1 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer outline-none ${textMuted} hover:text-[#ef4444]`}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
      </div>
    </div>
  );
}
