import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { HubStatusBridge } from "./hub-status-bridge";

test("HubStatusBridge writes non-secret snapshot and updates account/quota/config", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "const-hub-bridge-"));
  try {
    const configFile = path.join(dir, "config.json");
    let currentConfig: Record<string, any> = {
      activeProvider: "const",
      activeModel: "gemini-3.8-flash",
      enableComputerUse: true,
      enableBrowserUse: false,
      llmProviders: [
        {
          id: "openai",
          name: "OpenAI",
          apiKey: "sk-super-secret-must-not-leak",
          models: [{ id: "gpt-5.4", name: "GPT 5.4" }],
        },
      ],
    };
    fs.writeFileSync(configFile, JSON.stringify(currentConfig, null, 2));

    const bridge = new HubStatusBridge({
      harnessHomeDir: dir,
      configFile,
      appVersion: "0.0.3",
      defaultModels: [{ id: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash" }],
      readConfig: () => currentConfig,
    });

    bridge.syncAccount({
      loggedIn: true,
      name: "Alif",
      email: "alif@const.web.id",
      availableUsd: 12.5,
    });
    bridge.recordQuota({
      provider: "const-router",
      source: "headers",
      updatedAt: 1700000000000,
      windows: [{ label: "Token Limit", usedPercent: 25, remainingPercent: 75, detail: "75k / 100k left" }],
    });

    const raw = fs.readFileSync(bridge.getStatusFilePath(), "utf-8");
    assert.ok(!raw.includes("sk-super-secret"), "API keys must never appear in hub-status.json");
    const parsed = JSON.parse(raw);
    assert.equal(parsed.loggedIn, true);
    assert.equal(parsed.account.email, "alif@const.web.id");
    assert.equal(parsed.credits.availableUsd, 12.5);
    assert.equal(parsed.activeModel, "gemini-3.8-flash");
    assert.equal(parsed.quotas.length, 1);
    assert.equal(parsed.availableModels.length, 2);

    // Sign out clears account and credits
    bridge.syncAccount({ loggedIn: false });
    const afterSignOut = JSON.parse(fs.readFileSync(bridge.getStatusFilePath(), "utf-8"));
    assert.equal(afterSignOut.loggedIn, false);
    assert.equal(afterSignOut.account, undefined);
    assert.equal(afterSignOut.credits, undefined);
    bridge.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("HubStatusBridge detects external config.json updates made by desktop hub", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "const-hub-watch-"));
  try {
    const configFile = path.join(dir, "config.json");
    fs.writeFileSync(
      configFile,
      JSON.stringify({ activeProvider: "const", activeModel: "gemini-3.8-flash", enableComputerUse: false }),
    );

    const observed: Array<Record<string, any>> = [];
    const bridge = new HubStatusBridge({
      harnessHomeDir: dir,
      configFile,
      appVersion: "0.0.3",
      defaultModels: [
        { id: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash" },
        { id: "claude-sonnet-5.5", displayName: "Claude Sonnet 5.5" },
      ],
      readConfig: () => JSON.parse(fs.readFileSync(configFile, "utf-8")),
      onExternalConfigChange: (cfg) => observed.push(cfg),
    });
    bridge.startWatching();

    const tmp = `${configFile}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({
        activeProvider: "const",
        activeModel: "claude-sonnet-5.5",
        hubModelUpdatedAt: Date.now(),
        enableComputerUse: true,
      }),
    );
    fs.renameSync(tmp, configFile);

    await new Promise((resolve) => setTimeout(resolve, 450));
    assert.equal(observed.length, 1);
    assert.equal(observed[0]?.activeModel, "claude-sonnet-5.5");
    assert.equal(bridge.getSnapshot().activeModel, "claude-sonnet-5.5");
    assert.equal(bridge.getSnapshot().enableComputerUse, true);
    bridge.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
