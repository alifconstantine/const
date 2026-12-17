import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { CliAgentsManager } from "./cli-agents";

function makeJwt(payload: Record<string, unknown>): string {
  const h = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${h}.${p}.sig`;
}

test("CliAgentsManager detects OMP via SQLite/CLI, prevents false positives, and extracts account/usage details", async () => {
  const home = path.join(path.sep, "Users", "tester");
  const files: Record<string, string> = {
    [path.join(home, ".claude", ".credentials.json")]: JSON.stringify({
      claudeAiOauth: { accessToken: "tok", subscriptionType: "max" },
    }),
    [path.join(home, ".claude.json")]: JSON.stringify({
      oauthAccount: { emailAddress: "claude@example.com", organizationName: "Const" },
    }),
    // Empty auth.json for opencode must NOT count as logged in
    [path.join(home, ".local", "share", "opencode", "auth.json")]: "{}",
    // Gemini settings.json without oauth_creds must NOT count as logged in
    [path.join(home, ".gemini", "settings.json")]: JSON.stringify({ theme: "dark" }),
  };

  const manager = new CliAgentsManager({
    homeDir: home,
    env: {},
    probe: async (cmd, args) => {
      if ((cmd === "where" || cmd === "which") && ["claude", "codex", "omp", "opencode", "gemini"].includes(args[0] || "")) {
        return { ok: true, stdout: `/usr/local/bin/${args[0]}` };
      }
      if (args[0] === "--version") {
        return { ok: true, stdout: `${path.basename(cmd)} 1.2.3` };
      }
      if (cmd.endsWith("omp") && args[0] === "usage" && args[1] === "accounts") {
        return {
          ok: true,
          stdout: JSON.stringify({
            accounts: [
              {
                provider: "openai-codex",
                identityKey: "email:dev@example.com|org:org-1",
                orgName: "plus",
              },
              {
                provider: "google-antigravity",
                identityKey: "email:dev@example.com",
              },
            ],
          }),
        };
      }
      if (cmd.endsWith("omp") && args[0] === "usage" && args[1] === "--json") {
        return {
          ok: true,
          stdout: JSON.stringify({
            reports: [
              {
                provider: "google-antigravity",
                metadata: { email: "dev@example.com" },
                resetCredits: { availableCount: 1 },
                limits: [
                  {
                    id: "google-antigravity:google:default:gemini-5h",
                    label: "Gemini",
                    scope: { provider: "google-antigravity", windowId: "5h" },
                    window: { id: "5h", label: "5 Hour", resetsAt: 1800000000000 },
                    amount: { unit: "percent", remainingFraction: 0.75, usedFraction: 0.25 },
                    status: "ok",
                  },
                  // Duplicate sharedGroup across anthropic & openai should deduplicate to 1 window
                  {
                    id: "google-antigravity:anthropic:default:3p-weekly",
                    label: "Claude & GPT (shared)",
                    scope: {
                      provider: "google-antigravity",
                      windowId: "weekly",
                      shared: true,
                      sharedGroup: "3p-weekly:weekly",
                    },
                    window: { id: "weekly", label: "Weekly", resetsAt: 1800100000000 },
                    amount: { unit: "percent", remainingFraction: 0.5, usedFraction: 0.5 },
                    status: "ok",
                  },
                  {
                    id: "google-antigravity:openai:default:3p-weekly",
                    label: "Claude & GPT (shared)",
                    scope: {
                      provider: "google-antigravity",
                      windowId: "weekly",
                      shared: true,
                      sharedGroup: "3p-weekly:weekly",
                    },
                    window: { id: "weekly", label: "Weekly", resetsAt: 1800100000000 },
                    amount: { unit: "percent", remainingFraction: 0.5, usedFraction: 0.5 },
                    status: "ok",
                  },
                ],
              },
            ],
            accountsWithoutUsage: [
              {
                provider: "openai-codex",
                identityKey: "email:dev@example.com|org:org-1",
                orgName: "plus",
              },
            ],
          }),
        };
      }
      return { ok: false, stdout: "" };
    },
    existsSync: (target) => target in files,
    readFileSync: (target) => {
      if (!(target in files)) throw new Error("ENOENT");
      return files[target]!;
    },
  });

  const list = await manager.detectAll(true);
  const byId = Object.fromEntries(list.map((a) => [a.id, a]));

  assert.equal(byId["const-harness"]?.status, "connected");
  assert.equal(byId.claude?.status, "ready");
  assert.equal(byId.omp?.status, "ready");
  assert.equal(byId.omp?.accountCount, 2);
  assert.deepEqual(byId.omp?.providers, ["openai-codex", "google-antigravity"]);

  // Empty opencode auth.json & codex missing & gemini settings-only must all be needs_login
  assert.equal(byId.opencode?.status, "needs_login");
  assert.equal(byId.codex?.status, "needs_login");
  assert.equal(byId.gemini?.status, "needs_login");

  // Details inspection deduplicates sharedGroup and extracts resetCredits
  const ompDetails = await manager.inspectAgentDetails("omp", { forceRefresh: true });
  assert.equal(ompDetails.accounts.length, 2);
  assert.equal(ompDetails.accounts[0]?.savedResets, 1);
  assert.equal(ompDetails.accounts[0]?.windows.length, 2);
  assert.equal(ompDetails.accounts[0]?.windows[0]?.remainingPercent, 75);

  const standalone = await manager.getStandaloneUsageProviders(true);
  assert.equal(standalone.length, 2);
  const ag = standalone.find((p) => p.id === "google-antigravity");
  assert.equal(ag?.connected, true);
  assert.equal(ag?.windows.length, 2);
});

test("CliAgentsManager parses Codex JWT metadata and populated OpenCode auth safely", async () => {
  const home = path.join(path.sep, "Users", "tester2");
  const idToken = makeJwt({
    email: "codex@example.com",
    "https://api.openai.com/auth": { chatgpt_plan_type: "plus" },
  });
  const files: Record<string, string> = {
    [path.join(home, ".codex", "auth.json")]: JSON.stringify({
      tokens: { access_token: "sec", id_token: idToken },
    }),
    [path.join(home, ".local", "share", "opencode", "auth.json")]: JSON.stringify({
      anthropic: { type: "oauth", access: "secret" },
    }),
  };

  const manager = new CliAgentsManager({
    homeDir: home,
    env: {},
    probe: async (cmd, args) => {
      if ((cmd === "where" || cmd === "which") && (args[0] === "codex" || args[0] === "opencode")) {
        return { ok: true, stdout: `/usr/bin/${args[0]}` };
      }
      return { ok: false, stdout: "" };
    },
    existsSync: (t) => t in files,
    readFileSync: (t) => files[t]!,
  });

  const list = await manager.detectAll(false);
  const byId = Object.fromEntries(list.map((a) => [a.id, a]));
  assert.equal(byId.codex?.status, "ready");
  assert.equal(byId.opencode?.status, "ready");

  const codexDet = await manager.inspectAgentDetails("codex");
  assert.equal(codexDet.accounts[0]?.accountLabel, "codex@example.com");
  assert.equal(codexDet.accounts[0]?.planType, "plus");

  const ocDet = await manager.inspectAgentDetails("opencode");
  assert.equal(ocDet.accounts[0]?.provider, "anthropic");
  assert.equal(ocDet.accounts[0]?.authType, "oauth");
});
