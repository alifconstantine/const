import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  InstantCommandSession,
  REPEAT_SCROLL_WINDOW_MS,
  resolveNumberedElement,
} from "./instant-commands";

describe("InstantCommandSession", () => {
  it("parses English and Indonesian scroll commands and supports 15s repeat memory", () => {
    const session = new InstantCommandSession();
    const t0 = 1_000_000;

    const first = session.parse("gulir ke bawah", t0);
    assert.equal(first?.kind, "scroll");
    if (first?.kind === "scroll") {
      assert.equal(first.dy, -4);
    }

    const repeat = session.parse("lagi", t0 + 4_000);
    assert.equal(repeat?.kind, "scroll");
    if (repeat?.kind === "scroll") {
      assert.equal(repeat.dy, -4);
    }

    const smallRepeat = session.parse("a little more", t0 + 8_000);
    assert.equal(smallRepeat?.kind, "scroll");
    if (smallRepeat?.kind === "scroll") {
      assert.equal(smallRepeat.dy, -2);
    }

    // Expired after >15s
    const expired = session.parse("lagi", t0 + 8_000 + REPEAT_SCROLL_WINDOW_MS + 100);
    assert.equal(expired, null);
  });

  it("parses show numbers, click #N, tabs, zoom, and mode switches", () => {
    const session = new InstantCommandSession();
    assert.equal(session.parse("tampilkan nomor")?.kind, "show_numbers");

    const click = session.parse("klik 12");
    assert.deepEqual(
      click && click.kind === "click_number" ? { index: click.index } : null,
      { index: 12 },
    );

    const tabClose = session.parse("tutup tab");
    assert.equal(tabClose?.kind, "tab");
    if (tabClose?.kind === "tab") {
      assert.equal(tabClose.action, "close");
    }

    const mode = session.parse("drive mode");
    assert.equal(mode?.kind, "mode");
    if (mode?.kind === "mode") {
      assert.equal(mode.mode, "drive");
    }

    // Complex non-instant prompt falls through to LLM/Live planner
    assert.equal(session.parse("open vscode and fix the failing unit test"), null);
  });

  it("resolves 1-based UIA numbered elements safely", () => {
    const els = [
      { handle: 101, role: "button", name: "One", automation_id: "", rect: [0, 0, 10, 10] as [number, number, number, number], enabled: true, patterns: [] },
      { handle: 102, role: "button", name: "Two", automation_id: "", rect: [20, 0, 10, 10] as [number, number, number, number], enabled: true, patterns: [] },
    ];
    assert.equal(resolveNumberedElement(els, 1)?.handle, 101);
    assert.equal(resolveNumberedElement(els, 2)?.handle, 102);
    assert.equal(resolveNumberedElement(els, 0), null);
    assert.equal(resolveNumberedElement(els, 5), null);
  });
});
