export type Role = "system" | "user" | "assistant" | "tool";
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface AgentMessage {
  id?: string;
  role: Role;
  content: string | any[];
  name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
  thinking?: string;
  timestamp?: number;
  toolObservationId?: string;
  instructionId?: string;
  sourceSideChatId?: string;
  /** Last successfully committed plan; local metadata, excluded from provider messages. */
  todos?: TodoItem[];
  isError?: boolean;
}

export interface ToolResultImage {
  data: string;
  mimeType: string;
  width?: number;
  height?: number;
  scale?: number;
}

export interface ModelImageOptions {
  maxBytes: number;
  maxDimension: number;
}

export interface NormalizedModelImage {
  dataUrl: string;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
}

export type ModelImageNormalizer = (dataUrl: string, options: ModelImageOptions, signal: AbortSignal) => Promise<NormalizedModelImage>;
export type AgentOutcome = "completed" | "failed" | "cancelled";
export type AgentErrorCategory = "payload" | "image" | "context" | "transport" | "cancelled" | "model" | "stalled" | "turn_limit";

export interface RequestDiagnostics {
  runId: string;
  endpointHost: string;
  requestBytes?: number;
  imageBytes?: number;
  imageCount?: number;
  messageCount?: number;
  recovery?: "payload" | "context";
  httpStatus?: number;
  errorCategory?: AgentErrorCategory;
  thinkingLevel?: ThinkingLevel | "provider_default";
  maxOutputTokens?: number;
  toolNames?: string[];
  loadedNativePlugins?: string[];
  retryCount?: number;
}

export interface ToolExecutionResult {
  result: any;
  isError: boolean;
  images?: ToolResultImage[];
}

export interface ComputerToolContext {
  sessionId?: string;
  signal?: AbortSignal;
}

export interface ModelConfig {
  id: string;
  displayName: string;
  provider: "const" | "const-engine" | "openai" | "google" | "custom";
  baseUrl?: string;
  apiKey?: string;
  supportsThinking?: boolean;
  supportsTools?: boolean;
  thinkingLevels?: string[];
  defaultThinkingLevel?: string;
  maxOutputTokens?: number;
  contextWindow?: number;
  inputTypes?: string[];
}

import type { FileMutationRecord } from "./mutation-ledger.js";

export type ApprovalDecision =
  | "allow_once"
  | "full_access"
  | "allow_conversation"
  | "allow_project"
  | "allow_always"
  | "deny"
  | "skip";

export interface ApprovalRequestData {
  approvalId: string;
  id?: string;
  toolCallId: string;
  toolName: string;
  args: any;
  command?: string;
  cwd?: string;
  description?: string;
  reason?: string;
  createdAt: number;
  timestamp?: number;
  approval?: any;
  targetFile?: string;
  filePath?: string;
  dirPath?: string;
  diffStats?: {
    added: number;
    removed: number;
  };
  isMutation?: boolean;
}

export interface ApprovalResponseData {
  approvalId: string;
  decision: ApprovalDecision;
  feedback?: string;
}

export interface TodoItem {
  id?: string;
  phase?: string;
  title?: string;
  task?: string;
  content: string;
  status: "pending" | "in_progress" | "completed";
}

export interface QuestionOption {
  label: string;
  value?: string;
  description?: string;
  recommended?: boolean;
}

export interface QuestionItem {
  id?: string;
  category?: string;
  question: string;
  options?: QuestionOption[];
  is_multi_select?: boolean;
}

export interface BackgroundTaskItem {
  id: string;
  name?: string;
  conversationId?: string;
  command: string;
  pid?: number;
  startTime: number;
  status: "running" | "completed" | "failed" | "killed";
  output?: string[];
  port?: number;
}

export interface SubAgentTraceStep {
  id: string;
  type: "thought" | "tool";
  content?: string;
  startTime?: number;
  durationMs?: number;
  toolCallId?: string;
  name?: string;
  args?: any;
  result?: any;
  isError?: boolean;
  mutation?: FileMutationRecord;
}

export interface ModelRequestUsage {
  diagnostics?: RequestDiagnostics;
  requestId: string;
  model: string;
  startedAt: number;
  scope?: "subagent";
  status?: "completed" | "failed" | "cancelled";
  durationMs?: number;
  ttftMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
}

export interface SubAgentItem {
  requests?: Record<string, ModelRequestUsage>;
  id: string;
  name?: string;
  parentId?: string;
  conversationId?: string;
  description: string;
  prompt: string;
  role?: string;
  model?: string;
  thinkingLevel?: string;
  status: "running" | "completed" | "failed" | "killed";
  startTime: number;
  endTime?: number;
  logs: string[];
  traceSteps?: SubAgentTraceStep[];
  result?: string;
  error?: string;
  artifactPath?: string;
  turnCount?: number;
  tokenUsage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export interface AgentEventMap {
  llm_request: {
    phase: "started" | "finished";
    requestId: string;
    model: string;
    startedAt: number;
    durationMs?: number;
    ttftMs?: number;
    status?: "completed" | "failed" | "cancelled";
    diagnostics?: RequestDiagnostics;
  };
  request_prepared: RequestDiagnostics;
  progress_checkpoint: { kind: "review" | "repeated_result" | "todo_stale" | "todo_reconcile"; turn: number; toolName?: string; count?: number };
  run_end: { runId: string; outcome: AgentOutcome; errorCategory?: AgentErrorCategory; error?: string; recovery?: "payload" | "context"; cancelSource?: "user" | "shutdown" | "parent" | "unknown" };
  token: { token: string };
  token_reset: {};
  commentary: { content: string };
  thinking: { thinking: string };
  tool_call: { toolCallId: string; toolName: string; args: any };
  tool_result: { toolCallId: string; toolName: string; result: any; isError?: boolean; durationMs?: number; waitingMs?: number };
  approval_request: ApprovalRequestData;
  approval_resolved: { approvalId: string; decision: ApprovalDecision };
  file_mutation: { record: FileMutationRecord; toolCallId?: string };
  usage: {
    requestId?: string;
    model?: string;
    startedAt?: number;
    ttftMs?: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    reasoningTokens?: number;
    cacheHitRate?: number;
    durationMs?: number;
  };
  context_update: {
    model?: string;
    updatedAt?: number;
    usedTokens: number;
    totalTokens: number;
    systemPromptTokens: number;
    toolsTokens: number;
    messagesTokens: number;
    percent?: number;
  };
  status: { status: "idle" | "thinking" | "calling_tool" | "waiting_approval" | "streaming" | "done" | "error"; message?: string };
  done: { fullContent: string; messages: AgentMessage[] };
  error: { error: string; category?: AgentErrorCategory };
  todo_update: { todos: TodoItem[]; toolCallId?: string };
  ask_question: { toolCallId: string; questions: QuestionItem[]; requestId?: string };
  task_started: { task: BackgroundTaskItem };
  task_stopped: { taskId: string; code: number | null };
  subagent_started: { agent: SubAgentItem };
  subagent_updated: { agent: SubAgentItem };
  subagent_finished: { agentId: string; result?: string; error?: string; agent?: SubAgentItem };
  subagent_killed: { agentId: string; agent?: SubAgentItem };
  source_created: { source: any };
  artifact_created: { artifact: any };
  steer_message: { conversationId?: string; message: AgentMessage };
  goal_update: { goal: GoalState | null };
  plan_mode_changed: { active: boolean; planPath?: string; approved?: boolean; compacted?: boolean };
}

export type AgentRunIntent = "default" | "plan" | "goal";

export type ProviderDialect =
  | "openai-completions"
  | "openai-responses"
  | "openai-codex"
  | "anthropic-messages"
  | "google-gemini"
  | "google-gemini-cli"
  | "google-interactions"
  | "github-copilot"
  | "custom";

export interface GoalState {
  id?: string;
  objective: string;
  criteria: string[];
  status: "active" | "paused" | "budget-limited" | "complete" | "dropped";
  summary?: string;
  tokenBudget?: number;
  tokensUsed?: number;
  timeUsedSeconds?: number;
  createdAt?: number;
  updatedAt: number;
}

export type AgentEvent = {
  [K in keyof AgentEventMap]: { type: K } & AgentEventMap[K];
}[keyof AgentEventMap] & { runId?: string };

export interface NativeToolDefinition {
  requiresApproval?: boolean;
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}

export interface AgentConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  inputTypes?: string[];
  preset?: "harness" | "learn";
  sessionKind?: "main" | "companion";
  runIntent?: AgentRunIntent;
  goalObjective?: string;
  goalTokenBudget?: number;
  initialGoal?: GoalState;
  approvedPlanPath?: string;
  providerProtocol?: ProviderDialect;
  providerHeaders?: Record<string, string>;
  providerAccountId?: string;
  providerProjectId?: string;
  providerAuthType?: "api_key" | "oauth" | "router";
  onResponseHeaders?: (headers: Record<string, string>) => void;
  sessionTimeoutMs?: number;
  tools?: NativeToolDefinition[];
  externalTools?: (signal?: AbortSignal) => Promise<NativeToolDefinition[]>;
  externalToolHandler?: (name: string, args: Record<string, any>, signal?: AbortSignal) => Promise<ToolExecutionResult>;
  nativeCapabilityEnabled?: (capability: "browser-use" | "computer-use") => boolean;
  /** Advertise browser/computer schemas only after loading their plugin or skill. */
  deferNativeTools?: boolean;
  systemPrompt?: string;
  workspacePath?: string;
  sourceProjectPath?: string;
  isolateWorkspace?: boolean;
  learnId?: string;
  conversationId?: string;
  parentAgentId?: string;
  taskDepth?: number;
  maxRecursionDepth?: number;
  softTurnBudget?: number;
  maxTurns?: number;
  mode?: "request_review" | "ask_before_changes" | "full_access";
  initialAllowedTools?: Set<string> | string[];
  thinkingLevel?: ThinkingLevel | string;
  maxTokens?: number;
  maxOutputTokens?: number;
  contextWindow?: number;
  runId?: string;
  normalizeImage?: ModelImageNormalizer;
  /** Override a known gateway body limit; unknown endpoints have no inferred limit. */
  requestBodyLimitBytes?: number;
  onAskQuestion?: (toolCallId: string, questions: QuestionItem[]) => Promise<any>;
  browserHandler?: (toolName: string, args: Record<string, any>, context?: ComputerToolContext) => Promise<{ result: any; isError: boolean }>;
  computerHandler?: (toolName: string, args: Record<string, any>, context?: ComputerToolContext) => Promise<ToolExecutionResult>;
  voiceConfig?: any;
  imageConfig?: any;
  speechHandler?: (args: Record<string, any>, workspacePath: string) => Promise<{ result: any; isError: boolean }>;
  imageHandler?: (args: Record<string, any>, workspacePath: string) => Promise<{ result: any; isError: boolean }>;
}

export interface CodingAgentRuntime {
  readonly isCancelled: boolean;
  run(messages: AgentMessage[], onEvent: (event: AgentEvent) => void): Promise<AgentMessage[]>;
  abort(source?: "user" | "shutdown" | "parent" | "unknown"): void;
}

export type ConstAgentMessage = AgentMessage;
export type ConstAgentConfig = AgentConfig;
