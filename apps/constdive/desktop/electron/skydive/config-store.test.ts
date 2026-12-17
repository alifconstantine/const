import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { SkydiveConfigStore } from "./config-store";
import { getBuiltInTtsVoices } from "./types";

describe("SkydiveConfigStore migration, TTS voice catalog & bounds", () => {
  it("migrates removed whisper-base/tiny models, separates legacy cloud models, and clamps voice/turn bounds", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "constdive-cfg-test-"));
    try {
      const cfgPath = path.join(tmp, "skydive-config.json");
      fs.writeFileSync(
        cfgPath,
        JSON.stringify({
          sttEngine: "sherpa-onnx",
          sttModel: "whisper-base",
          ttsEngine: "cloud-api",
          ttsModel: "gpt-4o-mini-tts",
          vadSilenceMs: 120,
          maxBrainTurns: 999,
          ttsSpeed: 9.5,
          ttsNumSteps: 99,
        }),
        "utf8",
      );

      const store = new SkydiveConfigStore(tmp, { safeStorage: null });
      const loaded = store.loadConfig();
      assert.equal(loaded.sttModel, "parakeet-tdt-0.6b-v2-int8");
      assert.equal(loaded.cloudTtsModel, "gpt-4o-mini-tts");
      assert.equal(loaded.ttsModel, "");
      assert.equal(loaded.vadSilenceMs, 400);
      assert.equal(loaded.maxBrainTurns, 40);
      assert.equal(loaded.ttsSpeed, 1.6);
      assert.equal(loaded.ttsNumSteps, 16);

      const saved = store.saveConfig({
        vadSilenceMs: 1650,
        maxBrainTurns: 24,
        ttsVoice: "5",
        ttsLanguage: "id",
        ttsSpeed: 0.4,
        ttsNumSteps: 8,
      });
      assert.equal(saved.vadSilenceMs, 1650);
      assert.equal(saved.maxBrainTurns, 24);
      assert.equal(saved.ttsVoice, "5");
      assert.equal(saved.ttsLanguage, "id");
      assert.equal(saved.ttsSpeed, 0.6);
      assert.equal(saved.ttsNumSteps, 8);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("provides accurate built-in TTS voice lists with default voice first", () => {
    const supertonicVoices = getBuiltInTtsVoices("supertonic-3-int8");
    assert.equal(supertonicVoices.length, 10);
    assert.equal(supertonicVoices[0]?.id, "0");
    assert.ok(supertonicVoices[0]?.label.startsWith("F1"));
    assert.ok(supertonicVoices[5]?.label.startsWith("M1"));

    const kokoroEn = getBuiltInTtsVoices("kokoro-int8-en");
    assert.equal(kokoroEn.length, 11);
    assert.ok(kokoroEn[0]?.label.startsWith("af"));

    const kokoroMulti = getBuiltInTtsVoices("kokoro-int8-multi");
    assert.equal(kokoroMulti.length, 103);

    const kitten = getBuiltInTtsVoices("kitten-nano-en");
    assert.equal(kitten.length, 8);
    assert.ok(kitten[0]?.label.startsWith("Bella"));
  });
});
