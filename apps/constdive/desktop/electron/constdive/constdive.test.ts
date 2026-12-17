import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  detectExternalAgentsFromProcessNames,
  isBackgroundDaemonProcess,
  parseWindowsTasklistCsv,
  parseWindowsTasklistCsvEntries,
} from "./coding-agents";
import {
  ConstDiveStore,
  migrateLegacyHarnessConstDiveFiles,
} from "./config";
import { findDueReminders, parseIcsEvents } from "./ics-parser";
import { mergeConstDiveConfig } from "./types";
import { computeNotchWindowBounds } from "./window-manager";

test("ConstDiveStore persists config and data atomically", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "constdive-store-"));
  try {
    const store = new ConstDiveStore(tmpDir);
    const defaults = store.loadConfig();
    assert.equal(defaults.enabled, true);
    assert.equal(defaults.shape, "notch");
    assert.equal(defaults.position, "top_center");
    assert.equal(defaults.detectExternalCodingAgents, false);
    assert.equal(defaults.themeMode, "system");
    assert.equal(defaults.language, "en");
    assert.equal(defaults.tabs.chat, true);
    assert.equal(defaults.tabs.usage, true);
    assert.equal(defaults.tabs.controls, true);

    const updated = mergeConstDiveConfig(defaults, {
      enabled: false,
      shape: "pill",
      position: "top_right",
      themeMode: "dark",
      language: "id",
      launchAtLogin: true,
      tabs: { ...defaults.tabs, system: false },
    });
    store.saveConfig(updated);

    const reloaded = store.loadConfig();
    assert.equal(reloaded.enabled, false);
    assert.equal(reloaded.shape, "pill");
    assert.equal(reloaded.position, "top_right");
    assert.equal(reloaded.themeMode, "dark");
    assert.equal(reloaded.language, "id");
    assert.equal(reloaded.launchAtLogin, true);
    assert.equal(reloaded.tabs.system, false);
    assert.equal(reloaded.tabs.media, true);

    store.saveData({
      notes: [{ id: "n1", text: "Test", done: false, createdAt: 100 }],
      calendarEvents: [
        { id: "e1", date: "2026-12-16", time: "15:00", title: "Review" },
      ],
      shelfItems: [],
    });
    const reloadedData = store.loadData();
    assert.equal(reloadedData.notes.length, 1);
    assert.equal(reloadedData.calendarEvents[0]?.title, "Review");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("migrateLegacyHarnessConstDiveFiles copies config and data non-destructively", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "constdive-mig-"));
  try {
    const legacy = path.join(root, "harness");
    const standalone = path.join(root, "constdive");
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(
      path.join(legacy, "constdive-config.json"),
      JSON.stringify({ enabled: false, shape: "pill" }),
    );
    fs.writeFileSync(
      path.join(legacy, "constdive-data.json"),
      JSON.stringify({ notes: [{ id: "n1", text: "Hi", done: false, createdAt: 1 }], calendarEvents: [], shelfItems: [] }),
    );

    const ok = migrateLegacyHarnessConstDiveFiles(legacy, standalone);
    assert.equal(ok, true);

    const store = new ConstDiveStore(standalone);
    const cfg = store.loadConfig();
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.shape, "pill");
    assert.equal(store.loadData().notes.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("parseIcsEvents handles folded lines and findDueReminders fires once per window", () => {
  const sample = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "DTSTART;TZID=Asia/Jakarta:20261216T151000",
    "SUMMARY:Notch Architecture",
    "  Audit",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "DTSTART;VALUE=DATE:20261225",
    "SUMMARY:Holiday",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const events = parseIcsEvents(sample, "test");
  assert.equal(events.length, 2);
  assert.equal(events[0]?.date, "2026-12-16");
  assert.equal(events[0]?.time, "15:10");
  assert.equal(events[0]?.title, "Notch Architecture Audit");
  assert.equal(events[1]?.time, "");

  const due10m = findDueReminders(events, new Date(2026, 11, 16, 15, 2));
  assert.equal(due10m.length, 1);
  assert.equal(due10m[0]?.kind, "10m");

  assert.equal(findDueReminders(events, new Date(2026, 11, 16, 15, 3)).length, 0);

  const dueNow = findDueReminders(events, new Date(2026, 11, 16, 15, 10));
  assert.equal(dueNow.length, 1);
  assert.equal(dueNow[0]?.kind, "now");
});

test("detectExternalAgentsFromProcessNames parses tasklist CSV and deduplicates", () => {
  const csv = [
    '"explorer.exe","1204","Console","1","120,000 K"',
    '"claude.exe","3340","Console","1","80,000 K"',
    '"claude.exe","3341","Console","1","82,000 K"',
    '"codex.exe","4100","Console","1","64,000 K"',
  ].join("\r\n");
  const names = parseWindowsTasklistCsv(csv);
  const detected = detectExternalAgentsFromProcessNames(names, 1000);
  assert.equal(detected.length, 2);
  assert.equal(detected[0]?.name, "Claude Code");
  assert.equal(detected[0]?.instanceCount, 2);
  assert.equal(detected[1]?.name, "Codex CLI");
  assert.equal(detected[1]?.instanceCount, 1);
});

test("parseWindowsTasklistCsvEntries and isBackgroundDaemonProcess filter app-server daemons", () => {
  const csv = [
    '"codex.exe","17756","Console","1","72,964 K"',
    '"omp.exe","2140","Console","1","61,000 K"',
  ].join("\r\n");
  const entries = parseWindowsTasklistCsvEntries(csv);
  assert.deepEqual(entries, [
    { name: "codex.exe", pid: 17756 },
    { name: "omp.exe", pid: 2140 },
  ]);

  assert.equal(
    isBackgroundDaemonProcess({
      executablePath:
        "C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1212.5370.0_x64__2p2nqsd0c76g0\\app\\resources\\codex.exe",
      commandLine:
        '"C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1212.5370.0_x64__2p2nqsd0c76g0\\app\\resources\\codex.exe" -c features.code_mode_host=true app-server',
    }),
    true,
  );
  assert.equal(
    isBackgroundDaemonProcess({
      executablePath: "C:\\Users\\AlifConstantine\\.bun\\bin\\omp.exe",
      commandLine: "omp --mode=json -p",
    }),
    false,
  );
  assert.equal(
    isBackgroundDaemonProcess({
      executablePath: "C:\\Users\\AlifConstantine\\AppData\\Roaming\\npm\\codex.exe",
      commandLine: 'codex "fix bug"',
    }),
    false,
  );
  assert.equal(
    isBackgroundDaemonProcess({
      executablePath: "C:\\tools\\claude.exe",
      commandLine: "claude mcp-server",
    }),
    true,
  );
});

test("computeNotchWindowBounds anchors top_left, top_center, and top_right", () => {
  const display = { x: 0, y: 0, width: 1920, height: 1080 };
  const left = computeNotchWindowBounds(display, "top_left");
  const center = computeNotchWindowBounds(display, "top_center");
  const right = computeNotchWindowBounds(display, "top_right");

  assert.equal(left.x, 0);
  assert.equal(left.y, 0);
  assert.equal(center.x, Math.round((1920 - 700) / 2));
  assert.equal(right.x, 1920 - 700);
  assert.equal(center.height, 540);
});
