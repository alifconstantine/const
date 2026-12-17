import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { redactSecrets, SkydiveActionLogger } from "./action-logger";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "constdive-log-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("SkydiveActionLogger", () => {
  it("redacts API keys, Bearer tokens, and long typed payloads", () => {
    const out = redactSecrets(
      'Authorization: Bearer abcdef1234567890 key=AIzaSyA1234567890xyz token=sk-or-v1-secret1234567890 Type "this is a very sensitive long password string that exceeds forty chars"',
    );
    assert.ok(!out.includes("abcdef1234567890"));
    assert.ok(!out.includes("AIzaSyA1234567890xyz"));
    assert.ok(!out.includes("sk-or-v1-secret1234567890"));
    assert.ok(!out.includes("exceeds forty chars"));
    assert.ok(out.includes("[REDACTED"));
  });

  it("writes, retrieves newest-first, and rotates logs when maxBytes exceeded", () => {
    const dir = makeTempDir();
    const logger = new SkydiveActionLogger(dir, { maxBytes: 220 });

    logger.log({ event: "first", mode: "guide", detail: "hello world 1", ok: true });
    logger.log({ event: "second", mode: "drive", detail: "sk-proj-secret1234567890", ok: true });

    const recent = logger.getRecent(10);
    assert.equal(recent[0]?.event, "second");
    assert.ok(!recent[0]?.detail?.includes("sk-proj-secret1234567890"));

    // Write more to force rotation
    logger.log({ event: "third", detail: "a".repeat(250), ok: true });
    logger.log({ event: "fourth", detail: "after rotation", ok: true });

    assert.ok(fs.existsSync(path.join(dir, "logs", "dive-actions.prev.jsonl")));
    const afterRot = logger.getRecent(10);
    assert.equal(afterRot[0]?.event, "fourth");
  });
});
