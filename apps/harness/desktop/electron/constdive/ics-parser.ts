import type { CalendarEvent } from "./types";

function parseIcsDateTime(raw: string): { date: string; time: string } | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8) return null;
  const year = Number(digits.slice(0, 4));
  const month = Number(digits.slice(4, 6));
  const day = Number(digits.slice(6, 8));
  if (
    !Number.isInteger(year) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  const date = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  let time = "";
  if (digits.length >= 12) {
    const hh = Number(digits.slice(8, 10));
    const mm = Number(digits.slice(10, 12));
    if (hh >= 0 && hh < 24 && mm >= 0 && mm < 60) {
      time = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    }
  }
  return { date, time };
}

/** Clean-room RFC 5545 `.ics` VEVENT parser (folded lines, DTSTART, SUMMARY). */
export function parseIcsEvents(
  icsText: string,
  idPrefix = `ics_${Date.now()}`,
): CalendarEvent[] {
  const unfolded: string[] = [];
  for (const rawLine of icsText.split(/\r?\n/)) {
    if ((rawLine.startsWith(" ") || rawLine.startsWith("\t")) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += rawLine.slice(1);
    } else {
      unfolded.push(rawLine);
    }
  }

  const events: CalendarEvent[] = [];
  let inEvent = false;
  let curDate = "";
  let curTime = "";
  let curTitle = "";
  let index = 0;

  for (const line of unfolded) {
    const upper = line.trim().toUpperCase();
    if (upper === "BEGIN:VEVENT") {
      inEvent = true;
      curDate = "";
      curTime = "";
      curTitle = "";
      continue;
    }
    if (upper === "END:VEVENT") {
      if (inEvent && curDate && curTitle) {
        events.push({
          id: `${idPrefix}_${index++}`,
          date: curDate,
          time: curTime,
          title: curTitle,
          reminded10m: false,
          remindedNow: false,
        });
      }
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const keyPart = line.slice(0, colonIdx);
    const valPart = line.slice(colonIdx + 1);
    const keyBase = keyPart.split(";")[0]?.trim().toUpperCase() || "";

    if (keyBase === "SUMMARY") {
      curTitle = valPart
        .replace(/\\,/g, ",")
        .replace(/\\;/g, ";")
        .replace(/\\n/gi, " ")
        .trim();
    } else if (keyBase === "DTSTART") {
      const parsed = parseIcsDateTime(valPart.trim());
      if (parsed) {
        curDate = parsed.date;
        curTime = parsed.time;
      }
    }
  }

  return events;
}

export interface DueReminder {
  eventId: string;
  title: string;
  time: string;
  kind: "10m" | "now";
}

/** Check whether any event on `now`'s local date is due for a 10m or immediate reminder. */
export function findDueReminders(
  events: CalendarEvent[],
  now: Date = new Date(),
): DueReminder[] {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const today = `${y}-${m}-${d}`;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const due: DueReminder[] = [];
  for (const ev of events) {
    if (ev.date !== today || !ev.time || !/^\d{2}:\d{2}$/.test(ev.time)) {
      continue;
    }
    const [hhStr, mmStr] = ev.time.split(":");
    const evMinutes = Number(hhStr) * 60 + Number(mmStr);
    const diff = evMinutes - nowMinutes;
    if (diff >= 0 && diff <= 1 && !ev.remindedNow) {
      ev.remindedNow = true;
      ev.reminded10m = true;
      due.push({ eventId: ev.id, title: ev.title, time: ev.time, kind: "now" });
    } else if (diff > 1 && diff <= 10 && !ev.reminded10m) {
      ev.reminded10m = true;
      due.push({ eventId: ev.id, title: ev.title, time: ev.time, kind: "10m" });
    }
  }
  return due;
}
