import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPlannerUserPrompt,
  callVisionPlanner,
  isGuideAllowedCommand,
  mapImageToPhysical,
  mapPhysicalToOverlayDip,
  mapRectPhysicalToOverlayDip,
  parseDiveCommands,
  parseSingleDiveCommandLine,
} from "./brain";
import { createDefaultSkydiveConfig } from "./types";

describe("Skydive Brain parser, coordinate mappers, and providers", () => {
  it("parses Guide and Action line commands including smart quotes, markdown, and prose fallback", () => {
    const cmds = parseDiveCommands(`
      - circle 420 180 32 “Click Save”
      2. arrow 100 100 420 180 "Point here"
      step 1 300 220 "Open Settings"
      press #4
      type #2 "hello world"
      done "Completed"
    `);

    assert.equal(cmds.length, 6);
    assert.deepEqual(cmds[0], {
      verb: "circle",
      x: 420,
      y: 180,
      radius: 32,
      label: "Click Save",
    });
    assert.deepEqual(cmds[1], {
      verb: "arrow",
      x1: 100,
      y1: 100,
      x2: 420,
      y2: 180,
      label: "Point here",
    });
    assert.equal(isGuideAllowedCommand(cmds[0]!), true);
    assert.equal(isGuideAllowedCommand(cmds[1]!), true);
    assert.equal(isGuideAllowedCommand(cmds[2]!), true);
    assert.equal(isGuideAllowedCommand(cmds[3]!), false);
    assert.equal(isGuideAllowedCommand(cmds[4]!), false);

    // Prose fallback wraps plain model answer into `answer`
    const prose = parseDiveCommands("Tombol Save ada di kanan atas jendela editor.");
    assert.deepEqual(prose, [
      { verb: "answer", text: "Tombol Save ada di kanan atas jendela editor." },
    ]);
  });

  it("maps downscaled screenshot coordinates and high-DPI display rects accurately", () => {
    // 1440x810 capture of a 2560x1440 physical display at origin (0,0) with 150% DPI scaling
    const phys = mapImageToPhysical(720, 405, 1440, 810, [0, 0, 2560, 1440]);
    assert.deepEqual(phys, { x: 1280, y: 720 });

    const dip = mapPhysicalToOverlayDip(1500, 900, [0, 0], 1.5);
    assert.deepEqual(dip, { x: 1000, y: 600 });

    const rectDip = mapRectPhysicalToOverlayDip([1500, 300, 300, 150], [0, 0], 1.5);
    assert.deepEqual(rectDip, [1000, 200, 200, 100]);
  });

  it("formats requests cleanly for OpenAI-compatible, Gemini, and Anthropic vision providers", async () => {
    const cfg = createDefaultSkydiveConfig();
    cfg.plannerProvider = "openrouter";
    cfg.plannerModel = "openai/gpt-6.1-terra";

    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    const mockOpenRouter = (async (url: string, init?: RequestInit) => {
      capturedUrl = url;
      capturedHeaders = (init?.headers as Record<string, string>) || {};
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'answer "Siap!"' } }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const out = await callVisionPlanner({
      config: cfg,
      apiKey: "sk-test-or",
      systemPrompt: "sys",
      userPrompt: "usr",
      jpegBase64: "AAAA",
      fetchImpl: mockOpenRouter,
    });
    assert.equal(out, 'answer "Siap!"');
    assert.equal(capturedUrl, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(capturedHeaders.Authorization, "Bearer sk-test-or");

    cfg.plannerProvider = "gemini";
    cfg.plannerModel = "gemini-3.8-flash";
    const mockGemini = (async (url: string) => {
      capturedUrl = url;
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "circle 10 20 25" }] } }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const gemOut = await callVisionPlanner({
      config: cfg,
      apiKey: "AIza-test",
      systemPrompt: "sys",
      userPrompt: "usr",
      jpegBase64: "BBBB",
      fetchImpl: mockGemini,
    });
    assert.equal(gemOut, "circle 10 20 25");
    assert.ok(capturedUrl.includes("gemini-3.8-flash:generateContent?key=AIza-test"));
  });

  it("parses system tool verbs and enforces guide whitelist cleanly", () => {
    const cmds = parseDiveCommands(`
      open "Google Chrome"
      focus_app "Notepad"
      switch_mode "drive"
      ask_user "Which account should I send from?"
      stop_listening "mic paused"
      stop_session "All finished!"
    `);
    assert.deepEqual(cmds, [
      { verb: "open", target: "Google Chrome" },
      { verb: "focus_app", target: "Notepad" },
      { verb: "switch_mode", mode: "drive" },
      { verb: "ask_user", text: "Which account should I send from?" },
      { verb: "stop_listening", text: "mic paused" },
      { verb: "stop_session", text: "All finished!" },
    ]);
    assert.equal(isGuideAllowedCommand(cmds[0]!), false);
    assert.equal(isGuideAllowedCommand(cmds[1]!), true);
    assert.equal(isGuideAllowedCommand(cmds[2]!), true);
    assert.equal(isGuideAllowedCommand(cmds[3]!), true);
    assert.equal(isGuideAllowedCommand(cmds[4]!), true);
    assert.equal(isGuideAllowedCommand(cmds[5]!), true);
  });

  it("streams SSE lines via onLine, sends reasoning hints, retries HTTP 400 fallback, and diagnoses empty content", async () => {
    const cfg = createDefaultSkydiveConfig();
    cfg.plannerProvider = "openrouter";
    cfg.plannerModel = "deepseek/deepseek-v4.1-flash-1214";

    const encoder = new TextEncoder();
    const sseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"circle 100 200 20 "}}]}\n\n',
          ),
        );
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"\\"Target\\"\\nanswer \\"Siap\\""}}]}\n\n',
          ),
        );
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    });

    let callCount = 0;
    const bodies: any[] = [];
    const mockFetch = (async (_url: string, init?: RequestInit) => {
      callCount += 1;
      bodies.push(JSON.parse(String(init?.body || "{}")));
      if (callCount === 1) {
        return new Response("Unknown field: reasoning", { status: 400 });
      }
      return new Response(sseBody, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }) as unknown as typeof fetch;

    const streamedLines: string[] = [];
    const full = await callVisionPlanner({
      config: cfg,
      apiKey: "sk-or-test",
      systemPrompt: "sys",
      userPrompt: "usr",
      jpegBase64: "AAAA",
      fetchImpl: mockFetch,
      onLine: (line) => streamedLines.push(line),
    });

    assert.equal(callCount, 2);
    assert.deepEqual(bodies[0].reasoning, { effort: "low", exclude: true });
    assert.equal(bodies[0].stream, true);
    assert.equal(bodies[1].reasoning, undefined);
    assert.deepEqual(streamedLines, ['circle 100 200 20 "Target"', 'answer "Siap"']);
    assert.ok(full.includes('answer "Siap"'));

    // Empty reasoning-only content raises clear diagnostic error
    const emptyFetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "length", message: { content: "", reasoning: "..." } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    await assert.rejects(
      () =>
        callVisionPlanner({
          config: cfg,
          apiKey: "sk-or-test",
          systemPrompt: "sys",
          userPrompt: "usr",
          jpegBase64: "AAAA",
          fetchImpl: emptyFetch,
        }),
      /empty response/i,
    );
  });

  it("parses mouse drawing verbs, blocks them in Guide mode, skips prose on single-line stream, and builds conversation memory", () => {
    assert.equal(parseSingleDiveCommandLine("Sure, I will open Spotify now."), null);
    assert.equal(parseSingleDiveCommandLine("```"), null);

    const drawCmds = parseDiveCommands(`
      draw_path "M 100 200 L 200 200 L 150 120 Z"
      draw_poly 10 20 30 40 50 20
      draw_circle 400 300 60
      draw_rect 120 140 80 50
    `);
    assert.deepEqual(drawCmds, [
      { verb: "draw_path", d: "M 100 200 L 200 200 L 150 120 Z" },
      { verb: "draw_poly", points: [[10, 20], [30, 40], [50, 20]] },
      { verb: "draw_circle", x: 400, y: 300, radius: 60 },
      { verb: "draw_rect", x: 120, y: 140, width: 80, height: 50 },
    ]);
    for (const c of drawCmds) {
      assert.equal(isGuideAllowedCommand(c), false);
    }

    const prompt = buildPlannerUserPrompt(
      "Spotify website",
      null,
      [],
      ["Opened Brave"],
      [0, 0, 1920, 1080],
      1280,
      720,
      [
        { role: "user", text: "Open" },
        { role: "assistant", text: "Open what?" },
      ],
    );
    assert.ok(prompt.includes("Recent conversation context:"));
    assert.ok(prompt.includes("User: Open"));
    assert.ok(prompt.includes("Assistant: Open what?"));
  });
});
