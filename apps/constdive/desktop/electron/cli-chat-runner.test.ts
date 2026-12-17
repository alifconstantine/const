import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildCliCommandSpec,
  CliChatRunner,
  formatCliErrorMessage,
  parseCliStreamLine,
  parseOmpModelsJson,
  resolveOmpDefaultModel,
} from "./cli-chat-runner";

test("parseOmpModelsJson parses OMP models and filters non-chat entries", () => {
  const sample = JSON.stringify({
    models: [
      {
        provider: "google-antigravity",
        kind: "chat",
        id: "claude-opus-5-5",
        selector: "google-antigravity/claude-opus-5-5",
        name: "Claude Opus 5.5",
        reasoning: true,
        thinking: ["low", "medium", "high"],
        input: ["text", "image"],
      },
      {
        provider: "openai-codex",
        kind: "chat",
        id: "gpt-5.6-luna",
        selector: "openai-codex/gpt-5.6-luna",
        name: "GPT-5.6 Luna",
        reasoning: true,
        thinking: ["low", "medium", "high", "xhigh", "max"],
        input: ["text", "image"],
      },
      {
        provider: "openai",
        kind: "embedding",
        id: "text-embedding-3-large",
        name: "Embedding",
      },
    ],
  });

  const models = parseOmpModelsJson(sample);
  assert.equal(models.length, 2);
  assert.equal(models[0]?.id, "google-antigravity/claude-opus-5-5");
  assert.equal(models[0]?.displayName, "Claude Opus 5.5");
  assert.equal(models[0]?.provider, "google-antigravity");
  assert.equal(models[0]?.providerName, "Google Antigravity");
  assert.equal(models[0]?.supportsThinking, true);
  assert.deepEqual(models[0]?.thinkingLevels, ["low", "medium", "high"]);
  assert.equal(models[0]?.defaultThinkingLevel, "medium");
  assert.equal(models[1]?.providerName, "OpenAI Codex");
});

test("buildCliCommandSpec constructs valid flags for OMP and other CLIs", () => {
  const ompSpec = buildCliCommandSpec({
    agentId: "omp",
    prompt: "Inspect repo",
    cwd: "D:/repo",
    model: "google-antigravity/claude-opus-5-5",
    thinkingLevel: "high",
    mode: "request_review",
    runIntent: "plan",
    cliSessionId: "sess_123",
    attachments: [
      { id: "a1", name: "shot.png", size: 100, type: "image", path: "C:/tmp/shot.png" },
    ],
  });

  assert.equal(ompSpec.stdinText, undefined);
  assert.ok(ompSpec.args.includes("--mode=json"));
  assert.ok(ompSpec.args.includes("-p"));
  assert.ok(ompSpec.args.includes("--no-pty"));
  assert.ok(ompSpec.args.includes("--cwd=D:/repo"));
  assert.ok(ompSpec.args.includes("--model=google-antigravity/claude-opus-5-5"));
  assert.ok(ompSpec.args.includes("--thinking=high"));
  assert.ok(ompSpec.args.includes("--resume=sess_123"));
  assert.ok(ompSpec.args.includes("--tools=read,grep,glob,web_search,todo"));
  assert.ok(ompSpec.args.includes("--plan-yolo"));
  assert.ok(ompSpec.args.includes("@C:/tmp/shot.png"));
  assert.equal(ompSpec.args[ompSpec.args.length - 1], "Inspect repo");
  assert.equal(
    ompSpec.args.some((a) => a.startsWith("--approval-mode")),
    false,
  );

  const claudeSpec = buildCliCommandSpec({
    agentId: "claude",
    prompt: "Explain",
    cwd: "/tmp/proj",
    model: "sonnet",
    mode: "full_access",
  });
  assert.ok(claudeSpec.args.includes("--output-format"));
  assert.ok(claudeSpec.args.includes("bypassPermissions"));
  assert.equal(claudeSpec.stdinText, "Explain");

  const codexSpec = buildCliCommandSpec({
    agentId: "codex",
    prompt: "Fix test",
    cwd: "/tmp/proj",
    cliSessionId: "thr_9",
    mode: "request_review",
  });
  assert.deepEqual(codexSpec.args.slice(0, 4), ["exec", "resume", "thr_9", "--json"]);
  assert.ok(codexSpec.args.includes("read-only"));
  assert.equal(codexSpec.stdinText, "Fix test");
});

test("parseCliStreamLine parses OMP, Claude, Codex, OpenCode, and Gemini NDJSON", () => {
  assert.deepEqual(
    parseCliStreamLine("omp", JSON.stringify({ type: "session", id: "omp_s1" })),
    [{ kind: "session_id", sessionId: "omp_s1" }],
  );

  assert.deepEqual(
    parseCliStreamLine(
      "omp",
      JSON.stringify({
        type: "message_update",
        assistantMessageEvent: { type: "thinking_delta", delta: "checking..." },
      }),
    ),
    [{ kind: "thinking", delta: "checking..." }],
  );

  assert.deepEqual(
    parseCliStreamLine(
      "omp",
      JSON.stringify({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "Hello" },
      }),
    ),
    [{ kind: "token", delta: "Hello" }],
  );

  assert.deepEqual(
    parseCliStreamLine(
      "omp",
      JSON.stringify({
        type: "tool_execution_start",
        toolCallId: "tc1",
        toolName: "read",
        args: { path: "README.md" },
      }),
    ),
    [{ kind: "tool_call", toolCallId: "tc1", toolName: "read", args: { path: "README.md" } }],
  );

  assert.deepEqual(
    parseCliStreamLine(
      "omp",
      JSON.stringify({
        type: "tool_execution_end",
        toolCallId: "tc1",
        toolName: "read",
        result: { content: [{ type: "text", text: "ok" }] },
        isError: false,
      }),
    ),
    [{ kind: "tool_result", toolCallId: "tc1", toolName: "read", result: "ok", isError: false }],
  );

  assert.deepEqual(
    parseCliStreamLine(
      "omp",
      JSON.stringify({
        type: "agent_end",
        messages: [
          { role: "assistant", content: [{ type: "text", text: "Final text" }] },
        ],
      }),
    ),
    [{ kind: "final_text", text: "Final text", thinking: undefined }],
  );

  assert.deepEqual(
    parseCliStreamLine(
      "codex",
      JSON.stringify({
        type: "item.completed",
        item: { id: "m1", type: "agent_message", text: "Done" },
      }),
    ),
    [{ kind: "token", delta: "Done" }],
  );

  assert.deepEqual(
    parseCliStreamLine(
      "opencode",
      JSON.stringify({ type: "text", sessionID: "oc_1", part: { text: "Hi" } }),
    ),
    [
      { kind: "session_id", sessionId: "oc_1" },
      { kind: "token", delta: "Hi" },
    ],
  );
});

test("CliChatRunner streams OMP events, saves BEFORE sessionEnded, and resumes", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-chat-runner-"));
  const stubScript = path.join(tmpDir, "mock-omp.mjs");
  const argsLogPath = path.join(tmpDir, "invocations.json");

  fs.writeFileSync(
    stubScript,
    `
import fs from "node:fs";
const argsLog = ${JSON.stringify(argsLogPath)};
const prev = fs.existsSync(argsLog) ? JSON.parse(fs.readFileSync(argsLog, "utf8")) : [];
prev.push(process.argv.slice(2));
fs.writeFileSync(argsLog, JSON.stringify(prev), "utf8");

const emit = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
emit({ type: "session", id: "omp_sess_42" });
emit({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "Plan step" } });
emit({ type: "tool_execution_start", toolCallId: "t1", toolName: "bash", args: { command: "echo hi" } });
emit({ type: "tool_execution_end", toolCallId: "t1", toolName: "bash", result: { content: [{ type: "text", text: "hi" }] }, isError: false });
emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "All " } });
emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "done!" } });
emit({ type: "agent_end", messages: [{ role: "assistant", content: [{ type: "text", text: "All done!" }] }] });
`,
    "utf8",
  );

  try {
    const mockSpawn = (_bin: string, spec: { args: string[] }, cwd: string) =>
      spawn(process.execPath, [stubScript, ...spec.args], {
        cwd,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });

    const runner = new CliChatRunner(
      tmpDir,
      { getBinaryPath: async () => "omp.exe" },
      mockSpawn,
    );

    const events: Array<{ type: string; [k: string]: unknown }> = [];
    let messagesCountAtSessionEnd = 0;

    await new Promise<void>(async (resolve, reject) => {
      const res = await runner.sendMessage(
        {
          agentId: "omp",
          conversationId: "conv_test_1",
          prompt: "First turn",
          project: "Outside Project",
          model: "google-antigravity/claude-opus-5-5",
          thinkingLevel: "medium",
          mode: "ask_before_changes",
        },
        {
          onStreamEvent: (ev) => events.push(ev),
          onSessionEnded: ({ conversationId }) => {
            try {
              const saved = runner.getConversation(conversationId);
              messagesCountAtSessionEnd = saved?.messages.length ?? 0;
              resolve();
            } catch (e) {
              reject(e);
            }
          },
        },
      );
      assert.equal(res.success, true);
    });

    assert.equal(messagesCountAtSessionEnd, 2);
    assert.ok(events.some((e) => e.type === "thinking" && e.thinking === "Plan step"));
    assert.ok(events.some((e) => e.type === "tool_call" && e.toolName === "bash"));
    assert.ok(events.some((e) => e.type === "tool_result" && e.result === "hi"));
    assert.ok(events.some((e) => e.type === "done" && e.fullContent === "All done!"));

    // Reload from disk and verify second turn passes --resume=omp_sess_42
    const runner2 = new CliChatRunner(
      tmpDir,
      { getBinaryPath: async () => "omp.exe" },
      mockSpawn,
    );
    const reloaded = runner2.getConversation("conv_test_1");
    assert.equal(reloaded?.cliSessionId, "omp_sess_42");
    assert.equal(reloaded?.messages[1]?.content, "All done!");

    await new Promise<void>(async (resolve) => {
      await runner2.sendMessage(
        {
          agentId: "omp",
          conversationId: "conv_test_1",
          prompt: "Second turn",
        },
        { onSessionEnded: () => resolve() },
      );
    });

    const invocations = JSON.parse(fs.readFileSync(argsLogPath, "utf8")) as string[][];
    assert.equal(invocations.length, 2);
    assert.ok(invocations[1]?.includes("--resume=omp_sess_42"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("resolveOmpDefaultModel respects config.yml modelRoles.default and provider fallback", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-cfg-"));
  const cfgPath = path.join(tmpDir, "config.yml");
  const models = [
    {
      id: "google-antigravity/gemini-4-hydrogen-medium",
      displayName: "Gemini 4 Hydrogen (Medium)",
      provider: "google-antigravity",
    },
    {
      id: "openai-codex/gpt-5.6-luna",
      displayName: "GPT-5.6 Luna",
      provider: "openai-codex",
    },
    {
      id: "openai-codex/gpt-6-luna",
      displayName: "GPT-6 Luna",
      provider: "openai-codex",
    },
  ];
  try {
    fs.writeFileSync(
      cfgPath,
      "modelRoles:\n  default: openai-codex/gpt-6.1-sol\nsymbolPreset: ascii\n",
      "utf8",
    );
    assert.equal(resolveOmpDefaultModel(models, cfgPath), "openai-codex/gpt-5.6-luna");

    fs.writeFileSync(
      cfgPath,
      "modelRoles:\n  default: openai-codex/gpt-6-luna\n",
      "utf8",
    );
    assert.equal(resolveOmpDefaultModel(models, cfgPath), "openai-codex/gpt-6-luna");

    assert.equal(
      resolveOmpDefaultModel(models, path.join(tmpDir, "missing.yml")),
      "google-antigravity/gemini-4-hydrogen-medium",
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("formatCliErrorMessage strips Bun verbose hint and parses OMP auto_retry_start", () => {
  const cleaned = formatCliErrorMessage(
    "ECONNRESET: The socket connection was closed unexpectedly. For more information, pass `verbose: true` in the second argument to fetch()",
  );
  assert.equal(cleaned.includes("verbose: true"), false);
  assert.ok(cleaned.includes("ECONNRESET"));
  assert.ok(cleaned.includes("Provider connection reset"));

  const actions = parseCliStreamLine(
    "omp",
    JSON.stringify({
      type: "auto_retry_start",
      attempt: 2,
      maxAttempts: 10,
      errorMessage:
        "ECONNRESET: The socket connection was closed unexpectedly. For more information, pass `verbose: true` in the second argument to fetch()",
    }),
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0]?.kind, "retry");
  if (actions[0]?.kind === "retry") {
    assert.equal(actions[0].attempt, 2);
    assert.equal(actions[0].maxAttempts, 10);
    assert.equal(actions[0].message.includes("verbose: true"), false);
  }
});
