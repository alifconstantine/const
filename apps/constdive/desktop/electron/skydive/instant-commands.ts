import type { SkydiveInputStep, SkydiveMode, SkydiveUiaElement } from "./types";

export const REPEAT_SCROLL_WINDOW_MS = 15_000;

export type InstantCommand =
  | { kind: "scroll"; dy: number; targetName: string; summary: string }
  | { kind: "zoom"; action: "in" | "out" | "reset"; steps: SkydiveInputStep[]; summary: string }
  | { kind: "tab"; action: "next" | "prev" | "new" | "close"; steps: SkydiveInputStep[]; targetName?: string; summary: string }
  | { kind: "edit"; action: "copy" | "paste" | "undo" | "redo" | "select_all"; steps: SkydiveInputStep[]; summary: string }
  | { kind: "show_numbers"; visible: boolean; summary: string }
  | { kind: "click_number"; index: number; summary: string }
  | { kind: "stop"; summary: string }
  | { kind: "mode"; mode: SkydiveMode; summary: string };

interface LastScrollMemory {
  dy: number;
  at: number;
}

const SCROLL_DOWN_REGEX =
  /^(?:please\s+|tolong\s+)?(?:scroll|gulir)(?:\s+ke)?\s+(?:down|bawah)(?:\s+(a lot|more|banyak|jauh|a little|slightly|sedikit|dikit))?$/i;
const SCROLL_UP_REGEX =
  /^(?:please\s+|tolong\s+)?(?:scroll|gulir)(?:\s+ke)?\s+(?:up|atas)(?:\s+(a lot|more|banyak|jauh|a little|slightly|sedikit|dikit))?$/i;
const REPEAT_SCROLL_REGEX =
  /^(?:again|more|a lot more|keep going|a little more|slightly more|lagi|lebih banyak|teruskan|dikit lagi|sedikit lagi)$/i;
const CLICK_NUMBER_REGEX = /^(?:(?:click|press|tap|klik|tekan|pilih)\s+#?|#)(\d{1,3})$/i;

function computeScrollUnits(modifier?: string, baseSign = -1): number {
  const mod = (modifier || "").toLowerCase();
  if (/(a lot|more|banyak|jauh)/.test(mod)) return baseSign * 8;
  if (/(a little|slightly|sedikit|dikit)/.test(mod)) return baseSign * 2;
  return baseSign * 4;
}

/**
 * Stateful zero-LLM instant command parser (<20ms local execution) for English
 * and Indonesian navigation, UIA numbering, edits, tabs, and 15s scroll repeat.
 */
export class InstantCommandSession {
  private lastScroll: LastScrollMemory | null = null;

  public reset(): void {
    this.lastScroll = null;
  }

  public parse(rawText: string, now = Date.now()): InstantCommand | null {
    const text = rawText.trim().replace(/[.!?]+$/g, "").replace(/\s+/g, " ");
    if (!text) return null;
    const lower = text.toLowerCase();

    if (/^(?:stop|cancel|abort|berhenti|batal|henti)$/.test(lower)) {
      this.lastScroll = null;
      return { kind: "stop", summary: "Stop Skydive session" };
    }

    if (/^(?:guide mode|mode guide|mode panduan|panduan)$/.test(lower)) {
      return { kind: "mode", mode: "guide", summary: "Switch to Guide mode" };
    }
    if (/^(?:background mode|mode background|mode latar)$/.test(lower)) {
      return { kind: "mode", mode: "background", summary: "Switch to Background mode" };
    }
    if (/^(?:drive mode|mode drive|mode kendali)$/.test(lower)) {
      return { kind: "mode", mode: "drive", summary: "Switch to Drive mode" };
    }

    if (/^(?:show numbers|tampilkan nomor|show labels|nomor ui)$/.test(lower)) {
      return { kind: "show_numbers", visible: true, summary: "Show numbered UI controls" };
    }
    if (/^(?:hide numbers|sembunyikan nomor|clear numbers)$/.test(lower)) {
      return { kind: "show_numbers", visible: false, summary: "Hide numbered UI controls" };
    }

    const clickMatch = CLICK_NUMBER_REGEX.exec(text);
    if (clickMatch) {
      const index = Number.parseInt(clickMatch[1]!, 10);
      if (index >= 1 && index <= 200) {
        return {
          kind: "click_number",
          index,
          summary: `Target control #${index}`,
        };
      }
    }

    const downMatch = SCROLL_DOWN_REGEX.exec(text);
    if (downMatch) {
      const dy = computeScrollUnits(downMatch[1], -1);
      this.lastScroll = { dy, at: now };
      return { kind: "scroll", dy, targetName: "scroll down", summary: "Scroll down" };
    }

    const upMatch = SCROLL_UP_REGEX.exec(text);
    if (upMatch) {
      const dy = computeScrollUnits(upMatch[1], 1);
      this.lastScroll = { dy, at: now };
      return { kind: "scroll", dy, targetName: "scroll up", summary: "Scroll up" };
    }

    if (REPEAT_SCROLL_REGEX.test(lower) && this.lastScroll) {
      if (now - this.lastScroll.at <= REPEAT_SCROLL_WINDOW_MS) {
        const sign = this.lastScroll.dy >= 0 ? 1 : -1;
        let dy = this.lastScroll.dy;
        if (/(a lot|lebih banyak)/.test(lower)) dy = sign * 8;
        else if (/(a little|slightly|dikit|sedikit)/.test(lower)) dy = sign * 2;
        this.lastScroll = { dy, at: now };
        return {
          kind: "scroll",
          dy,
          targetName: dy < 0 ? "scroll down" : "scroll up",
          summary: dy < 0 ? "Repeat scroll down" : "Repeat scroll up",
        };
      }
      this.lastScroll = null;
    }

    if (/^(?:zoom in|perbesar)$/.test(lower)) {
      return {
        kind: "zoom",
        action: "in",
        steps: [{ type: "key", key: "plus", modifiers: ["ctrl"] }],
        summary: "Zoom in",
      };
    }
    if (/^(?:zoom out|perkecil)$/.test(lower)) {
      return {
        kind: "zoom",
        action: "out",
        steps: [{ type: "key", key: "minus", modifiers: ["ctrl"] }],
        summary: "Zoom out",
      };
    }
    if (/^(?:zoom reset|reset zoom|ukuran normal)$/.test(lower)) {
      return {
        kind: "zoom",
        action: "reset",
        steps: [{ type: "key", key: "0", modifiers: ["ctrl"] }],
        summary: "Reset zoom",
      };
    }

    if (/^(?:next tab|tab berikutnya|tab selanjutnya)$/.test(lower)) {
      return {
        kind: "tab",
        action: "next",
        steps: [{ type: "key", key: "tab", modifiers: ["ctrl"] }],
        summary: "Next tab",
      };
    }
    if (/^(?:prev(?:ious)? tab|tab sebelumnya)$/.test(lower)) {
      return {
        kind: "tab",
        action: "prev",
        steps: [{ type: "key", key: "tab", modifiers: ["ctrl", "shift"] }],
        summary: "Previous tab",
      };
    }
    if (/^(?:new tab|tab baru)$/.test(lower)) {
      return {
        kind: "tab",
        action: "new",
        steps: [{ type: "key", key: "t", modifiers: ["ctrl"] }],
        summary: "New tab",
      };
    }
    if (/^(?:close tab|tutup tab)$/.test(lower)) {
      return {
        kind: "tab",
        action: "close",
        steps: [{ type: "key", key: "w", modifiers: ["ctrl"] }],
        targetName: "Close tab",
        summary: "Close tab",
      };
    }

    if (/^(?:copy|salin)$/.test(lower)) {
      return {
        kind: "edit",
        action: "copy",
        steps: [{ type: "key", key: "c", modifiers: ["ctrl"] }],
        summary: "Copy selection",
      };
    }
    if (/^(?:paste|tempel)$/.test(lower)) {
      return {
        kind: "edit",
        action: "paste",
        steps: [{ type: "key", key: "v", modifiers: ["ctrl"] }],
        summary: "Paste",
      };
    }
    if (/^(?:undo|urungkan)$/.test(lower)) {
      return {
        kind: "edit",
        action: "undo",
        steps: [{ type: "key", key: "z", modifiers: ["ctrl"] }],
        summary: "Undo",
      };
    }
    if (/^(?:redo|ulangi)$/.test(lower)) {
      return {
        kind: "edit",
        action: "redo",
        steps: [{ type: "key", key: "y", modifiers: ["ctrl"] }],
        summary: "Redo",
      };
    }
    if (/^(?:select all|pilih semua)$/.test(lower)) {
      return {
        kind: "edit",
        action: "select_all",
        steps: [{ type: "key", key: "a", modifiers: ["ctrl"] }],
        summary: "Select all",
      };
    }

    return null;
  }
}

export function resolveNumberedElement(
  elements: readonly SkydiveUiaElement[],
  oneBasedIndex: number,
): SkydiveUiaElement | null {
  if (!Number.isInteger(oneBasedIndex) || oneBasedIndex < 1) return null;
  return elements[oneBasedIndex - 1] ?? null;
}
