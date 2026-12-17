import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { SkydiveModelManager } from "./model-manager";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "constdive-models-test-"));
}

describe("SkydiveModelManager", () => {
  it("lists catalog without removed weak whisper-base/tiny, downloads parakeet-tdt-0.6b-v2-int8 with auto silero_vad, persists manifest, and deletes cleanly", async () => {
    const tmp = makeTempDir();
    try {
      const progressEvents: number[] = [];
      const mockFetch = (async (url: string) => {
        if (url.includes("silero_vad.onnx")) {
          return new Response(Buffer.from("vad-onnx-bytes"), {
            status: 200,
            headers: { "content-length": "14" },
          });
        }
        return new Response(Buffer.from("fake-tar-bz2-payload"), {
          status: 200,
          headers: { "content-length": "21" },
        });
      }) as unknown as typeof fetch;

      const fakeExtract = async (_archivePath: string, destDir: string) => {
        const inner = path.join(destDir, "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8");
        fs.mkdirSync(inner, { recursive: true });
        fs.writeFileSync(path.join(inner, "encoder.int8.onnx"), "enc");
        fs.writeFileSync(path.join(inner, "decoder.int8.onnx"), "dec");
        fs.writeFileSync(path.join(inner, "joiner.int8.onnx"), "join");
        fs.writeFileSync(path.join(inner, "tokens.txt"), "0 <unk>");
      };

      const mgr = new SkydiveModelManager(tmp, {
        fetchImpl: mockFetch,
        extractTarBz2: fakeExtract,
      });

      const initial = mgr.listModels();
      assert.ok(initial.length >= 13);
      assert.equal(initial.find((m) => m.id === "whisper-base"), undefined);
      assert.equal(initial.find((m) => m.id === "whisper-tiny"), undefined);
      assert.equal(initial.find((m) => m.id === "parakeet-tdt-0.6b-v2-int8")?.installed, false);

      const state = await mgr.downloadModel("parakeet-tdt-0.6b-v2-int8", (s) => {
        progressEvents.push(s.percent);
      });
      assert.equal(state.installed, true);
      assert.equal(state.percent, 100);
      assert.ok(progressEvents.length >= 2);
      assert.ok(mgr.getVadPath());
      assert.ok(fs.existsSync(path.join(state.installPath!, "encoder.int8.onnx")));

      // Verify manifest survives a fresh instance
      const mgr2 = new SkydiveModelManager(tmp);
      const after = mgr2.listModels().find((m) => m.id === "parakeet-tdt-0.6b-v2-int8");
      assert.equal(after?.installed, true);

      // Delete removes directory and manifest record
      assert.equal(mgr2.deleteModel("parakeet-tdt-0.6b-v2-int8"), true);
      assert.equal(mgr2.getInstalledModelDir("parakeet-tdt-0.6b-v2-int8"), null);
      assert.equal(mgr2.listModels().find((m) => m.id === "parakeet-tdt-0.6b-v2-int8")?.installed, false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports cancelling an active download cleanly", async () => {
    const tmp = makeTempDir();
    try {
      const mockFetch = ((_url: string, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        });
      }) as unknown as typeof fetch;

      const mgr = new SkydiveModelManager(tmp, {
        fetchImpl: mockFetch,
        extractTarBz2: async () => {},
      });

      const pending = mgr.downloadModel("piper-id-int8");
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(mgr.cancelDownload("piper-id-int8"), true);

      await assert.rejects(pending, /cancel|abort/i);
      assert.equal(mgr.listModels().find((m) => m.id === "piper-id-int8")?.installed, false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
