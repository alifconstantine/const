import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollArea } from "@const/ui";
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  ExternalLink,
  Folder,
  FolderOpen,
  Hand,
  History,
  ListChecks,
  Loader2,
  Pencil,
  PenLine,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  Square,
  SquarePen,
  Terminal,
  X,
  Eye,
} from "lucide-react";
import type {
  CliAgentId,
  NotchApprovalDecision,
  NotchChatAgentOption,
  NotchChatAttachment,
  NotchChatBootstrap,
  NotchChatConversationSummary,
  NotchChatModelOption,
  NotchChatPermissionMode,
} from "../../../../electron/constdive/types";
import type {
  AgentStreamEvent,
  FileMutationRecord,
  QuestionItem,
  TodoItem,
  TraceStep,
} from "../../../vite-env";
import { useTranslation } from "../../../lib/i18n";
import { attachFileMutation, latestTodoState, parseTodoItems } from "../../../lib/activity-state";
import { archiveAssistantCommentary } from "../../../lib/assistant-transcript";
import {
  filterBuiltinSlashCommands,
  parseBuiltinSlashCommand,
  type BuiltinSlashCommand,
} from "../../../lib/slash-commands";
import { AssistantResponse } from "../../intelligence-ui/assistant-response";
import {
  assistantResponseToText,
  updateIntelligenceUiState,
} from "../../intelligence-ui/protocol";
import type { IntelligenceUiState } from "../../intelligence-ui/schema";
import { BrandLogo } from "../../settings/brand-icons";
import { ExecutionTrace } from "../../workbench/execution-trace";
import { FileIcon } from "../../workbench/file-icon";
import { MarkdownContent } from "../../workbench/markdown-content";
import {
  formatCompactFileSize,
  MAX_NOTCH_ATTACHMENTS,
  parseNotchAttachments,
} from "./notch-attachments";

interface NotchChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  traceSteps?: TraceStep[];
  toolCalls?: Array<{
    id: string;
    name: string;
    args?: any;
    result?: any;
    isError?: boolean;
  }>;
  mutations?: FileMutationRecord[];
  todos?: TodoItem[];
  attachments?: NotchChatAttachment[];
  intelligenceUiState?: IntelligenceUiState;
  durationMs?: number;
  timestamp: number;
}

interface PendingApprovalBanner {
  approvalId: string;
  toolCallId?: string;
  toolName: string;
  command?: string;
  description?: string;
  targetFile?: string;
  cwd?: string;
  args?: any;
}

interface PendingQuestionBanner {
  toolCallId: string;
  questions: QuestionItem[];
}

const ACTIVE_CHAT_STORAGE_KEY = "constdive_active_chat_id";
const SELECTED_AGENT_STORAGE_KEY = "constdive_chat_agent";
const SELECTED_PROJECT_STORAGE_KEY = "constdive_chat_project";
const SELECTED_MODEL_STORAGE_KEY = "constdive_chat_model";
const THINKING_LEVEL_STORAGE_KEY = "constdive_chat_thinking_level";
const DRAFT_INPUT_STORAGE_KEY = "constdive_chat_draft";
const PERMISSION_MODE_STORAGE_KEY = "const_harness_default_mode";

const DEFAULT_THINKING_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

function readStorage(key: string, fallback = ""): string {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}

function formatProjectLabel(projectPath: string, noProjectLabel: string): string {
  if (!projectPath || projectPath === "Outside Project") return noProjectLabel;
  const parts = projectPath.replace(/[/\\]+$/, "").split(/[/\\]/);
  return parts[parts.length - 1] || projectPath;
}

function extractMessageText(content: unknown): string {
  if (typeof content === "string") {
    const trimmed = content.trim();
    if (trimmed.startsWith('[{"type":') || trimmed.startsWith("[{\"type\"")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return extractMessageText(parsed);
      } catch {}
    }
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (
          part &&
          typeof part === "object" &&
          "text" in part &&
          typeof (part as any).text === "string"
        ) {
          return (part as any).text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function formatMessageTimestamp(timestamp?: number): string {
  if (!timestamp) return "";
  const d = new Date(timestamp);
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();

  const timeStr = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (isToday) {
    return timeStr;
  }
  const month = d.getMonth() + 1;
  const day = d.getDate();
  return `${month}/${day} ${timeStr}`;
}

export function ChatTab({
  dark,
  onSuspendBlurCollapse,
  onAgentActiveChange,
}: {
  dark: boolean;
  onSuspendBlurCollapse: (suspended: boolean) => void;
  onAgentActiveChange?: (active: boolean) => void;
}) {
  const { t, language } = useTranslation();
  const [bootstrap, setBootstrap] = useState<NotchChatBootstrap | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<CliAgentId | "">(() =>
    (readStorage(SELECTED_AGENT_STORAGE_KEY, "") as CliAgentId | ""),
  );
  const [conversationId, setConversationId] = useState<string | null>(() =>
    readStorage(ACTIVE_CHAT_STORAGE_KEY) || null,
  );
  const [selectedProject, setSelectedProject] = useState<string>(() =>
    readStorage(SELECTED_PROJECT_STORAGE_KEY, ""),
  );
  const [selectedModel, setSelectedModel] = useState<string>(() =>
    readStorage(SELECTED_MODEL_STORAGE_KEY, ""),
  );
  const [thinkingLevel, setThinkingLevel] = useState<string>(() =>
    readStorage(THINKING_LEVEL_STORAGE_KEY, "medium"),
  );
  const [permissionMode, setPermissionMode] = useState<NotchChatPermissionMode>(() => {
    const saved = readStorage(PERMISSION_MODE_STORAGE_KEY, "ask_before_changes");
    return saved === "request_review" || saved === "full_access"
      ? saved
      : "ask_before_changes";
  });
  const [runIntent, setRunIntent] = useState<"default" | "plan" | "goal">("default");
  const [extraProjects, setExtraProjects] = useState<string[]>([]);
  const [messages, setMessages] = useState<NotchChatMessage[]>([]);
  const [streamingContent, setStreamingContent] = useState("");
  const [liveTraceSteps, setLiveTraceSteps] = useState<TraceStep[]>([]);
  const [liveMutations, setLiveMutations] = useState<FileMutationRecord[]>([]);
  const [liveTodos, setLiveTodos] = useState<TodoItem[]>([]);
  const [todoExpanded, setTodoExpanded] = useState(false);
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [pendingApproval, setPendingApproval] =
    useState<PendingApprovalBanner | null>(null);
  const [approvalFeedback, setApprovalFeedback] = useState("");
  const [copiedApprovalCmd, setCopiedApprovalCmd] = useState(false);
  const [pendingQuestion, setPendingQuestion] =
    useState<PendingQuestionBanner | null>(null);
  const [questionCustomInput, setQuestionCustomInput] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Composer & inline edit state
  const [inputValue, setInputValue] = useState<string>(() =>
    readStorage(DRAFT_INPUT_STORAGE_KEY, ""),
  );
  const [attachments, setAttachments] = useState<NotchChatAttachment[]>([]);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editAttachments, setEditAttachments] = useState<NotchChatAttachment[]>([]);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  // Popover menus & search
  const [openMenu, setOpenMenu] = useState<
    "agent" | "project" | "model" | "effort" | "permission" | "history" | null
  >(null);
  const [modelQuery, setModelQuery] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const activeConvIdRef = useRef<string | null>(conversationId);
  const selectedAgentRef = useRef<CliAgentId | "">(selectedAgent);
  const selectedModelRef = useRef<string>(selectedModel);
  const streamingContentRef = useRef("");
  const liveTraceRef = useRef<TraceStep[]>([]);
  const liveMutationsRef = useRef<FileMutationRecord[]>([]);
  const liveThinkingRef = useRef("");
  const runStartedAtRef = useRef<number | null>(null);
  const isRunningRef = useRef(false);
  const skipNextLoadRef = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Persist draft text reliably on every keystroke
  useEffect(() => {
    writeStorage(DRAFT_INPUT_STORAGE_KEY, inputValue || null);
  }, [inputValue]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(88, Math.max(24, textareaRef.current.scrollHeight))}px`;
    }
  }, [inputValue]);

  useEffect(() => {
    activeConvIdRef.current = conversationId;
    writeStorage(ACTIVE_CHAT_STORAGE_KEY, conversationId);
  }, [conversationId]);

  useEffect(() => {
    selectedAgentRef.current = selectedAgent;
    writeStorage(SELECTED_AGENT_STORAGE_KEY, selectedAgent || null);
  }, [selectedAgent]);

  useEffect(() => {
    selectedModelRef.current = selectedModel;
  }, [selectedModel]);

  useEffect(() => {
    streamingContentRef.current = streamingContent;
  }, [streamingContent]);

  useEffect(() => {
    liveTraceRef.current = liveTraceSteps;
  }, [liveTraceSteps]);

  useEffect(() => {
    liveMutationsRef.current = liveMutations;
  }, [liveMutations]);

  useEffect(() => {
    runStartedAtRef.current = runStartedAt;
  }, [runStartedAt]);

  useEffect(() => {
    isRunningRef.current = isRunning;
    onAgentActiveChange?.(isRunning);
  }, [isRunning, onAgentActiveChange]);

  // Live run timer for active Thinking Trace accordion
  useEffect(() => {
    if (!isRunning || !runStartedAt) {
      setElapsedMs(0);
      return;
    }
    setElapsedMs(Date.now() - runStartedAt);
    const id = window.setInterval(() => {
      setElapsedMs(Date.now() - runStartedAt);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isRunning, runStartedAt]);

  // Esc handles local popovers / inline edit BEFORE collapsing Notch
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (openMenu) {
        e.preventDefault();
        setOpenMenu(null);
      } else if (editingMsgId) {
        e.preventDefault();
        setEditingMsgId(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [openMenu, editingMsgId]);

  const loadConversationMessages = useCallback(async (id: string) => {
    try {
      const convo = await window.electron?.getConversation?.(id);
      if (convo && Array.isArray(convo.messages)) {
        const mapped: NotchChatMessage[] = convo.messages
          .map((m: any, idx: number): NotchChatMessage | null => {
            if (m?.role !== "user" && m?.role !== "assistant") return null;
            const content = extractMessageText(m?.content);
            const hasTrace =
              (Array.isArray(m?.traceSteps) && m.traceSteps.length > 0) ||
              Boolean(m?.thinking) ||
              (Array.isArray(m?.toolCalls) && m.toolCalls.length > 0);
            if (!content.trim() && !hasTrace && (!m?.attachments || m.attachments.length === 0)) {
              return null;
            }
            return {
              id: typeof m?.id === "string" ? m.id : `${id}-${idx}`,
              role: m.role,
              content,
              thinking: typeof m?.thinking === "string" ? m.thinking : undefined,
              traceSteps: Array.isArray(m?.traceSteps) ? m.traceSteps : undefined,
              toolCalls: Array.isArray(m?.toolCalls) ? m.toolCalls : undefined,
              mutations: Array.isArray(m?.mutations) ? m.mutations : undefined,
              todos: Array.isArray(m?.todos) ? m.todos : undefined,
              attachments: Array.isArray(m?.attachments) ? m.attachments : undefined,
              intelligenceUiState: m?.intelligenceUiState,
              durationMs: typeof m?.durationMs === "number" ? m.durationMs : undefined,
              timestamp:
                typeof m?.timestamp === "number"
                  ? m.timestamp
                  : typeof m?.createdAt === "number"
                    ? m.createdAt
                    : Date.now(),
            };
          })
          .filter((x: NotchChatMessage | null): x is NotchChatMessage => x !== null);
        if (mapped.length > 0 || !isRunningRef.current) {
          setMessages(mapped);
        }
        const restoredTodos = latestTodoState(mapped as any);
        setLiveTodos(Array.isArray(restoredTodos) ? restoredTodos : []);
        if (typeof convo.agentId === "string" && convo.agentId) {
          const nextAgent = convo.agentId as CliAgentId;
          if (selectedAgentRef.current !== nextAgent) {
            selectedAgentRef.current = nextAgent;
            setSelectedAgent(nextAgent);
            writeStorage(SELECTED_AGENT_STORAGE_KEY, nextAgent);
            void refreshBootstrap(nextAgent);
          }
        }
        if (typeof convo.project === "string") setSelectedProject(convo.project);
        if (typeof convo.model === "string" && convo.model) setSelectedModel(convo.model);
        if (
          convo.mode === "request_review" ||
          convo.mode === "ask_before_changes" ||
          convo.mode === "full_access"
        ) {
          setPermissionMode(convo.mode);
        }
      }
      const snap = await window.electron?.getSessionSnapshot?.(id, { hydrate: true });
      if (snap) {
        isRunningRef.current = true;
        setIsRunning(true);
        const startedAt = snap.startedAt || Date.now();
        runStartedAtRef.current = startedAt;
        setRunStartedAt(startedAt);
        const remoteMsgs = (snap as any).__remoteLive?.messages;
        if (Array.isArray(remoteMsgs) && remoteMsgs.length > 0) {
          const liveLast = remoteMsgs[remoteMsgs.length - 1];
          const hasTrailingLiveAssistant = liveLast?.role === "assistant";
          const completedPart = hasTrailingLiveAssistant
            ? remoteMsgs.slice(0, -1)
            : remoteMsgs;
          const hydratedCompleted: NotchChatMessage[] = completedPart
            .map((m: any, idx: number): NotchChatMessage | null => {
              if (m?.role !== "user" && m?.role !== "assistant") return null;
              const content = extractMessageText(m?.content);
              const hasTrace =
                (Array.isArray(m?.traceSteps) && m.traceSteps.length > 0) ||
                Boolean(m?.thinking) ||
                (Array.isArray(m?.toolCalls) && m.toolCalls.length > 0);
              if (!content.trim() && !hasTrace && (!m?.attachments || m.attachments.length === 0)) {
                return null;
              }
              return {
                id: typeof m?.id === "string" ? m.id : `${id}-live-${idx}`,
                role: m.role,
                content,
                thinking: typeof m?.thinking === "string" ? m.thinking : undefined,
                traceSteps: Array.isArray(m?.traceSteps) ? m.traceSteps : undefined,
                toolCalls: Array.isArray(m?.toolCalls) ? m.toolCalls : undefined,
                mutations: Array.isArray(m?.mutations) ? m.mutations : undefined,
                todos: Array.isArray(m?.todos) ? m.todos : undefined,
                attachments: Array.isArray(m?.attachments) ? m.attachments : undefined,
                intelligenceUiState: m?.intelligenceUiState,
                durationMs: typeof m?.durationMs === "number" ? m.durationMs : undefined,
                timestamp:
                  typeof m?.timestamp === "number"
                    ? m.timestamp
                    : typeof m?.createdAt === "number"
                      ? m.createdAt
                      : Date.now(),
              };
            })
            .filter((x: NotchChatMessage | null): x is NotchChatMessage => x !== null);
          if (hydratedCompleted.length > 0) {
            setMessages(hydratedCompleted);
          }
          if (hasTrailingLiveAssistant) {
            const steps = Array.isArray(liveLast.traceSteps) ? liveLast.traceSteps : [];
            const muts = Array.isArray(liveLast.mutations) ? liveLast.mutations : [];
            const text = extractMessageText(liveLast.content);
            const think = typeof liveLast.thinking === "string" ? liveLast.thinking : "";
            liveTraceRef.current = steps;
            liveMutationsRef.current = muts;
            streamingContentRef.current = text;
            liveThinkingRef.current = think;
            setLiveTraceSteps(steps);
            setLiveMutations(muts);
            setStreamingContent(text);
          }
        } else {
          if (snap.activeTool) {
            const toolStep: TraceStep = {
              id: `tool-snap-${snap.runId}`,
              type: "tool",
              toolCallId: snap.runId || "active",
              name: snap.activeTool,
              startTime: Date.now(),
            };
            liveTraceRef.current = [toolStep];
            setLiveTraceSteps([toolStep]);
          }
          if (snap.recentOutput) {
            streamingContentRef.current = snap.recentOutput;
            setStreamingContent(snap.recentOutput);
          }
        }
        const snapTodos = parseTodoItems(snap.todos);
        if (snapTodos) setLiveTodos(snapTodos);
      } else {
        isRunningRef.current = false;
        setIsRunning(false);
        runStartedAtRef.current = null;
        setRunStartedAt(null);
      }
    } catch {}
  }, []);

  const refreshBootstrap = useCallback(async (overrideAgentId?: CliAgentId) => {
    const api = window.electron?.constdive;
    if (!api?.getChatBootstrap) return;
    try {
      const requested =
        overrideAgentId ||
        (selectedAgentRef.current ? (selectedAgentRef.current as CliAgentId) : undefined);
      const data = await api.getChatBootstrap(requested);
      setBootstrap(data);

      const resolvedAgent = data.activeAgent || "";
      if (resolvedAgent !== selectedAgentRef.current) {
        selectedAgentRef.current = resolvedAgent;
        setSelectedAgent(resolvedAgent);
        writeStorage(SELECTED_AGENT_STORAGE_KEY, resolvedAgent || null);
      }

      setSelectedProject((prev) => prev || data.activeProject || "Outside Project");

      const models = Array.isArray(data.models) ? data.models : [];
      const currentModel = selectedModelRef.current;
      const modelValid = Boolean(currentModel && models.some((m) => m.id === currentModel));
      if (!modelValid) {
        const nextModel = data.activeModel || models[0]?.id || "";
        selectedModelRef.current = nextModel;
        setSelectedModel(nextModel);
        writeStorage(SELECTED_MODEL_STORAGE_KEY, nextModel || null);
      }

      if (data.defaultPermission) {
        setPermissionMode((prev) => prev || data.defaultPermission!);
      }
    } catch {}
  }, []);

  useEffect(() => {
    void refreshBootstrap();
  }, [refreshBootstrap]);

  useEffect(() => {
    const unsubHarness = window.electron?.constdive?.onHarnessStatusChanged?.(() => {
      void refreshBootstrap();
    });
    return () => {
      unsubHarness?.();
    };
  }, [refreshBootstrap]);

  useEffect(() => {
    if (!conversationId) return;
    if (skipNextLoadRef.current === conversationId) {
      skipNextLoadRef.current = null;
      return;
    }
    void loadConversationMessages(conversationId);
  }, [conversationId, loadConversationMessages]);

  const scrollToBottom = useCallback(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, []);

  useEffect(() => {
    if (!showScrollBottom) {
      scrollToBottom();
    }
  }, [
    messages.length,
    streamingContent,
    liveTraceSteps.length,
    liveMutations.length,
    liveTodos.length,
    pendingApproval,
    pendingQuestion,
    showScrollBottom,
    scrollToBottom,
  ]);

  // Live agent event subscription (1:1 parity with Const Harness App.tsx)
  useEffect(() => {
    const finishOpenThought = (now: number) => {
      const steps = liveTraceRef.current;
      const last = steps[steps.length - 1];
      if (!last || last.type !== "thought" || last.durationMs) return;
      const next = [...steps];
      next[next.length - 1] = {
        ...last,
        isStreaming: false,
        durationMs: last.startTime ? Math.max(1000, now - last.startTime) : 1000,
      };
      liveTraceRef.current = next;
      setLiveTraceSteps(next);
    };

    const archiveDraftCommentary = (explicitText?: string) => {
      const now = Date.now();
      const draft = typeof explicitText === "string" ? explicitText : streamingContentRef.current;
      if (!draft.trim()) {
        if (streamingContentRef.current) {
          streamingContentRef.current = "";
          setStreamingContent("");
        }
        return;
      }
      const archived = archiveAssistantCommentary(
        { content: draft, traceSteps: liveTraceRef.current },
        draft,
        now,
      );
      liveTraceRef.current = archived.traceSteps || [];
      setLiveTraceSteps(liveTraceRef.current);
      streamingContentRef.current = "";
      setStreamingContent("");
    };

    const unsubAgent = window.electron?.onAgentEvent?.((ev: AgentStreamEvent) => {
      if (!ev || !activeConvIdRef.current || ev.conversationId !== activeConvIdRef.current) {
        return;
      }
      const now = Date.now();
      if (
        ev.type === "commentary" ||
        ev.type === "tool_call" ||
        ev.type === "ask_question" ||
        ev.type === "error"
      ) {
        archiveDraftCommentary(ev.type === "commentary" ? ev.content : undefined);
      }

      switch (ev.type as string) {
        case "thinking": {
          const chunk = ev.thinking || ev.content || "";
          if (!chunk) break;
          liveThinkingRef.current += chunk;
          const next = [...liveTraceRef.current];
          const last = next[next.length - 1];
          if (last && last.type === "thought") {
            next[next.length - 1] = {
              ...last,
              content: (last.content || "") + chunk,
            };
          } else {
            next.push({
              id: `thought_${now}_${next.length}`,
              type: "thought",
              content: chunk,
              startTime: now,
            });
          }
          liveTraceRef.current = next;
          setLiveTraceSteps(next);
          break;
        }
        case "token": {
          const chunk = ev.token ?? ev.content ?? "";
          if (chunk) {
            finishOpenThought(now);
            streamingContentRef.current += chunk;
            setStreamingContent(streamingContentRef.current);
          }
          break;
        }
        case "token_reset": {
          streamingContentRef.current = "";
          setStreamingContent("");
          break;
        }
        case "commentary": {
          break;
        }
        case "tool_call": {
          finishOpenThought(now);
          const callId = ev.toolCallId || `call_${now}`;
          const name = ev.toolName || "tool";
          if (!liveTraceRef.current.some((s) => s.type === "tool" && s.toolCallId === callId)) {
            const next: TraceStep[] = [
              ...liveTraceRef.current,
              {
                id: callId,
                type: "tool",
                toolCallId: callId,
                name,
                args: ev.args,
                startTime: now,
              },
            ];
            liveTraceRef.current = next;
            setLiveTraceSteps(next);
          }
          break;
        }
        case "tool_result": {
          if (ev.toolCallId) {
            const next = liveTraceRef.current.map((s) =>
              s.type === "tool" && (s.toolCallId === ev.toolCallId || s.id === ev.toolCallId)
                ? {
                    ...s,
                    result: ev.result ?? "done",
                    isError: Boolean(ev.isError),
                    durationMs: s.startTime ? now - s.startTime : undefined,
                  }
                : s,
            );
            liveTraceRef.current = next;
            setLiveTraceSteps(next);
            setPendingQuestion((prev) =>
              prev && prev.toolCallId === ev.toolCallId ? null : prev,
            );
          }
          break;
        }
        case "file_mutation": {
          if (ev.record) {
            const nextMutations = [...liveMutationsRef.current, ev.record];
            liveMutationsRef.current = nextMutations;
            setLiveMutations(nextMutations);
            const nextSteps = attachFileMutation(liveTraceRef.current, ev.record, ev.toolCallId);
            liveTraceRef.current = nextSteps;
            setLiveTraceSteps(nextSteps);
          }
          break;
        }
        case "todo_update": {
          const parsed = parseTodoItems(ev.todos);
          if (parsed) setLiveTodos(parsed);
          break;
        }
        case "approval_request": {
          const approvalId = ev.approvalId || ev.id || ev.toolCallId;
          if (approvalId) {
            setApprovalFeedback("");
            setPendingApproval({
              approvalId,
              toolCallId: ev.toolCallId,
              toolName: ev.toolName || "tool",
              command: ev.command,
              description: ev.description || ev.reason,
              targetFile: (ev as any).targetFile || (ev as any).filePath,
              cwd: ev.cwd,
              args: ev.args,
            });
          }
          break;
        }
        case "approval_resolved": {
          const resolvedId = ev.approvalId || ev.id;
          setPendingApproval((prev) =>
            prev && (!resolvedId || prev.approvalId === resolvedId) ? null : prev,
          );
          break;
        }
        case "ask_question": {
          finishOpenThought(now);
          if (ev.toolCallId && Array.isArray(ev.questions) && ev.questions.length > 0) {
            if (!liveTraceRef.current.some((s) => s.type === "tool" && s.toolCallId === ev.toolCallId)) {
              const next: TraceStep[] = [
                ...liveTraceRef.current,
                {
                  id: ev.toolCallId,
                  type: "tool",
                  toolCallId: ev.toolCallId,
                  name: "ask_question",
                  args: { questions: ev.questions },
                  startTime: now,
                },
              ];
              liveTraceRef.current = next;
              setLiveTraceSteps(next);
            }
            setQuestionCustomInput("");
            setPendingQuestion({
              toolCallId: ev.toolCallId,
              questions: ev.questions,
            });
          }
          break;
        }
        case "steer_message": {
          const steerMsg = (ev as any).message;
          if (steerMsg) {
            finishOpenThought(now);
            const hasLiveAssistant =
              Boolean(streamingContentRef.current.trim()) ||
              liveTraceRef.current.length > 0 ||
              liveMutationsRef.current.length > 0 ||
              Boolean(liveThinkingRef.current);
            const snapContent = streamingContentRef.current;
            const snapThinking = liveThinkingRef.current || undefined;
            const snapSteps = [...liveTraceRef.current];
            const snapMuts = [...liveMutationsRef.current];
            const steeredUser: NotchChatMessage = {
              id: steerMsg.id || `steer_${now}`,
              role: "user",
              content: extractMessageText(steerMsg.content),
              attachments: Array.isArray(steerMsg.attachments) ? steerMsg.attachments : undefined,
              timestamp: steerMsg.timestamp || now,
            };
            setMessages((prev) => {
              const next = [...prev];
              if (hasLiveAssistant) {
                next.push({
                  id: `msg_${now}_assistant`,
                  role: "assistant",
                  content: snapContent,
                  thinking: snapThinking,
                  traceSteps: snapSteps,
                  mutations: snapMuts,
                  timestamp: now,
                });
              }
              next.push(steeredUser);
              return next;
            });
            streamingContentRef.current = "";
            liveTraceRef.current = [];
            liveMutationsRef.current = [];
            liveThinkingRef.current = "";
            setStreamingContent("");
            setLiveTraceSteps([]);
            setLiveMutations([]);
          }
          break;
        }
        case "error": {
          finishOpenThought(now);
          setErrorMsg(ev.error || "Agent error");
          isRunningRef.current = false;
          setIsRunning(false);
          runStartedAtRef.current = null;
          setRunStartedAt(null);
          break;
        }
        case "done": {
          finishOpenThought(now);
          const finalContent = ev.fullContent || streamingContentRef.current || "";
          const durationMs = runStartedAtRef.current ? now - runStartedAtRef.current : undefined;
          const snapSteps = [...liveTraceRef.current];
          const snapMuts = [...liveMutationsRef.current];
          const snapThinking = liveThinkingRef.current || undefined;
          if (finalContent || snapSteps.length > 0 || snapMuts.length > 0 || snapThinking) {
            const doneMsg: NotchChatMessage = {
              id: `msg_${now}_assistant`,
              role: "assistant",
              content: finalContent,
              thinking: snapThinking,
              traceSteps: snapSteps,
              mutations: snapMuts,
              durationMs,
              timestamp: now,
            };
            setMessages((prev) => [...prev, doneMsg]);
          }
          streamingContentRef.current = "";
          liveTraceRef.current = [];
          liveMutationsRef.current = [];
          liveThinkingRef.current = "";
          runStartedAtRef.current = null;
          isRunningRef.current = false;
          setStreamingContent("");
          setLiveTraceSteps([]);
          setLiveMutations([]);
          setIsRunning(false);
          setRunStartedAt(null);
          setPendingApproval(null);
          break;
        }
      }
    });

    const unsubStarted = window.electron?.onSessionStarted?.((data) => {
      if (data?.conversationId && data.conversationId === activeConvIdRef.current) {
        const startedAt = data.startedAt || Date.now();
        isRunningRef.current = true;
        runStartedAtRef.current = startedAt;
        setIsRunning(true);
        setRunStartedAt(startedAt);
        setErrorMsg(null);
      }
    });

    const unsubEnded = window.electron?.onSessionEnded?.((data) => {
      if (data?.conversationId && data.conversationId === activeConvIdRef.current) {
        isRunningRef.current = false;
        runStartedAtRef.current = null;
        streamingContentRef.current = "";
        liveTraceRef.current = [];
        liveMutationsRef.current = [];
        liveThinkingRef.current = "";
        setIsRunning(false);
        setRunStartedAt(null);
        setPendingApproval(null);
        setStreamingContent("");
        setLiveTraceSteps([]);
        setLiveMutations([]);
        void loadConversationMessages(data.conversationId);
        void refreshBootstrap();
      }
    });

    const unsubConvos = window.electron?.onConversationsChanged?.((data) => {
      void refreshBootstrap();
      if (
        !isRunningRef.current &&
        activeConvIdRef.current &&
        (!data?.conversationId || data.conversationId === activeConvIdRef.current)
      ) {
        void loadConversationMessages(activeConvIdRef.current);
      }
    });

    return () => {
      unsubAgent?.();
      unsubStarted?.();
      unsubEnded?.();
      unsubConvos?.();
    };
  }, [loadConversationMessages, refreshBootstrap]);

  const projectList = useMemo(() => {
    const merged = new Set<string>();
    for (const p of bootstrap?.projects ?? []) {
      if (p && p !== "Outside Project") merged.add(p);
    }
    if (selectedProject && selectedProject !== "Outside Project") {
      merged.add(selectedProject);
    }
    for (const p of extraProjects) {
      if (p && p !== "Outside Project") merged.add(p);
    }
    return Array.from(merged);
  }, [bootstrap?.projects, extraProjects, selectedProject]);

  const availableAgents = useMemo<NotchChatAgentOption[]>(
    () => bootstrap?.availableAgents ?? [],
    [bootstrap?.availableAgents],
  );

  const activeAgentObj = useMemo<NotchChatAgentOption | null>(() => {
    if (availableAgents.length === 0) return null;
    const targetId = selectedAgent || bootstrap?.activeAgent;
    return (
      availableAgents.find((a) => a.id === targetId) || availableAgents[0] || null
    );
  }, [availableAgents, selectedAgent, bootstrap?.activeAgent]);

  const modelList = useMemo<NotchChatModelOption[]>(
    () => bootstrap?.models ?? [],
    [bootstrap?.models],
  );

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return modelList;
    return modelList.filter(
      (m) =>
        m.displayName.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        (m.providerName || m.provider || "").toLowerCase().includes(q),
    );
  }, [modelList, modelQuery]);

  const activeModelObj = useMemo(
    () => modelList.find((m) => m.id === selectedModel),
    [modelList, selectedModel],
  );

  const supportedThinkingLevels = useMemo<string[]>(() => {
    if (activeModelObj?.supportsThinking === false) return [];
    const custom = activeModelObj?.thinkingLevels;
    if (Array.isArray(custom) && custom.length > 0) {
      return Array.from(new Set(custom.map((l) => String(l).toLowerCase())));
    }
    return [...DEFAULT_THINKING_LEVELS];
  }, [activeModelObj]);

  const liveStepsForTrace = useMemo<TraceStep[]>(() => {
    if (!streamingContent) return liveTraceSteps;
    return [
      ...liveTraceSteps,
      { id: "live_draft", type: "commentary", content: streamingContent, isStreaming: true },
    ];
  }, [liveTraceSteps, streamingContent]);

  useEffect(() => {
    if (supportedThinkingLevels.length > 0 && !supportedThinkingLevels.includes(thinkingLevel)) {
      const next =
        (activeModelObj?.defaultThinkingLevel &&
        supportedThinkingLevels.includes(activeModelObj.defaultThinkingLevel)
          ? activeModelObj.defaultThinkingLevel
          : supportedThinkingLevels.includes("medium")
            ? "medium"
            : supportedThinkingLevels[0]) || "medium";
      setThinkingLevel(next);
      writeStorage(THINKING_LEVEL_STORAGE_KEY, next);
    }
  }, [supportedThinkingLevels, thinkingLevel, activeModelObj]);

  const slashMatch = useMemo(() => {
    if (!inputValue.startsWith("/") || inputValue.includes(" ") || inputValue.includes("\n")) {
      return [];
    }
    return filterBuiltinSlashCommands(inputValue.slice(1));
  }, [inputValue]);

  const handleApplySlashCommand = (cmd: BuiltinSlashCommand) => {
    if (cmd.id === "plan") {
      setRunIntent((prev) => (prev === "plan" ? "default" : "plan"));
      setInputValue("");
      return;
    }
    if (cmd.id === "goal") {
      setRunIntent((prev) => (prev === "goal" ? "default" : "goal"));
      setInputValue("");
      return;
    }
    if (cmd.id === "compact" && conversationId) {
      setInputValue("/compact");
      return;
    }
    setInputValue(`${cmd.command} `);
    textareaRef.current?.focus();
  };

  const handleSelectProject = (proj: string) => {
    setSelectedProject(proj);
    setOpenMenu(null);
    writeStorage(SELECTED_PROJECT_STORAGE_KEY, proj);
  };

  const handleBrowseFolder = async () => {
    setOpenMenu(null);
    onSuspendBlurCollapse(true);
    try {
      const picked = await window.electron?.constdive?.chatBrowseProject?.();
      if (picked) {
        setExtraProjects((prev) => (prev.includes(picked) ? prev : [picked, ...prev]));
        setSelectedProject(picked);
        writeStorage(SELECTED_PROJECT_STORAGE_KEY, picked);
      }
    } finally {
      window.setTimeout(() => onSuspendBlurCollapse(false), 180);
    }
  };

  const handleSelectModel = (modelId: string) => {
    setSelectedModel(modelId);
    selectedModelRef.current = modelId;
    setOpenMenu(null);
    setModelQuery("");
    writeStorage(SELECTED_MODEL_STORAGE_KEY, modelId);
  };

  const handleSelectAgent = (agent: NotchChatAgentOption) => {
    setOpenMenu(null);
    if (activeAgentObj?.id === agent.id) return;
    skipNextLoadRef.current = null;
    activeConvIdRef.current = null;
    isRunningRef.current = false;
    runStartedAtRef.current = null;
    streamingContentRef.current = "";
    liveTraceRef.current = [];
    liveMutationsRef.current = [];
    liveThinkingRef.current = "";
    setConversationId(null);
    setMessages([]);
    setStreamingContent("");
    setLiveTraceSteps([]);
    setLiveMutations([]);
    setLiveTodos([]);
    setPendingApproval(null);
    setPendingQuestion(null);
    setEditingMsgId(null);
    setErrorMsg(null);
    setIsRunning(false);
    setRunStartedAt(null);
    selectedAgentRef.current = agent.id;
    setSelectedAgent(agent.id);
    writeStorage(SELECTED_AGENT_STORAGE_KEY, agent.id);
    selectedModelRef.current = "";
    setSelectedModel("");
    writeStorage(SELECTED_MODEL_STORAGE_KEY, null);
    void refreshBootstrap(agent.id);
  };

  const handleSelectThinkingLevel = (lvl: string) => {
    setThinkingLevel(lvl);
    setOpenMenu(null);
    writeStorage(THINKING_LEVEL_STORAGE_KEY, lvl);
  };

  const handleSelectPermissionMode = async (next: NotchChatPermissionMode) => {
    setPermissionMode(next);
    setOpenMenu(null);
    writeStorage(PERMISSION_MODE_STORAGE_KEY, next);
    if (conversationId && window.electron?.updateMode) {
      await window.electron.updateMode({ conversationId, mode: next }).catch(() => {});
    }
  };

  const handleNewChat = () => {
    skipNextLoadRef.current = null;
    activeConvIdRef.current = null;
    isRunningRef.current = false;
    runStartedAtRef.current = null;
    streamingContentRef.current = "";
    liveTraceRef.current = [];
    liveMutationsRef.current = [];
    liveThinkingRef.current = "";
    setConversationId(null);
    setMessages([]);
    setStreamingContent("");
    setLiveTraceSteps([]);
    setLiveMutations([]);
    setLiveTodos([]);
    setPendingApproval(null);
    setPendingQuestion(null);
    setEditingMsgId(null);
    setErrorMsg(null);
    setIsRunning(false);
    setRunStartedAt(null);
    setOpenMenu(null);
  };

  const handlePickConversation = (item: NotchChatConversationSummary) => {
    setOpenMenu(null);
    skipNextLoadRef.current = null;
    isRunningRef.current = false;
    runStartedAtRef.current = null;
    streamingContentRef.current = "";
    liveTraceRef.current = [];
    liveMutationsRef.current = [];
    liveThinkingRef.current = "";
    setStreamingContent("");
    setLiveTraceSteps([]);
    setLiveMutations([]);
    setLiveTodos([]);
    setPendingApproval(null);
    setPendingQuestion(null);
    setEditingMsgId(null);
    setErrorMsg(null);
    setConversationId(item.id);
    activeConvIdRef.current = item.id;
    if (item.project) setSelectedProject(item.project);
    if (item.model) setSelectedModel(item.model);
    if (item.mode) setPermissionMode(item.mode);
  };

  const handleAddFiles = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;
    const room = MAX_NOTCH_ATTACHMENTS - attachments.length;
    if (room <= 0) return;
    const parsed = await parseNotchAttachments(
      Array.from(files).slice(0, room),
      conversationId ?? undefined,
    );
    if (parsed.length > 0) {
      setAttachments((prev) => [...prev, ...parsed]);
    }
  };

  const handlePickFilesClick = () => {
    onSuspendBlurCollapse(true);
    fileInputRef.current?.click();
    window.setTimeout(() => onSuspendBlurCollapse(false), 800);
  };

  const handleSend = async (override?: {
    prompt?: string;
    attachments?: NotchChatAttachment[];
    editFromIndex?: number;
  }) => {
    const rawPrompt = override ? override.prompt ?? "" : inputValue;
    const prompt = rawPrompt.trim();
    const outgoingAtts = override ? override.attachments ?? [] : attachments;
    if (!prompt && outgoingAtts.length === 0) return;

    const slash = parseBuiltinSlashCommand(prompt);
    let effectiveIntent = runIntent;
    let effectivePrompt = prompt;
    if (slash?.id === "plan") {
      effectiveIntent = "plan";
      setRunIntent("plan");
      if (!slash.args) {
        if (!override) setInputValue("");
        return;
      }
      effectivePrompt = slash.args;
    } else if (slash?.id === "goal") {
      effectiveIntent = "goal";
      setRunIntent("goal");
      if (!slash.args) {
        if (!override) setInputValue("");
        return;
      }
      effectivePrompt = slash.args;
    }

    setErrorMsg(null);
    setShowScrollBottom(false);

    if (!override) {
      setInputValue("");
      writeStorage(DRAFT_INPUT_STORAGE_KEY, null);
      setAttachments([]);
    } else {
      setEditingMsgId(null);
    }

    if (isRunning && conversationId && override?.editFromIndex === undefined && window.electron?.steerAgent) {
      const steerRes = await window.electron.steerAgent({
        conversationId,
        prompt: effectivePrompt,
        attachments: outgoingAtts,
      });
      if (!steerRes?.notRunning) {
        if (!steerRes?.success) {
          setErrorMsg("Failed to steer active run");
        }
        return;
      }
    }

    const optimisticUser: NotchChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: effectivePrompt,
      attachments: outgoingAtts.length > 0 ? outgoingAtts : undefined,
      timestamp: Date.now(),
    };

    setMessages((prev) => {
      const base =
        typeof override?.editFromIndex === "number" && override.editFromIndex >= 0
          ? prev.slice(0, override.editFromIndex)
          : prev;
      return [...base, optimisticUser];
    });
    streamingContentRef.current = "";
    liveTraceRef.current = [];
    liveMutationsRef.current = [];
    liveThinkingRef.current = "";
    setStreamingContent("");
    setLiveTraceSteps([]);
    setLiveMutations([]);

    const targetConvId =
      conversationId ??
      `conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (!conversationId) {
      skipNextLoadRef.current = targetConvId;
      activeConvIdRef.current = targetConvId;
      setConversationId(targetConvId);
    }

    const startedAt = Date.now();
    isRunningRef.current = true;
    runStartedAtRef.current = startedAt;
    setIsRunning(true);
    setRunStartedAt(startedAt);
    try {
      const res = await window.electron?.constdive?.chatSend?.({
        agentId: activeAgentObj?.id,
        conversationId: targetConvId,
        prompt: effectivePrompt,
        project: selectedProject || "Outside Project",
        model: selectedModel || undefined,
        thinkingLevel:
          supportedThinkingLevels.length > 0 && thinkingLevel !== "off"
            ? thinkingLevel
            : undefined,
        mode: permissionMode,
        runIntent: effectiveIntent,
        attachments: outgoingAtts.length > 0 ? outgoingAtts : undefined,
        editFromIndex: override?.editFromIndex,
      });
      if (!res?.success) {
        isRunningRef.current = false;
        runStartedAtRef.current = null;
        setIsRunning(false);
        setRunStartedAt(null);
        setErrorMsg(res?.error || "Failed to send message");
        return;
      }
      if (res.conversationId && res.conversationId !== targetConvId) {
        setConversationId(res.conversationId);
        activeConvIdRef.current = res.conversationId;
      }
      void refreshBootstrap();
    } catch (err) {
      isRunningRef.current = false;
      runStartedAtRef.current = null;
      setIsRunning(false);
      setRunStartedAt(null);
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAbort = async () => {
    if (!conversationId) return;
    await window.electron?.constdive?.chatAbort?.(conversationId);
    isRunningRef.current = false;
    runStartedAtRef.current = null;
    setIsRunning(false);
    setRunStartedAt(null);
  };

  const handleApprovalDecision = async (decision: NotchApprovalDecision) => {
    if (!pendingApproval || !conversationId) return;
    const id = pendingApproval.approvalId;
    const fb = decision === "deny" ? approvalFeedback.trim() || undefined : undefined;
    setPendingApproval(null);
    setApprovalFeedback("");
    if (decision === "full_access") {
      setPermissionMode("full_access");
      writeStorage(PERMISSION_MODE_STORAGE_KEY, "full_access");
    }
    await window.electron?.constdive?.respondApproval?.({
      conversationId,
      approvalId: id,
      decision,
      ...(fb ? { feedback: fb } : {}),
    });
  };

  const handleAnswerOption = async (optionValue: string) => {
    if (!pendingQuestion) return;
    const callId = pendingQuestion.toolCallId;
    setPendingQuestion(null);
    setQuestionCustomInput("");
    await window.electron?.constdive?.chatAnswerQuestion?.(callId, {
      selected: [optionValue],
      text: optionValue,
    });
  };

  const handleCopyText = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedMsgId(id);
    window.setTimeout(() => setCopiedMsgId((cur) => (cur === id ? null : cur)), 1400);
  };

  const handleIntelligenceStateChange = useCallback(
    (messageId: string, blockId: string, state: Record<string, unknown>) => {
      setMessages((prev) => updateIntelligenceUiState(prev, messageId, blockId, state));
      if (!conversationId || !window.electron?.getConversation || !window.electron?.saveConversation) {
        return;
      }
      void window.electron
        .getConversation(conversationId)
        .then((convo) => {
          if (!convo || !Array.isArray(convo.messages)) return;
          const nextStored = updateIntelligenceUiState(
            convo.messages,
            messageId,
            blockId,
            state,
          );
          return window.electron?.saveConversation?.({
            ...convo,
            messages: nextStored,
          });
        })
        .catch(() => {});
    },
    [conversationId],
  );

  // Strict Const Monochrome Studio Palette (only Enter/Send arrow uses #0066ff)
  const cardBg = dark ? "bg-[#222222]" : "bg-[#f4f4f5]";
  const innerBg = dark ? "bg-[#1a1a1a]" : "bg-[#e7e7eb]";
  const menuBg = dark ? "bg-[#1c1c1c] shadow-2xl" : "bg-white shadow-xl";
  const chipBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-[#e4e4e7]"
    : "bg-[#e4e4e7] hover:bg-[#dadadf] text-[#161616]";
  const activeMenuItem = dark ? "bg-[#383838] text-white" : "bg-[#e4e4e7] text-[#161616]";
  const userBubbleBg = dark
    ? "bg-[#2b2b2b] border-[#383838] text-white"
    : "bg-white border-[#e2e2e4] text-[#161616]";
  const primaryBtn = dark
    ? "bg-white text-[#161616] hover:bg-white/90"
    : "bg-[#161616] text-white hover:bg-[#262626]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";

  const effortLabel = (lvl: string) => {
    switch (lvl.toLowerCase()) {
      case "off":
        return t("constDive.chatEffortOff");
      case "minimal":
        return t("constDive.chatEffortMinimal");
      case "low":
        return t("constDive.chatEffortLow");
      case "medium":
        return t("constDive.chatEffortMedium");
      case "high":
        return t("constDive.chatEffortHigh");
      case "xhigh":
        return t("constDive.chatEffortXHigh");
      case "max":
        return t("constDive.chatEffortMax");
      default:
        return lvl;
    }
  };

  const completedTodoCount = liveTodos.filter((td) => td.status === "completed").length;
  const activeTodoItem = liveTodos.find((td) => td.status === "in_progress") || liveTodos[0];

  if (bootstrap === null) {
    return (
      <div className={`relative h-full rounded-2xl ${cardBg} p-4 flex items-center justify-center`}>
        <Loader2 className={`size-4 animate-spin ${textMuted}`} />
      </div>
    );
  }

  if (
    availableAgents.length === 0 &&
    !bootstrap.harnessConnected &&
    messages.length === 0 &&
    !streamingContent &&
    !isRunning
  ) {
    return (
      <div className={`relative h-full rounded-2xl ${cardBg} p-5 flex flex-col items-center justify-center gap-3 text-center`}>
        <div className={`size-10 rounded-full flex items-center justify-center ${innerBg}`}>
          <Bot className={`size-5 ${textMuted}`} />
        </div>
        <div className="space-y-1 max-w-[360px]">
          <div className={`text-[12.5px] font-medium ${textPrimary}`}>
            {t("constDive.chatUnconfiguredTitle")}
          </div>
          <div className={`text-[11px] leading-relaxed ${textMuted}`}>
            {t("constDive.chatUnconfiguredDesc")}
          </div>
        </div>
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => void refreshBootstrap()}
            className={`h-7 px-3 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer outline-none ${chipBg}`}
          >
            <RotateCcw className="size-3" />
            <span>{t("constDive.agentsRefresh")}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              void window.electron?.constdive?.openSettings?.("agents")
            }
            className={`h-7 px-3 rounded-lg text-[11px] font-medium cursor-pointer outline-none ${primaryBtn}`}
          >
            {t("constDive.openSettings")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative h-full rounded-2xl ${cardBg} p-2.5 flex flex-col gap-1.5`}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.dataTransfer?.files?.length) {
          e.preventDefault();
          void handleAddFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* 1. Compact Header: Agent + Project + Model + Effort | Permission Icon + History + New + Open */}
      <div className="flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1 min-w-0 flex-1">
          {activeAgentObj && (
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === "agent" ? null : "agent"))}
              title={t("constDive.chatAgentLabel")}
              className={`h-6 px-2 rounded-lg text-[10.5px] font-medium inline-flex items-center gap-1.5 max-w-[96px] shrink-0 transition-colors cursor-pointer outline-none ${chipBg}`}
            >
              <BrandLogo
                provider={activeAgentObj.providerBrand}
                className="size-3 shrink-0"
              />
              <span className="truncate">{activeAgentObj.shortName}</span>
              <ChevronDown className="size-2.5 shrink-0 opacity-60" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === "project" ? null : "project"))}
            className={`h-6 px-2 rounded-lg text-[10.5px] font-medium inline-flex items-center gap-1.5 max-w-[110px] transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            <Folder className={`size-3 shrink-0 ${textMuted}`} />
            <span className="truncate">
              {formatProjectLabel(selectedProject, t("constDive.chatOutsideProject"))}
            </span>
            <ChevronDown className="size-2.5 shrink-0 opacity-60" />
          </button>

          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === "model" ? null : "model"))}
            className={`h-6 px-2 rounded-lg text-[10.5px] font-medium inline-flex items-center gap-1.5 max-w-[155px] transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            <BrandLogo
              provider={activeModelObj?.provider || activeAgentObj?.providerBrand || "const-router"}
              className="size-3 shrink-0"
            />
            <span className="truncate">
              {activeModelObj?.displayName ||
                selectedModel ||
                t("constDive.chatSelectModel")}
            </span>
            <ChevronDown className="size-2.5 shrink-0 opacity-60" />
          </button>

          {supportedThinkingLevels.length > 0 && (
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === "effort" ? null : "effort"))}
              title={t("constDive.chatEffort")}
              className={`h-6 px-1.5 rounded-lg text-[10px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer outline-none ${chipBg}`}
            >
              <Brain className={`size-3 shrink-0 ${thinkingLevel === "off" ? textMuted : textPrimary}`} />
              <span>{effortLabel(thinkingLevel)}</span>
            </button>
          )}
        </div>

        {/* Right Icon Cluster: Permission Mode (next to History) + History + New + Open in Harness */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === "permission" ? null : "permission"))}
            title={
              permissionMode === "full_access"
                ? t("constDive.chatPermFullAccess")
                : permissionMode === "request_review"
                  ? t("constDive.chatPermRequestReview")
                  : t("constDive.chatPermAskBeforeChanges")
            }
            className={`size-6 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            {permissionMode === "full_access" ? (
              <ShieldAlert className="size-3.5 text-[#e79737]" />
            ) : permissionMode === "request_review" ? (
              <Eye className="size-3.5" />
            ) : (
              <Hand className="size-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === "history" ? null : "history"))}
            title={t("constDive.chatRecent")}
            className={`size-6 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            <History className="size-3.5" />
          </button>

          <button
            type="button"
            onClick={handleNewChat}
            title={t("constDive.chatNew")}
            className={`size-6 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            <SquarePen className="size-3.5" />
          </button>

          {conversationId && activeAgentObj?.id === "const-harness" && (
            <button
              type="button"
              onClick={() =>
                void window.electron?.constdive?.focusConversation?.(conversationId)
              }
              title={t("constDive.chatOpenInHarness")}
              className={`size-6 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
            >
              <ExternalLink className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Floating Header Popovers */}
      {openMenu === "agent" && (
        <div className={`absolute left-2.5 top-10 z-30 w-60 rounded-xl p-1.5 ${menuBg}`}>
          <div className={`px-2 py-1 text-[10px] font-medium ${textMuted}`}>
            {t("constDive.chatAgentLabel")}
          </div>
          <div className="flex flex-col gap-0.5">
            {availableAgents.map((agent) => {
              const active = agent.id === activeAgentObj?.id;
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => handleSelectAgent(agent)}
                  className={`w-full px-2 py-1.5 rounded-lg text-left inline-flex items-center gap-2 transition-colors cursor-pointer outline-none ${
                    active
                      ? activeMenuItem
                      : `${textPrimary} ${dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#f4f4f5]"}`
                  }`}
                >
                  <BrandLogo provider={agent.providerBrand} className="size-3.5 shrink-0" />
                  <span className="text-[11px] font-medium truncate flex-1">{agent.name}</span>
                  {active && <Check className="size-3 shrink-0" />}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                void window.electron?.constdive?.openSettings?.("agents");
              }}
              className={`mt-1 w-full px-2 py-1.5 rounded-lg text-left text-[10.5px] font-medium inline-flex items-center gap-2 transition-colors cursor-pointer outline-none ${textMuted} ${
                dark ? "hover:bg-[#2b2b2b] hover:text-white" : "hover:bg-[#f4f4f5] hover:text-[#161616]"
              }`}
            >
              <Bot className="size-3.5 shrink-0" />
              <span className="truncate">{t("constDive.chatManageAgents")}</span>
            </button>
          </div>
        </div>
      )}
      {openMenu === "project" && (
        <div className={`absolute left-2.5 top-10 z-30 w-64 rounded-xl p-1.5 ${menuBg}`}>
          <button
            type="button"
            onClick={() => void handleBrowseFolder()}
            className={`w-full px-2 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-2 transition-colors cursor-pointer outline-none ${textPrimary} ${
              dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#f4f4f5]"
            }`}
          >
            <FolderOpen className="size-3.5 shrink-0" />
            <span>{t("constDive.chatChooseFolder")}</span>
          </button>
          <ScrollArea className="max-h-44 mt-1">
            <div className="flex flex-col gap-0.5 pr-1">
              <button
                type="button"
                onClick={() => handleSelectProject("Outside Project")}
                className={`w-full px-2 py-1.5 rounded-lg text-left text-[11px] flex items-center justify-between transition-colors cursor-pointer outline-none ${
                  selectedProject === "" || selectedProject === "Outside Project"
                    ? activeMenuItem
                    : `${textPrimary} ${dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#f4f4f5]"}`
                }`}
              >
                <span>{t("constDive.chatOutsideProject")}</span>
                {(selectedProject === "" || selectedProject === "Outside Project") && (
                  <Check className="size-3 shrink-0" />
                )}
              </button>
              {projectList.map((proj) => {
                const active = selectedProject === proj;
                return (
                  <button
                    key={proj}
                    type="button"
                    onClick={() => handleSelectProject(proj)}
                    className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer outline-none ${
                      active
                        ? activeMenuItem
                        : `${textPrimary} ${dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#f4f4f5]"}`
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-medium truncate">
                        {formatProjectLabel(proj, t("constDive.chatOutsideProject"))}
                      </div>
                      <div className={`text-[9.5px] truncate ${textMuted}`}>{proj}</div>
                    </div>
                    {active && <Check className="size-3 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </ScrollArea>
        </div>
      )}

      {openMenu === "model" && (
        <div className={`absolute left-16 top-10 z-30 w-72 rounded-xl p-1.5 ${menuBg}`}>
          <div className={`flex items-center gap-1.5 px-2 h-7 rounded-lg mb-1 ${innerBg}`}>
            <Search className={`size-3 shrink-0 ${textMuted}`} />
            <input
              type="text"
              value={modelQuery}
              onChange={(e) => setModelQuery(e.target.value)}
              placeholder={t("constDive.chatSearchModels")}
              autoFocus
              className={`flex-1 bg-transparent text-[11px] outline-none ${textPrimary}`}
            />
          </div>
          <ScrollArea className="max-h-52">
            <div className="flex flex-col gap-0.5 pr-1">
              {filteredModels.map((model) => {
                const active = model.id === selectedModel;
                return (
                  <button
                    key={model.id}
                    type="button"
                    onClick={() => handleSelectModel(model.id)}
                    className={`w-full px-2 py-1.5 rounded-lg text-left inline-flex items-center gap-2 transition-colors cursor-pointer outline-none ${
                      active
                        ? activeMenuItem
                        : `${textPrimary} ${dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#f4f4f5]"}`
                    }`}
                  >
                    <BrandLogo
                      provider={model.provider || "const-router"}
                      className="size-3.5 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-medium truncate">
                        {model.displayName}
                      </div>
                      <div className={`text-[9.5px] truncate ${textMuted}`}>
                        {model.providerName || model.provider || model.id}
                      </div>
                    </div>
                    {active && <Check className="size-3 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </ScrollArea>
        </div>
      )}

      {openMenu === "effort" && (
        <div className={`absolute left-52 top-10 z-30 w-44 rounded-xl p-1.5 ${menuBg}`}>
          <div className={`px-2 py-1 text-[10px] font-medium ${textMuted}`}>
            {t("constDive.chatEffort")}
          </div>
          <div className="flex flex-col gap-0.5">
            {supportedThinkingLevels.map((lvl) => {
              const active = thinkingLevel === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => handleSelectThinkingLevel(lvl)}
                  className={`w-full px-2 py-1.5 rounded-lg text-left text-[11px] flex items-center justify-between transition-colors cursor-pointer outline-none ${
                    active
                      ? activeMenuItem
                      : `${textPrimary} ${dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#f4f4f5]"}`
                  }`}
                >
                  <span>{effortLabel(lvl)}</span>
                  {active && <Check className="size-3 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {openMenu === "permission" && (
        <div className={`absolute right-10 top-10 z-30 w-64 rounded-xl p-1.5 ${menuBg}`}>
          <div className={`px-2 py-1 text-[10px] font-medium ${textMuted}`}>
            {t("constDive.chatPermission")}
          </div>
          {(
            [
              [
                "request_review",
                Eye,
                t("constDive.chatPermRequestReview"),
                t("constDive.chatPermRequestReviewDesc"),
                "",
              ],
              [
                "ask_before_changes",
                Hand,
                t("constDive.chatPermAskBeforeChanges"),
                t("constDive.chatPermAskBeforeChangesDesc"),
                "",
              ],
              [
                "full_access",
                ShieldAlert,
                t("constDive.chatPermFullAccess"),
                t("constDive.chatPermFullAccessDesc"),
                "text-[#e79737]",
              ],
            ] as const
          ).map(([id, Icon, title, desc, iconTint]) => {
            const active = permissionMode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => void handleSelectPermissionMode(id)}
                className={`w-full p-2 rounded-lg flex items-start gap-2 text-left transition-colors cursor-pointer outline-none ${
                  active
                    ? activeMenuItem
                    : `${textPrimary} ${dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#f4f4f5]"}`
                }`}
              >
                <Icon className={`size-3.5 shrink-0 mt-0.5 ${iconTint || textPrimary}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium">{title}</div>
                  <div className={`text-[10px] leading-snug ${textMuted}`}>{desc}</div>
                </div>
                {active && <Check className="size-3 shrink-0 mt-0.5" />}
              </button>
            );
          })}
        </div>
      )}

      {openMenu === "history" && (
        <div className={`absolute right-2.5 top-10 z-30 w-64 rounded-xl p-1.5 ${menuBg}`}>
          <ScrollArea className="max-h-48">
            <div className="flex flex-col gap-0.5 pr-1">
              {(bootstrap?.recentConversations ?? []).map((item) => {
                const active = item.id === conversationId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handlePickConversation(item)}
                    className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer outline-none ${
                      active
                        ? activeMenuItem
                        : `${textPrimary} ${dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#f4f4f5]"}`
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-medium truncate">{item.title}</div>
                      {item.project && (
                        <div className={`text-[9.5px] truncate ${textMuted}`}>
                          {formatProjectLabel(item.project, t("constDive.chatOutsideProject"))}
                        </div>
                      )}
                    </div>
                    {active && <Check className="size-3 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </ScrollArea>
        </div>
      )}

      {/* 2. Collapsible To-Do Bar */}
      {liveTodos.length > 0 && (
        <div className={`rounded-xl ${innerBg} px-2.5 py-1.5 shrink-0`}>
          <button
            type="button"
            onClick={() => setTodoExpanded((v) => !v)}
            className="w-full flex items-center gap-2 text-left cursor-pointer outline-none"
          >
            <ListChecks className={`size-3.5 shrink-0 ${textMuted}`} />
            <span className={`text-[10.5px] font-medium tabular-nums shrink-0 ${textPrimary}`}>
              {completedTodoCount}/{liveTodos.length}
            </span>
            <span className={`text-[10.5px] truncate flex-1 ${textMuted}`}>
              {activeTodoItem?.content || activeTodoItem?.task || activeTodoItem?.title || t("constDive.chatTodos")}
            </span>
            <div className={`w-14 h-1 rounded-full overflow-hidden shrink-0 ${dark ? "bg-[#2b2b2b]" : "bg-[#d4d4d8]"}`}>
              <div
                className={`h-full rounded-full transition-all duration-300 ${dark ? "bg-white/80" : "bg-[#161616]"}`}
                style={{
                  width: `${liveTodos.length ? Math.round((completedTodoCount / liveTodos.length) * 100) : 0}%`,
                }}
              />
            </div>
            {todoExpanded ? (
              <ChevronDown className={`size-3 shrink-0 ${textMuted}`} />
            ) : (
              <ChevronRight className={`size-3 shrink-0 ${textMuted}`} />
            )}
          </button>

          {todoExpanded && (
            <ScrollArea className="max-h-24 mt-1.5">
              <div className="flex flex-col gap-1 pr-1">
                {liveTodos.map((td, idx) => (
                  <div key={td.id || idx} className="flex items-start gap-1.5 text-[10.5px]">
                    {td.status === "completed" ? (
                      <Check className="size-3 mt-0.5 shrink-0 text-emerald-500" />
                    ) : td.status === "in_progress" ? (
                      <Loader2 className={`size-3 mt-0.5 shrink-0 animate-spin ${textPrimary}`} />
                    ) : (
                      <Circle className={`size-3 mt-0.5 shrink-0 ${textMuted}`} />
                    )}
                    <span
                      className={`break-words leading-snug ${
                        td.status === "completed" ? `${textMuted} line-through` : textPrimary
                      }`}
                    >
                      {td.content || td.task || td.title}
                    </span>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </div>
      )}

      {/* 3. Scrollable Message Stream */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <ScrollArea
          ref={scrollAreaRef}
          className="flex-1 min-h-0"
          onClick={() => openMenu && setOpenMenu(null)}
          onScrollCapture={(e) => {
            const el = e.currentTarget.querySelector("[data-radix-scroll-area-viewport]") as HTMLElement | null;
            if (!el) return;
            const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
            setShowScrollBottom(distFromBottom > 48);
          }}
        >
          <div className="flex flex-col gap-3 pr-2 py-1 select-text">
            {messages.length === 0 && !streamingContent && !isRunning && (
              (!activeAgentObj || activeAgentObj.id === "const-harness") &&
              bootstrap?.harnessConnected === false ? (
                <div className="py-12 px-5 flex flex-col items-center justify-center gap-2.5 text-center">
                  <div className={`text-[12px] font-medium ${textPrimary}`}>
                    {t("constDive.chatHarnessOfflineTitle")}
                  </div>
                  <div className={`text-[11px] leading-relaxed max-w-[360px] ${textMuted}`}>
                    {t("constDive.chatHarnessOfflineDesc")}
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void refreshBootstrap()}
                      className={`h-6 px-2.5 rounded-lg text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer outline-none ${chipBg}`}
                    >
                      <RotateCcw className="size-3" />
                      <span>{t("constDive.agentsRefresh")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void window.electron?.constdive?.openSettings?.("agents")
                      }
                      className={`h-6 px-2.5 rounded-lg text-[10.5px] font-medium cursor-pointer outline-none ${primaryBtn}`}
                    >
                      {t("constDive.chatOpenAgentsSettings")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="py-16 px-6 text-center flex flex-col items-center justify-center gap-1.5">
                  <div className={`text-[11.5px] leading-relaxed ${textMuted}`}>
                    {t("constDive.chatEmptyHint")}
                  </div>
                </div>
              )
            )}

            {messages.map((msg, idx) => {
              if (msg.role === "user") {
                const isEditing = editingMsgId === msg.id;
                if (isEditing) {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className={`w-[88%] rounded-2xl p-2 flex flex-col gap-1.5 ${innerBg}`}>
                        <textarea
                          rows={2}
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              void handleSend({
                                prompt: editText,
                                attachments: editAttachments,
                                editFromIndex: idx,
                              });
                            }
                          }}
                          autoFocus
                          className={`w-full bg-transparent resize-none text-[11.5px] leading-relaxed outline-none ${textPrimary}`}
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingMsgId(null)}
                            className={`h-6 px-2.5 rounded-lg text-[10.5px] font-medium cursor-pointer outline-none ${chipBg}`}
                          >
                            {t("constDive.chatCancel")}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleSend({
                                prompt: editText,
                                attachments: editAttachments,
                                editFromIndex: idx,
                              })
                            }
                            className={`h-6 px-2.5 rounded-lg text-[10.5px] font-medium cursor-pointer outline-none ${primaryBtn}`}
                          >
                            {t("constDive.chatSaveAndSend")}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={msg.id} className="group flex flex-col items-end gap-1">
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 justify-end max-w-[85%]">
                        {msg.attachments.map((att) =>
                          att.type === "image" && (att.url || att.base64) ? (
                            <img
                              key={att.id}
                              src={att.url || att.base64}
                              alt={att.name}
                              className="h-14 w-14 object-cover rounded-lg"
                            />
                          ) : (
                            <div
                              key={att.id}
                              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] ${innerBg} ${textPrimary}`}
                            >
                              <FileIcon filename={att.name} className="size-3 shrink-0" />
                              <span className="max-w-[130px] truncate">{att.name}</span>
                            </div>
                          ),
                        )}
                      </div>
                    )}

                    {msg.content.trim().length > 0 && (
                      <div
                        className={`max-w-[86%] rounded-2xl rounded-tr-[2px] border px-3.5 py-2 ${userBubbleBg}`}
                      >
                        <MarkdownContent
                          content={msg.content}
                          variant="user"
                          className="text-[11.5px] leading-relaxed"
                          onOpenFilePreview={(p) => void window.electron?.openPath?.(p)}
                          onOpenBrowser={(u) => void window.electron?.openExternal?.(u)}
                        />
                      </div>
                    )}

                    <div className="flex items-center gap-1 pr-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto">
                      {msg.timestamp ? (
                        <span className={`text-[10.5px] font-sans tabular-nums mr-1 ${textMuted}`}>
                          {formatMessageTimestamp(msg.timestamp)}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => handleCopyText(msg.id, msg.content)}
                        title={t("constDive.chatCopy")}
                        className={`p-1 rounded-md cursor-pointer outline-none ${textMuted} ${
                          dark ? "hover:bg-[#2b2b2b] hover:text-white" : "hover:bg-[#e4e4e7] hover:text-[#161616]"
                        }`}
                      >
                        {copiedMsgId === msg.id ? (
                          <Check className="size-3 text-emerald-500" />
                        ) : (
                          <Copy className="size-3" />
                        )}
                      </button>
                      {!isRunning && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMsgId(msg.id);
                            setEditText(msg.content);
                            setEditAttachments(msg.attachments || []);
                          }}
                          title={t("constDive.chatEdit")}
                          className={`p-1 rounded-md cursor-pointer outline-none ${textMuted} ${
                            dark ? "hover:bg-[#2b2b2b] hover:text-white" : "hover:bg-[#e4e4e7] hover:text-[#161616]"
                          }`}
                        >
                          <Pencil className="size-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              // Assistant Message (Trace + Markdown + Intelligence UI + Hover Actions + Timestamp)
              const isLastAssistant = idx === messages.length - 1;
              return (
                <div key={msg.id} className="group flex flex-col gap-1.5 min-w-0">
                  <div className="[&_[data-working-toggle]]:text-[11.5px] [&_[data-working-process]]:text-[11.5px]">
                    <ExecutionTrace
                      thinking={msg.thinking}
                      toolCalls={msg.toolCalls}
                      traceSteps={msg.traceSteps}
                      mutations={msg.mutations}
                      isExecuting={false}
                      durationMs={msg.durationMs}
                      onOpenFilePreview={(p) => void window.electron?.openPath?.(p)}
                      onOpenBrowser={(u) => void window.electron?.openExternal?.(u)}
                    />
                  </div>

                  {msg.content && (
                    <div className="px-0.5 min-w-0 text-[12px] leading-relaxed [&_h1]:text-[15px] [&_h2]:text-[13.5px] [&_h3]:text-[12.5px] [&_p]:text-[12px] [&_li]:text-[12px] [&_pre]:text-[10.5px]">
                      <AssistantResponse
                        content={msg.content}
                        isStreaming={false}
                        disabled={isRunning}
                        state={msg.intelligenceUiState}
                        onStateChange={(blockId, state) =>
                          handleIntelligenceStateChange(msg.id, blockId, state)
                        }
                        onSubmit={(prompt) => void handleSend({ prompt })}
                        onOpenFilePreview={(p) => void window.electron?.openPath?.(p)}
                        onOpenBrowser={(u) => void window.electron?.openExternal?.(u)}
                      />
                    </div>
                  )}

                  {msg.content && (
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto">
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(msg.id, assistantResponseToText(msg.content))
                        }
                        title={t("constDive.chatCopy")}
                        className={`p-1 rounded-md cursor-pointer outline-none ${textMuted} ${
                          dark ? "hover:bg-[#2b2b2b] hover:text-white" : "hover:bg-[#e4e4e7] hover:text-[#161616]"
                        }`}
                      >
                        {copiedMsgId === msg.id ? (
                          <Check className="size-3 text-emerald-500" />
                        ) : (
                          <Copy className="size-3" />
                        )}
                      </button>
                      {isLastAssistant && !isRunning && idx > 0 && messages[idx - 1]?.role === "user" && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleSend({
                              prompt: messages[idx - 1]!.content,
                              attachments: messages[idx - 1]!.attachments,
                              editFromIndex: idx - 1,
                            })
                          }
                          title={t("constDive.chatRetry")}
                          className={`p-1 rounded-md cursor-pointer outline-none ${textMuted} ${
                            dark ? "hover:bg-[#2b2b2b] hover:text-white" : "hover:bg-[#e4e4e7] hover:text-[#161616]"
                          }`}
                        >
                          <RotateCcw className="size-3" />
                        </button>
                      )}
                      {msg.timestamp ? (
                        <span className={`text-[10.5px] font-sans tabular-nums ml-1 ${textMuted}`}>
                          {formatMessageTimestamp(msg.timestamp)}
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Live Streaming Turn (Const Harness ExecutionTrace + Commentary) */}
            {(isRunning || streamingContent || liveTraceSteps.length > 0 || liveMutations.length > 0) && (
              <div className="flex flex-col gap-1.5 min-w-0">
                <div className="[&_[data-working-toggle]]:text-[11.5px] [&_[data-working-process]]:text-[11.5px]">
                  <ExecutionTrace
                    traceSteps={liveStepsForTrace}
                    mutations={liveMutations}
                    isExecuting={isRunning}
                    pendingApprovalToolCallId={pendingApproval?.toolCallId}
                    durationMs={elapsedMs}
                    onOpenFilePreview={(p) => void window.electron?.openPath?.(p)}
                    onOpenBrowser={(u) => void window.electron?.openExternal?.(u)}
                  />
                </div>
                {!isRunning && streamingContent && (
                  <div className="px-0.5 min-w-0 text-[12px] leading-relaxed [&_h1]:text-[15px] [&_h2]:text-[13.5px] [&_h3]:text-[12.5px] [&_p]:text-[12px] [&_li]:text-[12px] [&_pre]:text-[10.5px]">
                    <AssistantResponse
                      content={streamingContent}
                      isStreaming={false}
                      disabled={true}
                      onOpenFilePreview={(p) => void window.electron?.openPath?.(p)}
                      onOpenBrowser={(u) => void window.electron?.openExternal?.(u)}
                    />
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl bg-red-500/10 px-2.5 py-1.5 text-[10.5px] text-red-400">
                {t("constDive.chatErrorPrefix")} {errorMsg}
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </ScrollArea>

        {showScrollBottom && (
          <button
            type="button"
            onClick={() => {
              setShowScrollBottom(false);
              scrollToBottom();
            }}
            title={t("constDive.chatScrollBottom")}
            className={`absolute bottom-1.5 right-2 size-6 rounded-full shadow-md inline-flex items-center justify-center cursor-pointer outline-none ${chipBg}`}
          >
            <ArrowDown className="size-3" />
          </button>
        )}
      </div>

      {/* 4. Anchored Permission / Approval Card */}
      {pendingApproval && (
        <div className={`rounded-xl ${innerBg} p-2.5 flex flex-col gap-2 shrink-0`}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              {pendingApproval.targetFile ||
              /write|edit|patch/i.test(pendingApproval.toolName) ? (
                <PenLine className={`size-3.5 shrink-0 mt-0.5 ${textPrimary}`} />
              ) : (
                <Terminal className={`size-3.5 shrink-0 mt-0.5 ${textPrimary}`} />
              )}
              <div className="min-w-0 flex-1">
                <div className={`text-[11px] font-medium truncate ${textPrimary}`}>
                  {pendingApproval.toolName}
                  {pendingApproval.targetFile
                    ? ` · ${pendingApproval.targetFile.replace(/\\/g, "/").split("/").pop()}`
                    : ""}
                </div>
                {(pendingApproval.command || pendingApproval.description) && (
                  <div className={`text-[10px] font-mono truncate mt-0.5 ${textMuted}`}>
                    {pendingApproval.command || pendingApproval.description}
                  </div>
                )}
              </div>
            </div>
            {pendingApproval.command && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(pendingApproval.command!);
                  setCopiedApprovalCmd(true);
                  window.setTimeout(() => setCopiedApprovalCmd(false), 1200);
                }}
                className={`p-1 rounded cursor-pointer outline-none ${textMuted}`}
              >
                {copiedApprovalCmd ? (
                  <Check className="size-3 text-emerald-500" />
                ) : (
                  <Copy className="size-3" />
                )}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleApprovalDecision("allow_once")}
              className={`h-6 px-2.5 rounded-lg text-[10.5px] font-medium cursor-pointer outline-none ${primaryBtn}`}
            >
              {t("constDive.allow")}
            </button>
            <button
              type="button"
              onClick={() => void handleApprovalDecision("full_access")}
              className={`h-6 px-2.5 rounded-lg text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer outline-none ${chipBg}`}
            >
              <ShieldAlert className="size-3 text-[#e79737]" />
              <span>{t("constDive.chatApprovalFullAccess")}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleApprovalDecision("deny")}
              className={`h-6 px-2.5 rounded-lg text-[10.5px] font-medium cursor-pointer outline-none ${chipBg}`}
            >
              {t("constDive.deny")}
            </button>
            <input
              type="text"
              value={approvalFeedback}
              onChange={(e) => setApprovalFeedback(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && approvalFeedback.trim()) {
                  void handleApprovalDecision("deny");
                }
              }}
              placeholder={t("constDive.chatApprovalFeedbackPlaceholder")}
              className={`flex-1 min-w-[140px] h-6 px-2 rounded-lg text-[10px] outline-none ${
                dark ? "bg-[#222222] text-white" : "bg-white text-[#161616]"
              }`}
            />
          </div>
        </div>
      )}

      {/* 5. Anchored Ask-Question Card */}
      {pendingQuestion && pendingQuestion.questions[0] && (
        <div className={`rounded-xl ${innerBg} p-2.5 flex flex-col gap-1.5 shrink-0`}>
          <div className={`text-[11px] font-medium ${textPrimary}`}>
            {pendingQuestion.questions[0].question}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(pendingQuestion.questions[0].options ?? []).map((opt) => (
              <button
                key={opt.value ?? opt.label}
                type="button"
                onClick={() => void handleAnswerOption(opt.value ?? opt.label)}
                className={`h-6 px-2.5 rounded-lg text-[10.5px] font-medium cursor-pointer outline-none ${chipBg}`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={questionCustomInput}
              onChange={(e) => setQuestionCustomInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && questionCustomInput.trim()) {
                  void handleAnswerOption(questionCustomInput.trim());
                }
              }}
              placeholder={t("constDive.chatAnswerQuestionPlaceholder")}
              className={`flex-1 h-6 px-2 rounded-lg text-[10.5px] outline-none ${
                dark ? "bg-[#222222] text-white" : "bg-white text-[#161616]"
              }`}
            />
            <button
              type="button"
              disabled={!questionCustomInput.trim()}
              onClick={() => void handleAnswerOption(questionCustomInput.trim())}
              className={`h-6 px-2.5 rounded-lg text-[10.5px] font-medium disabled:opacity-40 cursor-pointer outline-none ${primaryBtn}`}
            >
              {t("constDive.chatSendAnswer")}
            </button>
          </div>
        </div>
      )}

      {/* 6. Composer (+ Attach Media, Slash Commands, Plan/Goal Badge, Draft Persistence, Blue Enter Button Only) */}
      <div className={`relative rounded-xl ${innerBg} px-2 py-1.5 flex flex-col gap-1.5 shrink-0`}>
        {/* Slash Popover */}
        {slashMatch.length > 0 && (
          <div className={`absolute left-0 bottom-full mb-1.5 z-30 w-60 rounded-xl p-1 ${menuBg}`}>
            {slashMatch.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                onClick={() => handleApplySlashCommand(cmd)}
                className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 text-[11px] cursor-pointer outline-none ${
                  idx === slashIndex
                    ? activeMenuItem
                    : `${textPrimary} ${dark ? "hover:bg-[#2b2b2b]" : "hover:bg-[#f4f4f5]"}`
                }`}
              >
                <span className="font-mono font-medium">{cmd.command}</span>
                <span className={`text-[10px] truncate ${textMuted}`}>
                  {language === "id" ? cmd.descriptionId : cmd.description}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Active Plan / Goal Chip or Staged Attachments */}
        {(runIntent !== "default" || attachments.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 px-0.5">
            {runIntent !== "default" && (
              <button
                type="button"
                onClick={() => setRunIntent("default")}
                className={`h-5 px-2 rounded-md text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer outline-none ${chipBg}`}
              >
                <span className="capitalize">{runIntent}</span>
                <X className="size-2.5 opacity-70" />
              </button>
            )}
            {attachments.map((att) => (
              <div
                key={att.id}
                className={`h-6 pl-1.5 pr-1 rounded-md inline-flex items-center gap-1.5 text-[10px] ${
                  dark ? "bg-[#262626] text-[#e4e4e7]" : "bg-white text-[#161616]"
                }`}
              >
                {att.type === "image" && (att.url || att.base64) ? (
                  <img
                    src={att.url || att.base64}
                    alt={att.name}
                    className="size-4 rounded object-cover"
                  />
                ) : (
                  <FileIcon filename={att.name} className="size-3 shrink-0" />
                )}
                <span className="max-w-[96px] truncate">{att.name}</span>
                <span className={`text-[9px] ${textMuted}`}>
                  {formatCompactFileSize(att.size)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((a) => a.id !== att.id))
                  }
                  className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer outline-none"
                >
                  <X className="size-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-end gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleAddFiles(e.target.files);
              }
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={handlePickFilesClick}
            title={t("constDive.chatAttach")}
            className={`size-7 rounded-full inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none ${textMuted} ${
              dark ? "hover:bg-[#2b2b2b] hover:text-white" : "hover:bg-[#dadadf] hover:text-[#161616]"
            }`}
          >
            <Plus className="size-4" />
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            value={inputValue}
            onChange={(e) => {
              setInputValue(e.target.value);
              setSlashIndex(0);
            }}
            onPaste={(e) => {
              const files = e.clipboardData?.files;
              if (files && files.length > 0) {
                e.preventDefault();
                void handleAddFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (slashMatch.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSlashIndex((i) => (i + 1) % slashMatch.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSlashIndex((i) => (i - 1 + slashMatch.length) % slashMatch.length);
                  return;
                }
                if (e.key === "Tab") {
                  e.preventDefault();
                  const picked = slashMatch[slashIndex];
                  if (picked) handleApplySlashCommand(picked);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (slashMatch.length === 1 && inputValue.startsWith("/")) {
                  handleApplySlashCommand(slashMatch[0]!);
                  return;
                }
                void handleSend();
              }
            }}
            placeholder={t("constDive.chatPlaceholderAgent").replace(
              "{agent}",
              activeAgentObj?.shortName || "ConstDive",
            )}
            className={`flex-1 bg-transparent resize-none text-[11.5px] leading-relaxed max-h-[88px] py-1 outline-none ${textPrimary} placeholder:text-[#737373]`}
          />

          {isRunning && !inputValue.trim() && attachments.length === 0 ? (
            <button
              type="button"
              onClick={() => void handleAbort()}
              title={t("constDive.chatStop")}
              className={`size-7 rounded-full inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none ${primaryBtn}`}
            >
              <Square className="size-2.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={!inputValue.trim() && attachments.length === 0}
              title={t("constDive.chatSend")}
              className="size-7 rounded-full bg-[#0066ff] hover:bg-[#0057db] disabled:opacity-35 text-white inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none"
            >
              <ArrowUp className="size-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
