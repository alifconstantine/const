import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SkydiveNativeEngine } from "./native-engine";
import type { SkydiveHookEvent } from "./types";

test("SkydiveNativeEngine correlates NDJSON requests, propagates hook events, and shuts down cleanly", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skydive-engine-test-"));
  const scriptPath = path.join(dir, "mock-engine.js");
  fs.writeFileSync(
    scriptPath,
    `
const readline = require("node:readline");
console.log(JSON.stringify({ type: "ready", version: "0.1.0-mock", platform: "win32" }));
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const req = JSON.parse(line);
  if (req.cmd === "ping") {
    console.log(JSON.stringify({ type: "response", id: req.id, ok: true, result: { ok: true, mode: "guide" } }));
  } else if (req.cmd === "set_mode") {
    console.log(JSON.stringify({ type: "response", id: req.id, ok: true, result: { mode: req.mode } }));
    console.log(JSON.stringify({ type: "hook_event", kind: "kill_all", reason: "esc_twice" }));
  } else if (req.cmd === "fail_cmd") {
    console.log(JSON.stringify({ type: "response", id: req.id, ok: false, error: "BLOCKED_BY_MODE" }));
  } else if (req.cmd === "quit") {
    console.log(JSON.stringify({ type: "response", id: req.id, ok: true, result: { bye: true } }));
    process.exit(0);
  }
});
`,
    "utf-8",
  );

  const hooks: SkydiveHookEvent[] = [];
  const engine = new SkydiveNativeEngine({
    binaryPath: process.execPath,
    args: [scriptPath],
    onHookEvent: (ev) => hooks.push(ev),
  });

  try {
    const ping = await engine.ping();
    assert.deepEqual(ping, { ok: true, mode: "guide" });

    const modeRes = await engine.setMode("drive");
    assert.deepEqual(modeRes, { mode: "drive" });

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(hooks.length, 1);
    assert.deepEqual(hooks[0], { kind: "kill_all", reason: "esc_twice" });

    await assert.rejects(
      () => engine.request({ cmd: "fail_cmd" }),
      /BLOCKED_BY_MODE/,
    );
  } finally {
    await engine.stop();
    assert.equal(engine.isRunning(), false);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
