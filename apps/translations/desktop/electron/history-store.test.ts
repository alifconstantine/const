import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TranslationHistoryStore } from "./history-store";

describe("TranslationHistoryStore", () => {
  it("saves, deduplicates consecutive duplicates, searches, deletes, and clears history", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "const-tl-hist-"));
    try {
      const storePath = path.join(tmpDir, "history.json");
      const store = new TranslationHistoryStore(storePath);

      const first = store.save({
        sourceText: "Good morning",
        translatedText: "Selamat pagi",
        sourceLang: "en",
        targetLang: "id",
        tone: "natural",
        providerId: "const-router",
        model: "gemini-3.8-flash",
        latencyMs: 240,
      });

      // Identical consecutive save deduplicates
      const dup = store.save({
        sourceText: "Good morning",
        translatedText: "Selamat pagi",
        sourceLang: "en",
        targetLang: "id",
        tone: "natural",
        providerId: "const-router",
        model: "gemini-3.8-flash",
        latencyMs: 220,
      });
      assert.equal(dup.id, first.id);

      const second = store.save({
        sourceText: "Server latency spike",
        translatedText: "Lonjakan latensi server",
        sourceLang: "en",
        targetLang: "id",
        tone: "technical",
        providerId: "openai",
        model: "gpt-4.1-mini",
        latencyMs: 310,
      });

      const reloaded = new TranslationHistoryStore(storePath);
      assert.equal(reloaded.list().length, 2);
      assert.equal(reloaded.list("latensi").length, 1);
      assert.equal(reloaded.list("latensi")[0]?.id, second.id);

      assert.equal(reloaded.delete(first.id), true);
      assert.equal(reloaded.list().length, 1);

      reloaded.clear();
      assert.equal(reloaded.list().length, 0);
      assert.equal(fs.existsSync(storePath), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
