import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  OAuthSubscriptionManager,
  extractOpenAiAccountProfile,
} from "./oauth-subscription-manager.js";
import {
  parseBuiltinSlashCommand,
  filterBuiltinSlashCommands,
} from "../../src/lib/slash-commands.js";

function makeJwt(payload: Record<string, any>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

test("extractOpenAiAccountProfile parses ChatGPT accountId, email, and planType from JWT", () => {
  const access = makeJwt({
    "https://api.openai.com/auth": {
      chatgpt_account_id: "acct_xyz_123",
      chatgpt_plan_type: "plus",
    },
    "https://api.openai.com/profile": {
      email: "Dev@Example.com",
    },
  });
  const profile = extractOpenAiAccountProfile(access);
  assert.equal(profile.accountId, "acct_xyz_123");
  assert.equal(profile.planType, "plus");
  assert.equal(profile.email, "dev@example.com");
});

test("OAuthSubscriptionManager encrypts stored credentials and auto-refreshes expired tokens", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "const-oauth-test-"));
  const storePath = path.join(tmpDir, "oauth.enc");
  const cipher = {
    encrypt: (plain: string) => Buffer.from(`ENC:${plain}`, "utf8"),
    decrypt: (buf: Buffer) => {
      const s = buf.toString("utf8");
      assert.ok(s.startsWith("ENC:"));
      return s.slice(4);
    },
  };

  let refreshCalls = 0;
  const mockFetch: typeof fetch = async () => {
    refreshCalls++;
    return new Response(
      JSON.stringify({
        access_token: "fresh-access-token",
        refresh_token: "fresh-refresh-token",
        expires_in: 3600,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  try {
    // Seed an expired encrypted credential on disk
    fs.writeFileSync(
      storePath,
      cipher.encrypt(
        JSON.stringify({
          anthropic: {
            provider: "anthropic",
            accessToken: "expired-token",
            refreshToken: "old-refresh-token",
            expiresAt: Date.now() - 10_000,
            email: "user@anthropic.test",
            connectedAt: Date.now() - 100_000,
            updatedAt: Date.now() - 100_000,
          },
        }),
      ),
    );

    const manager = new OAuthSubscriptionManager({
      storePath,
      cipher,
      fetchImpl: mockFetch,
    });

    const providers = manager.listProviders();
    assert.equal(providers.length, 7);
    const providerIds = providers.map((p) => p.id);
    assert.deepEqual(providerIds, [
      "openai-codex",
      "google-gemini-cli",
      "anthropic",
      "xai-oauth",
      "kimi-code",
      "zai",
      "openrouter",
    ]);
    assert.equal(manager.getPublicStatus("anthropic").connected, true);
    assert.equal(manager.getPublicStatus("anthropic").email, "user@anthropic.test");

    const refreshed = await manager.getValidCredential("anthropic");
    assert.ok(refreshed);
    assert.equal(refreshed.accessToken, "fresh-access-token");
    assert.equal(refreshed.refreshToken, "fresh-refresh-token");
    assert.equal(refreshCalls, 1);

    // Ensure disk payload stays encrypted
    const diskRaw = fs.readFileSync(storePath, "utf8");
    assert.ok(diskRaw.startsWith("ENC:"));

    manager.disconnect("anthropic");
    assert.equal(manager.getPublicStatus("anthropic").connected, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("OAuthSubscriptionManager discovers live models from OpenAI Codex endpoint without hardcoded dummies", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "const-oauth-models-"));
  const storePath = path.join(tmpDir, "oauth.enc");
  const accessToken = makeJwt({
    "https://api.openai.com/auth": {
      chatgpt_account_id: "acct_live_1",
      chatgpt_plan_type: "plus",
    },
    "https://api.openai.com/profile": {
      email: "models@example.com",
    },
  });

  const requestedUrls: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    return new Response(
      JSON.stringify({
        models: [
          {
            slug: "gpt-5.4-codex-live",
            display_name: "GPT-5.4 Codex Live",
            visibility: "list",
            context_window: 272000,
            max_output_tokens: 128000,
            supported_reasoning_levels: [{ effort: "medium" }, { effort: "high" }],
            input_modalities: ["text", "image"],
          },
          {
            slug: "hidden-internal",
            display_name: "Hidden Model",
            visibility: "hidden",
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  try {
    fs.writeFileSync(
      storePath,
      JSON.stringify({
        "openai-codex": {
          provider: "openai-codex",
          accessToken,
          refreshToken: "rt_1",
          expiresAt: Date.now() + 3600_000,
          accountId: "acct_live_1",
          email: "models@example.com",
          planType: "plus",
          connectedAt: Date.now(),
          updatedAt: Date.now(),
        },
      }),
    );

    const manager = new OAuthSubscriptionManager({ storePath, fetchImpl: mockFetch });
    // Before fetch, unconnected providers and unfetched cache have zero hardcoded dummy models
    const before = manager.listProviders();
    assert.equal(before.find((p) => p.id === "anthropic")?.models.length, 0);
    assert.equal(before.find((p) => p.id === "openai-codex")?.shortName, "Codex");

    const fetched = await manager.fetchModels("openai-codex");
    assert.equal(requestedUrls.length, 1);
    assert.ok(requestedUrls[0]!.includes("/codex/models?client_version=0.172.0"));
    assert.equal(fetched.length, 1);
    assert.equal(fetched[0]!.id, "gpt-5.4-codex-live");
    assert.equal(fetched[0]!.name, "GPT-5.4 Codex Live");
    assert.equal(fetched[0]!.contextWindow, "272K");

    // Second getModels hit uses encrypted on-disk discoveredModels cache without extra fetch
    const cached = await manager.getModels("openai-codex");
    assert.equal(cached.length, 1);
    assert.equal(requestedUrls.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("OAuthSubscriptionManager parses 5h and weekly rate limits from OpenAI wham/usage and response headers", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "const-oauth-quota-"));
  const storePath = path.join(tmpDir, "oauth.enc");
  const resetPrimarySec = Math.floor(Date.now() / 1000) + 7200;
  const resetWeeklySec = Math.floor(Date.now() / 1000) + 432000;

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/wham/usage")) {
      return new Response(
        JSON.stringify({
          plan_type: "plus",
          rate_limit: {
            primary_window: { used_percent: 28, limit_window_seconds: 18000, reset_at: resetPrimarySec },
            secondary_window: { used_percent: 12, limit_window_seconds: 604800, reset_at: resetWeeklySec },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  };

  try {
    fs.writeFileSync(
      storePath,
      JSON.stringify({
        "openai-codex": {
          provider: "openai-codex",
          accessToken: "tok_live",
          expiresAt: Date.now() + 3600_000,
          accountId: "acct_1",
          connectedAt: Date.now(),
          updatedAt: Date.now(),
        },
        anthropic: {
          provider: "anthropic",
          accessToken: "ant_tok",
          expiresAt: Date.now() + 3600_000,
          connectedAt: Date.now(),
          updatedAt: Date.now(),
        },
      }),
    );

    const manager = new OAuthSubscriptionManager({ storePath, fetchImpl: mockFetch });
    const quota = await manager.getRateLimits("openai-codex");
    assert.ok(quota);
    assert.equal(quota.windows.length, 2);
    assert.equal(quota.windows[0]!.label, "5h Limit");
    assert.equal(quota.windows[0]!.usedPercent, 28);
    assert.equal(quota.windows[0]!.remainingPercent, 72);
    assert.equal(quota.windows[1]!.label, "Weekly");
    assert.equal(quota.windows[1]!.usedPercent, 12);
    assert.equal(quota.windows[1]!.remainingPercent, 88);

    // Passive Anthropic response header recording (unified 5h / 7d utilization)
    const antQuota = manager.recordRateLimitHeaders("anthropic", {
      "anthropic-ratelimit-unified-5h-utilization": "0.35",
      "anthropic-ratelimit-unified-5h-reset": String(resetPrimarySec),
      "anthropic-ratelimit-unified-7d-utilization": "0.14",
      "anthropic-ratelimit-unified-7d-reset": String(resetWeeklySec),
    });
    assert.ok(antQuota);
    assert.equal(antQuota.windows.length, 2);
    assert.equal(antQuota.windows[0]!.label, "5h Limit");
    assert.equal(antQuota.windows[0]!.usedPercent, 35);
    assert.equal(antQuota.windows[1]!.label, "Weekly");
    assert.equal(antQuota.windows[1]!.usedPercent, 14);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("parseBuiltinSlashCommand and filterBuiltinSlashCommands handle /plan, /goal, /btw, /compact", () => {
  assert.deepEqual(parseBuiltinSlashCommand("/plan redesign auth"), {
    id: "plan",
    args: "redesign auth",
    raw: "/plan redesign auth",
  });
  assert.deepEqual(parseBuiltinSlashCommand("/goal fix all tests"), {
    id: "goal",
    args: "fix all tests",
    raw: "/goal fix all tests",
  });
  assert.deepEqual(parseBuiltinSlashCommand("/btw what file owns OAuth?"), {
    id: "btw",
    args: "what file owns OAuth?",
    raw: "/btw what file owns OAuth?",
  });
  assert.deepEqual(parseBuiltinSlashCommand("/compact"), {
    id: "compact",
    args: "",
    raw: "/compact",
  });
  assert.equal(parseBuiltinSlashCommand("/unknown-skill foo"), null);
  assert.equal(parseBuiltinSlashCommand("normal message"), null);

  assert.equal(filterBuiltinSlashCommands("").length, 4);
  assert.deepEqual(
    filterBuiltinSlashCommands("pl").map((c) => c.id),
    ["plan"],
  );
  assert.deepEqual(
    filterBuiltinSlashCommands("btw").map((c) => c.id),
    ["btw"],
  );
});

test("OAuthSubscriptionManager parses OMP-aligned quotas for xai-oauth, kimi-code, zai, anthropic, and google-gemini-cli", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "const-oauth-omp-quotas-"));
  const storePath = path.join(tmpDir, "oauth.enc");
  const seen: Array<{ url: string; headers: Record<string, string> }> = [];
  let geminiQuotaCalls = 0;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    if (init?.headers) {
      const h = new Headers(init.headers as HeadersInit);
      h.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
    }
    seen.push({ url, headers });

    if (url.includes("cli-chat-proxy.grok.com/v1/billing?format=credits")) {
      return new Response(
        JSON.stringify({
          config: {
            currentPeriod: { type: "WEEKLY", end: new Date(Date.now() + 7200_000).toISOString() },
            creditUsagePercent: 42,
            onDemandCap: { val: 100 },
            onDemandUsed: { val: 15 },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("api.kimi.ai/coding/v1/usages")) {
      return new Response(
        JSON.stringify({
          usage: { limit: 100, used: 25, reset_at: new Date(Date.now() + 3600_000).toISOString() },
          limits: [
            {
              window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
              detail: { limit: 50, remaining: 40, resetTime: new Date(Date.now() + 1800_000).toISOString() },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("api.z.ai/api/monitor/usage/quota/limit")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            level: "max",
            limits: [
              { type: "TOKENS_LIMIT", unit: 3, number: 5, currentValue: 300, usage: 1000, percentage: 30 },
              { type: "CREDIT_LIMIT", unit: 5, number: 1, currentValue: 12, usage: 50, percentage: 24 },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("api.anthropic.com/api/oauth/usage")) {
      return new Response(
        JSON.stringify({
          five_hour: { utilization: 22, resets_at: new Date(Date.now() + 3600_000).toISOString() },
          seven_day: { utilization: 11, resets_at: new Date(Date.now() + 86400_000).toISOString() },
          limits: [
            {
              kind: "weekly_scoped",
              scope: { model: { display_name: "Sonnet" } },
              percent: 19,
              resets_at: new Date(Date.now() + 86400_000).toISOString(),
            },
          ],
          spend: {
            enabled: true,
            used: { amount_minor: 450, exponent: 2 },
            limit: { amount_minor: 2000, exponent: 2 },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("api.anthropic.com/api/oauth/profile")) {
      return new Response(
        JSON.stringify({ organization: { organization_type: "claude_max" } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("retrieveUserQuota")) {
      geminiQuotaCalls += 1;
      return new Response(
        JSON.stringify({
          buckets: [
            { modelId: "gemini-2.5-pro", remainingFraction: 0.75, resetTime: new Date(Date.now() + 3600_000).toISOString() },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  try {
    const future = Date.now() + 3600_000;
    fs.writeFileSync(
      storePath,
      JSON.stringify({
        "xai-oauth": { provider: "xai-oauth", accessToken: "xai_tok", expiresAt: future, connectedAt: Date.now(), updatedAt: Date.now() },
        "kimi-code": { provider: "kimi-code", accessToken: "kimi_tok", expiresAt: future, connectedAt: Date.now(), updatedAt: Date.now() },
        zai: { provider: "zai", accessToken: "raw_key_id.raw_secret", expiresAt: future, connectedAt: Date.now(), updatedAt: Date.now() },
        anthropic: { provider: "anthropic", accessToken: "ant_tok", expiresAt: future, connectedAt: Date.now(), updatedAt: Date.now() },
        "google-gemini-cli": {
          provider: "google-gemini-cli",
          authMode: "cloudcode-pa",
          accessToken: "gem_tok",
          projectId: "gem-proj-1",
          expiresAt: future,
          connectedAt: Date.now(),
          updatedAt: Date.now(),
          quota: {
            provider: "google-gemini-cli",
            windows: [{ label: "Stale", usedPercent: 10, remainingPercent: 90 }],
            updatedAt: Date.now() - 10_000,
          },
        },
      }),
    );

    const manager = new OAuthSubscriptionManager({ storePath, fetchImpl: mockFetch });

    const xaiQuota = await manager.getRateLimits("xai-oauth", true);
    assert.ok(xaiQuota);
    assert.equal(xaiQuota.windows.some((w) => w.label === "Weekly Credits" && w.usedPercent === 42), true);
    assert.equal(xaiQuota.windows.some((w) => w.label === "On-demand" && w.usedPercent === 15), true);
    const xaiReq = seen.find((s) => s.url.includes("cli-chat-proxy.grok.com/v1/billing"));
    assert.equal(xaiReq?.headers["x-xai-token-auth"], "xai-grok-cli");

    const kimiQuota = await manager.getRateLimits("kimi-code", true);
    assert.ok(kimiQuota);
    assert.equal(kimiQuota.windows.some((w) => w.label === "Weekly" && w.usedPercent === 25), true);
    assert.equal(kimiQuota.windows.some((w) => w.label === "5h Limit" && w.usedPercent === 20), true);
    const kimiReq = seen.find((s) => s.url.includes("/coding/v1/usages"));
    assert.ok(kimiReq?.headers["x-msh-platform"]);
    assert.ok(kimiReq?.headers["x-msh-device-id"]);

    const zaiQuota = await manager.getRateLimits("zai", true);
    assert.ok(zaiQuota);
    assert.equal(zaiQuota.planType, "max");
    assert.equal(zaiQuota.windows.some((w) => w.label === "5h Tokens" && w.usedPercent === 30), true);
    assert.equal(zaiQuota.windows.some((w) => w.label === "Monthly Credits" && w.usedPercent === 24), true);
    const zaiReq = seen.find((s) => s.url.includes("/api/monitor/usage/quota/limit"));
    assert.equal(zaiReq?.headers["authorization"], "raw_key_id.raw_secret");

    const antQuota = await manager.getRateLimits("anthropic", true);
    assert.ok(antQuota);
    assert.equal(antQuota.windows.some((w) => w.label === "Weekly (Sonnet)" && w.usedPercent === 19), true);
    assert.equal(antQuota.windows.some((w) => w.label === "Extra Usage" && w.detail === "$4.50 / $20.00"), true);

    const gemQuota = await manager.getRateLimits("google-gemini-cli", true);
    assert.ok(gemQuota);
    assert.equal(geminiQuotaCalls, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Google Gemini default flow opens Google AI Studio without omp/client env vars, validates x-goog-api-key, and discovers models", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "const-oauth-google-aistudio-"));
  const storePath = path.join(tmpDir, "oauth.enc");
  const prevId = process.env.CONST_GOOGLE_GEMINI_CLI_CLIENT_ID;
  const prevSecret = process.env.CONST_GOOGLE_GEMINI_CLI_CLIENT_SECRET;
  delete process.env.CONST_GOOGLE_GEMINI_CLI_CLIENT_ID;
  delete process.env.CONST_GOOGLE_GEMINI_CLI_CLIENT_SECRET;

  let openedUrl = "";
  let seenApiKeyHeader = "";

  try {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const h = new Headers(init?.headers as HeadersInit | undefined);

      if (url.startsWith("https://generativelanguage.googleapis.com/v1beta/models")) {
        seenApiKeyHeader = h.get("x-goog-api-key") || "";
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "models/gemini-2.5-pro",
                displayName: "Gemini 2.5 Pro",
                supportedGenerationMethods: ["generateContent"],
                inputTokenLimit: 1_048_576,
                outputTokenLimit: 65_536,
                thinking: true,
              },
              {
                name: "models/gemini-2.5-flash",
                displayName: "Gemini 2.5 Flash",
                supportedGenerationMethods: ["generateContent"],
                inputTokenLimit: 1_048_576,
                outputTokenLimit: 65_536,
              },
              {
                name: "models/text-embedding-004",
                displayName: "Text Embedding 004",
                supportedGenerationMethods: ["embedContent"],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    let manager!: OAuthSubscriptionManager;
    manager = new OAuthSubscriptionManager({
      storePath,
      fetchImpl: mockFetch,
      openExternalUrl: async (url) => {
        openedUrl = url;
        setTimeout(() => {
          manager.submitManualCode("google-gemini-cli", "AIzaSyTestGoogleKey1234567890");
        }, 10);
      },
    });

    const status = await manager.startLogin("google-gemini-cli");
    assert.equal(status.connected, true);
    assert.equal(status.planType, "AI Studio");
    assert.equal(openedUrl, "https://aistudio.google.com/apikey");
    assert.equal(seenApiKeyHeader, "AIzaSyTestGoogleKey1234567890");

    const models = manager.getCachedModels("google-gemini-cli");
    assert.equal(models.some((m) => m.id === "gemini-2.5-pro"), true);
    assert.equal(models.some((m) => m.id === "gemini-2.5-flash"), true);
    assert.equal(models.some((m) => m.id === "text-embedding-004"), false);

    const cred = await manager.getValidCredential("google-gemini-cli");
    assert.equal(cred?.authMode, "ai-studio-key");
    assert.equal(cred?.accessToken, "AIzaSyTestGoogleKey1234567890");
  } finally {
    if (prevId !== undefined) process.env.CONST_GOOGLE_GEMINI_CLI_CLIENT_ID = prevId;
    if (prevSecret !== undefined) process.env.CONST_GOOGLE_GEMINI_CLI_CLIENT_SECRET = prevSecret;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Z.AI direct id.secret key paste & OpenRouter sk-or key paste bypass code exchange cleanly", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "const-oauth-direct-keys-"));
  const storePath = path.join(tmpDir, "oauth.enc");
  const calledUrls: string[] = [];

  try {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calledUrls.push(url);
      if (url === "https://openrouter.ai/api/v1/auth/key") {
        return new Response(JSON.stringify({ data: { label: "or-key" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/models")) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    let zaiManager!: OAuthSubscriptionManager;
    zaiManager = new OAuthSubscriptionManager({
      storePath,
      fetchImpl: mockFetch,
      openExternalUrl: async () => {
        setTimeout(() => {
          zaiManager.submitManualCode("zai", "0123456789abcdef01234567.SecretPartXYZ");
        }, 10);
      },
    });
    const zaiStatus = await zaiManager.startLogin("zai");
    assert.equal(zaiStatus.connected, true);
    assert.equal(calledUrls.some((u) => u.includes("oauth/token")), false);
    assert.equal((await zaiManager.getValidCredential("zai"))?.accessToken, "0123456789abcdef01234567.SecretPartXYZ");

    let orManager!: OAuthSubscriptionManager;
    let orOpenedUrl = "";
    orManager = new OAuthSubscriptionManager({
      storePath,
      fetchImpl: mockFetch,
      openExternalUrl: async (url) => {
        orOpenedUrl = url;
        setTimeout(() => {
          orManager.submitManualCode("openrouter", "sk-or-v1-testkey123");
        }, 10);
      },
    });
    const orStatus = await orManager.startLogin("openrouter");
    assert.equal(orStatus.connected, true);
    assert.ok(orOpenedUrl.includes("callback_url=http%3A%2F%2F127.0.0.1%3A"));
    assert.equal(calledUrls.includes("https://openrouter.ai/api/v1/auth/key"), true);
    assert.equal((await orManager.getValidCredential("openrouter"))?.accessToken, "sk-or-v1-testkey123");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
