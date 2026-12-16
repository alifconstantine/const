import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AuthSecretsVault } from "./secrets";
import {
  ProviderSettingsStore,
  fetchProviderModels,
  resolveProviderAuth,
  testProviderConnection,
  validateSecureEndpoint,
} from "./providers";

describe("validateSecureEndpoint", () => {
  it("accepts public https endpoints and strips trailing slashes", () => {
    assert.deepEqual(validateSecureEndpoint("https://router.const.web.id/v1/"), {
      ok: true,
      normalizedUrl: "https://router.const.web.id/v1",
    });
  });

  it("blocks http, localhost, private IPv4, link-local metadata, and embedded credentials", () => {
    assert.equal(validateSecureEndpoint("http://api.openai.com/v1").ok, false);
    assert.equal(validateSecureEndpoint("https://localhost:11434/v1").ok, false);
    assert.equal(validateSecureEndpoint("https://127.0.0.1/v1").ok, false);
    assert.equal(validateSecureEndpoint("https://169.254.169.254/latest").ok, false);
    assert.equal(validateSecureEndpoint("https://192.168.1.50/v1").ok, false);
    assert.equal(validateSecureEndpoint("https://10.0.0.5/v1").ok, false);
    assert.equal(validateSecureEndpoint("https://user:pass@api.openai.com/v1").ok, false);
  });
});

describe("ProviderSettingsStore & resolveProviderAuth", () => {
  it("resolves Const Router from Const Account token by default and persists settings safely", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "const-tl-providers-"));
    try {
      const vault = new AuthSecretsVault({
        storePath: path.join(tmpDir, "secrets.enc"),
        requireCipher: false,
      });
      vault.setConstTokens("header.payload.sig_token");

      const store = new ProviderSettingsStore(path.join(tmpDir, "settings.json"));
      assert.deepEqual(resolveProviderAuth("const-router", vault), {
        secret: "header.payload.sig_token",
        source: "const-account",
      });

      // Override with dedicated Const API key takes precedence
      vault.setProviderKey("const-router", "sk-const-live-12345678");
      assert.deepEqual(resolveProviderAuth("const-router", vault), {
        secret: "sk-const-live-12345678",
        source: "api-key",
      });

      store.setActiveProvider("const-router", "deepseek-v4.1-flash");
      store.updatePreferences({ layout: "stacked", defaultTone: "formal" });
      store.updateGlossary([{ id: "g1", source: "Latency", target: "Latensi" }]);

      const reloaded = new ProviderSettingsStore(path.join(tmpDir, "settings.json"));
      const snapshot = reloaded.buildPublicState(vault);
      assert.equal(snapshot.activeProviderId, "const-router");
      assert.equal(snapshot.activeModel, "deepseek-v4.1-flash");
      assert.equal(snapshot.preferences.layout, "stacked");
      assert.equal(snapshot.preferences.defaultTone, "formal");
      assert.equal(snapshot.glossary.length, 1);

      // Snapshot must never leak raw secrets
      const serialized = JSON.stringify(snapshot);
      assert.equal(serialized.includes("sk-const-live-12345678"), false);
      assert.equal(serialized.includes("header.payload.sig_token"), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("fetchProviderModels & testProviderConnection", () => {
  it("queries Const Router chat models with Bearer auth and Gemini with x-goog-api-key header", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "const-tl-fetch-"));
    try {
      const vault = new AuthSecretsVault({
        storePath: path.join(tmpDir, "secrets.enc"),
        requireCipher: false,
      });
      vault.setConstTokens("jwt.const.token123");
      vault.setProviderKey("gemini", "AIzaSecretTestKey9999");

      const store = new ProviderSettingsStore(path.join(tmpDir, "settings.json"));

      const constRes = await testProviderConnection("const-router", vault, store, async (input, init) => {
        assert.equal(String(input), "https://router.const.web.id/v1/models?type=chat");
        const headers = new Headers(init?.headers);
        assert.equal(headers.get("Authorization"), "Bearer jwt.const.token123");
        return new Response(
          JSON.stringify({
            object: "list",
            data: [{ id: "gemini-3.8-flash" }, { id: "deepseek-v4.1-flash" }],
          }),
          { status: 200 },
        );
      });
      assert.equal(constRes.ok, true);
      if (constRes.ok) {
        assert.equal(constRes.modelCount, 2);
      }

      const geminiRes = await fetchProviderModels("gemini", vault, store, async (input, init) => {
        const url = String(input);
        assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models");
        assert.equal(url.includes("AIzaSecret"), false);
        const headers = new Headers(init?.headers);
        assert.equal(headers.get("x-goog-api-key"), "AIzaSecretTestKey9999");
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "models/gemini-2.5-flash",
                supportedGenerationMethods: ["generateContent"],
              },
              {
                name: "models/text-embedding-004",
                supportedGenerationMethods: ["embedContent"],
              },
            ],
          }),
          { status: 200 },
        );
      });
      assert.equal(geminiRes.ok, true);
      if (geminiRes.ok) {
        assert.deepEqual(geminiRes.models, ["gemini-2.5-flash"]);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
