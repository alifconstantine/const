import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CliAgentsManager } from "./cli-agents";
import type {
  CliAgentId,
  NotchChatAttachment,
  NotchChatConversationSummary,
  NotchChatModelOption,
  NotchChatPermissionMode,
  NotchChatSendPayload,
} from "./constdive/types";

export type StandaloneCliAgentId = Exclude<CliAgentId, "const-harness">;

export interface CliTraceStepRecord {
  id: string;
  type: "thought" | "tool" | "commentary";
  isStreaming?: boolean;
  content?: string;
  startTime?: number;
  durationMs?: number;
  toolCallId?: string;
  name?: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
}

export interface CliConversationMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  traceSteps?: CliTraceStepRecord[];
  attachments?: NotchChatAttachment[];
  durationMs?: number;
  timestamp: number;
}

export interface CliConversationRecord {
  id: string;
  agentId: StandaloneCliAgentId;
  title: string;
  project: string;
  model?: string;
  mode?: NotchChatPermissionMode;
  cliSessionId?: string;
  updatedAt: number;
  messages: CliConversationMessage[];
}

export interface CliCommandSpec {
  args: string[];
  stdinText?: string;
}

export type ParsedCliAction =
  | { kind: "session_id"; sessionId: string }
  | { kind: "thinking"; delta: string }
  | { kind: "token"; delta: string }
  | { kind: "tool_call"; toolCallId: string; toolName: string; args?: unknown }
  | {
      kind: "tool_result";
      toolCallId: string;
      toolName?: string;
      result: string;
      isError?: boolean;
    }
  | { kind: "final_text"; text: string; thinking?: string }
  | { kind: "retry"; attempt: number; maxAttempts?: number; message: string }
  | { kind: "error"; message: string };

export interface CliChatCallbacks {
  onSessionStarted?: (data: {
    conversationId: string;
    runId: string;
    objective: string;
    startedAt: number;
    name: string;
    providerBrand: string;
  }) => void;
  onStreamEvent?: (event: {
    conversationId: string;
    runId: string;
    type: string;
    [key: string]: unknown;
  }) => void;
  onSessionEnded?: (data: { conversationId: string; runId: string }) => void;
  onConversationsChanged?: (data: { conversationId?: string }) => void;
}

interface ActiveCliRun {
  conversationId: string;
  runId: string;
  agentId: StandaloneCliAgentId;
  child: ChildProcess;
  startedAt: number;
  liveThinking: string;
  currentTurnText: string;
  fallbackText: string;
  fallbackThinking: string;
  lastError: string;
  traceSteps: CliTraceStepRecord[];
  activeTool?: string;
  cliSessionId?: string;
  aborted: boolean;
}

export const CLI_AGENT_DISPLAY_META: Record<
  StandaloneCliAgentId,
  { name: string; shortName: string; providerBrand: string }
> = {
  omp: { name: "OMP (Oh-My-Pi)", shortName: "OMP", providerBrand: "omp" },
  claude: { name: "Claude Code", shortName: "Claude", providerBrand: "claude" },
  codex: { name: "OpenAI Codex", shortName: "Codex", providerBrand: "openai" },
  opencode: { name: "OpenCode", shortName: "OpenCode", providerBrand: "opencode" },
  gemini: { name: "Gemini CLI", shortName: "Gemini", providerBrand: "gemini" },
};

const VALID_OMP_THINKING_LEVELS = new Set([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "auto",
]);

const DEFAULT_THINKING_LEVELS = ["low", "medium", "high"];
const MAX_STORED_CONVERSATIONS = 80;
const MODELS_CACHE_TTL_MS = 60_000;

export const DEFAULT_CLI_MODELS: Record<StandaloneCliAgentId, NotchChatModelOption[]> = {
  omp: [
    {
      id: "default",
      displayName: "OMP Default",
      provider: "omp",
      providerName: "OMP",
      supportsThinking: true,
      thinkingLevels: [...DEFAULT_THINKING_LEVELS],
      defaultThinkingLevel: "medium",
      inputTypes: ["text", "image"],
    },
  ],
  claude: [
    {
      id: "default",
      displayName: "Claude Default",
      provider: "claude",
      providerName: "Claude Code",
      supportsThinking: true,
      thinkingLevels: [...DEFAULT_THINKING_LEVELS, "max"],
      defaultThinkingLevel: "medium",
      inputTypes: ["text", "image"],
    },
    {
      id: "sonnet",
      displayName: "Claude Sonnet",
      provider: "claude",
      providerName: "Anthropic",
      supportsThinking: true,
      thinkingLevels: [...DEFAULT_THINKING_LEVELS, "max"],
      defaultThinkingLevel: "medium",
      inputTypes: ["text", "image"],
    },
    {
      id: "opus",
      displayName: "Claude Opus",
      provider: "claude",
      providerName: "Anthropic",
      supportsThinking: true,
      thinkingLevels: [...DEFAULT_THINKING_LEVELS, "max"],
      defaultThinkingLevel: "high",
      inputTypes: ["text", "image"],
    },
    {
      id: "haiku",
      displayName: "Claude Haiku",
      provider: "claude",
      providerName: "Anthropic",
      supportsThinking: false,
      inputTypes: ["text", "image"],
    },
  ],
  codex: [
    {
      id: "default",
      displayName: "Codex Default",
      provider: "openai",
      providerName: "OpenAI Codex",
      supportsThinking: true,
      thinkingLevels: ["low", "medium", "high", "xhigh"],
      defaultThinkingLevel: "medium",
      inputTypes: ["text", "image"],
    },
    {
      id: "gpt-5.3-codex",
      displayName: "GPT-5.3 Codex",
      provider: "openai",
      providerName: "OpenAI Codex",
      supportsThinking: true,
      thinkingLevels: ["low", "medium", "high", "xhigh"],
      defaultThinkingLevel: "medium",
      inputTypes: ["text", "image"],
    },
    {
      id: "gpt-5.4",
      displayName: "GPT-5.4",
      provider: "openai",
      providerName: "OpenAI",
      supportsThinking: true,
      thinkingLevels: ["low", "medium", "high", "xhigh"],
      defaultThinkingLevel: "medium",
      inputTypes: ["text", "image"],
    },
  ],
  opencode: [
    {
      id: "default",
      displayName: "OpenCode Default",
      provider: "opencode",
      providerName: "OpenCode",
      supportsThinking: true,
      thinkingLevels: [...DEFAULT_THINKING_LEVELS],
      defaultThinkingLevel: "medium",
      inputTypes: ["text", "image"],
    },
  ],
  gemini: [
    {
      id: "default",
      displayName: "Gemini Default",
      provider: "gemini",
      providerName: "Gemini CLI",
      supportsThinking: true,
      thinkingLevels: [...DEFAULT_THINKING_LEVELS],
      defaultThinkingLevel: "medium",
      inputTypes: ["text", "image"],
    },
    {
      id: "gemini-2.5-pro",
      displayName: "Gemini 2.5 Pro",
      provider: "gemini",
      providerName: "Google Gemini",
      supportsThinking: true,
      thinkingLevels: [...DEFAULT_THINKING_LEVELS],
      defaultThinkingLevel: "medium",
      inputTypes: ["text", "image"],
    },
    {
      id: "gemini-2.5-flash",
      displayName: "Gemini 2.5 Flash",
      provider: "gemini",
      providerName: "Google Gemini",
      supportsThinking: true,
      thinkingLevels: [...DEFAULT_THINKING_LEVELS],
      defaultThinkingLevel: "low",
      inputTypes: ["text", "image"],
    },
  ],
};

const PROVIDER_LABELS: Record<string, string> = {
  "google-antigravity": "Google Antigravity",
  "google-gemini-cli": "Gemini CLI",
  "openai-codex": "OpenAI Codex",
  openai: "OpenAI",
  anthropic: "Claude (Anthropic)",
  openrouter: "OpenRouter",
  google: "Google Gemini",
  xai: "xAI",
  zai: "Z.AI (GLM)",
  kimi: "Kimi",
  omp: "OMP",
};

/**
 * Strips Bun's noisy fetch() debugging hint and adds an actionable hint on socket resets.
 */
export function formatCliErrorMessage(raw: string): string {
  const cleaned = raw
    .replace(/\s*For more information,\s*pass\s*`?verbose:\s*true`?\s*in the second argument to fetch\(\)\.?/gi, "")
    .trim();
  if (!cleaned) return "CLI execution failed.";
  if (/ECONNRESET|socket connection was closed unexpectedly/i.test(cleaned)) {
    return `${cleaned} — Provider connection reset; try switching model/provider or retrying.`;
  }
  return cleaned;
}

/**
 * Picks OMP's default model from `~/.omp/agent/config.yml` (`modelRoles.default`),
 * matching either an exact model ID or the first model from the same provider.
 */
export function resolveOmpDefaultModel(
  models: NotchChatModelOption[],
  ompConfigPath = path.join(os.homedir(), ".omp", "agent", "config.yml"),
): string {
  if (models.length === 0) return "";
  try {
    if (fs.existsSync(ompConfigPath)) {
      const yml = fs.readFileSync(ompConfigPath, "utf8");
      const blockMatch = /modelRoles:\s*\r?\n((?:[ \t]+[^\r\n]*(?:\r?\n|$))*)/m.exec(yml);
      const defMatch = blockMatch?.[1]
        ? /^[ \t]+default\s*:\s*['"]?([^\s'"#]+)['"]?/m.exec(blockMatch[1])
        : null;
      const configured = defMatch?.[1]?.trim();
      if (configured) {
        const lower = configured.toLowerCase();
        const exact = models.find((m) => m.id.toLowerCase() === lower);
        if (exact) return exact.id;
        const slashIdx = lower.indexOf("/");
        if (slashIdx > 0) {
          const provider = lower.slice(0, slashIdx);
          const byProvider = models.find(
            (m) => (m.provider || "").toLowerCase() === provider,
          );
          if (byProvider) return byProvider.id;
        }
      }
    }
  } catch {}
  return models[0]?.id || "";
}

function formatProviderLabel(provider?: unknown): string | undefined {
  if (typeof provider !== "string") return undefined;
  const raw = provider.trim();
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  if (PROVIDER_LABELS[lower]) return PROVIDER_LABELS[lower];
  return raw
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {}
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try {
      const parsed = JSON.parse(trimmed.slice(first, last + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {}
  }
  return null;
}

/**
 * Parses `omp models --json` stdout into `NotchChatModelOption[]`.
 */
export function parseOmpModelsJson(stdout: string): NotchChatModelOption[] {
  const obj = extractJsonObject(stdout);
  const rawModels = Array.isArray(obj?.models) ? obj.models : [];
  const seen = new Set<string>();
  const out: NotchChatModelOption[] = [];

  for (const item of rawModels) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    const kind = typeof m.kind === "string" ? m.kind.trim().toLowerCase() : "chat";
    if (kind && kind !== "chat") continue;

    const id =
      (typeof m.selector === "string" && m.selector.trim()) ||
      (typeof m.id === "string" && m.id.trim()) ||
      "";
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const displayName =
      (typeof m.name === "string" && m.name.trim()) ||
      (typeof m.id === "string" && m.id.trim()) ||
      id;
    const provider =
      typeof m.provider === "string" && m.provider.trim() ? m.provider.trim() : "omp";
    const thinkingLevels = Array.isArray(m.thinking)
      ? m.thinking
          .map((t) => (typeof t === "string" ? t.trim().toLowerCase() : ""))
          .filter(Boolean)
      : [];
    const supportsThinking = Boolean(m.reasoning) || thinkingLevels.length > 0;
    const defaultThinkingLevel =
      thinkingLevels.length > 0
        ? thinkingLevels.includes("medium")
          ? "medium"
          : thinkingLevels[0]
        : undefined;
    const inputTypes = Array.isArray(m.input)
      ? m.input
          .map((v) => (typeof v === "string" ? v.trim().toLowerCase() : ""))
          .filter(Boolean)
      : ["text"];

    out.push({
      id,
      displayName,
      provider,
      providerName: formatProviderLabel(provider),
      supportsThinking,
      ...(thinkingLevels.length > 0 ? { thinkingLevels } : {}),
      ...(defaultThinkingLevel ? { defaultThinkingLevel } : {}),
      inputTypes: inputTypes.length > 0 ? inputTypes : ["text"],
    });
  }

  return out;
}

function buildEffectivePrompt(
  prompt: string,
  attachments?: NotchChatAttachment[],
  includeAtPrefixPaths = false,
): string {
  const parts: string[] = [];
  if (prompt.trim()) parts.push(prompt.trim());

  for (const att of attachments ?? []) {
    if (att.textContent && att.textContent.trim()) {
      parts.push(`\n[Attached ${att.name}]\n${att.textContent.trim()}`);
    } else if (!includeAtPrefixPaths && att.path) {
      parts.push(`\n[Attached file: ${att.path}]`);
    }
  }
  return parts.join("\n").trim() || "Describe the attached file(s).";
}

/**
 * Builds deterministic, shell-free CLI argument vectors for each supported standalone CLI.
 */
export function buildCliCommandSpec(input: {
  agentId: StandaloneCliAgentId;
  prompt: string;
  cwd: string;
  model?: string;
  thinkingLevel?: string;
  mode?: NotchChatPermissionMode;
  runIntent?: "default" | "plan" | "goal";
  cliSessionId?: string;
  attachments?: NotchChatAttachment[];
}): CliCommandSpec {
  const { agentId, cwd, model, thinkingLevel, mode, runIntent, cliSessionId, attachments } =
    input;
  const cleanModel = model && model !== "default" ? model.trim() : "";

  if (agentId === "omp") {
    const args = ["--mode=json", "-p", "--no-pty", `--cwd=${cwd}`];
    if (cleanModel) args.push(`--model=${cleanModel}`);
    if (thinkingLevel && VALID_OMP_THINKING_LEVELS.has(thinkingLevel.toLowerCase())) {
      args.push(`--thinking=${thinkingLevel.toLowerCase()}`);
    }
    if (cliSessionId) {
      args.push(`--resume=${cliSessionId}`);
    }
    if (mode === "request_review") {
      // Headless print mode has no TTY prompt; restrict tools to read-only inspection.
      args.push("--tools=read,grep,glob,web_search,todo");
    }
    if (runIntent === "plan") {
      args.push("--plan-yolo");
    }
    args.push("--");
    for (const att of attachments ?? []) {
      if (att.path) {
        args.push(`@${att.path}`);
      }
    }
    args.push(buildEffectivePrompt(input.prompt, attachments, true));
    return { args };
  }

  const promptText = buildEffectivePrompt(input.prompt, attachments, false);

  if (agentId === "claude") {
    const args = ["-p", "--output-format", "stream-json", "--verbose"];
    if (cleanModel) args.push("--model", cleanModel);
    if (cliSessionId) args.push("--resume", cliSessionId);
    if (mode === "request_review" || runIntent === "plan") {
      args.push("--permission-mode", "plan");
    } else if (mode === "full_access") {
      args.push("--permission-mode", "bypassPermissions");
    } else {
      args.push("--permission-mode", "acceptEdits");
    }
    return { args, stdinText: promptText };
  }

  if (agentId === "codex") {
    const args = cliSessionId
      ? ["exec", "resume", cliSessionId, "--json"]
      : ["exec", "--json"];
    if (cleanModel) args.push("-m", cleanModel);
    args.push("-C", cwd);
    if (mode === "request_review") {
      args.push("--sandbox", "read-only");
    } else if (mode === "full_access") {
      args.push("--full-auto");
    }
    args.push("-");
    return { args, stdinText: promptText };
  }

  if (agentId === "opencode") {
    const args = ["run", "--format", "json"];
    if (cleanModel) args.push("-m", cleanModel);
    if (cliSessionId) args.push("-s", cliSessionId);
    args.push("--dir", cwd, "--", promptText);
    return { args };
  }

  // gemini
  const args = ["-p", promptText, "--output-format", "stream-json"];
  if (cleanModel) args.push("-m", cleanModel);
  if (cliSessionId) args.push("--resume", cliSessionId);
  if (mode === "full_access") args.push("--yolo");
  return { args };
}

export function extractToolResultText(result: unknown): string {
  if (typeof result === "string") return result;
  if (result == null) return "done";
  if (typeof result === "object") {
    const obj = result as Record<string, unknown>;
    if (Array.isArray(obj.content)) {
      const parts = obj.content
        .map((part) => {
          if (typeof part === "string") return part;
          if (
            part &&
            typeof part === "object" &&
            typeof (part as Record<string, unknown>).text === "string"
          ) {
            return (part as Record<string, unknown>).text as string;
          }
          return "";
        })
        .filter(Boolean);
      if (parts.length > 0) return parts.join("\n");
    }
    if (typeof obj.text === "string") return obj.text;
    if (typeof obj.output === "string") return obj.output;
  }
  try {
    return JSON.stringify(result, null, 2);
  } catch {
    return String(result);
  }
}

function extractMessageContentParts(content: unknown): {
  text: string;
  thinking: string;
} {
  if (typeof content === "string") return { text: content, thinking: "" };
  if (!Array.isArray(content)) return { text: "", thinking: "" };

  const textParts: string[] = [];
  const thinkingParts: string[] = [];
  for (const part of content) {
    if (typeof part === "string") {
      textParts.push(part);
      continue;
    }
    if (!part || typeof part !== "object") continue;
    const p = part as Record<string, unknown>;
    if (p.type === "thinking" && typeof p.thinking === "string") {
      thinkingParts.push(p.thinking);
    } else if (typeof p.text === "string") {
      textParts.push(p.text);
    }
  }
  return {
    text: textParts.join(""),
    thinking: thinkingParts.join(""),
  };
}

function parseOmpStreamObj(obj: Record<string, unknown>): ParsedCliAction[] {
  const type = typeof obj.type === "string" ? obj.type : "";
  const actions: ParsedCliAction[] = [];

  if (type === "session" && typeof obj.id === "string" && obj.id.trim()) {
    actions.push({ kind: "session_id", sessionId: obj.id.trim() });
    return actions;
  }

  if (
    type === "message_update" &&
    obj.assistantMessageEvent &&
    typeof obj.assistantMessageEvent === "object"
  ) {
    const ev = obj.assistantMessageEvent as Record<string, unknown>;
    if (ev.type === "thinking_delta" && typeof ev.delta === "string" && ev.delta) {
      actions.push({ kind: "thinking", delta: ev.delta });
    } else if (ev.type === "text_delta" && typeof ev.delta === "string" && ev.delta) {
      actions.push({ kind: "token", delta: ev.delta });
    } else if (ev.type === "error") {
      const errObj =
        ev.error && typeof ev.error === "object"
          ? (ev.error as Record<string, unknown>)
          : null;
      const message =
        (typeof errObj?.errorMessage === "string" && errObj.errorMessage) ||
        (typeof ev.reason === "string" && ev.reason) ||
        "Agent error";
      actions.push({ kind: "error", message });
    }
    return actions;
  }

  if (type === "tool_execution_start") {
    const toolCallId =
      typeof obj.toolCallId === "string" && obj.toolCallId
        ? obj.toolCallId
        : `omp_tool_${Date.now()}`;
    const toolName =
      typeof obj.toolName === "string" && obj.toolName ? obj.toolName : "tool";
    actions.push({ kind: "tool_call", toolCallId, toolName, args: obj.args });
    return actions;
  }

  if (type === "tool_execution_end") {
    const toolCallId =
      typeof obj.toolCallId === "string" && obj.toolCallId ? obj.toolCallId : "";
    const toolName = typeof obj.toolName === "string" ? obj.toolName : undefined;
    actions.push({
      kind: "tool_result",
      toolCallId,
      toolName,
      result: extractToolResultText(obj.result),
      isError: Boolean(obj.isError),
    });
    return actions;
  }

  if (type === "message_end" && obj.message && typeof obj.message === "object") {
    const msg = obj.message as Record<string, unknown>;
    if (msg.role === "assistant") {
      if (typeof msg.errorMessage === "string" && msg.errorMessage.trim()) {
        actions.push({ kind: "error", message: msg.errorMessage.trim() });
      }
      const { text, thinking } = extractMessageContentParts(msg.content);
      if (text || thinking) {
        actions.push({ kind: "final_text", text, thinking: thinking || undefined });
      }
    }
    return actions;
  }

  if (type === "agent_end" && Array.isArray(obj.messages)) {
    for (let i = obj.messages.length - 1; i >= 0; i -= 1) {
      const candidate = obj.messages[i];
      if (!candidate || typeof candidate !== "object") continue;
      const msg = candidate as Record<string, unknown>;
      if (msg.role !== "assistant") continue;
      if (typeof msg.errorMessage === "string" && msg.errorMessage.trim()) {
        actions.push({ kind: "error", message: msg.errorMessage.trim() });
      }
      const { text, thinking } = extractMessageContentParts(msg.content);
      if (text || thinking) {
        actions.push({ kind: "final_text", text, thinking: thinking || undefined });
      }
      break;
    }
    return actions;
  }

  if (type === "auto_retry_start") {
    const rawMsg =
      typeof obj.errorMessage === "string" && obj.errorMessage.trim()
        ? obj.errorMessage.trim()
        : "Retrying request";
    actions.push({
      kind: "retry",
      attempt: typeof obj.attempt === "number" && obj.attempt > 0 ? obj.attempt : 1,
      maxAttempts: typeof obj.maxAttempts === "number" ? obj.maxAttempts : undefined,
      message: formatCliErrorMessage(rawMsg),
    });
    return actions;
  }

  return actions;
}

function parseClaudeStreamObj(obj: Record<string, unknown>): ParsedCliAction[] {
  const type = typeof obj.type === "string" ? obj.type : "";
  const actions: ParsedCliAction[] = [];

  if (typeof obj.session_id === "string" && obj.session_id.trim()) {
    actions.push({ kind: "session_id", sessionId: obj.session_id.trim() });
  }

  if (type === "stream_event" && obj.event && typeof obj.event === "object") {
    const ev = obj.event as Record<string, unknown>;
    if (ev.type === "content_block_delta" && ev.delta && typeof ev.delta === "object") {
      const d = ev.delta as Record<string, unknown>;
      if (d.type === "text_delta" && typeof d.text === "string") {
        actions.push({ kind: "token", delta: d.text });
      } else if (d.type === "thinking_delta" && typeof d.thinking === "string") {
        actions.push({ kind: "thinking", delta: d.thinking });
      }
    }
    return actions;
  }

  if (type === "assistant" && obj.message && typeof obj.message === "object") {
    const msg = obj.message as Record<string, unknown>;
    const content = Array.isArray(msg.content) ? msg.content : [];
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const b = block as Record<string, unknown>;
      if (b.type === "thinking" && typeof b.thinking === "string" && b.thinking) {
        actions.push({ kind: "thinking", delta: b.thinking });
      } else if (b.type === "text" && typeof b.text === "string" && b.text) {
        actions.push({ kind: "token", delta: b.text });
      } else if (b.type === "tool_use") {
        actions.push({
          kind: "tool_call",
          toolCallId: String(b.id || `claude_tool_${Date.now()}`),
          toolName: String(b.name || "tool"),
          args: b.input,
        });
      }
    }
    return actions;
  }

  if (type === "user" && obj.message && typeof obj.message === "object") {
    const msg = obj.message as Record<string, unknown>;
    const content = Array.isArray(msg.content) ? msg.content : [];
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const b = block as Record<string, unknown>;
      if (b.type === "tool_result") {
        actions.push({
          kind: "tool_result",
          toolCallId: String(b.tool_use_id || ""),
          result: extractToolResultText(b.content),
          isError: Boolean(b.is_error),
        });
      }
    }
    return actions;
  }

  if (type === "result") {
    if (obj.is_error) {
      actions.push({
        kind: "error",
        message: typeof obj.result === "string" ? obj.result : "Claude execution failed",
      });
    } else if (typeof obj.result === "string" && obj.result) {
      actions.push({ kind: "final_text", text: obj.result });
    }
  }

  return actions;
}

function parseCodexStreamObj(obj: Record<string, unknown>): ParsedCliAction[] {
  const type = typeof obj.type === "string" ? obj.type : "";
  const actions: ParsedCliAction[] = [];

  if (type === "thread.started" && typeof obj.thread_id === "string" && obj.thread_id) {
    actions.push({ kind: "session_id", sessionId: obj.thread_id });
    return actions;
  }

  if (
    (type === "item.started" || type === "item.completed") &&
    obj.item &&
    typeof obj.item === "object"
  ) {
    const item = obj.item as Record<string, unknown>;
    const itemType = typeof item.type === "string" ? item.type : "";
    const itemId = String(item.id || `codex_item_${Date.now()}`);

    if (type === "item.started" && itemType === "command_execution") {
      actions.push({
        kind: "tool_call",
        toolCallId: itemId,
        toolName: "bash",
        args: { command: item.command },
      });
    } else if (type === "item.started" && itemType === "mcp_tool_call") {
      actions.push({
        kind: "tool_call",
        toolCallId: itemId,
        toolName: String(item.tool || item.server || "mcp"),
        args: item.arguments,
      });
    } else if (type === "item.completed") {
      if (itemType === "reasoning" && typeof item.text === "string" && item.text) {
        actions.push({ kind: "thinking", delta: item.text });
      } else if (itemType === "agent_message" && typeof item.text === "string" && item.text) {
        actions.push({ kind: "token", delta: item.text });
      } else if (itemType === "command_execution") {
        actions.push({
          kind: "tool_result",
          toolCallId: itemId,
          toolName: "bash",
          result: typeof item.aggregated_output === "string" ? item.aggregated_output : "done",
          isError: typeof item.exit_code === "number" && item.exit_code !== 0,
        });
      } else if (itemType === "mcp_tool_call") {
        actions.push({
          kind: "tool_result",
          toolCallId: itemId,
          toolName: String(item.tool || "mcp"),
          result: extractToolResultText(item.result ?? item.error),
          isError: Boolean(item.error),
        });
      }
    }
    return actions;
  }

  if (type === "error" || type === "turn.failed") {
    const errObj =
      obj.error && typeof obj.error === "object"
        ? (obj.error as Record<string, unknown>)
        : null;
    const message =
      (typeof errObj?.message === "string" && errObj.message) ||
      (typeof obj.message === "string" && obj.message) ||
      "Codex execution error";
    actions.push({ kind: "error", message });
  }

  return actions;
}

function parseOpenCodeStreamObj(obj: Record<string, unknown>): ParsedCliAction[] {
  const type = typeof obj.type === "string" ? obj.type : "";
  const actions: ParsedCliAction[] = [];

  if (typeof obj.sessionID === "string" && obj.sessionID.trim()) {
    actions.push({ kind: "session_id", sessionId: obj.sessionID.trim() });
  }

  const part =
    obj.part && typeof obj.part === "object" ? (obj.part as Record<string, unknown>) : null;
  if (type === "text" && typeof part?.text === "string" && part.text) {
    actions.push({ kind: "token", delta: part.text });
  } else if (type === "reasoning" && typeof part?.text === "string" && part.text) {
    actions.push({ kind: "thinking", delta: part.text });
  } else if (type === "tool_use" && part) {
    const callId = String(part.callID || part.id || `oc_tool_${Date.now()}`);
    const toolName = String(part.tool || "tool");
    const state =
      part.state && typeof part.state === "object"
        ? (part.state as Record<string, unknown>)
        : null;
    actions.push({
      kind: "tool_call",
      toolCallId: callId,
      toolName,
      args: state?.input,
    });
    if (state?.status === "completed" || state?.status === "error") {
      actions.push({
        kind: "tool_result",
        toolCallId: callId,
        toolName,
        result: extractToolResultText(state.output ?? state.error),
        isError: state.status === "error",
      });
    }
  } else if (type === "error") {
    actions.push({
      kind: "error",
      message: extractToolResultText(obj.error ?? obj.message ?? "OpenCode error"),
    });
  }

  return actions;
}

function parseGeminiStreamObj(obj: Record<string, unknown>): ParsedCliAction[] {
  const type = typeof obj.type === "string" ? obj.type : "";
  const actions: ParsedCliAction[] = [];

  if (typeof obj.session_id === "string" && obj.session_id.trim()) {
    actions.push({ kind: "session_id", sessionId: obj.session_id.trim() });
  }

  if (type === "message" && obj.role === "assistant" && typeof obj.content === "string") {
    if (obj.delta) {
      actions.push({ kind: "token", delta: obj.content });
    } else {
      actions.push({ kind: "final_text", text: obj.content });
    }
  } else if (type === "tool_use") {
    actions.push({
      kind: "tool_call",
      toolCallId: String(obj.tool_id || `gem_tool_${Date.now()}`),
      toolName: String(obj.tool_name || "tool"),
      args: obj.parameters,
    });
  } else if (type === "tool_result") {
    actions.push({
      kind: "tool_result",
      toolCallId: String(obj.tool_id || ""),
      result: extractToolResultText(obj.output),
      isError: obj.status === "error",
    });
  } else if (type === "error") {
    actions.push({
      kind: "error",
      message: typeof obj.message === "string" ? obj.message : "Gemini CLI error",
    });
  }

  return actions;
}

/**
 * Parses one NDJSON line emitted by any supported standalone coding CLI.
 */
export function parseCliStreamLine(
  agentId: StandaloneCliAgentId,
  rawLine: string,
): ParsedCliAction[] {
  const trimmed = rawLine.trim();
  if (!trimmed || !trimmed.startsWith("{")) return [];
  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    obj = parsed as Record<string, unknown>;
  } catch {
    return [];
  }

  switch (agentId) {
    case "omp":
      return parseOmpStreamObj(obj);
    case "claude":
      return parseClaudeStreamObj(obj);
    case "codex":
      return parseCodexStreamObj(obj);
    case "opencode":
      return parseOpenCodeStreamObj(obj);
    case "gemini":
      return parseGeminiStreamObj(obj);
  }
}

function resolveWindowsCmdJsTarget(cmdPath: string): string | null {
  try {
    const content = fs.readFileSync(cmdPath, "utf8");
    const match = /"%dp0%\\([^"\r\n]+\.(?:mjs|cjs|js))"/i.exec(content);
    if (!match?.[1]) return null;
    const candidate = path.resolve(path.dirname(cmdPath), match[1]);
    return fs.existsSync(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function spawnCliProcess(
  binPath: string,
  spec: CliCommandSpec,
  cwd: string,
): ChildProcess {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(binPath)) {
    const jsEntry = resolveWindowsCmdJsTarget(binPath);
    if (jsEntry) {
      const child = spawn(process.execPath, [jsEntry, ...spec.args], {
        cwd,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
      });
      child.stdin?.end(spec.stdinText);
      return child;
    }
    const child = spawn(binPath, spec.args, {
      cwd,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      shell: true,
    });
    child.stdin?.end(spec.stdinText);
    return child;
  }

  const child = spawn(binPath, spec.args, {
    cwd,
    env: process.env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });
  child.stdin?.end(spec.stdinText);
  return child;
}

export class CliChatRunner {
  private readonly storePath: string;
  private readonly scratchDir: string;
  private conversations = new Map<string, CliConversationRecord>();
  private readonly modelsCache = new Map<
    StandaloneCliAgentId,
    { at: number; models: NotchChatModelOption[] }
  >();
  private readonly activeRuns = new Map<string, ActiveCliRun>();

  constructor(
    private readonly diveHomeDir: string,
    private readonly cliAgents: Pick<CliAgentsManager, "getBinaryPath">,
    private readonly spawnFn: typeof spawnCliProcess = spawnCliProcess,
  ) {
    this.storePath = path.join(diveHomeDir, "cli-conversations.json");
    this.scratchDir = path.join(diveHomeDir, "scratch");
    this.loadStore();
  }

  private loadStore(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = fs.readFileSync(this.storePath, "utf8");
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (
          item &&
          typeof item === "object" &&
          typeof item.id === "string" &&
          typeof item.agentId === "string" &&
          Array.isArray(item.messages)
        ) {
          this.conversations.set(item.id, item as CliConversationRecord);
        }
      }
    } catch {
      this.conversations.clear();
    }
  }

  private saveStore(): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const ordered = Array.from(this.conversations.values())
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, MAX_STORED_CONVERSATIONS);
      this.conversations = new Map(ordered.map((c) => [c.id, c]));
      const tmp = `${this.storePath}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify(ordered, null, 2), "utf8");
      fs.renameSync(tmp, this.storePath);
    } catch {
      // Non-fatal persistence failure
    }
  }

  public hasConversation(id: string): boolean {
    return this.conversations.has(id);
  }

  public getConversation(id: string): CliConversationRecord | null {
    const rec = this.conversations.get(id);
    return rec ? { ...rec, messages: [...rec.messages] } : null;
  }

  public saveConversation(convo: Partial<CliConversationRecord>): boolean {
    if (!convo?.id || !convo.agentId || convo.agentId === ("const-harness" as unknown)) {
      return false;
    }
    const existing = this.conversations.get(convo.id);
    const merged: CliConversationRecord = {
      id: convo.id,
      agentId: convo.agentId,
      title: convo.title || existing?.title || "New Chat",
      project: convo.project || existing?.project || "Outside Project",
      model: convo.model ?? existing?.model,
      mode: convo.mode ?? existing?.mode,
      cliSessionId: convo.cliSessionId ?? existing?.cliSessionId,
      updatedAt: convo.updatedAt ?? Date.now(),
      messages: Array.isArray(convo.messages)
        ? convo.messages
        : existing?.messages ?? [],
    };
    this.conversations.set(merged.id, merged);
    this.saveStore();
    return true;
  }

  public listConversations(agentId?: StandaloneCliAgentId): NotchChatConversationSummary[] {
    return Array.from(this.conversations.values())
      .filter((c) => !agentId || c.agentId === agentId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => ({
        id: c.id,
        agentId: c.agentId,
        title: c.title,
        project: c.project,
        model: c.model,
        mode: c.mode,
        updatedAt: c.updatedAt,
      }));
  }

  public getSessionSnapshot(conversationId: string): Record<string, unknown> | null {
    const run = this.activeRuns.get(conversationId);
    if (!run) return null;
    const conv = this.conversations.get(conversationId);
    const liveAssistant = {
      id: `live_${run.runId}`,
      role: "assistant",
      content: run.currentTurnText,
      thinking: run.liveThinking || undefined,
      traceSteps: [...run.traceSteps],
      timestamp: run.startedAt,
    };
    return {
      conversationId,
      runId: run.runId,
      startedAt: run.startedAt,
      activeTool: run.activeTool,
      __remoteLive: {
        messages: [...(conv?.messages ?? []), liveAssistant],
      },
    };
  }

  public async getModelsForAgent(
    agentId: StandaloneCliAgentId,
    forceRefresh = false,
  ): Promise<NotchChatModelOption[]> {
    const cached = this.modelsCache.get(agentId);
    if (!forceRefresh && cached && Date.now() - cached.at < MODELS_CACHE_TTL_MS) {
      return cached.models;
    }

    if (agentId === "omp") {
      const binPath = await this.cliAgents.getBinaryPath("omp");
      if (binPath) {
        const models = await new Promise<NotchChatModelOption[]>((resolve) => {
          execFile(
            binPath,
            ["models", "--json"],
            {
              timeout: 8000,
              maxBuffer: 4 * 1024 * 1024,
              windowsHide: true,
              shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(binPath),
            },
            (err, stdout) => {
              if (err || !stdout) {
                resolve(DEFAULT_CLI_MODELS.omp);
                return;
              }
              const parsed = parseOmpModelsJson(String(stdout));
              resolve(parsed.length > 0 ? parsed : DEFAULT_CLI_MODELS.omp);
            },
          );
        });
        this.modelsCache.set(agentId, { at: Date.now(), models });
        return models;
      }
    }

    const fallback = DEFAULT_CLI_MODELS[agentId] ?? [];
    this.modelsCache.set(agentId, { at: Date.now(), models: fallback });
    return fallback;
  }

  public getDefaultModelForAgent(
    agentId: StandaloneCliAgentId,
    models: NotchChatModelOption[],
  ): string {
    if (agentId === "omp") {
      return resolveOmpDefaultModel(models);
    }
    return models[0]?.id || "";
  }

  private resolveWorkingDirectory(project?: string): string {
    const clean = (project || "").trim();
    if (clean && clean !== "Outside Project" && fs.existsSync(clean)) {
      return clean;
    }
    fs.mkdirSync(this.scratchDir, { recursive: true });
    return this.scratchDir;
  }

  public async sendMessage(
    payload: NotchChatSendPayload & { agentId: StandaloneCliAgentId },
    callbacks: CliChatCallbacks,
  ): Promise<{
    success: boolean;
    conversationId?: string;
    runId?: string;
    error?: string;
  }> {
    const agentId = payload.agentId;
    const binPath = await this.cliAgents.getBinaryPath(agentId);
    if (!binPath) {
      return {
        success: false,
        error: `${CLI_AGENT_DISPLAY_META[agentId].name} CLI was not found on PATH.`,
      };
    }

    const conversationId =
      payload.conversationId ||
      `cli_${agentId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    // Stop any existing active run in the same conversation before starting a new turn.
    if (this.activeRuns.has(conversationId)) {
      this.abort(conversationId);
    }

    const existing = this.conversations.get(conversationId);
    const baseMessages =
      typeof payload.editFromIndex === "number" && payload.editFromIndex >= 0 && existing
        ? existing.messages.slice(0, payload.editFromIndex)
        : existing?.messages ?? [];

    const now = Date.now();
    const cleanTitle =
      existing?.title ||
      payload.prompt.trim().replace(/\s+/g, " ").slice(0, 64) ||
      CLI_AGENT_DISPLAY_META[agentId].name;

    const userMsg: CliConversationMessage = {
      id: `user_${now}_${Math.random().toString(36).slice(2, 5)}`,
      role: "user",
      content: payload.prompt.trim(),
      attachments: payload.attachments,
      timestamp: now,
    };

    const resumeSessionId =
      typeof payload.editFromIndex === "number" && payload.editFromIndex >= 0
        ? undefined
        : existing?.cliSessionId;

    const record: CliConversationRecord = {
      id: conversationId,
      agentId,
      title: cleanTitle,
      project: payload.project || existing?.project || "Outside Project",
      model: payload.model ?? existing?.model,
      mode: payload.mode ?? existing?.mode,
      cliSessionId: resumeSessionId,
      updatedAt: now,
      messages: [...baseMessages, userMsg],
    };
    this.conversations.set(conversationId, record);
    this.saveStore();

    const effectiveCwd = this.resolveWorkingDirectory(record.project);
    const spec = buildCliCommandSpec({
      agentId,
      prompt: payload.prompt,
      cwd: effectiveCwd,
      model: record.model,
      thinkingLevel: payload.thinkingLevel,
      mode: record.mode,
      runIntent: payload.runIntent,
      cliSessionId: resumeSessionId,
      attachments: payload.attachments,
    });

    const child = this.spawnFn(binPath, spec, effectiveCwd);
    const runId = `run_${now}_${Math.random().toString(36).slice(2, 6)}`;
    const run: ActiveCliRun = {
      conversationId,
      runId,
      agentId,
      child,
      startedAt: now,
      liveThinking: "",
      currentTurnText: "",
      fallbackText: "",
      fallbackThinking: "",
      lastError: "",
      traceSteps: [],
      cliSessionId: resumeSessionId,
      aborted: false,
    };
    this.activeRuns.set(conversationId, run);

    const meta = CLI_AGENT_DISPLAY_META[agentId];
    callbacks.onSessionStarted?.({
      conversationId,
      runId,
      objective: cleanTitle,
      startedAt: now,
      name: meta.shortName,
      providerBrand: meta.providerBrand,
    });

    let stdoutBuffer = "";
    let stderrBuffer = "";
    let finalized = false;

    const finishOpenThought = (ts: number) => {
      const last = run.traceSteps[run.traceSteps.length - 1];
      if (!last || last.type !== "thought" || last.durationMs) return;
      last.isStreaming = false;
      last.durationMs = last.startTime ? Math.max(1000, ts - last.startTime) : 1000;
    };

    const archiveTurnCommentary = (ts: number) => {
      if (!run.currentTurnText.trim()) {
        run.currentTurnText = "";
        return;
      }
      run.traceSteps.push({
        id: `commentary_${ts}_${run.traceSteps.length}`,
        type: "commentary",
        content: run.currentTurnText,
        startTime: ts,
      });
      run.currentTurnText = "";
    };

    const applyLine = (line: string) => {
      const actions = parseCliStreamLine(agentId, line);
      const ts = Date.now();
      for (const act of actions) {
        if (act.kind === "session_id") {
          run.cliSessionId = act.sessionId;
          const stored = this.conversations.get(conversationId);
          if (stored) {
            stored.cliSessionId = act.sessionId;
          }
          continue;
        }
        if (act.kind === "thinking") {
          run.liveThinking += act.delta;
          const last = run.traceSteps[run.traceSteps.length - 1];
          if (last && last.type === "thought") {
            last.content = (last.content || "") + act.delta;
          } else {
            run.traceSteps.push({
              id: `thought_${ts}_${run.traceSteps.length}`,
              type: "thought",
              content: act.delta,
              startTime: ts,
            });
          }
          callbacks.onStreamEvent?.({
            conversationId,
            runId,
            type: "thinking",
            thinking: act.delta,
          });
          continue;
        }
        if (act.kind === "token") {
          finishOpenThought(ts);
          run.currentTurnText += act.delta;
          callbacks.onStreamEvent?.({
            conversationId,
            runId,
            type: "token",
            token: act.delta,
          });
          continue;
        }
        if (act.kind === "tool_call") {
          archiveTurnCommentary(ts);
          finishOpenThought(ts);
          run.activeTool = act.toolName;
          if (
            !run.traceSteps.some(
              (s) => s.type === "tool" && s.toolCallId === act.toolCallId,
            )
          ) {
            run.traceSteps.push({
              id: act.toolCallId,
              type: "tool",
              toolCallId: act.toolCallId,
              name: act.toolName,
              args: act.args,
              startTime: ts,
            });
          }
          callbacks.onStreamEvent?.({
            conversationId,
            runId,
            type: "tool_call",
            toolCallId: act.toolCallId,
            toolName: act.toolName,
            args: act.args,
          });
          continue;
        }
        if (act.kind === "tool_result") {
          run.activeTool = undefined;
          for (const step of run.traceSteps) {
            if (
              step.type === "tool" &&
              (step.toolCallId === act.toolCallId || step.id === act.toolCallId)
            ) {
              step.result = act.result;
              step.isError = Boolean(act.isError);
              step.durationMs = step.startTime ? ts - step.startTime : undefined;
            }
          }
          callbacks.onStreamEvent?.({
            conversationId,
            runId,
            type: "tool_result",
            toolCallId: act.toolCallId,
            toolName: act.toolName,
            result: act.result,
            isError: Boolean(act.isError),
          });
          continue;
        }
        if (act.kind === "final_text") {
          if (act.text) run.fallbackText = act.text;
          if (act.thinking) run.fallbackThinking = act.thinking;
          continue;
        }
        if (act.kind === "retry") {
          const prevErr = run.lastError;
          run.lastError = act.message;
          run.activeTool = act.maxAttempts
            ? `Retry ${act.attempt}/${act.maxAttempts}`
            : `Retry ${act.attempt}`;
          if (act.attempt === 1 || act.message !== prevErr) {
            const note = `[${run.activeTool}] ${act.message}\n`;
            run.liveThinking += note;
            const last = run.traceSteps[run.traceSteps.length - 1];
            if (last && last.type === "thought") {
              last.content = (last.content || "") + note;
            } else {
              run.traceSteps.push({
                id: `thought_${ts}_${run.traceSteps.length}`,
                type: "thought",
                content: note,
                startTime: ts,
              });
            }
            callbacks.onStreamEvent?.({
              conversationId,
              runId,
              type: "thinking",
              thinking: note,
            });
          }
          continue;
        }
        if (act.kind === "error") {
          run.lastError = formatCliErrorMessage(act.message);
        }
      }
    };

    const finalize = (exitCode: number | null, spawnErr?: Error) => {
      if (finalized) return;
      finalized = true;

      if (stdoutBuffer.trim()) {
        applyLine(stdoutBuffer);
        stdoutBuffer = "";
      }

      const endedAt = Date.now();
      finishOpenThought(endedAt);

      const finalContent = run.currentTurnText || run.fallbackText || "";
      const finalThinking = run.liveThinking || run.fallbackThinking || undefined;

      const failed =
        !run.aborted &&
        ((Boolean(spawnErr) && !finalContent) ||
          (typeof exitCode === "number" && exitCode !== 0 && !finalContent) ||
          (Boolean(run.lastError) && !finalContent));

      if (failed) {
        const errText = formatCliErrorMessage(
          run.lastError ||
            spawnErr?.message ||
            stderrBuffer.trim().split(/\r?\n/).slice(-3).join(" ") ||
            `${meta.name} exited with code ${exitCode ?? -1}`,
        );

        if (this.activeRuns.get(conversationId)?.runId === runId) {
          this.activeRuns.delete(conversationId);
        }
        callbacks.onStreamEvent?.({
          conversationId,
          runId,
          type: "error",
          error: errText,
        });
        callbacks.onSessionEnded?.({ conversationId, runId });
        callbacks.onConversationsChanged?.({ conversationId });
        return;
      }

      // Persist BEFORE emitting agent:session-ended so ChatTab's reload sees the saved assistant reply.
      const stored = this.conversations.get(conversationId);
      if (stored && (finalContent || run.traceSteps.length > 0 || finalThinking)) {
        stored.cliSessionId = run.cliSessionId ?? stored.cliSessionId;
        stored.updatedAt = endedAt;
        stored.messages = [
          ...stored.messages,
          {
            id: `msg_${endedAt}_assistant`,
            role: "assistant",
            content: finalContent,
            ...(finalThinking ? { thinking: finalThinking } : {}),
            ...(run.traceSteps.length > 0 ? { traceSteps: run.traceSteps } : {}),
            durationMs: endedAt - run.startedAt,
            timestamp: endedAt,
          },
        ];
        this.saveStore();
      }

      callbacks.onStreamEvent?.({
        conversationId,
        runId,
        type: "done",
        fullContent: finalContent,
      });
      if (this.activeRuns.get(conversationId)?.runId === runId) {
        this.activeRuns.delete(conversationId);
      }
      callbacks.onSessionEnded?.({ conversationId, runId });
      callbacks.onConversationsChanged?.({ conversationId });
    };

    child.stdout?.on("data", (chunk) => {
      stdoutBuffer += String(chunk);
      let nl = stdoutBuffer.indexOf("\n");
      while (nl >= 0) {
        const line = stdoutBuffer.slice(0, nl);
        stdoutBuffer = stdoutBuffer.slice(nl + 1);
        applyLine(line);
        nl = stdoutBuffer.indexOf("\n");
      }
    });

    child.stderr?.on("data", (chunk) => {
      stderrBuffer = (stderrBuffer + String(chunk)).slice(-4000);
    });

    child.once("error", (err) => {
      finalize(-1, err);
    });

    child.once("close", (code) => {
      finalize(code);
    });

    return { success: true, conversationId, runId };
  }

  public abort(conversationId: string): boolean {
    const run = this.activeRuns.get(conversationId);
    if (!run) return false;
    run.aborted = true;
    try {
      if (process.platform === "win32" && run.child.pid) {
        spawn("taskkill.exe", ["/PID", String(run.child.pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        });
      } else {
        run.child.kill("SIGTERM");
      }
    } catch {}
    return true;
  }

  public dispose(): void {
    for (const id of Array.from(this.activeRuns.keys())) {
      this.abort(id);
    }
    this.activeRuns.clear();
  }
}
