import { openBrowserPane, retainBrowserTabs } from "./lib/browser-pane-state";
import { terminalFolderTitle, updateTerminalLocation } from "./lib/terminal-location";
import { useRemoteRuntime } from "./lib/remote-runtime";
import { attachFileMutation, latestTodoState, parseTodoItems } from "./lib/activity-state";
import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  LogIn,
  Loader2,
  Globe,
  Copy,
  Check,
  Pencil,
  ThumbsUp,
  ThumbsDown,
  Play,
  ChevronDown,
  ChevronUp,
  Search,
  ArrowLeft,
  Minus,
  Square,
  X,
  PanelRight,
  LayoutList,
  Maximize2,
  Minimize2,
  SquareTerminal,
} from "lucide-react";
import { ConstLogoIcon, Button, toast, ScrollArea, cn } from "@const/ui";
import { useQuery } from "convex/react";
import { api } from "@const/backend/_generated/api";
import { ConvexClientProvider } from "./components/convex-provider";
import { SafeWalletObserver } from "./components/safe-credits";
import { isTelemetryEvent, reduceTelemetry, summarizeTelemetry, estimateVisibleContext, telemetryForHistory, mergeTelemetry, type ChatTelemetry } from "./lib/chat-telemetry";
import { isAgentCancellation, shouldNotifyAgentFailure } from "./lib/agent-errors";
import { agentFailureText, sessionNotification } from "./lib/agent-outcomes";
import { Sidebar } from "./components/sidebar";
import { TopToolbar } from "./components/workbench/top-toolbar";
import {
  ChatCard,
  type ConversationMetrics,
  type ContextUsageData,
  type ModelItem,
  getModelContextLimit,
  type AttachedFile,
  formatFileSize,
  cleanAttachmentsForPersistence,
} from "./components/workbench/chat-card";
import { ChatIndicator } from "./components/workbench/chat-indicator";
import { ImageLightbox } from "./components/workbench/image-lightbox";
import { MessageAttachmentItem } from "./components/workbench/message-attachment-item";
import { FileIcon } from "./components/workbench/file-icon";
import { MarkdownContent } from "./components/workbench/markdown-content";
import { ExecutionTrace, MutationsSummaryCard } from "./components/workbench/execution-trace";
import { ApprovalCard, SmoothCardMorph } from "./components/workbench/approval-card";
import { ApprovalResponseGate, approvalResponseKey, removeMatchingApproval } from "./lib/approval-state";
import { QuestionCard } from "./components/workbench/question-card";
import { collectSessionSources, collectSessionChanges, localMediaUrl } from "./lib/workbench-activity";
import { transcribeAudioAttachments } from "./lib/voice-dictation";
import { FloatingWorkbenchCard } from "./components/workbench/floating-workbench-card";
import { ChatMessageItem } from "./components/workbench/chat-message-item";
import { archiveAssistantCommentary, serializeAssistantTranscript } from "./lib/assistant-transcript";
import { assistantResponseToText, updateIntelligenceUiState } from "./components/intelligence-ui/protocol";
import type { IntelligenceUiState } from "./components/intelligence-ui/schema";
import { ReviewDialog } from "./components/workbench/review-dialog";
import { RenameTaskDialog } from "./components/workbench/rename-task-dialog";
import { TrajectoryDialog } from "./components/workbench/trajectory-dialog";
import { SettingsView } from "./components/settings-view";
import { ScheduledTasksView } from "./components/scheduled-tasks";
import { SkillsSettings } from "./components/settings/skills-settings";
import { CommandPaletteModal } from "./components/command-palette-modal";
import { type QueuedMessageItem } from "./components/workbench/queue-dock";
import { resolveConversationHistory } from "./lib/conversation-routing";
import { RightPane, type RightPaneTab, type RightPaneTabType, type BrowserSelectedElement, type BrowserScreenshotAttachment, enqueueSideChatBtwPrompt } from "./components/right-pane";
import type { BuiltinSlashCommandId } from "./lib/slash-commands";
import { BottomPanel } from "./components/bottom-panel";
import { LoginTitleBar } from "./components/login-titlebar";
import { useAppAuth } from "./components/convex-provider";
import { OfflineBanner } from "./components/workbench/offline-banner";
import {
  emitNetworkHint,
  isActiveLlmLocal,
  isNetworkErrorText,
  useNetworkStatus,
} from "./lib/network-status";
import {
  useConversationWidth,
  getSavedTheme,
  setSavedTheme,
  getSystemTheme,
  zoomIn,
  zoomOut,
  resetZoom,
} from "./lib/theme";
import {
  getSavedShortcuts,
  matchesShortcutCommand,
  type ShortcutItem,
} from "./lib/shortcuts";
import { useTranslation } from "./lib/i18n";
import { playTaskCompletionSound } from "./lib/sound";
import { localDb } from "./lib/db";
import {
  loadConversations,
  cacheConversation,
  saveConversation,
  deleteConversation,
  renameConversation,
  archiveConversation,
  unarchiveConversation,
  pinConversation,
  initConversationStore,
  refreshConversationsFromDisk,
  findCachedConversation,
  generateFallbackTitle,
  generateAiTitle,
  normalizeUiMessages,
  isSideChatConversation,
  getDefaultAgentMode,
  syncConversationUi,
  updateConversationUi,
  loadSideConversations,
  type ConversationRightPaneState,
  type ConversationItem,
} from "./lib/conversation-store";
import { resolveMentionedSessionsInPrompt } from "./lib/mention-search";
import { CONST_ROUTER_LLM_MODELS } from "./lib/models-config";
import type {
  FileMutationRecord,
  TraceStep,
  ApprovalRequestData,
  ApprovalDecision,
  BackgroundTaskItem,
  TodoItem,
  QuestionItem,
  SubAgentItem,
} from "./vite-env";
import authArt from "./assets/auth-art.jpg";

const SIDE_PANEL_DURATION_MS = 220;
const SIDE_PANEL_MOTION = `${SIDE_PANEL_DURATION_MS}ms cubic-bezier(0.16, 1, 0.3, 1)`;
const EMPTY_SUBAGENTS: SubAgentItem[] = [];

const emptyConversationMetrics: ConversationMetrics = { turns: 0, steps: 0, modelRequests: 0, toolCalls: 0, hasUsage: false, incompleteUsage: false, workingDurationMs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };

function getGreeting(t: (key: any) => string): string {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 12) return t("workbench.greetingMorning");
  if (hour >= 12 && hour < 18) return t("workbench.greetingAfternoon");
  return t("workbench.greetingEvening");
}

function formatMessageTimestamp(ts: number): string {
  const d = new Date(ts);
  const month = d.getMonth() + 1;
  const day = d.getDate();
  let hours = d.getHours();
  const minutes = d.getMinutes().toString().padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  if (hours === 0) hours = 12;
  const hoursStr = hours.toString().padStart(2, "0");
  return `${month}/${day} ${hoursStr}.${minutes} ${ampm}`;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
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
  timestamp: number;
  durationMs?: number;
  intelligenceUiState?: IntelligenceUiState;
  attachments?: AttachedFile[];
  sideInstruction?: string;
  sourceSideChatId?: string;
  todos?: TodoItem[];
  isCompactionBoundary?: boolean;
  compactionMeta?: {
    beforeTokens: number;
    afterTokens: number;
    keptCount?: number;
    summary: string;
    readFiles?: string[];
    modifiedFiles?: string[];
  };
}

function formatChatMessageForLlm(
  m: ChatMessage,
  allConvos: ConversationItem[],
  targetModelId?: string
): Array<{
  role: string;
  content: string | any[] | null;
  tool_calls?: any[];
  tool_call_id?: string;
  name?: string;
  thinking?: string;
  todos?: TodoItem[];
}> {
  if (m.role !== "user") {
    if (m.toolCalls?.length || m.traceSteps?.some(step => step.type === "commentary")) {
      return serializeAssistantTranscript(m);
    }

    return [
      {
        role: m.role,
        content: m.content || "",
        thinking: m.thinking || undefined,
        todos: latestTodoState([m]),
      },
    ];
  }

  // Resolve @-mentioned sessions in user prompt
  let textContent = resolveMentionedSessionsInPrompt(m.sideInstruction || m.content || "", allConvos);

  if (!m.attachments || m.attachments.length === 0) {
    return [
      {
        role: "user",
        content: textContent,
      },
    ];
  }

  const targetModel = targetModelId
    ? CONST_ROUTER_LLM_MODELS.find(
        (mod) => mod.id === targetModelId || mod.name.toLowerCase() === targetModelId.toLowerCase()
      )
    : undefined;
  const supportsImage = !targetModel || !targetModel.inputTypes || targetModel.inputTypes.includes("image");

  const hasExistingAttachmentSection = textContent.includes("[Attached media / Lampiran media:");
  const attLines = m.attachments.map((att: any) => {
    const pathInfo = att.path ? ` [Path: ${att.path}]` : "";
    const pageInfo = att.pages ? (att.type === "presentation" ? ` [${att.pages} slides]` : ` [${att.pages} pages]`) : "";
    return `- ${att.type.toUpperCase()}: "${att.name}" (${formatFileSize(att.size)})${pageInfo}${pathInfo}`;
  });

  let fullText = textContent;
  if (!hasExistingAttachmentSection) {
    const baseText = fullText.trim() ? fullText : "Please analyze the attached file(s).";
    fullText = `${baseText}\n\n[Attached media / Lampiran media:\n${attLines.join("\n")}]`;
  }

  // Append media notices for video, audio, image (if model is text-only), or binary attachments so AI knows disk location & tools
  const mediaNotices: string[] = [];
  for (const att of m.attachments) {
    if (!att.textContent) {
      if (att.type === "video") {
        mediaNotices.push(
          `[VIDEO ATTACHMENT: "${att.name}" (${formatFileSize(att.size)})${att.path ? ` | Path: ${att.path}` : ""} - Berkas video tersimpan di disk pada path tersebut. Anda (AI) tidak dapat memutar atau menonton video secara langsung di chat. Sampaikan kepada pengguna secara ramah bahwa Anda tidak dapat menonton video secara langsung, lalu lanjutkan membantu pertanyaan pengguna berdasarkan konteks teks atau gunakan tools workspace (seperti ffmpeg, ffprobe, python) jika relevan.]`
        );
      } else if (att.type === "audio") {
        mediaNotices.push(
          `[AUDIO ATTACHMENT: "${att.name}" (${formatFileSize(att.size)})${att.path ? ` | Path: ${att.path}` : ""} - Berkas audio tersimpan di disk pada path tersebut. Anda (AI) tidak dapat memutar audio secara langsung. Sampaikan kepada pengguna secara ramah bahwa Anda tidak dapat mendengarkan audio secara langsung, lalu lanjutkan membantu pertanyaan pengguna atau gunakan tools workspace jika relevan.]`
        );
      } else if (att.type === "image" && !supportsImage) {
        mediaNotices.push(
          `[IMAGE ATTACHMENT: "${att.name}" (${formatFileSize(att.size)})${att.path ? ` | Path: ${att.path}` : ""} - Model "${targetModel?.name || targetModelId}" saat ini tidak mendukung input gambar/visi secara langsung. Beritahukan kepada pengguna secara ramah bahwa Anda tidak dapat melihat gambar ini secara langsung, lalu lanjutkan membantu dan merespons pertanyaan pengguna berdasarkan instruksi teks atau konteks yang ada.]`
        );
      } else if (att.type === "other") {
        mediaNotices.push(
          `[FILE ATTACHMENT: "${att.name}" (${formatFileSize(att.size)})${att.path ? ` | Path: ${att.path}` : ""} - Berkas biner tersimpan di disk pada path tersebut. Anda dapat menggunakan tools workspace untuk membaca atau memprosesnya jika diperlukan.]`
        );
      }
    }
  }

  if (mediaNotices.length > 0) {
    fullText = `${fullText}\n\n${mediaNotices.join("\n")}`;
  }

  // Append extracted document/PDF text or Whisper audio transcript blocks if available and not already embedded
  const docTextBlocks: string[] = [];
  for (const att of m.attachments) {
    if (att.textContent && att.textContent.trim()) {
      const label = att.type === "audio" ? "AUDIO TRANSCRIPT" : "DOCUMENT ATTACHMENT";
      const headerTag = `--- ${label}: "${att.name}"`;
      if (!fullText.includes(headerTag)) {
        const meta = [
          att.pages ? (att.type === "presentation" ? `${att.pages} slides` : `${att.pages} pages`) : null,
          att.path ? `Path: ${att.path}` : null,
        ].filter(Boolean).join(", ");
        const metaStr = meta ? ` (${meta})` : "";
        docTextBlocks.push(
          `--- ${label}: "${att.name}"${metaStr} ---\n${att.textContent.trim()}\n--- END ATTACHMENT: "${att.name}" ---`
        );
      }
    }
  }

  if (docTextBlocks.length > 0) {
    fullText = `${fullText}\n\n${docTextBlocks.join("\n")}`;
  }

  // Collect multimodal image parts (base64 data URLs) only if model supports images
  const imageParts: Array<{ type: "image_url"; image_url: { url: string } }> = [];
  if (supportsImage) {
    for (const att of m.attachments) {
      if (att.type === "image" && att.base64) {
        imageParts.push({
          type: "image_url",
          image_url: {
            url: att.base64,
          },
        });
      }
    }
  }

  if (imageParts.length > 0) {
    return [
      {
        role: "user",
        content: [
          { type: "text", text: fullText },
          ...imageParts,
        ],
      },
    ];
  }

  return [
    {
      role: "user",
      content: fullText,
    },
  ];
}

/**
 * OMP-aligned non-destructive compaction payload builder:
 * If the chat contains one or more compaction boundaries, sends only the latest
 * compaction handoff summary + kept recent tail + messages after the boundary,
 * while keeping the entire full history intact in the UI scrollback.
 */
function buildLlmPayloadMessages(
  messages: ChatMessage[],
  allConvos: ConversationItem[],
  targetModelId?: string
) {
  let lastBoundaryIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.isCompactionBoundary && messages[i]?.compactionMeta?.summary) {
      lastBoundaryIdx = i;
      break;
    }
  }
  if (lastBoundaryIdx < 0) {
    return messages.flatMap((m) => formatChatMessageForLlm(m, allConvos, targetModelId));
  }
  const boundary = messages[lastBoundaryIdx]!;
  const keptCount = Math.max(0, Math.min(boundary.compactionMeta?.keptCount || 0, lastBoundaryIdx));
  const keptTail = keptCount > 0 ? messages.slice(lastBoundaryIdx - keptCount, lastBoundaryIdx) : [];
  const afterBoundary = messages.slice(lastBoundaryIdx + 1);
  const summaryMessages = [
    {
      role: "user",
      content: `The conversation history prior to this point was compacted into the following structured handoff summary. Continue seamlessly from this state:\n\n${boundary.compactionMeta!.summary}`,
    },
    {
      role: "assistant",
      content: "Understood. I have the compacted session context and will continue from here.",
    },
  ];
  return [
    ...summaryMessages,
    ...keptTail.flatMap((m) => formatChatMessageForLlm(m, allConvos, targetModelId)),
    ...afterBoundary.flatMap((m) => formatChatMessageForLlm(m, allConvos, targetModelId)),
  ];
}

interface ConversationBottomPanelState {
  isOpen: boolean;
  tabs: RightPaneTab[];
  activeTabId: string | null;
  height: number;
}

const getStoredRightPaneState = (convoId: string): ConversationRightPaneState | null => {
  if (!convoId) return null;
  try {
    const raw = localStorage.getItem(`const_harness_right_pane_${convoId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null) {
        return {
          isOpen: Boolean(parsed.isOpen),
          isExpanded: Boolean(parsed.isExpanded && parsed.isOpen),
          tabs: Array.isArray(parsed.tabs) ? parsed.tabs : [],
          activeTabId: typeof parsed.activeTabId === "string" ? parsed.activeTabId : null,
          reviewMutations: Array.isArray(parsed.reviewMutations) ? parsed.reviewMutations : null,
        };
      }
    }
  } catch {}
  return null;
};

const storeRightPaneState = (convoId: string, state: ConversationRightPaneState) => {
  if (!convoId) return;
  try {
    const key = `const_harness_right_pane_${convoId}`;
    const serialized = JSON.stringify(state);
    if (localStorage.getItem(key) === serialized) return;
    localStorage.setItem(key, serialized);
    updateConversationUi(convoId, { rightPaneState: state });
  } catch {}
};

const removeStoredRightPaneState = (convoId: string) => {
  if (!convoId) return;
  try {
    localStorage.removeItem(`const_harness_right_pane_${convoId}`);
  } catch {}
};

export function AuthenticatedContent({
  onSignOut,
  onSwitchAccount,
}: {
  onSignOut: () => void;
  onSwitchAccount: () => void;
}) {
  const remote = useRemoteRuntime();
  const { isOnline, isChecking: isCheckingNetwork, recheck: recheckNetwork } = useNetworkStatus();
  const user = useQuery(api.auth.queries.currentUser, {});
  const [walletAvailableUsd, setWalletAvailableUsd] = useState<number | undefined>(undefined);
  const [cachedUser, setCachedUser] = useState<any>(() => {
    try {
      const saved = localStorage.getItem("const_cached_user");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (user) {
      setCachedUser(user);
      try {
        localStorage.setItem("const_cached_user", JSON.stringify(user));
      } catch {}
    }
  }, [user]);

  useEffect(() => {
    const syncAccount = window.electron?.syncHubAccount;
    if (!syncAccount) return;
    const effective = user || cachedUser;
    void syncAccount({
      loggedIn: true,
      name: effective?.name || undefined,
      email: effective?.email || undefined,
      availableUsd: walletAvailableUsd,
    }).catch(() => {});
  }, [user, cachedUser, walletAvailableUsd]);

  useEffect(() => {
    const applyExternalModel = (cfg: { activeModel?: string; activeProvider?: string; hubModelUpdatedAt?: number }) => {
      if (!cfg?.activeModel) return;
      const hubTs = Number(cfg.hubModelUpdatedAt || 0);
      const lastApplied = Number(localStorage.getItem("const_hub_model_applied_at") || "0");
      if (hubTs > 0 && hubTs <= lastApplied) return;
      const providerId = cfg.activeProvider === "const" ? "const-router" : (cfg.activeProvider || "const-router");
      localStorage.setItem("const_llm_active_provider", providerId);
      localStorage.setItem("const_llm_active_model", cfg.activeModel);
      localStorage.setItem("const_harness_active_model", cfg.activeModel);
      if (hubTs > 0) {
        localStorage.setItem("const_hub_model_applied_at", String(hubTs));
      }
      window.dispatchEvent(new CustomEvent("const:active-model-changed", { detail: { modelId: cfg.activeModel } }));
      window.dispatchEvent(new CustomEvent("const:models-updated"));
    };

    if (window.electron?.getConfig) {
      void window.electron.getConfig().then((cfg: any) => {
        if (cfg?.hubModelUpdatedAt) applyExternalModel(cfg);
      }).catch(() => {});
    }
    const unsub = window.electron?.onConfigExternalUpdated?.((cfg) => {
      applyExternalModel(cfg);
    });
    return () => {
      unsub?.();
    };
  }, []);
  const [localProfile, setLocalProfile] = useState<{ name?: string; image?: string }>(() => {
    try {
      const saved = localStorage.getItem("const_custom_user_profile");
      if (!saved) return {};
      const parsed = JSON.parse(saved);
      return parsed;
    } catch {
      return {};
    }
  });

  useEffect(() => {
    const handleProfileUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<{ name?: string; image?: string }>;
      if (customEvent.detail) {
        setLocalProfile(customEvent.detail);
      } else {
        try {
          const saved = localStorage.getItem("const_custom_user_profile");
          setLocalProfile(saved ? JSON.parse(saved) : {});
        } catch {
          setLocalProfile({});
        }
      }
    };
    window.addEventListener("const:user-profile-updated", handleProfileUpdate);
    return () => window.removeEventListener("const:user-profile-updated", handleProfileUpdate);
  }, []);

  const activeUser = user || cachedUser;

  const effectiveUser = useMemo(() => {
    const customName = localProfile.name?.trim();
    const customImage = localProfile.image?.trim();
    if (!activeUser && !customName && !customImage) return activeUser;
    return {
      ...(activeUser || { id: "local-user-session", email: "Local Workspace" }),
      name: customName ? customName : activeUser?.name,
      image: localProfile.image !== undefined ? customImage || undefined : activeUser?.image,
    };
  }, [activeUser, localProfile]);

  const { token } = useAppAuth();
  const { t } = useTranslation();
  const translateRef = useRef(t);
  translateRef.current = t;
  const wasOfflineRef = useRef(!isOnline);
  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
    } else if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      toast.success(translateRef.current("toast.backOnline"));
    }
  }, [isOnline]);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => !remote?.mobile);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isScheduledTasksOpen, setIsScheduledTasksOpen] = useState(false);
  const [isSkillsOpen, setIsSkillsOpen] = useState(false);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);

  useEffect(() => {
    window.electron?.isMaximized?.().then((max) => setIsWindowMaximized(Boolean(max)));
    const cleanup = window.electron?.onMaximizedChange?.((max) => {
      setIsWindowMaximized(max);
    });
    return () => {
      cleanup?.();
    };
  }, []);

  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isRenameDialogOpen, setIsRenameDialogOpen] = useState(false);
  const [isTrajectoryOpen, setIsTrajectoryOpen] = useState(false);
  const [trajectoryTargetConversationId, setTrajectoryTargetConversationId] = useState<string | null>(null);
  const [settingsTab, setSettingsTab] = useState<string>("general");
  const [isTaskFindOpen, setIsTaskFindOpen] = useState(false);
  const [taskFindQuery, setTaskFindQuery] = useState("");
  const [taskFindIndex, setTaskFindIndex] = useState(0);
  const greeting = getGreeting(t);

  useEffect(() => {
    if (!remote?.mobile) return;
    // A tap on a menu/control dismisses the software keyboard. Search fields
    // and the composer still receive focus when the user taps them directly.
    const releaseTextFocus = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest('button,[role="button"],[role="menuitem"]')) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && (active.isContentEditable || active.matches("input,textarea"))) active.blur();
    };
    document.addEventListener("pointerdown", releaseTextFocus, true);
    return () => document.removeEventListener("pointerdown", releaseTextFocus, true);
  }, [remote?.mobile]);

  const handleOpenSettings = (tab: string = "general") => {
    if (remote?.mobile) setIsSidebarOpen(false);
    if (tab === "skills" || tab === "marketplace" || tab === "plugins") {
      setIsSkillsOpen(true);
      setIsScheduledTasksOpen(false);
      return;
    }
    const resolvedTab = tab === "model" ? "model-settings" : tab;
    setSettingsTab(resolvedTab);
    setIsSettingsOpen(true);
  };

  useEffect(() => {
    const offSettings = window.electron?.constdive?.onOpenSettingsTab?.((tab) => {
      handleOpenSettings(tab || "constdive");
    });
    return () => {
      offSettings?.();
    };
  }, []);

  const handleOpenTrajectoryModal = useCallback((idOrPath?: string) => {
    if (!idOrPath) {
      setTrajectoryTargetConversationId(null);
      setIsTrajectoryOpen(true);
      return;
    }
    const cleaned = idOrPath.replace(/^trajectory:\/\//, "");
    const brainMatch = cleaned.match(/brain[/\\]([^/\\]+)/i);
    const targetId = (brainMatch ? brainMatch[1] : cleaned.split(/[/\\]/)[0]) || null;

    const allConvos = loadConversations();
    const found = targetId ? allConvos.find((c) => c.id === targetId || cleaned.includes(c.id)) : null;
    if (found) {
      setTrajectoryTargetConversationId(found.id);
    } else {
      setTrajectoryTargetConversationId(targetId);
    }
    setIsTrajectoryOpen(true);
  }, []);

  // Conversation history & state
  const [conversations, setConversations] = useState<ConversationItem[]>(() => {
    return loadConversations();
  });

  useEffect(() => {
    let disposed = false;
    initConversationStore().then(async (list) => {
      if (remote && window.electron?.getConversation) {
        const id = conversationIdRef.current;
        const active = await window.electron.getConversation(id);
        if (disposed) return;
        if (active && conversationIdRef.current === id) { cacheConversation(active); list = loadConversations(); }
      }
      if (disposed) return;
      setConversations(list);
      // Hydrate messages from active conversation on initial mount if currently empty
      if (remote || (messagesRef.current.length === 0 && !activeSessionMessagesRef.current.has(conversationIdRef.current))) {
        const active = list.find((c) => c.id === conversationIdRef.current);
        if (active) {
          syncConversationUi(active);
          hydrateConversationTelemetry(active);
          if (active.messages && active.messages.length > 0) {
            messagesRef.current = normalizeUiMessages(active.messages);
            setMessages(messagesRef.current);
          }
          if (active.title) setConversationTitle(active.title);
          if (active.project) setCurrentProject(active.project);
          if (active.mode) setCurrentMode(active.mode);
          if (active.model) setActiveModelItem(previous => ({ ...previous, id: active.model!, name: active.model!, provider: previous?.provider || "const", providerName: previous?.providerName || "ConstRouter", contextWindow: getModelContextLimit(active.model!) }));
          if (active.rightPaneState) {
            restoreConversationRightPaneState(active.id, active.rightPaneState);
          }
        }
      }
    }).catch(() => { if (!disposed) toast.error(t("remoteControl.actionError")); });

    if (window.electron?.onConversationsChanged) {
      const unsubscribe = window.electron.onConversationsChanged((data) => {
        void (async () => {
          if (!remote && data?.conversationId && data.remoteMessages) {
            const next = normalizeUiMessages(data.remoteMessages);
            if (next[next.length - 1]?.role !== "assistant") next.push({ id: `remote_${data.conversationId}_live`, role: "assistant", content: "", thinking: "", toolCalls: [], traceSteps: [], mutations: [], timestamp: Date.now() });
            activeSessionMessagesRef.current.set(data.conversationId, next);
            if (data.conversationId === conversationIdRef.current) { messagesRef.current = next; setMessages(next); }
          }
          const activeConvo = data?.remoteConversation || (data?.conversationId ? await window.electron?.getConversation?.(data.conversationId) : null);
          if (disposed) return;
          if (activeConvo) {
            // Own UI writes are echoed by the host. Reapplying them resets
            // transient panel state and needlessly rebuilds the tab stack.
            const unchangedPane = data?.uiOnly && activeConvo.rightPaneState &&
              JSON.stringify(getStoredRightPaneState(activeConvo.id)) === JSON.stringify(activeConvo.rightPaneState);
            cacheConversation(activeConvo);
            hydrateConversationTelemetry(activeConvo);
            syncConversationUi(activeConvo);
            if (activeConvo.id === conversationIdRef.current && activeConvo.rightPaneState && !unchangedPane) {
              restoreConversationRightPaneState(activeConvo.id, activeConvo.rightPaneState);
            }
          }
          if (activeConvo && (remote || !data?.uiOnly)) {
            // Remote snapshots include live output. Native checkpoints may still
            // lag behind a running renderer, whose stream remains authoritative.
            if (remote || !runningConvoIdsRef.current.has(activeConvo.id)) {
              const next = normalizeUiMessages(data?.remoteMessages || activeConvo.messages || []);
              if (runningConvoIdsRef.current.has(activeConvo.id)) activeSessionMessagesRef.current.set(activeConvo.id, next);
              else activeSessionMessagesRef.current.delete(activeConvo.id);
              if (activeConvo.id === conversationIdRef.current) {
                messagesRef.current = next;
                setMessages(next);
              }
            }
          }
          // Commit the snapshot before awaiting anything else: buffered stream
          // events are released on the next task and must extend this history.
          const refreshed = await refreshConversationsFromDisk();
          if (disposed) return;
          setConversations(refreshed);
          const current = activeConvo?.id === conversationIdRef.current ? activeConvo : refreshed.find(item => item.id === conversationIdRef.current);
          if (current) {
            setConversationTitle(current.title);
            if (current.project) setCurrentProject(current.project);
            if (current.mode) setCurrentMode(current.mode);
            if (current.model) setActiveModelItem(previous => previous?.id === current.model ? previous : { ...previous, id: current.model!, name: current.model!, provider: previous?.provider || "const", providerName: previous?.providerName || "ConstRouter", contextWindow: getModelContextLimit(current.model!) });
          } else if (!activeConvo && data?.conversationId === conversationIdRef.current) {
            activeSessionMessagesRef.current.delete(data.conversationId);
            handleNewChat(currentProjectRef.current);
          }
        })().catch(() => { if (!disposed) toast.error(t("remoteControl.actionError")); });
      });
      return () => { disposed = true; unsubscribe(); };
    }
    return () => { disposed = true; };
  }, []);

  const [conversationId, setConversationId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem("const_harness_active_conversation_id");
      if (saved && typeof saved === "string" && (saved.startsWith("session_") || (remote && /^(remote_|scheduled_)[a-zA-Z0-9_-]+$/.test(saved)))) {
        return saved;
      }
    } catch {}
    const newId = remote ? `session_${crypto.randomUUID()}` : `session_${Date.now()}`;
    try {
      localStorage.setItem("const_harness_active_conversation_id", newId);
    } catch {}
    return newId;
  });
  const conversationIdRef = React.useRef(conversationId);
  const navigationRevisionRef = useRef(0);
  useEffect(() => {
    conversationIdRef.current = conversationId;
    try {
      if (conversationId) {
        localStorage.setItem("const_harness_active_conversation_id", conversationId);
      }
    } catch {}
  }, [conversationId]);
  const [conversationTitle, setConversationTitle] = useState<string>("");
  const [currentProject, setCurrentProject] = useState<string>(() => {
    try {
      const saved = localStorage.getItem("const_harness_current_project");
      if (saved && saved !== "[object Object]" && typeof saved === "string") {
        return saved;
      }
    } catch {}
    return "Outside Project";
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem("const_harness_current_project");
      if (saved === "[object Object]") {
        localStorage.setItem("const_harness_current_project", "Outside Project");
        setCurrentProject("Outside Project");
      }
    } catch {}
  }, []);

  const setSafeCurrentProject = useCallback((newProject: any) => {
    const validProject =
      typeof newProject === "string" && newProject.trim() && newProject !== "[object Object]"
        ? newProject
        : "Outside Project";

    setCurrentProject(validProject);
    try {
      localStorage.setItem("const_harness_current_project", validProject);
    } catch {}

    // If on a fresh new chat and the newly selected workspace has a remembered model, switch to it
    if (validProject !== "Outside Project") {
      try {
        const wsModel = localStorage.getItem(`const_harness_workspace_model_${validProject}`);
        if (wsModel && messagesRef.current.length === 0) {
          const limit = getModelContextLimit(wsModel);
          setActiveModelItem({
            id: wsModel,
            name: wsModel,
            provider: "const",
            providerName: "ConstRouter",
            supportsThinking: true,
            contextWindow: limit,
          });
        }
      } catch {}
    }
  }, []);
  const [currentMode, setCurrentMode] = useState<"request_review" | "ask_before_changes" | "full_access">(() => {
    return getDefaultAgentMode();
  });
  const [runIntentByConvo, setRunIntentByConvo] = useState<Map<string, "default" | "plan" | "goal">>(new Map());
  const runIntentByConvoRef = useRef(runIntentByConvo);
  runIntentByConvoRef.current = runIntentByConvo;
  const [approvedPlanPathByConvo, setApprovedPlanPathByConvo] = useState<Map<string, string>>(new Map());
  const approvedPlanPathByConvoRef = useRef(approvedPlanPathByConvo);
  approvedPlanPathByConvoRef.current = approvedPlanPathByConvo;
  const [goalByConvo, setGoalByConvo] = useState<
    Map<
      string,
      {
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
    >
  >(new Map());
  const goalByConvoRef = useRef(goalByConvo);
  goalByConvoRef.current = goalByConvo;
  const [isCompacting, setIsCompacting] = useState(false);

  const handleModeChange = async (newMode: "request_review" | "ask_before_changes" | "full_access") => {
    setCurrentMode(newMode);
    try {
      localStorage.setItem("const_harness_default_mode", newMode);
    } catch {}

    const targetConvoId = conversationIdRef.current || conversationId;
    const stored = loadConversations();
    const target = stored.find((c) => c.id === targetConvoId);
    if (target) {
      target.mode = newMode;
      target.updatedAt = Date.now();
      saveConversation(target);
      setConversations(loadConversations());
    }

    if (newMode === "full_access") {
      setPendingApprovals((prev) => {
        if (!prev.has(targetConvoId)) return prev;
        const next = new Map(prev);
        next.delete(targetConvoId);
        return next;
      });
    }

    if (window.electron?.updateMode) {
      await window.electron.updateMode({
        mode: newMode,
        conversationId: targetConvoId,
      });
    }
  };

  const [activeModelItem, setActiveModelItem] = useState<ModelItem | null>(() => {
    try {
      const savedProj = localStorage.getItem("const_harness_current_project");
      if (savedProj && savedProj !== "Outside Project" && savedProj !== "[object Object]") {
        const wsModel = localStorage.getItem(`const_harness_workspace_model_${savedProj}`);
        if (wsModel) {
          return {
            id: wsModel,
            name: wsModel,
            provider: "const",
            providerName: "ConstRouter",
            supportsThinking: true,
            contextWindow: getModelContextLimit(wsModel),
          };
        }
      }
      const saved =
        localStorage.getItem("const_harness_active_model") ||
        localStorage.getItem("const_llm_active_model");
      if (saved) {
        return {
          id: saved,
          name: saved,
          provider: "const",
          providerName: "ConstRouter",
          supportsThinking: true,
          contextWindow: getModelContextLimit(saved),
        };
      }
    } catch {}
    return null;
  });
  const telemetryByConversationRef = useRef(new Map<string, ChatTelemetry>());
  const [telemetryRevision, setTelemetryRevision] = useState(0);
  const hydrateConversationTelemetry = useCallback((conversation: ConversationItem) => {
    const telemetry = mergeTelemetry(telemetryByConversationRef.current.get(conversation.id), conversation.telemetry);
    if (telemetry) {
      telemetryByConversationRef.current.set(conversation.id, telemetry);
      setTelemetryRevision(revision => revision + 1);
    }
  }, []);

  // Right Sidebar (Side Pane) state & tab management - initialized closed on startup
  const [isRightSidebarOpen, setIsRightSidebarOpen] = useState<boolean>(false);
  const [isRightSidebarExpanded, setIsRightSidebarExpanded] = useState<boolean>(false);
  const [rightPaneTabs, setRightPaneTabs] = useState<RightPaneTab[]>([]);
  const [retainedBrowsers, setRetainedBrowsers] = useState<RightPaneTab[]>([]);

  useEffect(() => {
    setRetainedBrowsers(previous => retainBrowserTabs(previous, rightPaneTabs, conversationId));
  }, [rightPaneTabs, conversationId]);
  const [activeRightPaneTabId, setActiveRightPaneTabId] = useState<string | null>(null);
  const [sidebarReviewMutations, setSidebarReviewMutations] = useState<FileMutationRecord[] | null>(null);
  const [isOpeningNewTab, setIsOpeningNewTab] = useState<boolean>(false);
  const [isDraggingRightSidebar, setIsDraggingRightSidebar] = useState<boolean>(false);

  // Bottom Panel (Terminal) state management - dockable below main chat
  const [isBottomPanelOpen, setIsBottomPanelOpen] = useState<boolean>(false);
  const [bottomPanelHeight, setBottomPanelHeight] = useState<number>(260);
  const [bottomPanelTabs, setBottomPanelTabs] = useState<RightPaneTab[]>([]);
  const [activeBottomTabId, setActiveBottomTabId] = useState<string | null>(null);
  const [isDraggingBottomPanel, setIsDraggingBottomPanel] = useState<boolean>(false);

  // Per-conversation right pane cache and live state references
  const convoRightPaneMapRef = useRef<Map<string, ConversationRightPaneState>>(new Map());
  const [isRightSidebarTransitioning, setIsRightSidebarTransitioning] = useState(false);
  const rightSidebarTransitionTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    setIsRightSidebarTransitioning(true);
    if (rightSidebarTransitionTimerRef.current) clearTimeout(rightSidebarTransitionTimerRef.current);
    rightSidebarTransitionTimerRef.current = setTimeout(() => {
      setIsRightSidebarTransitioning(false);
    }, SIDE_PANEL_DURATION_MS + 40);
    return () => {
      if (rightSidebarTransitionTimerRef.current) clearTimeout(rightSidebarTransitionTimerRef.current);
    };
  }, [isRightSidebarOpen]);
  const isRightSidebarOpenRef = useRef(isRightSidebarOpen);
  isRightSidebarOpenRef.current = isRightSidebarOpen;
  const isRightSidebarExpandedRef = useRef(isRightSidebarExpanded);
  isRightSidebarExpandedRef.current = isRightSidebarExpanded;
  const rightPaneTabsRef = useRef(rightPaneTabs);
  rightPaneTabsRef.current = rightPaneTabs;
  const activeRightPaneTabIdRef = useRef<string | null>(activeRightPaneTabId);
  activeRightPaneTabIdRef.current = activeRightPaneTabId;
  const sidebarReviewMutationsRef = useRef(sidebarReviewMutations);
  sidebarReviewMutationsRef.current = sidebarReviewMutations;

  // Per-conversation bottom panel cache and live state references
  const convoBottomPanelMapRef = useRef<Map<string, ConversationBottomPanelState>>(new Map());
  const isBottomPanelOpenRef = useRef(isBottomPanelOpen);
  isBottomPanelOpenRef.current = isBottomPanelOpen;
  const bottomPanelTabsRef = useRef(bottomPanelTabs);
  bottomPanelTabsRef.current = bottomPanelTabs;
  const activeBottomTabIdRef = useRef<string | null>(activeBottomTabId);
  activeBottomTabIdRef.current = activeBottomTabId;
  const bottomPanelHeightRef = useRef(bottomPanelHeight);
  bottomPanelHeightRef.current = bottomPanelHeight;

  // Cleanup legacy global open state on mount so it never forces sidepanel open at startup
  useEffect(() => {
    try {
      localStorage.removeItem("const_harness_right_sidebar_open");
    } catch {}
  }, []);

  // Minimum width protection for main content column while giving the right panel generous room
  const MIN_MAIN_CONTENT_WIDTH = 380;

  const clampRightSidebarWidth = useCallback(
    (desiredWidth: number, sidebarOpen = isSidebarOpen) => {
      const windowWidth = typeof window !== "undefined" ? window.innerWidth : 1280;
      const effectiveSidebarWidth = sidebarOpen ? 256 : 0;
      const maxAllowedByMain = Math.max(360, windowWidth - effectiveSidebarWidth - MIN_MAIN_CONTENT_WIDTH - 24);
      const maxRightSidebarWidth = Math.min(
        Math.max(Math.round(windowWidth * 0.72), 780),
        1280,
        maxAllowedByMain
      );
      return Math.min(Math.max(desiredWidth, 360), maxRightSidebarWidth);
    },
    [isSidebarOpen]
  );

  const [rightSidebarWidth, setRightSidebarWidth] = useState<number>(() => {
    const windowWidth = typeof window !== "undefined" ? window.innerWidth : 1280;
    const saved = localStorage.getItem("const_harness_right_sidebar_width_v2");
    const defaultWidth = Math.max(600, Math.round(windowWidth * 0.46));
    const initial = saved ? Number(saved) : defaultWidth;
    const maxAllowed = Math.max(360, windowWidth - 256 - MIN_MAIN_CONTENT_WIDTH - 24);
    const maxRight = Math.min(Math.max(Math.round(windowWidth * 0.72), 780), 1280, maxAllowed);
    return Math.min(Math.max(initial, 360), maxRight);
  });

  useEffect(() => {
    localStorage.setItem("const_harness_right_sidebar_width_v2", String(rightSidebarWidth));
  }, [rightSidebarWidth]);

  // Auto-save active conversation's right pane state (debounced to avoid frame drops on open/close)
  useEffect(() => {
    if (!conversationId) return;
    const state: ConversationRightPaneState = {
      isOpen: isRightSidebarOpen,
      isExpanded: Boolean(isRightSidebarOpen && isRightSidebarExpanded),
      tabs: rightPaneTabs,
      activeTabId: activeRightPaneTabId,
      reviewMutations: sidebarReviewMutations,
    };
    convoRightPaneMapRef.current.set(conversationId, state);
    const timer = setTimeout(() => {
      storeRightPaneState(conversationId, state);
    }, 300);
    return () => clearTimeout(timer);
  }, [conversationId, isRightSidebarOpen, isRightSidebarExpanded, rightPaneTabs, activeRightPaneTabId, sidebarReviewMutations]);

  const saveCurrentConversationRightPaneState = useCallback(() => {
    const currentId = conversationIdRef.current;
    if (!currentId) return;
    const state: ConversationRightPaneState = {
      isOpen: isRightSidebarOpenRef.current,
      isExpanded: Boolean(isRightSidebarOpenRef.current && isRightSidebarExpandedRef.current),
      tabs: rightPaneTabsRef.current,
      activeTabId: activeRightPaneTabIdRef.current,
      reviewMutations: sidebarReviewMutationsRef.current,
    };
    convoRightPaneMapRef.current.set(currentId, state);
    storeRightPaneState(currentId, state);

    const bottomState: ConversationBottomPanelState = {
      isOpen: isBottomPanelOpenRef.current,
      tabs: bottomPanelTabsRef.current,
      activeTabId: activeBottomTabIdRef.current,
      height: bottomPanelHeightRef.current,
    };
    convoBottomPanelMapRef.current.set(currentId, bottomState);
  }, []);

  const restoreConversationRightPaneState = useCallback((targetConvoId: string, explicitState?: ConversationRightPaneState) => {
    if (!targetConvoId) return;
    const state =
      explicitState ||
      convoRightPaneMapRef.current.get(targetConvoId) ||
      getStoredRightPaneState(targetConvoId) ||
      {
        isOpen: false,
        isExpanded: false,
        tabs: [],
        activeTabId: null,
        reviewMutations: null,
      };

    convoRightPaneMapRef.current.set(targetConvoId, state);
    // Seed the cache before React's persistence effect runs, avoiding an echo.
    try { localStorage.setItem(`const_harness_right_pane_${targetConvoId}`, JSON.stringify(state)); } catch {}
    setIsRightSidebarOpen(state.isOpen);
    setIsRightSidebarExpanded(Boolean(state.isOpen && state.isExpanded));
    setRightPaneTabs(state.tabs || []);
    setActiveRightPaneTabId(state.activeTabId || null);
    setSidebarReviewMutations(state.reviewMutations || null);
    setIsOpeningNewTab(false);

    if (state.activeTabId) {
      const activeBrowserTab = state.tabs?.find(
        (t) => t.id === state.activeTabId && t.type === "browser"
      );
      if (activeBrowserTab) {
        void window.electron?.browser?.setActiveTab(activeBrowserTab.id, targetConvoId).catch(() => {});
      }
    }

    const bottomState = convoBottomPanelMapRef.current.get(targetConvoId);
    if (bottomState) {
      setIsBottomPanelOpen(bottomState.isOpen);
      setBottomPanelTabs(bottomState.tabs || []);
      setActiveBottomTabId(bottomState.activeTabId || null);
      if (bottomState.height) setBottomPanelHeight(bottomState.height);
    } else {
      setIsBottomPanelOpen(false);
      setBottomPanelTabs([]);
      setActiveBottomTabId(null);
    }
  }, []);

  // Window resize protection (matching apps/learn)
  useEffect(() => {
    const handleResize = () => {
      setRightSidebarWidth((prev) => clampRightSidebarWidth(prev));
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [clampRightSidebarWidth]);

  // Clamp right sidebar width when left sidebar is opened or closed
  useEffect(() => {
    setRightSidebarWidth((prev) => clampRightSidebarWidth(prev, isSidebarOpen));
  }, [isSidebarOpen, clampRightSidebarWidth]);

  // Measure exact main container pixel width for continuous, glitch-free panel expansion animations
  const mainContainerRef = useRef<HTMLElement | null>(null);
  const [mainContainerWidth, setMainContainerWidth] = useState<number>(0);

  useEffect(() => {
    if (!mainContainerRef.current) return;
    const updateWidth = () => {
      if (mainContainerRef.current) {
        setMainContainerWidth(mainContainerRef.current.clientWidth);
      }
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(mainContainerRef.current);
    return () => ro.disconnect();
  }, []);

  // Cancel the pending collapse if the panel is reopened during its exit.
  useEffect(() => {
    if (isRightSidebarOpen || !isRightSidebarExpanded) return;
    const timer = setTimeout(() => setIsRightSidebarExpanded(false), SIDE_PANEL_DURATION_MS);
    return () => clearTimeout(timer);
  }, [isRightSidebarOpen, isRightSidebarExpanded]);

  const handleCloseRightSidebar = useCallback(() => {
    setIsRightSidebarOpen(false);
  }, []);

  const handleToggleRightSidebar = useCallback(() => {
    setIsRightSidebarOpen((prev) => {
      const next = !prev;
      if (next && remote?.mobile) {
        setIsSidebarOpen(false);
      }
      return next;
    });
  }, [remote?.mobile]);

  const handleSelectRightPaneTab = useCallback((tabId: string) => {
    setActiveRightPaneTabId(tabId);
    setIsOpeningNewTab(false);
  }, []);

  const handleNewBottomTab = useCallback(() => {
    const baseTitle = terminalFolderTitle(undefined, currentProject) || t("bottomPanel.terminal");
    const count = bottomPanelTabsRef.current.filter(tab => tab.type === "terminal" && tab.project === currentProject).length;
    const newTab: RightPaneTab = {
      id: `bottom_terminal_${crypto.randomUUID()}`, type: "terminal",
      title: count === 0 ? baseTitle : `${baseTitle} (${count + 1})`,
      project: currentProject, conversationId,
    };
    setBottomPanelTabs((prev) => [...prev, newTab]);
    setActiveBottomTabId(newTab.id);
    setIsBottomPanelOpen(true);
  }, [currentProject, conversationId, t]);

  const handleToggleBottomPanel = useCallback(() => {
    if (isBottomPanelOpenRef.current) {
      setIsBottomPanelOpen(false);
      return;
    }
    const matchingTabs = bottomPanelTabsRef.current.filter(tab => tab.project === currentProject);
    const tab = matchingTabs.find(tab => tab.id === activeBottomTabIdRef.current) ?? matchingTabs.at(-1);
    if (!tab) {
      handleNewBottomTab();
      return;
    }
    setActiveBottomTabId(tab.id);
    setIsBottomPanelOpen(true);
  }, [currentProject, handleNewBottomTab]);

  const handleBottomTerminalReady = useCallback((id: string, owner: string, cwd: string) => {
    if (conversationIdRef.current !== owner) return;
    setBottomPanelTabs(tabs => updateTerminalLocation(tabs, id, owner, cwd));
  }, []);

  const handleReorderBottomTabs = useCallback((fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return;
    setBottomPanelTabs((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      if (moved) {
        next.splice(toIndex, 0, moved);
      }
      return next;
    });
  }, []);

  const handleClearBottomTerminal = useCallback((tabId: string) => {
    if (window.electron?.terminal?.write) {
      window.electron.terminal.write({ id: tabId, data: "\x0c", conversationId });
    }
  }, [conversationId]);

  const handleCloseBottomTab = useCallback((tabId: string) => {
    window.electron?.terminal?.destroy(tabId, conversationId);
    setBottomPanelTabs((prev) => {
      const remaining = prev.filter((t) => t.id !== tabId);
      if (remaining.length === 0) {
        setIsBottomPanelOpen(false);
        setActiveBottomTabId(null);
      } else if (activeBottomTabId === tabId) {
        setActiveBottomTabId(remaining[remaining.length - 1]?.id ?? null);
      }
      return remaining;
    });
  }, [activeBottomTabId, conversationId]);

  const handleMouseDownRightResize = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingRightSidebar(true);
    const startX = e.clientX;
    const startWidth = rightSidebarWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaX = startX - moveEvent.clientX;
      const newWidth = clampRightSidebarWidth(startWidth + deltaX);
      setRightSidebarWidth(newWidth);
    };

    const handleMouseUp = () => {
      setIsDraggingRightSidebar(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Background Tasks Management
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundTaskItem[]>([]);
  const [isActivityVisible, setIsActivityVisible] = useState(true);
  const [activityRequested, setActivityRequested] = useState(false);
  useEffect(() => { setIsActivityVisible(true); setActivityRequested(false); }, [conversationId]);

  useEffect(() => {
    let disposed = false;
    let request = 0;
    setBackgroundJobs([]);
    const refresh = async () => {
      const currentRequest = ++request;
      try {
        const tasks = await window.electron?.listBackgroundTasks?.(conversationId);
        if (!disposed && currentRequest === request && tasks) {
          setBackgroundJobs(tasks);
        }
      } catch {}
    };
    void refresh();
    const unsubscribe = window.electron?.onBackgroundTaskEvent?.(event => {
      if (event.conversationId === conversationId && event.type !== "output") void refresh();
    });
    return () => { disposed = true; unsubscribe?.(); };
  }, [conversationId]);

  const handleSelectRunningTask = (task: BackgroundTaskItem) => {
    const tabId = `task_${task.id}`;
    const existingTab = rightPaneTabs.find((t) => t.id === tabId || t.taskId === task.id);
    if (existingTab) {
      setActiveRightPaneTabId(existingTab.id);
      setIsRightSidebarOpen(true);
      return;
    }
    const newTab: RightPaneTab = {
      id: tabId,
      title: task.command.length > 20 ? task.command.slice(0, 20) + "..." : task.command,
      type: "task_output",
      taskId: task.id,
      conversationId: task.conversationId || conversationId,
      command: task.command,
    };
    setRightPaneTabs((prev) => [...prev, newTab]);
    setActiveRightPaneTabId(newTab.id);
    setIsRightSidebarOpen(true);
  };

  const handleStopBackgroundTask = async (taskId: string, ownerId = conversationId) => {
    if (window.electron?.killBackgroundTask) {
      try {
        const stopped = await window.electron.killBackgroundTask(taskId, ownerId);
        if (!stopped) toast.error(t("common.failed"));
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t("common.failed"));
      }
    }
  };

  const handleOpenTerminal = async () => {
    handleToggleBottomPanel();
  };

  const handleOpenBrowser = useCallback(
    (initialUrl?: any, options?: { tabId?: string; newTab?: boolean; conversationId?: string }) => {
      const ownerId = options?.conversationId || conversationIdRef.current;
      const foreground = ownerId === conversationIdRef.current;
      const previous = foreground ? {
        isOpen: isRightSidebarOpenRef.current,
        isExpanded: isRightSidebarExpandedRef.current,
        tabs: rightPaneTabsRef.current,
        activeTabId: activeRightPaneTabIdRef.current,
        reviewMutations: sidebarReviewMutationsRef.current,
      } : convoRightPaneMapRef.current.get(ownerId) || getStoredRightPaneState(ownerId) || {
        isOpen: false, tabs: [], activeTabId: null, reviewMutations: null,
      };
      const url = typeof initialUrl === "string" && initialUrl.trim() && initialUrl !== "[object Object]" ? initialUrl.trim() : undefined;
      const state = openBrowserPane(previous, url, options || {}, {
        conversationId: ownerId,
        project: foreground ? currentProject : undefined,
        title: t("rightPane.browser"),
      });
      convoRightPaneMapRef.current.set(ownerId, state);
      storeRightPaneState(ownerId, state);
      setRetainedBrowsers(previous => retainBrowserTabs(previous, state.tabs, ownerId));
      if (foreground) {
        rightPaneTabsRef.current = state.tabs;
        activeRightPaneTabIdRef.current = state.activeTabId;
        setRightPaneTabs(state.tabs);
        setActiveRightPaneTabId(state.activeTabId);
        setIsRightSidebarOpen(true);
        setIsOpeningNewTab(false);
      }
      if (state.activeTabId) void window.electron?.browser?.setActiveTab(state.activeTabId, ownerId).catch(() => {});
    },
    [currentProject, t]
  );

  // Sync active browser tab with Electron BrowserController & listen for AI auto-open requests
  useEffect(() => {
    const activeTab = rightPaneTabs.find((t) => t.id === activeRightPaneTabId);
    if (activeTab && activeTab.type === "browser") {
      void window.electron?.browser?.setActiveTab(activeTab.id, conversationId).catch(() => {});
    }
  }, [activeRightPaneTabId, rightPaneTabs, conversationId]);

  useEffect(() => {
    const unsub = window.electron?.browser?.onOpenTabRequest?.((data) => {
      handleOpenBrowser(data?.url, {
        tabId: data?.tabId,
        newTab: data?.newTab,
        conversationId: data?.conversationId,
      });
    });
    return () => {
      unsub?.();
    };
  }, [handleOpenBrowser]);

  useEffect(() => {
    const handleCustomOpenBrowser = (e: Event) => {
      const customEvent = e as CustomEvent<{ url: string; newTab?: boolean; tabId?: string }>;
      if (customEvent.detail?.url) {
        handleOpenBrowser(customEvent.detail.url, {
          newTab: customEvent.detail.newTab,
          tabId: customEvent.detail.tabId,
        });
      }
    };
    window.addEventListener("const:open-browser-tab", handleCustomOpenBrowser);
    return () => {
      window.removeEventListener("const:open-browser-tab", handleCustomOpenBrowser);
    };
  }, [handleOpenBrowser]);

  const handleUpdateTab = useCallback((tabId: string, updates: Partial<RightPaneTab>) => {
    // Hidden guests keep their owner's cache current without touching the visible pane.
    for (const [ownerId, state] of convoRightPaneMapRef.current) {
      if (ownerId === conversationIdRef.current || !state.tabs.some(tab => tab.id === tabId)) continue;
      const next = { ...state, tabs: state.tabs.map(tab => tab.id === tabId ? { ...tab, ...updates } : tab) };
      convoRightPaneMapRef.current.set(ownerId, next);
      storeRightPaneState(ownerId, next);
      setRetainedBrowsers(previous => retainBrowserTabs(previous, next.tabs, ownerId));
      return;
    }
    setRightPaneTabs((prev) => {
      const index = prev.findIndex((tab) => tab.id === tabId);
      if (index < 0 || Object.entries(updates).every(([key, value]) => prev[index]?.[key as keyof RightPaneTab] === value)) return prev;
      const next = [...prev];
      next[index] = { ...prev[index]!, ...updates };
      return next;
    });
  }, []);

  const [pendingBrowserAttachment, setPendingBrowserAttachment] = useState<AttachedFile | null>(null);

  const handleAttachScreenshotToChat = useCallback(async (screenshot: BrowserScreenshotAttachment) => {
    const byteLength = Math.floor((screenshot.base64.length * 3) / 4);
    let savedPath: string | undefined;
    try {
      const saved = await window.electron?.saveAttachment?.({
        conversationId: conversationIdRef.current,
        name: screenshot.filename,
        base64: screenshot.dataUrl,
      });
      if (saved?.path) savedPath = saved.path;
    } catch {
      // Fallback to inline dataUrl attachment if disk save fails.
    }
    setPendingBrowserAttachment({
      id: `shot_${crypto.randomUUID()}`,
      name: screenshot.filename,
      size: byteLength,
      type: "image",
      url: screenshot.dataUrl,
      base64: screenshot.dataUrl,
      path: savedPath,
    });
    toast.success(
      screenshot.copiedToClipboard
        ? "Screenshot copied & attached to chat"
        : "Screenshot attached to chat",
    );
  }, []);

  const handleSelectElementForChat = (element: BrowserSelectedElement) => {
    const selectorLabel = element.id
      ? `#${element.id}`
      : element.className
      ? `${element.tag}.${element.className.split(" ")[0]}`
      : element.selector || element.tag;
    const details = [
      element.rect ? `${element.rect.width}x${element.rect.height}` : null,
      element.color ? `color: ${element.color}` : null,
      element.font ? `font: ${element.font}` : null,
      element.textSnippet ? `"${element.textSnippet}"` : null,
    ]
      .filter(Boolean)
      .join(", ");

    const formatted = `@browser [${selectorLabel}] (${details})`;
    setEditingPrompt((prev) => (prev ? `${prev} ${formatted} ` : `${formatted} `));
  };

  const handleOpenTabType = async (type: RightPaneTabType) => {
    let title = "";
    let resolvedCwd = currentProject === "Outside Project" ? undefined : currentProject;
    if (type === "terminal") {
      resolvedCwd = undefined;
      const baseTitle = terminalFolderTitle(undefined, currentProject) || t("bottomPanel.terminal");
      const count = rightPaneTabs.filter(tab => tab.type === "terminal" && tab.project === currentProject).length;
      title = count === 0 ? baseTitle : `${baseTitle} (${count + 1})`;
    } else if (type === "review") {
      const count = rightPaneTabs.filter((t) => t.type === type).length;
      title = count === 0 ? "Review" : `Review (${count + 1})`;
    } else if (type === "side_conversation") {
      const count = rightPaneTabs.filter((t) => t.type === type).length;
      title = count === 0 ? "Side chat" : `Side chat ${count + 1}`;
    } else if (type === "directory") {
      if (window.electron?.resolveWorkspacePath) {
        try { resolvedCwd = await window.electron.resolveWorkspacePath({ project: currentProject, conversationId }); }
        catch (error) { toast.error(error instanceof Error ? error.message : t("common.failed")); return; }
      }
      const baseTitle =
        currentProject && currentProject !== "Outside Project"
          ? currentProject.replace(/\\/g, "/").split("/").filter(Boolean).pop() || "Direktori"
          : "Direktori";
      title = baseTitle;
    } else if (type === "trajectory") {
      const count = rightPaneTabs.filter((t) => t.type === type).length;
      const baseTitle = t("rightPane.trajectory") || t("workbench.modelTrajectory") || "Trajectory";
      title = count === 0 ? baseTitle : `${baseTitle} (${count + 1})`;
    } else {
      const count = rightPaneTabs.filter((t) => t.type === type).length;
      title = count === 0 ? "Browser" : `Browser ${count + 1}`;
    }

    if (conversationIdRef.current !== conversationId) return;
    const newTab: RightPaneTab = {
      id: `${type}_${crypto.randomUUID()}`,
      type,
      title,
      url: type === "browser" ? "https://www.google.com" : undefined,
      cwd: resolvedCwd,
      project: currentProject,
      conversationId,
      parentConversationId: conversationId,
      model:
        activeModelItem?.id ||
        activeModelItem?.name ||
        conversations.find((c) => c.id === conversationId)?.model ||
        undefined,
    };
    setRightPaneTabs((prev) => [...prev, newTab]);
    setActiveRightPaneTabId(newTab.id);
    setIsOpeningNewTab(false);
  };

  const handleOpenTrajectory = useCallback((idOrPath?: string) => {
    let targetId: string | null = null;
    if (idOrPath) {
      const cleaned = idOrPath.replace(/^trajectory:\/\//, "");
      const brainMatch = cleaned.match(/brain[/\\]([^/\\]+)/i);
      targetId = (brainMatch ? brainMatch[1] : cleaned.split(/[/\\]/)[0]) || null;
    }

    const allConvos = loadConversations();
    const effectiveConvoId = targetId || conversationId;
    const found = targetId ? allConvos.find((c) => c.id === targetId || (targetId && c.id.includes(targetId))) : null;
    const resolvedConvoId = found ? found.id : effectiveConvoId;
    const resolvedConvoTitle = found?.title || (resolvedConvoId === conversationId ? conversationTitle : "");

    setIsRightSidebarOpen(true);

    setRightPaneTabs((prev) => {
      const existing = prev.find(
        (t) => t.type === "trajectory" && (t.conversationId === resolvedConvoId || (!t.conversationId && resolvedConvoId === conversationId))
      );
      if (existing) {
        setActiveRightPaneTabId(existing.id);
        setIsOpeningNewTab(false);
        return prev;
      }

      if (!idOrPath) {
        const anyTrajectory = prev.find((t) => t.type === "trajectory");
        if (anyTrajectory) {
          setActiveRightPaneTabId(anyTrajectory.id);
          setIsOpeningNewTab(false);
          return prev;
        }
      }

      const baseTitle = t("rightPane.trajectory") || t("workbench.modelTrajectory") || "Trajectory";
      const title = resolvedConvoTitle ? `${resolvedConvoTitle} (${baseTitle})` : baseTitle;

      const newTab: RightPaneTab = {
        id: `trajectory_${Date.now()}`,
        type: "trajectory",
        title,
        conversationId: resolvedConvoId,
        parentConversationId: conversationId,
      };

      setActiveRightPaneTabId(newTab.id);
      setIsOpeningNewTab(false);
      return [...prev, newTab];
    });
  }, [conversationId, conversationTitle, t]);

  const handleCloseTab = (tabId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const tabIndex = rightPaneTabs.findIndex((t) => t.id === tabId);
    const tabToClose = rightPaneTabs.find((t) => t.id === tabId);
    if (tabToClose && tabToClose.type === "terminal") {
      window.electron?.terminal?.destroy(tabId, conversationId);
    }
    const nextTabs = rightPaneTabs.filter((t) => t.id !== tabId);
    setRightPaneTabs(nextTabs);
    if (activeRightPaneTabId === tabId) {
      if (nextTabs.length > 0) {
        const nextActive = nextTabs[Math.min(tabIndex, nextTabs.length - 1)] ?? nextTabs[0];
        if (nextActive) {
          setActiveRightPaneTabId(nextActive.id);
          setIsOpeningNewTab(false);
        } else {
          setActiveRightPaneTabId(null);
          setIsOpeningNewTab(true);
        }
      } else {
        setActiveRightPaneTabId(null);
        setIsOpeningNewTab(true);
      }
    }
  };

  const handleNewTab = () => {
    setIsOpeningNewTab(true);
  };

  const handleReorderTabs = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return;
    setRightPaneTabs((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      if (moved) {
        next.splice(toIndex, 0, moved);
      }
      return next;
    });
  };

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const messagesRef = React.useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const allSessionMutations = useMemo(() => {
    const list: FileMutationRecord[] = [];
    for (const msg of messages) {
      if (msg.mutations) {
        list.push(...msg.mutations);
      }
    }
    return list;
  }, [messages]);

  const sessionMediaAttachments = useMemo(() => collectSessionSources(messages), [messages]);
  const sessionChanges = useMemo(() => collectSessionChanges(allSessionMutations), [allSessionMutations]);
  const currentReviewMutations = useMemo(() => {
    const byId = new Map(allSessionMutations.map(record => [record.id, record]));
    return sidebarReviewMutations?.length
      ? sidebarReviewMutations.map(record => byId.get(record.id) || record) : allSessionMutations;
  }, [allSessionMutations, sidebarReviewMutations]);

  const handleOpenSource = useCallback((source: AttachedFile) => {
    const existing = rightPaneTabs.find(tab => tab.sourceId === source.id || (source.path && tab.filePath === source.path));
    const id = existing?.id || `source_${source.id}`;
    const sourceTab: RightPaneTab = { id, type: "file_preview", title: source.name, filePath: source.path,
      sourceId: source.id, newContent: source.textContent };
    setRightPaneTabs(tabs => existing ? tabs.map(tab => tab.id === id ? { ...tab, ...sourceTab } : tab) : [...tabs, sourceTab]);
    setActiveRightPaneTabId(id);
    setIsOpeningNewTab(false);
    setIsRightSidebarOpen(true);
    if (remote?.mobile) setIsActivityVisible(false);
  }, [rightPaneTabs, remote?.mobile]);

  const handleOpenFileDiff = useCallback((mutation: FileMutationRecord) => {
    setIsRightSidebarOpen(true);
    const filePath = mutation.filePath || mutation.targetFile;
    const fileName =
      filePath.replace(/\\/g, "/").split("/").filter(Boolean).pop() ||
      filePath ||
      "Diff";

    const existing = rightPaneTabs.find(
      (t) =>
        t.type === "file_diff" &&
        (t.filePath === filePath ||
          t.mutation?.targetFile === mutation.targetFile ||
          t.title === fileName)
    );

    if (existing) {
      setRightPaneTabs((prev) =>
        prev.map((t) =>
          t.id === existing.id
            ? {
                ...t,
                mutation,
                filePath,
                previousContent: mutation.previousContent,
                newContent: mutation.newContent,
              }
            : t
        )
      );
      setActiveRightPaneTabId(existing.id);
      setIsOpeningNewTab(false);
      return;
    }

    const newTab: RightPaneTab = {
      id: `diff_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: "file_diff",
      title: fileName,
      filePath,
      mutation,
      previousContent: mutation.previousContent,
      newContent: mutation.newContent,
    };
    setRightPaneTabs((prev) => [...prev, newTab]);
    setActiveRightPaneTabId(newTab.id);
    setIsOpeningNewTab(false);
  }, [rightPaneTabs]);

  const handleOpenFilePreview = useCallback((filePath: string, content?: string) => {
    setIsRightSidebarOpen(true);
    const fileName =
      filePath.replace(/\\/g, "/").split("/").filter(Boolean).pop() ||
      filePath ||
      "Preview";

    const isDirHint = filePath.endsWith("/");

    const existing = rightPaneTabs.find(
      (t) =>
        (t.type === "file_preview" || t.type === "directory") &&
        t.filePath === filePath
    );

    if (existing) {
      if (content !== undefined) {
        setRightPaneTabs((prev) =>
          prev.map((t) =>
            t.id === existing.id ? { ...t, filePath, newContent: content } : t
          )
        );
      }
      setActiveRightPaneTabId(existing.id);
      setIsOpeningNewTab(false);
      return;
    }

    const newTab: RightPaneTab = {
      id: `preview_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: isDirHint ? "directory" : "file_preview",
      isDirectory: isDirHint ? true : undefined,
      title: fileName,
      filePath,
      newContent: content,
    };
    setRightPaneTabs((prev) => [...prev, newTab]);
    setActiveRightPaneTabId(newTab.id);
    setIsOpeningNewTab(false);
  }, [rightPaneTabs]);

  useEffect(() => {
    if (!remote) return;
    const open = (event: Event) => { const directory = (event as CustomEvent<string>).detail; if (typeof directory === "string") handleOpenFilePreview(directory.replace(/\\/g, "/").replace(/\/+$/, "") + "/"); };
    window.addEventListener("const:remote-open-directory", open);
    return () => window.removeEventListener("const:remote-open-directory", open);
  }, [remote, handleOpenFilePreview]);

  const handleOpenReview = useCallback((mutationsToReview?: FileMutationRecord[]) => {
    setIsRightSidebarOpen(true);
    if (mutationsToReview && mutationsToReview.length > 0) {
      setSidebarReviewMutations(mutationsToReview);
    }
    const existing = rightPaneTabs.find((t) => t.type === "review");
    if (existing) {
      setActiveRightPaneTabId(existing.id);
      setIsOpeningNewTab(false);
      return;
    }

    const newTab: RightPaneTab = {
      id: `review_${Date.now()}`,
      type: "review",
      title: "Review",
    };
    setRightPaneTabs((prev) => [...prev, newTab]);
    setActiveRightPaneTabId(newTab.id);
    setIsOpeningNewTab(false);
  }, [rightPaneTabs]);

  const conversationsRef = React.useRef(conversations);
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  const [runningConvoIds, setRunningConvoIds] = useState<Set<string>>(new Set());
  const runningConvoIdsRef = React.useRef(runningConvoIds);
  useEffect(() => {
    runningConvoIdsRef.current = runningConvoIds;
  }, [runningConvoIds]);
  const isExecuting = runningConvoIds.has(conversationId);
  const [queuedMessagesByConvo, setQueuedMessagesByConvo] = useState<Record<string, QueuedMessageItem[]>>({});
  const queuedMessagesByConvoRef = React.useRef(queuedMessagesByConvo);
  useEffect(() => {
    queuedMessagesByConvoRef.current = queuedMessagesByConvo;
  }, [queuedMessagesByConvo]);
  const currentQueuedMessages = queuedMessagesByConvo[conversationId] || [];

  const handleSendMessageRef = React.useRef<(args: any) => void>(() => {});
  const currentProjectRef = React.useRef(currentProject);
  useEffect(() => {
    currentProjectRef.current = currentProject;
  }, [currentProject]);
  const currentModeRef = React.useRef(currentMode);
  useEffect(() => {
    currentModeRef.current = currentMode;
  }, [currentMode]);

  const activeSessionMessagesRef = React.useRef<Map<string, ChatMessage[]>>(new Map());
  const executionStartTimeMapRef = React.useRef<Map<string, number>>(new Map());
  const [liveDurationMs, setLiveDurationMs] = useState<number>(0);

  // Save partial traces periodically so a renderer reload can resume the running chat.
  useEffect(() => {
    const persisted = new Map<string, ChatMessage[]>();
    const checkpoint = () => {
      for (const [id, snapshot] of activeSessionMessagesRef.current) {
        if (!runningConvoIdsRef.current.has(id) || persisted.get(id) === snapshot) continue;
        const target = loadConversations().find((item) => item.id === id);
        if (target) {
          saveConversation({ ...target, messages: snapshot, updatedAt: Date.now() });
          persisted.set(id, snapshot);
        }
      }
    };
    const timer = window.setInterval(checkpoint, 1000);
    return () => { window.clearInterval(timer); checkpoint(); };
  }, []);

  const handleIntelligenceStateChange = useCallback((messageId: string, blockId: string, state: Record<string, unknown>) => {
    const target = loadConversations().find((item) => item.id === conversationId);
    const current = conversationIdRef.current === conversationId
      ? messagesRef.current
      : activeSessionMessagesRef.current.get(conversationId) || target?.messages || [];
    const next = updateIntelligenceUiState(current, messageId, blockId, state);
    if (activeSessionMessagesRef.current.has(conversationId)) activeSessionMessagesRef.current.set(conversationId, next);
    if (conversationIdRef.current === conversationId) {
      messagesRef.current = next;
      setMessages(next);
    }
    if (target) {
      saveConversation({ ...target, messages: next });
      setConversations(loadConversations());
    }
  }, [conversationId]);

  const handleQueueMessage = useCallback((payload: { prompt: string; attachments?: AttachedFile[] }) => {
    const newItem: QueuedMessageItem = {
      id: `queue_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      conversationId,
      prompt: payload.prompt,
      attachments: cleanAttachmentsForPersistence(payload.attachments),
      timestamp: Date.now(),
    };
    setQueuedMessagesByConvo((prev) => ({
      ...prev,
      [conversationId]: [...(prev[conversationId] || []), newItem],
    }));
  }, [conversationId]);

  const handleRemoveQueuedMessage = useCallback((id: string) => {
    setQueuedMessagesByConvo((prev) => ({
      ...prev,
      [conversationId]: (prev[conversationId] || []).filter((item) => item.id !== id),
    }));
  }, [conversationId]);

  const handleEditQueuedMessage = useCallback((id: string, newText: string) => {
    setQueuedMessagesByConvo((prev) => ({
      ...prev,
      [conversationId]: (prev[conversationId] || []).map((item) =>
        item.id === id ? { ...item, prompt: newText } : item
      ),
    }));
  }, [conversationId]);

  const handleSteerMessage = useCallback((item: QueuedMessageItem) => {
    handleRemoveQueuedMessage(item.id);

    if (window.electron?.steerAgent) {
      window.electron
        .steerAgent({
          conversationId: item.conversationId,
          prompt: item.prompt,
          attachments: item.attachments,
        })
        .then((res) => {
          if (!res?.success && res?.notRunning) {
            handleSendMessageRef.current?.({
              prompt: item.prompt,
              project: currentProjectRef.current || "Outside Project",
              mode: currentModeRef.current,
              attachments: item.attachments,
              conversationId: item.conversationId,
            });
          }
        })
        .catch(() => {});
    }
  }, [handleRemoveQueuedMessage]);

  const handleSteerAllQueuedMessages = useCallback(() => {
    const items = queuedMessagesByConvoRef.current[conversationId] || [];
    if (items.length === 0) return;

    setQueuedMessagesByConvo((prev) => ({
      ...prev,
      [conversationId]: [],
    }));

    for (const item of items) {
      handleSteerMessage(item);
    }
  }, [conversationId, handleSteerMessage]);

  const handleSteerDraft = useCallback((payload: { prompt: string; attachments?: AttachedFile[] }) => {
    if (window.electron?.steerAgent) {
      window.electron
        .steerAgent({
          conversationId,
          prompt: payload.prompt,
          attachments: payload.attachments,
        })
        .then((res) => {
          if (!res?.success && res?.notRunning) {
            handleSendMessageRef.current?.({
              prompt: payload.prompt,
              project: currentProjectRef.current || "Outside Project",
              mode: currentModeRef.current,
              attachments: payload.attachments,
              conversationId,
            });
          }
        })
        .catch(() => {});
    }
  }, [conversationId]);
  const [pendingApprovals, setPendingApprovals] = useState<Map<string, ApprovalRequestData>>(new Map());
  const approvalResponseGateRef = useRef(new ApprovalResponseGate());
  const [respondingApprovals, setRespondingApprovals] = useState<Set<string>>(new Set());
  const activeRunIdsRef = useRef(new Map<string, string>());
  const sendingConversationsRef = useRef(new Set<string>());
  const stoppingConversationsRef = useRef(new Set<string>());
  const activeApproval = pendingApprovals.get(conversationId);
  const isRespondingApproval = Boolean(activeApproval && respondingApprovals.has(
    approvalResponseKey(conversationId, activeApproval.approvalId || activeApproval.id),
  ));
  const [pendingQuestions, setPendingQuestions] = useState<
    Map<string, { toolCallId: string; questions: QuestionItem[] }>
  >(new Map());
  const activeQuestion = pendingQuestions.get(conversationId);
  const activeTodos = useMemo(() => latestTodoState(messages), [messages]);

  const [conversationSubAgents, setConversationSubAgents] = useState<Map<string, SubAgentItem[]>>(new Map());

  const activeSubAgents = useMemo(() => {
    const fromMap = conversationSubAgents.get(conversationId);
    if (fromMap && fromMap.length > 0) return fromMap;
    const foundAgents: SubAgentItem[] = [];
    for (const msg of messages) {
      if (msg && msg.role === "assistant" && msg.traceSteps) {
        for (const st of msg.traceSteps) {
          if (!st) continue;
          const isSubTool =
            st.name === "task" ||
            st.name === "spawn_agent" ||
            st.name === "subagent" ||
            st.name === "delegate_task";
          if (!isSubTool) continue;

          const baseRole = (st.args?.agent || st.args?.role || "task") as string;
          const resultStr = typeof st.result === "string" ? st.result : "";

          if (Array.isArray(st.args?.tasks) && st.args.tasks.length > 0) {
            st.args.tasks.forEach((tItem: any, idx: number) => {
              const tRole = (tItem?.agent || tItem?.role || baseRole) as string;
              const tName = (tItem?.id || tItem?.name || `Task${idx + 1}`) as string;
              const tDesc = (tItem?.description || tName || tRole) as string;
              const tPrompt = (tItem?.assignment || tItem?.task || tItem?.prompt || tDesc) as string;
              const agentId = `${st.toolCallId || st.id}_batch_${idx}`;
              const isFailed = st.isError || resultStr.includes(`status="failed"`);
              const isRunning = !st.result || resultStr.includes(`status="running"`);
              if (!foundAgents.some((a) => a.id === agentId)) {
                foundAgents.push({
                  id: agentId,
                  name: tName,
                  role: tRole,
                  description: tDesc,
                  prompt: tPrompt,
                  status: isFailed ? "failed" : isRunning ? "running" : "completed",
                  startTime: st.startTime || Date.now(),
                  endTime: isRunning ? undefined : Date.now(),
                  logs: [],
                  result: resultStr || undefined,
                });
              }
            });
          } else if (
            st.args?.agent ||
            st.args?.role ||
            st.args?.task ||
            st.args?.prompt ||
            st.args?.assignment ||
            st.args?.description
          ) {
            const role = baseRole;
            const nameMatch = resultStr.match(/name="([^"]+)"/);
            const idMatch = resultStr.match(/id="([^"]+)"/);
            const statusMatch = resultStr.match(/status="([^"]+)"/);
            const parsedStatus = statusMatch?.[1];
            const description = (st.args.description || st.args.name || nameMatch?.[1] || role) as string;
            const prompt = (st.args.assignment || st.args.task || st.args.prompt || description) as string;
            const agentId = idMatch?.[1] || (st.result as any)?.agentId || st.toolCallId || st.id;
            const status: SubAgentItem["status"] =
              parsedStatus === "failed" || st.isError
                ? "failed"
                : parsedStatus === "cancelled" || parsedStatus === "killed"
                ? "killed"
                : parsedStatus === "running" || !st.result
                ? "running"
                : "completed";
            if (!foundAgents.some((a) => a.id === agentId)) {
              foundAgents.push({
                id: agentId,
                name: (st.args.name || nameMatch?.[1]) as string | undefined,
                role,
                description,
                prompt,
                status,
                startTime: st.startTime || Date.now(),
                endTime: status === "running" ? undefined : Date.now(),
                logs: [],
                result: resultStr || undefined,
              });
            }
          }
        }
      }
    }
    return foundAgents.length > 0 ? foundAgents : null;
  }, [conversationSubAgents, conversationId, messages]);
  const activeSubAgentsRef = useRef(activeSubAgents);
  useEffect(() => {
    activeSubAgentsRef.current = activeSubAgents;
  }, [activeSubAgents]);

  const handleKillSubAgent = async (agentId: string) => {
    if (window.electron?.killSubAgent) {
      const killed = await window.electron.killSubAgent(agentId, conversationId);
      if (!killed) { toast.error(t("common.failed")); return; }
    }
    setConversationSubAgents((prev) => {
      const next = new Map(prev);
      const list = next.get(conversationId) || [];
      next.set(
        conversationId,
        list.map((a) =>
          a.id === agentId || a.name === agentId
            ? { ...a, status: "killed", endTime: Date.now() }
            : a
        )
      );
      return next;
    });
  };

  const handleOpenSubAgent = useCallback((subAgent: SubAgentItem) => {
    const tabId = `subagent_${subAgent.id}`;
    const existingTab = rightPaneTabs.find((t) => t.id === tabId || t.subAgentId === subAgent.id);
    if (existingTab) {
      setActiveRightPaneTabId(existingTab.id);
      setIsRightSidebarOpen(true);
      return;
    }

    const index = activeSubAgentsRef.current?.findIndex((a) => a.id === subAgent.id) ?? -1;
    const handlePrefix = subAgent.name ? `${subAgent.name}: ` : index >= 0 ? `Sub-agent ${index + 1}: ` : "Sub-agent: ";
    const displayTitle = subAgent.description.toLowerCase().startsWith("sub-agent")
      ? subAgent.description
      : `${handlePrefix}${subAgent.description.slice(0, 30)}`;

    const newTab: RightPaneTab = {
      id: tabId,
      type: "subagent",
      title: displayTitle,
      subAgentId: subAgent.id,
      subAgent,
      createdAt: Date.now(),
    };

    setRightPaneTabs((prev) => [...prev, newTab]);
    setActiveRightPaneTabId(newTab.id);
    setIsRightSidebarOpen(true);
  }, [rightPaneTabs]);

  const handleOpenSubAgentFromTrace = useCallback((step: any) => {
    const args = step.args || {};
    const resultStr = typeof step.result === "string" ? step.result : "";
    const idMatch = resultStr.match(/id="([^"]+)"/);
    const nameMatch = resultStr.match(/name="([^"]+)"/);
    const extractedId = step.targetAgentId || idMatch?.[1];
    const extractedName = step.targetAgentName || args.name || nameMatch?.[1];
    const promptText = args.assignment || args.task || args.prompt || "";
    const title =
      args.description ||
      args.name ||
      args.label ||
      (typeof promptText === "string" && promptText ? promptText.slice(0, 50) : "Subagent Task");

    const matching = activeSubAgentsRef.current?.find(
      (a) =>
        (extractedId && a.id === extractedId) ||
        (extractedName && a.name && a.name.toLowerCase() === String(extractedName).toLowerCase()) ||
        (step.id && a.id.includes(step.id)) ||
        (step.toolCallId && a.id.includes(step.toolCallId)) ||
        a.description === title ||
        (a.prompt && typeof promptText === "string" && promptText.length > 0 && a.prompt.includes(promptText.slice(0, 30)))
    );

    if (matching) {
      handleOpenSubAgent(matching);
      return;
    }

    const statusMatch = resultStr.match(/status="([^"]+)"/);
    const parsedStatus = statusMatch?.[1];
    const fallbackStatus: SubAgentItem["status"] =
      parsedStatus === "failed" || step.isError
        ? "failed"
        : parsedStatus === "cancelled" || parsedStatus === "killed"
        ? "killed"
        : parsedStatus === "running" || !step.result
        ? "running"
        : "completed";

    const fallbackAgent: SubAgentItem = {
      id: extractedId || step.id || `agent_${Date.now()}`,
      name: extractedName,
      description: title,
      prompt: promptText || title,
      role: args.agent || args.role || "task",
      status: fallbackStatus,
      startTime: step.startTime || Date.now() - 5000,
      endTime: fallbackStatus === "running" ? undefined : Date.now(),
      logs: [`Spawned with role '${args.agent || args.role || "task"}'`],
      result: resultStr || undefined,
      error: fallbackStatus === "failed" ? (resultStr || "Failed") : undefined,
    };

    handleOpenSubAgent(fallbackAgent);
  }, [handleOpenSubAgent]);

  const handleAnswerQuestion = useCallback(async (toolCallId: string, answer: any) => {
    setPendingQuestions((prev) => {
      const next = new Map(prev);
      next.delete(conversationId);
      return next;
    });

    setMessages((prev) => {
      const lastIdx = prev.length - 1;
      if (lastIdx < 0) return prev;
      const last = prev[lastIdx];
      if (!last || last.role !== "assistant") return prev;
      const steps = (last.traceSteps || []).map((st) =>
        st.type === "tool" && (st.toolCallId === toolCallId || st.id === toolCallId)
          ? { ...st, result: answer }
          : st
      );
      const tools = (last.toolCalls || []).map((tc) =>
        tc.id === toolCallId ? { ...tc, result: answer } : tc
      );
      const next = [...prev];
      next[lastIdx] = { ...last, traceSteps: steps, toolCalls: tools };
      return next;
    });

    if (window.electron?.answerQuestion) {
      await window.electron.answerQuestion(toolCallId, answer);
    }
  }, [conversationId]);

  useEffect(() => {
    if (!isExecuting) {
      setLiveDurationMs(0);
      return;
    }
    const startTime = executionStartTimeMapRef.current.get(conversationId) || Date.now();
    setLiveDurationMs(Date.now() - startTime);
    const interval = setInterval(() => {
      const start = executionStartTimeMapRef.current.get(conversationId);
      if (start) {
        setLiveDurationMs(Date.now() - start);
      }
    }, 500);
    return () => clearInterval(interval);
  }, [isExecuting, conversationId]);

  const messagesEndRef = React.useRef<HTMLDivElement>(null);
  const chatScrollRef = React.useRef<HTMLDivElement>(null);
  const [previewMedia, setPreviewMedia] = useState<AttachedFile | null>(null);
  const [reviewingMutations, setReviewingMutations] = useState<FileMutationRecord[] | null>(null);

  // Message hover actions state
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedbackMap, setFeedbackMap] = useState<Record<string, "good" | "bad">>({});
  const [editingPrompt, setEditingPrompt] = useState<string>("");
  const [expandedUserMessageId, setExpandedUserMessageId] = useState<string | null>(null);

  // Close expanded user prompt when clicking outside
  useEffect(() => {
    if (!expandedUserMessageId) return;

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest(`[data-expanded-prompt="${expandedUserMessageId}"]`)) {
        return;
      }
      setExpandedUserMessageId(null);
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [expandedUserMessageId]);

  const handleCopyMessage = useCallback(async (id: string, text: string) => {
    try {
      const isAssistant = messagesRef.current.find((message) => message.id === id)?.role === "assistant";
      await navigator.clipboard.writeText(isAssistant ? assistantResponseToText(text) : text);
      setCopiedId(id);
      toast.success(t("toast.copied"));
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      toast.error(t("toast.copyFailed"));
    }
  }, [t]);

  const handleFeedback = useCallback((id: string, type: "good" | "bad") => {
    setFeedbackMap((prev) => ({
      ...prev,
      [id]: prev[id] === type ? undefined! : type,
    }));
    toast.success(type === "good" ? t("toast.responseHelpful") : t("toast.feedbackRecorded"));
  }, [t]);

  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);

  const handleStartEditMessage = useCallback((id: string) => {
    if (isExecuting) return;
    setEditingMessageId(id);
  }, [isExecuting]);

  const handleCancelEditMessage = useCallback(() => {
    setEditingMessageId(null);
  }, []);

  const handleSubmitEditMessage = useCallback(async (
    messageId: string,
    newContent: string,
    messageIdx: number,
    attachments?: AttachedFile[]
  ) => {
    const messages = messagesRef.current;
    const conversations = conversationsRef.current;
    if (isExecuting) {
      toast.warning(t("toast.waitBeforeEditing"));
      return;
    }

    const trimmed = newContent.trim();
    if (!trimmed && (!attachments || attachments.length === 0)) {
      toast.error(t("toast.emptyMessage"));
      return;
    }

    const editModelKey =
      conversations.find((c) => c.id === conversationId)?.model ||
      activeModelItem?.id ||
      activeModelItem?.name;
    if (!isOnline && !isActiveLlmLocal(editModelKey)) {
      toast.error(t("toast.offlineCannotSend"));
      return;
    }

    // 1. Gather all file mutations from this turn onwards that have not been rolled back
    const mutationsToRevert: FileMutationRecord[] = [];
    for (let i = messageIdx; i < messages.length; i++) {
      const msg = messages[i];
      if (msg?.mutations && Array.isArray(msg.mutations)) {
        for (const m of msg.mutations) {
          if (!m.rolledBack) {
            mutationsToRevert.push(m);
          }
        }
      }
    }

    // 2. Perform automated file rollback in reverse chronological order
    if (mutationsToRevert.length > 0 && window.electron?.rollbackFile) {
      let revertedCount = 0;
      for (const rec of [...mutationsToRevert].reverse()) {
        try {
          const res = await window.electron.rollbackFile(rec, conversationId);
          if (!res?.success) { toast.error(res?.message || t("common.failed")); return; }
          revertedCount++;
        } catch (error) { toast.error(error instanceof Error ? error.message : t("common.failed")); return; }
      }
      if (revertedCount > 0) {
        toast.info(t("toast.revertedFiles").replace("{count}", String(revertedCount)));
      }
    }

    if (conversationIdRef.current !== conversationId) return;

    // 3. Truncate conversation history: preserve history strictly before messageIdx
    const targetMsg = messages[messageIdx];
    const updatedUserMsg: ChatMessage = {
      id: targetMsg?.id || messageId || `msg_${Date.now()}_user`,
      role: "user",
      content: trimmed || (attachments && attachments.length > 0 ? "Please analyze the attached media/file(s)." : ""),
      timestamp: Date.now(),
      attachments: cleanAttachmentsForPersistence(attachments !== undefined ? attachments : targetMsg?.attachments),
    };

    const assistantPlaceholder: ChatMessage = {
      id: `msg_${Date.now()}_assistant`,
      role: "assistant",
      content: "",
      thinking: "",
      traceSteps: [],
      toolCalls: [],
      mutations: [],
      timestamp: Date.now(),
    };

    const preservedHistory = messages.slice(0, messageIdx);
    const newStreamMessages = [...preservedHistory, updatedUserMsg];
    const initialSessionMsgs = [...newStreamMessages, assistantPlaceholder];

    setMessages(initialSessionMsgs);
    setEditingMessageId(null);
    setRunningConvoIds((prev) => new Set(prev).add(conversationId));
    executionStartTimeMapRef.current.set(conversationId, Date.now());
    activeSessionMessagesRef.current.set(conversationId, initialSessionMsgs);
    setLiveDurationMs(0);

    // Persist updated conversation to disk
    const stored = loadConversations();
    const target = stored.find((c) => c.id === conversationId);
    if (target) {
      target.messages = newStreamMessages;
      target.updatedAt = Date.now();
      if (!target.model && (activeModelItem?.id || activeModelItem?.name)) {
        target.model = activeModelItem.id || activeModelItem.name;
      }
      saveConversation(target);
      setConversations(loadConversations());
    }

    // 4. Dispatch re-run request to AI agent with clean context
    if (window.electron?.sendMessage) {
      try {
        const allConvos = conversations.length > 0 ? conversations : loadConversations();
        const effectiveModel = target?.model || activeModelItem?.id || activeModelItem?.name;
        const payloadMessages = buildLlmPayloadMessages(newStreamMessages, allConvos, effectiveModel);

        const res = await window.electron.sendMessage({
          messages: payloadMessages,
          model: effectiveModel,
          thinkingLevel: undefined,
          workspacePath: currentProject === "Outside Project" ? undefined : currentProject,
          mode: currentMode,
          runIntent: runIntentByConvoRef.current.get(conversationId) || "default",
          initialGoal: goalByConvoRef.current.get(conversationId),
          approvedPlanPath: approvedPlanPathByConvoRef.current.get(conversationId),
          conversationId,
          authToken: token || undefined,
          contextWindow: activeModelItemRef.current?.contextWindow,
        });

        if (!res.success && res.error) {
          if (shouldNotifyAgentFailure(res)) {
            toast.error(agentFailureText(res, t));
          }
          setRunningConvoIds((prev) => {
            const next = new Set(prev);
            next.delete(conversationId);
            return next;
          });
          activeSessionMessagesRef.current.delete(conversationId);
        }
      } catch (err: any) {
        toast.error(err?.message || "Failed to send edited message");
        setRunningConvoIds((prev) => {
          const next = new Set(prev);
          next.delete(conversationId);
          return next;
        });
        activeSessionMessagesRef.current.delete(conversationId);
      }
    }
  }, [isExecuting, isOnline, t, conversationId, activeModelItem, currentProject, currentMode, token]);

  const renderMessageAttachment = useCallback((att: AttachedFile) => {
    return (
      <MessageAttachmentItem
        key={att.id}
        att={att}
        onPreview={(item) => setPreviewMedia(item)}
      />
    );
  }, []);

  // Clean display project name (e.g. "small-web" instead of full path)
  const displayProject = useMemo(() => {
    if (
      typeof currentProject !== "string" ||
      !currentProject ||
      currentProject === "Outside Project" ||
      currentProject === "[object Object]"
    ) {
      return "";
    }
    return currentProject.replace(/\\/g, "/").split("/").filter(Boolean).pop() || currentProject;
  }, [currentProject]);

  // Dynamic Conversation Width classes (Default: 3xl/768px, Narrow: slightly wider at 640px, Wide: slightly narrower at 4xl/896px)
  const [conversationWidth] = useConversationWidth();

  const landingWidthClass = useMemo(() => {
    if (conversationWidth === "narrow") return "max-w-xl";
    if (conversationWidth === "wide") return "max-w-3xl";
    return "max-w-2xl";
  }, [conversationWidth]);

  const streamWidthClass = useMemo(() => {
    if (conversationWidth === "narrow") return "max-w-[640px]";
    if (conversationWidth === "wide") return "max-w-4xl";
    return "max-w-3xl";
  }, [conversationWidth]);

  const userBubbleWidthClass = useMemo(() => {
    if (conversationWidth === "narrow") return "max-w-[85%] sm:max-w-xl";
    if (conversationWidth === "wide") return "max-w-[85%] sm:max-w-3xl";
    return "max-w-[85%] sm:max-w-2xl";
  }, [conversationWidth]);

  const activeTelemetry = useMemo(() =>
    telemetryByConversationRef.current.get(conversationId) ?? conversations.find(c => c.id === conversationId)?.telemetry,
    [conversationId, conversations, telemetryRevision]);

  const contextUsage = useMemo<ContextUsageData>(() => {
    const snapshot = activeTelemetry?.context;
    const totalTokens = getModelContextLimit(activeModelItem?.id || activeModelItem?.name,
      activeModelItem?.contextWindow ?? snapshot?.totalTokens);
    if (snapshot) return { ...snapshot, totalTokens };
    const messagesTokens = estimateVisibleContext(messages);
    return { usedTokens: messagesTokens, totalTokens, messagesTokens };
  }, [messages, activeModelItem, activeTelemetry]);

  const activeModelItemRef = React.useRef(activeModelItem);
  useEffect(() => {
    activeModelItemRef.current = activeModelItem;
  }, [activeModelItem]);

  const handleModelChange = useCallback((modelItem: ModelItem) => {
    const limit =
      getModelContextLimit(modelItem.id || modelItem.name, modelItem.contextWindow);
    const enrichedItem: ModelItem = {
      ...modelItem,
      contextWindow: limit,
    };
    setActiveModelItem(enrichedItem);
    activeModelItemRef.current = enrichedItem;

    // 1. Always record this as the global last-used model for future new chats
    try {
      if (modelItem.id) {
        localStorage.setItem("const_harness_active_model", modelItem.id);
      }
      if (modelItem.id) {
        localStorage.setItem("const_llm_active_model", modelItem.id);
        window.electron?.saveConfig?.({ activeModel: modelItem.id });
      }
    } catch {}

    // 2. Persist to current workspace if inside an active project
    const currentProj = currentProjectRef.current;
    if (currentProj && currentProj !== "Outside Project" && currentProj !== "[object Object]" && (modelItem.id || modelItem.name)) {
      try {
        localStorage.setItem(`const_harness_workspace_model_${currentProj}`, modelItem.id || modelItem.name);
      } catch {}
    }

    // 3. If currently viewing an existing conversation, persist this model change to that conversation
    const currentId = conversationIdRef.current;
    if (currentId) {
      const stored = loadConversations();
      const target = stored.find((c) => c.id === currentId);
      const chosenId = modelItem.id || modelItem.name;
      const isAlreadySameModel =
        target &&
        (target.model === modelItem.id ||
          target.model === modelItem.name ||
          (target.model && modelItem.name && target.model.toLowerCase() === modelItem.name.toLowerCase()));
      if (target && chosenId && !isAlreadySameModel) {
        target.model = chosenId;
        const telemetry = telemetryByConversationRef.current.get(currentId) ?? target.telemetry;
        if (telemetry?.context) {
          const next = { ...telemetry, context: { ...telemetry.context, model: chosenId, totalTokens: limit, updatedAt: Date.now() } };
          telemetryByConversationRef.current.set(currentId, next);
          target.telemetry = next;
          target.contextUsage = next.context;
          setTelemetryRevision(revision => revision + 1);
        }
        // Keep target.updatedAt untouched so changing the model does NOT bump/reorder history!
        saveConversation(target);
        setConversations(loadConversations());
      }
    }
  }, []);

  const conversationMetrics = useMemo<ConversationMetrics | undefined>(() => {
    if (messages.length === 0) return undefined;
    const usage = summarizeTelemetry(activeTelemetry);
    const assistants = messages.filter(m => m.role === "assistant");
    const tools = new Map<string, { durationMs?: number }>();
    for (const message of assistants) {
      for (const tool of message.toolCalls ?? []) tools.set(tool.id, {});
      for (const step of message.traceSteps ?? []) {
        if (step.type === "tool" && (step.toolCallId || tools.has(step.id))) {
          tools.set(step.toolCallId || step.id, { durationMs: step.durationMs });
        }
      }
    }
    return {
      ...usage, turns: messages.filter(m => m.role === "user").length,
      steps: activeTelemetry ? usage.modelRequests + Math.max(usage.toolCalls, tools.size) : undefined, toolCalls: Math.max(usage.toolCalls, tools.size),
      toolDurationMs: usage.toolDurationMs,
      workingDurationMs: assistants.reduce((n, m) => n + (m.durationMs ?? 0), 0) + (isExecuting ? liveDurationMs : 0),
    };
  }, [messages, activeTelemetry, isExecuting, liveDurationMs]);

  // Smart auto-scroll: pause when user scrolls up, resume when user is near bottom
  const isAutoScrollEnabledRef = useRef<boolean>(true);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState<boolean>(false);
  const lastProgrammaticScrollTimeRef = useRef<number>(0);
  const prevScrollTopRef = useRef<number>(0);

  useEffect(() => {
    const scrollContainer = chatScrollRef.current;
    if (!scrollContainer) return;
    const viewport = (scrollContainer.querySelector("[data-radix-scroll-area-viewport]") ||
      scrollContainer) as HTMLElement;
    if (!viewport) return;

    const handleScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = viewport;
      const isScrollable = scrollHeight > clientHeight + 40;
      const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
      const scrollTolerance = 40;

      const isProgrammatic = Date.now() - lastProgrammaticScrollTimeRef.current < 150;

      if (!isProgrammatic) {
        if (scrollTop < prevScrollTopRef.current) {
          isAutoScrollEnabledRef.current = false;
        } else if (distanceFromBottom < scrollTolerance) {
          isAutoScrollEnabledRef.current = true;
        }
      }

      // Hide if not scrollable or within 180px from bottom (matches const-ai threshold)
      if (distanceFromBottom <= 180 || !isScrollable) {
        setShowScrollBottomBtn(false);
      } else {
        setShowScrollBottomBtn(true);
      }

      prevScrollTopRef.current = scrollTop;
    };

    const handleWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) {
        // User scrolled up with mousewheel -> immediately disable auto-scroll
        isAutoScrollEnabledRef.current = false;
        const { scrollTop, scrollHeight, clientHeight } = viewport;
        const isScrollable = scrollHeight > clientHeight + 40;
        const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
        if (isScrollable && distanceFromBottom > 80) {
          setShowScrollBottomBtn(true);
        }
      }
    };

    viewport.addEventListener("scroll", handleScroll, { passive: true });
    viewport.addEventListener("wheel", handleWheel, { passive: true });
    return () => {
      viewport.removeEventListener("scroll", handleScroll);
      viewport.removeEventListener("wheel", handleWheel);
    };
  }, [messages.length > 0]);

  const scrollToBottom = () => {
    isAutoScrollEnabledRef.current = true;
    setShowScrollBottomBtn(false);
    lastProgrammaticScrollTimeRef.current = Date.now();
    const scrollContainer = chatScrollRef.current;
    const viewport = (scrollContainer?.querySelector("[data-radix-scroll-area-viewport]") ||
      scrollContainer) as HTMLElement | null;
    if (viewport) {
      viewport.scrollTo({
        top: viewport.scrollHeight,
        behavior: "smooth",
      });
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  };

  // Auto scroll to bottom only when enabled
  useEffect(() => {
    if (messages.length > 0 && isAutoScrollEnabledRef.current) {
      const scrollContainer = chatScrollRef.current;
      const viewport = (scrollContainer?.querySelector("[data-radix-scroll-area-viewport]") ||
        scrollContainer) as HTMLElement | null;
      if (viewport) {
        lastProgrammaticScrollTimeRef.current = Date.now();
        viewport.scrollTop = viewport.scrollHeight;
        prevScrollTopRef.current = viewport.scrollTop;
      } else {
        messagesEndRef.current?.scrollIntoView({ behavior: "instant" as any });
      }
    }
  }, [messages, isExecuting]);

  // Query active background sessions on mount & subscribe to session lifecycle
  useEffect(() => {
    let disposed = false;
    const observedSessions = new Map<string, boolean>();
    if (window.electron?.getRunningSessions) {
      window.electron.getRunningSessions().then(async (ids) => {
        if (disposed) return;
        await Promise.all(ids.map(async (id) => {
          if (isSideChatConversation(id) || observedSessions.has(id)) return;
          const snapshot = await window.electron?.getSessionSnapshot?.(id, { hydrate: true });
          if (disposed || observedSessions.has(id) || !snapshot) return;
          executionStartTimeMapRef.current.set(id, snapshot.startedAt);
          activeRunIdsRef.current.set(id, snapshot.runId);
          const live = (snapshot as any).__remoteLive;
          if (Array.isArray(live?.messages) && live.messages.length) {
            const next = normalizeUiMessages(live.messages);
            activeSessionMessagesRef.current.set(id, next);
            if (conversationIdRef.current === id) { messagesRef.current = next; setMessages(next); }
          }
        }));
        if (disposed) return;
        const running = new Set(ids.filter(id => !isSideChatConversation(id) && observedSessions.get(id) !== false));
        for (const [id, active] of observedSessions) if (active) running.add(id);
        runningConvoIdsRef.current = running;
        setRunningConvoIds(running);
      }).catch(() => { if (!disposed) toast.error(t("remoteControl.actionError")); });
    }

    const unsubStarted = window.electron?.onSessionStarted?.((data) => {
      if (data?.conversationId) {
        if (isSideChatConversation(data.conversationId)) return;
        observedSessions.set(data.conversationId, true);
        if (data.runId) activeRunIdsRef.current.set(data.conversationId, data.runId);
        runningConvoIdsRef.current.add(data.conversationId);
        if (data.startedAt && Number.isFinite(data.startedAt)) executionStartTimeMapRef.current.set(data.conversationId, data.startedAt);
        else if (!executionStartTimeMapRef.current.has(data.conversationId)) {
          void window.electron?.getSessionSnapshot?.(data.conversationId).then(snapshot => {
            if (!disposed && snapshot && activeRunIdsRef.current.get(data.conversationId) === snapshot.runId)
              executionStartTimeMapRef.current.set(data.conversationId, snapshot.startedAt);
          }).catch(() => {});
        }
        const history = data.conversationId === conversationIdRef.current
          ? messagesRef.current
          : activeSessionMessagesRef.current.get(data.conversationId) || [];
        if (history[history.length - 1]?.role !== "assistant") {
          const next: ChatMessage[] = [...history, { id: `${data.runId}_live`, role: "assistant", content: "", thinking: "", traceSteps: [], toolCalls: [], mutations: [], timestamp: Date.now() }];
          activeSessionMessagesRef.current.set(data.conversationId, next);
          if (data.conversationId === conversationIdRef.current) { messagesRef.current = next; setMessages(next); }
        }
        setRunningConvoIds((prev) => new Set(prev).add(data.conversationId));
      }
    });

    const unsubEnded = window.electron?.onSessionEnded?.((data) => {
      if (data?.conversationId) {
        if (isSideChatConversation(data.conversationId)) return;
        const currentRunId = activeRunIdsRef.current.get(data.conversationId);
        if (data.runId && currentRunId && data.runId !== currentRunId) return;
        observedSessions.set(data.conversationId, false);
        runningConvoIdsRef.current.delete(data.conversationId);
        stoppingConversationsRef.current.delete(data.conversationId);
        setPendingApprovals((prev) => {
          const current = prev.get(data.conversationId);
          if (!current || (data.runId && current.runId && current.runId !== data.runId)) return prev;
          const next = new Map(prev);
          next.delete(data.conversationId);
          return next;
        });
        setRunningConvoIds((prev) => {
          const next = new Set(prev);
          next.delete(data.conversationId);
          return next;
        });

        const notification = sessionNotification(data, translateRef.current);
        // Only an explicit successful outcome may produce completion feedback.
        try {
          const taskNotifsEnabled = localStorage.getItem("const_harness_task_notifications") !== "false";
          if (taskNotifsEnabled && notification) {
            if (window.electron?.showNotification) {
              window.electron.showNotification({
                title: notification.title,
                body: notification.body,
                silent: true,
              }).catch(() => {});
            } else if (typeof Notification !== "undefined" && Notification.permission === "granted") {
              new Notification(notification.title, {
                body: notification.body,
                silent: true,
              });
            }
          }
        } catch {}

        // Play completion audio chime if enabled
        try {
          const soundEnabled = localStorage.getItem("const_harness_sound_alerts") !== "false";
          if (soundEnabled && notification?.playSound) {
            playTaskCompletionSound();
          }
        } catch {}

        const queued = queuedMessagesByConvoRef.current[data.conversationId];
        if (queued && queued.length > 0) {
          const [nextItem, ...remaining] = queued;
          if (nextItem) {
            queuedMessagesByConvoRef.current = { ...queuedMessagesByConvoRef.current, [data.conversationId]: remaining };
            setQueuedMessagesByConvo((prev) => ({
              ...prev,
              [data.conversationId]: remaining,
            }));
            setTimeout(() => {
              handleSendMessageRef.current?.({
                prompt: nextItem.prompt,
                project: currentProjectRef.current || "Outside Project",
                mode: currentModeRef.current,
                attachments: nextItem.attachments,
                conversationId: data.conversationId,
              });
            }, 150);
          }
        }
      }
    });

    return () => {
      disposed = true;
      unsubStarted?.();
      unsubEnded?.();
    };
  }, []);

  // Handle agent streaming events from Electron main process concurrently across all conversations
  useEffect(() => {
    if (!window.electron?.onAgentEvent) return;

    const unsubscribe = window.electron.onAgentEvent((event: any) => {
      const targetConvoId = event.conversationId || conversationIdRef.current;
      if (!targetConvoId) return;
      if (isSideChatConversation(targetConvoId)) return;
      const currentRunId = activeRunIdsRef.current.get(targetConvoId);
      if (event.runId && currentRunId && event.runId !== currentRunId) return;

      // Retrieve or initialize accumulated message list for this session
      let targetMsgs = activeSessionMessagesRef.current.get(targetConvoId);
      if (!targetMsgs) {
        if (targetConvoId === conversationIdRef.current) {
          targetMsgs = [...messagesRef.current];
        } else {
          const found = conversationsRef.current.find((c) => c.id === targetConvoId);
          targetMsgs = found?.messages ? [...found.messages] : [];
        }
      }

      if (isTelemetryEvent(event)) {
        const target = findCachedConversation(targetConvoId);
        const previous = telemetryByConversationRef.current.get(targetConvoId) ?? target?.telemetry ?? telemetryForHistory(target?.messages ?? targetMsgs);
        const telemetry = reduceTelemetry(previous, event);
        telemetryByConversationRef.current.set(targetConvoId, telemetry);
        if (targetConvoId === conversationIdRef.current) setTelemetryRevision(revision => revision + 1);
        if (target) {
          cacheConversation({ ...target, telemetry, contextUsage: telemetry.context ?? target.contextUsage });
        }
        const requestIds = event.agent?.requests ? Object.keys(event.agent.requests) : event.requestId ? [event.requestId] : [];
        for (const requestId of requestIds) {
          const request = telemetry.requests[requestId];
          if (request?.totalTokens !== undefined && request !== previous?.requests[requestId]) localDb.recordModelRequest(targetConvoId, request).catch(() => {});
        }
      }

      if (event.type === "commentary" || event.type === "tool_call" || event.type === "ask_question" || event.type === "error") {
        const index = targetMsgs.length - 1;
        const last = targetMsgs[index];
        if (last?.role === "assistant") {
          targetMsgs = [...targetMsgs];
          targetMsgs[index] = archiveAssistantCommentary(last, event.type === "commentary" ? event.content : last.content);
        }
      }

      if (event.type === "commentary") {
        activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);
        if (targetConvoId === conversationIdRef.current) { messagesRef.current = targetMsgs; setMessages(targetMsgs); }
      } else if (event.type === "token") {
        if (targetMsgs.length > 0) {
          const lastIdx = targetMsgs.length - 1;
          const last = targetMsgs[lastIdx];
          if (last && last.role === "assistant") {
            // Finalize any open thought step so ThoughtItem auto-closes and freezes duration
            let steps = last.traceSteps;
            if (steps && steps.length > 0) {
              const lastStep = steps[steps.length - 1];
              if (lastStep && lastStep.type === "thought" && lastStep.startTime && !lastStep.durationMs) {
                steps = [...steps];
                steps[steps.length - 1] = {
                  ...lastStep,
                  durationMs: Math.max(1000, Date.now() - lastStep.startTime),
                };
              }
            }
            const updated: ChatMessage = {
              ...last,
              content: last.content + (event.token || ""),
              traceSteps: steps,
            };
            targetMsgs = [...targetMsgs];
            targetMsgs[lastIdx] = updated;
          }
        }
        activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);
        if (targetConvoId === conversationIdRef.current) {
          messagesRef.current = targetMsgs;
          setMessages(targetMsgs);
        }
      } else if (event.type === "token_reset") {
        if (targetMsgs.length > 0) {
          const lastIdx = targetMsgs.length - 1;
          const last = targetMsgs[lastIdx];
          if (last && last.role === "assistant") {
            const updated: ChatMessage = {
              ...last,
              content: "",
            };
            targetMsgs = [...targetMsgs];
            targetMsgs[lastIdx] = updated;
          }
        }
        activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);
        if (targetConvoId === conversationIdRef.current) {
          messagesRef.current = targetMsgs;
          setMessages(targetMsgs);
        }
      } else if (event.type === "thinking") {
        if (targetMsgs.length > 0) {
          const lastIdx = targetMsgs.length - 1;
          const last = targetMsgs[lastIdx];
          if (last && last.role === "assistant") {
            const steps: TraceStep[] = last.traceSteps ? [...last.traceSteps] : [];
            const lastStep = steps[steps.length - 1];
            if (lastStep && lastStep.type === "thought") {
              steps[steps.length - 1] = {
                ...lastStep,
                content: (lastStep.content || "") + (event.thinking || ""),
              };
            } else {
              steps.push({
                id: `thought_${Date.now()}_${steps.length}`,
                type: "thought",
                content: event.thinking || "",
                startTime: Date.now(),
              });
            }
            const updated: ChatMessage = {
              ...last,
              thinking: (last.thinking || "") + (event.thinking || ""),
              traceSteps: steps,
            };
            targetMsgs = [...targetMsgs];
            targetMsgs[lastIdx] = updated;
          }
        }
        activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);
        if (targetConvoId === conversationIdRef.current) {
          messagesRef.current = targetMsgs;
          setMessages(targetMsgs);
        }
      } else if (event.type === "tool_call") {
        if (targetMsgs.length > 0) {
          const lastIdx = targetMsgs.length - 1;
          const last = targetMsgs[lastIdx];
          if (last && last.role === "assistant") {
            const steps: TraceStep[] = last.traceSteps ? [...last.traceSteps] : [];
            const lastStep = steps[steps.length - 1];
            if (lastStep && lastStep.type === "thought" && lastStep.startTime && !lastStep.durationMs) {
              steps[steps.length - 1] = {
                ...lastStep,
                durationMs: Math.max(1000, Date.now() - lastStep.startTime),
              };
            }
            const callId = event.toolCallId || `tc_${Date.now()}_${steps.length}`;
            steps.push({
              id: callId,
              type: "tool",
              toolCallId: callId,
              name: event.toolName || "tool",
              args: event.args,
              startTime: Date.now(),
            });
            const tools = last.toolCalls ? [...last.toolCalls] : [];
            tools.push({
              id: callId,
              name: event.toolName || "tool",
              args: event.args,
            });
            const updated: ChatMessage = {
              ...last,
              toolCalls: tools,
              traceSteps: steps,
            };
            targetMsgs = [...targetMsgs];
            targetMsgs[lastIdx] = updated;
          }
        }
        activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);
        if (targetConvoId === conversationIdRef.current) {
          messagesRef.current = targetMsgs;
          setMessages(targetMsgs);
        }
      } else if (event.type === "tool_result") {
        if (targetMsgs.length > 0) {
          const lastIdx = targetMsgs.length - 1;
          const last = targetMsgs[lastIdx];
          if (last && last.role === "assistant") {
            const tools = (last.toolCalls || []).map((tc) =>
              tc.id === event.toolCallId
                ? { ...tc, result: event.result, isError: event.isError }
                : tc
            );
            const steps = (last.traceSteps || []).map((st) => {
              if (st.type === "tool" && (st.toolCallId === event.toolCallId || st.id === event.toolCallId)) {
                const durationMs = event.durationMs ?? st.durationMs;
                return { ...st, result: event.result, isError: event.isError, durationMs };
              }
              return st;
            });
            const updated: ChatMessage = {
              ...last,
              toolCalls: tools,
              traceSteps: steps,
            };
            targetMsgs = [...targetMsgs];
            targetMsgs[lastIdx] = updated;
          }
        }
        if (event.toolName === "ask_question") {
          setPendingQuestions((prev) => {
            if (!prev.has(targetConvoId)) return prev;
            const next = new Map(prev);
            next.delete(targetConvoId);
            return next;
          });
        }
        activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);
        if (targetConvoId === conversationIdRef.current) {
          messagesRef.current = targetMsgs;
          setMessages(targetMsgs);
        }
      } else if (event.type === "file_mutation") {
        if (targetMsgs.length > 0) {
          const lastIdx = targetMsgs.length - 1;
          const last = targetMsgs[lastIdx];
          if (last && last.role === "assistant") {
            const mutations = last.mutations ? [...last.mutations] : [];
            if (event.record) {
              mutations.push(event.record);
            }
            const steps = event.record ? attachFileMutation(last.traceSteps || [], event.record, event.toolCallId) : last.traceSteps;
            const updated: ChatMessage = {
              ...last,
              mutations,
              traceSteps: steps,
            };
            targetMsgs = [...targetMsgs];
            targetMsgs[lastIdx] = updated;
          }
        }
        activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);
        if (targetConvoId === conversationIdRef.current) {
          messagesRef.current = targetMsgs;
          setMessages(targetMsgs);
        }
      } else if (event.type === "approval_request") {
        const approvalData: ApprovalRequestData = event.approval || {
          id: event.id || event.approvalId,
          approvalId: event.approvalId || event.id,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          command: event.command,
          args: event.args,
          cwd: event.cwd,
          description: event.description,
          reason: event.reason,
          createdAt: event.createdAt || event.timestamp || Date.now(),
          timestamp: event.timestamp || event.createdAt || Date.now(),
        };
        if (approvalData && (approvalData.id || approvalData.approvalId)) {
          approvalData.runId = event.runId;
          setPendingApprovals((prev) => {
            const next = new Map(prev);
            next.set(targetConvoId, approvalData);
            return next;
          });
          setTimeout(() => {
            messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
          }, 60);
        }
      } else if (event.type === "approval_resolved") {
        if (event.approvalId) setPendingApprovals((prev) => removeMatchingApproval(prev, targetConvoId, event.approvalId));
      } else if (event.type === "plan_mode_changed") {
        setRunIntentByConvo((prev) => {
          const next = new Map(prev);
          if (event.active) next.set(targetConvoId, "plan");
          else if (next.get(targetConvoId) === "plan") next.delete(targetConvoId);
          return next;
        });
        if (event.approved && event.planPath) {
          setApprovedPlanPathByConvo((prev) => {
            const next = new Map(prev);
            next.set(targetConvoId, event.planPath);
            return next;
          });
        }
      } else if (event.type === "goal_update") {
        setGoalByConvo((prev) => {
          const next = new Map(prev);
          if (event.goal) next.set(targetConvoId, event.goal);
          else next.delete(targetConvoId);
          return next;
        });
        if (
          event.goal &&
          (event.goal.status === "complete" || event.goal.status === "dropped" || event.goal.status === "paused")
        ) {
          setRunIntentByConvo((prev) => {
            if (prev.get(targetConvoId) !== "goal") return prev;
            const next = new Map(prev);
            next.delete(targetConvoId);
            return next;
          });
        }
      } else if (event.type === "todo_update") {
        const todos = parseTodoItems(event.todos);
        if (!todos) return;
        if (targetMsgs.length > 0) {
          const lastIdx = targetMsgs.length - 1;
          const last = targetMsgs[lastIdx];
          if (last && last.role === "assistant") {
            const updated: ChatMessage = {
              ...last,
              todos,
            };
            targetMsgs = [...targetMsgs];
            targetMsgs[lastIdx] = updated;
          }
        }
        activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);
        if (targetConvoId === conversationIdRef.current) {
          messagesRef.current = targetMsgs;
          setMessages(targetMsgs);
        }
      } else if (event.type === "question_resolved") {
        setPendingQuestions(prev => { if (prev.get(targetConvoId)?.toolCallId !== event.toolCallId) return prev; const next = new Map(prev); next.delete(targetConvoId); return next; });
      } else if (event.type === "ask_question") {
        setPendingQuestions((prev) => {
          const next = new Map(prev);
          next.set(targetConvoId, {
            toolCallId: event.toolCallId,
            questions: event.questions,
          });
          return next;
        });
        if (targetMsgs.length > 0) {
          const lastIdx = targetMsgs.length - 1;
          const last = targetMsgs[lastIdx];
          if (last && last.role === "assistant") {
            const steps: TraceStep[] = last.traceSteps ? [...last.traceSteps] : [];
            const callId = event.toolCallId || `tc_q_${Date.now()}`;
            const existing = steps.find((s) => s.id === callId || s.toolCallId === callId);
            if (!existing) {
              steps.push({
                id: callId,
                type: "tool",
                toolCallId: callId,
                name: "ask_question",
                args: { questions: event.questions },
              });
              const tools = last.toolCalls ? [...last.toolCalls] : [];
              tools.push({
                id: callId,
                name: "ask_question",
                args: { questions: event.questions },
              });
              const updated: ChatMessage = {
                ...last,
                toolCalls: tools,
                traceSteps: steps,
              };
              targetMsgs = [...targetMsgs];
              targetMsgs[lastIdx] = updated;
            }
          }
        }
        activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);
        if (targetConvoId === conversationIdRef.current) {
          messagesRef.current = targetMsgs;
          setMessages(targetMsgs);
        }
      } else if (event.type === "task_started") {
        if (event.task && targetConvoId === conversationIdRef.current) {
          setBackgroundJobs((prev) => {
            const filtered = prev.filter((t) => t.id !== event.task.id);
            return [...filtered, event.task];
          });
        }
      } else if (event.type === "task_stopped") {
        if (event.taskId && targetConvoId === conversationIdRef.current) {
          setBackgroundJobs((prev) => prev.map(task => task.id === event.taskId && task.status === "running"
            ? { ...task, status: event.code === null ? "killed" : event.code === 0 ? "completed" : "failed" } : task));
        }
      } else if (event.type === "subagent_started") {
        if (event.agent) {
          setConversationSubAgents((prev) => {
            const next = new Map(prev);
            const list = next.get(targetConvoId) || [];
            const filtered = list.filter((a) => a.id !== event.agent!.id);
            next.set(targetConvoId, [...filtered, event.agent!]);
            return next;
          });
        }
      } else if (event.type === "subagent_updated") {
        if (event.agent) {
          setConversationSubAgents((prev) => {
            const next = new Map(prev);
            const list = next.get(targetConvoId) || [];
            const idx = list.findIndex((a) => a.id === event.agent!.id);
            if (idx >= 0) {
              const updatedList = [...list];
              updatedList[idx] = { ...updatedList[idx]!, ...event.agent! };
              next.set(targetConvoId, updatedList);
            } else {
              next.set(targetConvoId, [...list, event.agent!]);
            }
            return next;
          });
        }
      } else if (event.type === "subagent_finished" || event.type === "subagent_killed") {
        const agentId = event.agentId || event.agent?.id;
        if (agentId) {
          setConversationSubAgents((prev) => {
            const next = new Map(prev);
            const list = next.get(targetConvoId) || [];
            const status =
              event.type === "subagent_killed"
                ? "killed"
                : event.error || event.agent?.status === "failed"
                ? "failed"
                : event.agent?.status || "completed";
            const updatedList = list.map((a) =>
              a.id === agentId
                ? {
                    ...a,
                    ...(event.agent || {}),
                    status: status as any,
                    result: event.result ?? event.agent?.result ?? a.result,
                    error: event.error ?? event.agent?.error ?? a.error,
                    endTime: event.agent?.endTime || Date.now(),
                  }
                : a
            );
            next.set(targetConvoId, updatedList);
            return next;
          });
        }
      } else if (event.type === "steer_message") {
        if (event.message) {
          const steerMsg: ChatMessage = {
            id: `msg_${Date.now()}_steer`,
            role: "user",
            content: event.message.sourceSideChatId ? t("rightPane.sideDirection") : event.message.content || "",
            sideInstruction: event.message.sourceSideChatId ? (typeof event.message.content === "string" ? event.message.content : event.message.content?.filter((part: any) => part.type === "text").map((part: any) => part.text).join("\n")) : undefined,
            sourceSideChatId: event.message.sourceSideChatId,
            timestamp: event.message.timestamp || Date.now(),
            attachments: event.message.attachments,
          };
          const nextAssistantPlaceholder: ChatMessage = {
            id: `msg_${Date.now()}_assistant`,
            role: "assistant",
            content: "",
            thinking: "",
            traceSteps: [],
            toolCalls: [],
            mutations: [],
            timestamp: Date.now(),
          };
          targetMsgs = [...targetMsgs, steerMsg, nextAssistantPlaceholder];
          activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);
          if (targetConvoId === conversationIdRef.current) {
            messagesRef.current = targetMsgs;
            setMessages(targetMsgs);
          }
        }
      } else if (event.type === "done") {
        setRunningConvoIds((prev) => {
          const next = new Set(prev);
          next.delete(targetConvoId);
          return next;
        });

        // Queued messages are dispatched once, by session-ended after backend cleanup.

        setPendingApprovals((prev) => {
          if (!prev.has(targetConvoId)) return prev;
          const next = new Map(prev);
          next.delete(targetConvoId);
          return next;
        });

        const startTime = executionStartTimeMapRef.current.get(targetConvoId);
        const finalDuration = startTime ? Date.now() - startTime : undefined;
        executionStartTimeMapRef.current.delete(targetConvoId);

        if (targetMsgs.length > 0) {
          const lastIdx = targetMsgs.length - 1;
          if (targetMsgs[lastIdx]?.role === "assistant") {
            const curContent = targetMsgs[lastIdx].content;
            const steps = (targetMsgs[lastIdx].traceSteps || []).map((st) => {
              if (st.type === "thought" && st.startTime && !st.durationMs) {
                return {
                  ...st,
                  durationMs: Math.max(1000, Date.now() - st.startTime),
                };
              }
              return st;
            });
            const lastMsg = targetMsgs[lastIdx];
            if (lastMsg) {
              targetMsgs = [...targetMsgs];
              targetMsgs[lastIdx] = {
                ...lastMsg,
                id: lastMsg.id || `msg_${Date.now()}_assistant`,
                role: "assistant",
                content: event.fullContent || curContent || "",
                durationMs: finalDuration,
                traceSteps: steps,
              };
            }
          }
        }
        activeSessionMessagesRef.current.delete(targetConvoId);

        if (targetConvoId === conversationIdRef.current) {
          messagesRef.current = targetMsgs;
          setMessages(targetMsgs);
        }

        const stored = loadConversations();
        const target = stored.find((c) => c.id === targetConvoId);
        if (target) {
          target.messages = targetMsgs;
          target.updatedAt = Date.now();
          target.telemetry = telemetryByConversationRef.current.get(targetConvoId) ?? target.telemetry;
          target.contextUsage = target.telemetry?.context ?? target.contextUsage;
          saveConversation(target);
          setConversations(loadConversations());
        }
      } else if (event.type === "error") {
        setRunningConvoIds((prev) => {
          const next = new Set(prev);
          next.delete(targetConvoId);
          return next;
        });

        setPendingApprovals((prev) => {
          if (!prev.has(targetConvoId)) return prev;
          const next = new Map(prev);
          next.delete(targetConvoId);
          return next;
        });

        setPendingQuestions((prev) => {
          if (!prev.has(targetConvoId)) return prev;
          const next = new Map(prev);
          next.delete(targetConvoId);
          return next;
        });

        const startTime = executionStartTimeMapRef.current.get(targetConvoId);
        const finalDuration = startTime ? Math.max(1000, Date.now() - startTime) : undefined;
        executionStartTimeMapRef.current.delete(targetConvoId);

        const errorText = agentFailureText(event, translateRef.current);
        const isUserCancelled = isAgentCancellation(event);
        if (!isUserCancelled && isNetworkErrorText(event.error)) {
          emitNetworkHint("offline");
        }

        if (targetMsgs.length > 0) {
          const lastIdx = targetMsgs.length - 1;
          const lastMsg = targetMsgs[lastIdx];
          if (lastMsg && lastMsg.role === "assistant") {
            const steps: TraceStep[] = (lastMsg.traceSteps || []).map((st) => {
              if (st.type === "thought" && st.startTime && !st.durationMs) {
                return {
                  ...st,
                  durationMs: Math.max(1000, Date.now() - st.startTime),
                };
              }
              if (st.type === "tool" && !st.result) {
                return {
                  ...st,
                  result: isUserCancelled ? "Cancelled by user." : "Tool failed due to error.",
                  isError: true,
                  durationMs: st.durationMs || 1000,
                };
              }
              return st;
            });

            if (steps.length === 0) {
              steps.push({
                id: `thought_err_${Date.now()}`,
                type: "thought",
                content: lastMsg.thinking || (isUserCancelled ? "Task execution stopped by user." : errorText),
                durationMs: finalDuration || lastMsg.durationMs || 1000,
              });
            }

            let finalContent = lastMsg.content ? lastMsg.content.trim() : "";
            if (!finalContent) {
              finalContent = isUserCancelled ? "User cancelled agent execution." : errorText;
            } else if (
              !finalContent.includes(errorText) &&
              !finalContent.includes("User cancelled")
            ) {
              finalContent = `${finalContent}\n\n${isUserCancelled ? "User cancelled agent execution." : errorText}`;
            }

            targetMsgs = [...targetMsgs];
            targetMsgs[lastIdx] = {
              ...lastMsg,
              id: lastMsg.id || `msg_${Date.now()}_assistant`,
              role: "assistant",
              content: finalContent,
              durationMs: finalDuration || lastMsg.durationMs || 1000,
              traceSteps: steps,
            };
          } else {
            const newAssistantMsg: ChatMessage = {
              id: `msg_${Date.now()}_assistant`,
              role: "assistant",
              content: isUserCancelled ? "User cancelled agent execution." : errorText,
              durationMs: finalDuration || 1000,
              timestamp: Date.now(),
              traceSteps: [
                {
                  id: `thought_err_${Date.now()}`,
                  type: "thought",
                  content: isUserCancelled ? "Task execution stopped by user." : errorText,
                  durationMs: finalDuration || 1000,
                },
              ],
            };
            targetMsgs = [...targetMsgs, newAssistantMsg];
          }
        }

        activeSessionMessagesRef.current.set(targetConvoId, targetMsgs);

        if (targetConvoId === conversationIdRef.current) {
          messagesRef.current = targetMsgs;
          setMessages(targetMsgs);
        }

        const stored = loadConversations();
        const target = stored.find((c) => c.id === targetConvoId);
        if (target) {
          target.messages = targetMsgs;
          target.updatedAt = Date.now();
          saveConversation(target);
          setConversations(loadConversations());
        }

        if (isUserCancelled) {
          // Handled without error notification
        } else {
          toast.error(errorText);
        }
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

  const handleRunIntentChange = useCallback(
    (nextIntent: "default" | "plan" | "goal") => {
      const activeConvoId = conversationIdRef.current;
      setRunIntentByConvo((prev) => {
        const next = new Map(prev);
        if (nextIntent === "default") next.delete(activeConvoId);
        else next.set(activeConvoId, nextIntent);
        return next;
      });
      if (nextIntent === "default") {
        // Turning off Goal toggle pauses an active goal rather than destroying it (OMP semantics)
        setGoalByConvo((prev) => {
          const existing = prev.get(activeConvoId);
          if (!existing || existing.status !== "active") return prev;
          const next = new Map(prev);
          next.set(activeConvoId, { ...existing, status: "paused", updatedAt: Date.now() });
          return next;
        });
      }
    },
    [],
  );

  const handleSlashCommand = async (command: BuiltinSlashCommandId, args: string) => {
    const activeConvoId = conversationIdRef.current;

    if (command === "btw") {
      // Open/focus existing SideChat for this conversation, or create a new one cleanly
      const existingSideTab = rightPaneTabs.find((tab) => tab.type === "side_conversation");
      let targetTabId: string;
      if (existingSideTab) {
        targetTabId = existingSideTab.sideChatId || existingSideTab.id;
        setActiveRightPaneTabId(existingSideTab.id);
        setIsOpeningNewTab(false);
        setIsRightSidebarOpen(true);
      } else {
        targetTabId = `side_conversation_${crypto.randomUUID()}`;
        const newTab: RightPaneTab = {
          id: targetTabId,
          type: "side_conversation",
          title: "Side chat",
          project: currentProject,
          conversationId: activeConvoId,
          parentConversationId: activeConvoId,
          model:
            activeModelItem?.id ||
            activeModelItem?.name ||
            conversations.find((c) => c.id === activeConvoId)?.model ||
            undefined,
        };
        setRightPaneTabs((prev) => [...prev, newTab]);
        setActiveRightPaneTabId(targetTabId);
        setIsOpeningNewTab(false);
        setIsRightSidebarOpen(true);
      }
      if (args.trim()) {
        enqueueSideChatBtwPrompt(targetTabId, args.trim());
      }
      return;
    }

    if (command === "goal") {
      const sub = args.trim().toLowerCase();
      const existingGoal = goalByConvoRef.current.get(activeConvoId);
      if (sub === "status") {
        if (!existingGoal) {
          toast.info("No active goal in this conversation.");
        } else {
          const budgetInfo = existingGoal.tokenBudget ? ` · ${existingGoal.tokensUsed ?? 0}/${existingGoal.tokenBudget} tok` : "";
          toast.info(`Goal (${existingGoal.status}): ${existingGoal.objective}${budgetInfo}`);
        }
        return;
      }
      if (sub === "pause") {
        if (existingGoal && (existingGoal.status === "active" || existingGoal.status === "budget-limited")) {
          setGoalByConvo((prev) => {
            const next = new Map(prev);
            next.set(activeConvoId, { ...existingGoal, status: "paused", updatedAt: Date.now() });
            return next;
          });
          handleRunIntentChange("default");
          toast.info("Goal paused. Use /goal resume to continue.");
        } else {
          toast.info("No active goal to pause.");
        }
        return;
      }
      if (sub === "drop") {
        if (existingGoal) {
          setGoalByConvo((prev) => {
            const next = new Map(prev);
            next.delete(activeConvoId);
            return next;
          });
          handleRunIntentChange("default");
          toast.info("Goal dropped.");
        } else {
          toast.info("No active goal to drop.");
        }
        return;
      }
      if (sub === "resume") {
        if (!existingGoal || existingGoal.status === "complete" || existingGoal.status === "dropped") {
          toast.info("No paused goal to resume.");
          return;
        }
        const resumed = { ...existingGoal, status: "active" as const, updatedAt: Date.now() };
        setGoalByConvo((prev) => {
          const next = new Map(prev);
          next.set(activeConvoId, resumed);
          return next;
        });
        handleRunIntentChange("goal");
        void handleSendMessage({
          prompt: `Resume active goal: ${resumed.objective}`,
          project: currentProject,
          mode: currentMode,
          runIntent: "goal",
          goalObjective: resumed.objective,
          model: activeModelItem?.id || activeModelItem?.name || undefined,
          providerId: activeModelItem?.provider,
        });
        return;
      }
      return;
    }

    if (command === "compact") {
      if (isCompacting) return;
      const currentMsgs = messagesRef.current;
      if (currentMsgs.length < 2) {
        toast.info("Percakapan masih terlalu singkat untuk di-compact.");
        return;
      }
      if (!window.electron?.compactConversation) {
        toast.error("Context compaction requires the desktop runtime.");
        return;
      }
      setIsCompacting(true);
      toast.info("Compacting conversation context...");
      try {
        const allConvos = conversations.length > 0 ? conversations : loadConversations();
        const modelForCompact = activeModelItem?.id || activeModelItem?.name || undefined;
        // Find previous compaction boundary (OMP iterative update)
        let prevBoundaryIdx = -1;
        for (let i = currentMsgs.length - 1; i >= 0; i--) {
          if (currentMsgs[i]?.isCompactionBoundary && currentMsgs[i]?.compactionMeta?.summary) {
            prevBoundaryIdx = i;
            break;
          }
        }
        const previousSummary =
          prevBoundaryIdx >= 0 ? currentMsgs[prevBoundaryIdx]?.compactionMeta?.summary : undefined;
        const deltaMsgs = prevBoundaryIdx >= 0 ? currentMsgs.slice(prevBoundaryIdx + 1) : currentMsgs;
        if (deltaMsgs.length < 2 && previousSummary) {
          toast.info("Belum ada pesan baru yang cukup sejak compact terakhir.");
          return;
        }
        const payloadMessages = deltaMsgs.flatMap((m) => formatChatMessageForLlm(m, allConvos, modelForCompact));
        const res = await window.electron.compactConversation({
          conversationId: activeConvoId,
          messages: payloadMessages,
          model: modelForCompact,
          providerId: activeModelItem?.provider,
          authToken: token || undefined,
          focus: args.trim() || undefined,
          previousSummary,
        });
        if (!res?.success || !res.summary) {
          toast.error(res?.error || "Failed to compact conversation.");
          return;
        }
        // Non-destructive OMP compaction boundary: preserves all prior chat scrollback in UI!
        const boundaryMsg: ChatMessage = {
          id: `msg_${Date.now()}_compact`,
          role: "system",
          content: res.summary,
          timestamp: Date.now(),
          isCompactionBoundary: true,
          compactionMeta: {
            beforeTokens: res.beforeTokens || 0,
            afterTokens: res.afterTokens || 0,
            keptCount: res.keptCount || 0,
            summary: res.summary,
            readFiles: res.readFiles,
            modifiedFiles: res.modifiedFiles,
          },
        };
        const nextMsgs = [...currentMsgs, boundaryMsg];
        messagesRef.current = nextMsgs;
        setMessages(nextMsgs);
        const existing = loadConversations().find((c) => c.id === activeConvoId);
        if (existing) {
          saveConversation({
            ...existing,
            messages: nextMsgs,
            updatedAt: Date.now(),
          });
          setConversations(loadConversations());
        }
        toast.success(
          `Context compacted (~${Math.round((res.beforeTokens || 0) / 100) / 10}k → ~${Math.round((res.afterTokens || 0) / 100) / 10}k tokens)`,
        );
      } catch (err: any) {
        toast.error(err?.message || "Failed to compact conversation.");
      } finally {
        setIsCompacting(false);
      }
    }
  };

  const handleSendMessage = async ({
    prompt,
    project,
    mode,
    runIntent,
    goalObjective,
    model,
    providerId,
    thinkingLevel,
    attachments,
    maxOutputTokens,
    conversationId: explicitConvoId,
  }: {
    prompt: string;
    project: string;
    mode: "request_review" | "ask_before_changes" | "full_access";
    runIntent?: "default" | "plan" | "goal";
    goalObjective?: string;
    model?: string;
    providerId?: string;
    thinkingLevel?: string;
    attachments?: AttachedFile[];
    maxOutputTokens?: number;
    conversationId?: string;
  }) => {
    const targetConvoId = explicitConvoId || conversationIdRef.current;
    if ((!prompt.trim() && (!attachments || attachments.length === 0)) || runningConvoIdsRef.current.has(targetConvoId) || sendingConversationsRef.current.has(targetConvoId) || stoppingConversationsRef.current.has(targetConvoId)) return;

    if (!isOnline && !isActiveLlmLocal(model)) {
      toast.error(t("toast.offlineCannotSend"));
      return;
    }

    sendingConversationsRef.current.add(targetConvoId);

    const existing = loadConversations().find((item) => item.id === targetConvoId);
    const { isVisible, history } = resolveConversationHistory<ChatMessage>(
      targetConvoId, conversationIdRef.current, messagesRef.current,
      activeSessionMessagesRef.current, existing?.messages,
    );
    if (!isVisible && existing) {
      project = existing.project || "Outside Project";
      mode = existing.mode || mode;
      model = existing.model || model;
    }
    if (isVisible) setEditingPrompt("");

    const effectivePrompt =
      prompt.trim() ||
      (attachments && attachments.length > 0 ? "Please analyze the attached media/file(s)." : "");

    const resolvedAttachments = await transcribeAudioAttachments(attachments, token || undefined);

    const userMsg: ChatMessage = {
      id: `msg_${Date.now()}_user`,
      role: "user",
      content: effectivePrompt,
      timestamp: Date.now(),
      attachments: cleanAttachmentsForPersistence(resolvedAttachments),
    };

    const assistantPlaceholder: ChatMessage = {
      id: `msg_${Date.now()}_assistant`,
      role: "assistant",
      content: "",
      thinking: "",
      traceSteps: [],
      toolCalls: [],
      mutations: [],
      timestamp: Date.now(),
    };

    const currentStreamMessages = [...history, userMsg];
    const initialSessionMsgs = [...currentStreamMessages, assistantPlaceholder];
    if (isVisible) {
      messagesRef.current = initialSessionMsgs;
      setMessages(initialSessionMsgs);
    }
    setRunningConvoIds((prev) => new Set(prev).add(targetConvoId));
    executionStartTimeMapRef.current.set(targetConvoId, Date.now());
    activeSessionMessagesRef.current.set(targetConvoId, initialSessionMsgs);
    runningConvoIdsRef.current.add(targetConvoId);
    if (isVisible) setLiveDurationMs(0);

    const isFirstMessage = history.length === 0;
    let titleToUse = existing?.title || (isVisible ? conversationTitle : "");

    if (isFirstMessage) {
      titleToUse = prompt.trim()
        ? generateFallbackTitle(prompt)
        : attachments && attachments[0]
        ? `Attachment: ${attachments[0].name}`
        : "New task";
      if (isVisible) setConversationTitle(titleToUse);

      // Asynchronously request AI to generate an ultra-clean title
      const modelForTitle = model || activeModelItem?.id || activeModelItem?.name || undefined;
      generateAiTitle(
        prompt || (attachments && attachments[0]?.name) || "New task",
        (aiTitle) => {
          if (conversationIdRef.current === targetConvoId) {
            setConversationTitle(aiTitle);
          }
          const stored = loadConversations();
          const target = stored.find((c) => c.id === targetConvoId);
          if (target) {
            target.title = aiTitle;
            target.updatedAt = Date.now();
            saveConversation(target);
            setConversations(loadConversations());
          }
        },
        token || undefined,
        modelForTitle
      );
    }

    const effectiveMode = mode || currentMode;
    const chosenModel = model || activeModelItem?.id || activeModelItem?.name;
    const updatedConvo: ConversationItem = {
      id: targetConvoId,
      title: titleToUse || "New task",
      project: project,
      createdAt: existing?.createdAt || Date.now(),
      updatedAt: Date.now(),
      messages: initialSessionMsgs,
      contextUsage: isVisible ? contextUsage : existing?.contextUsage,
      telemetry: telemetryByConversationRef.current.get(targetConvoId) ?? existing?.telemetry ?? (isVisible ? activeTelemetry : undefined),
      mode: effectiveMode,
      model: chosenModel,
      rightPaneState: getStoredRightPaneState(targetConvoId) || undefined,
      sideConversations: loadSideConversations(targetConvoId),
    };
    saveConversation(updatedConvo);
    setConversations(loadConversations());

    if (window.electron?.sendMessage) {
      try {
        const allConvos = conversations.length > 0 ? conversations : loadConversations();
        const payloadMessages = buildLlmPayloadMessages(currentStreamMessages, allConvos, model);
        const effectiveRunIntent = runIntent || runIntentByConvoRef.current.get(targetConvoId) || "default";
        const storedGoal = goalByConvoRef.current.get(targetConvoId);
        const effectiveInitialGoal =
          effectiveRunIntent === "goal" && storedGoal && storedGoal.status !== "complete" && storedGoal.status !== "dropped"
            ? storedGoal
            : undefined;

        const res = await window.electron.sendMessage({
          messages: payloadMessages,
          model,
          providerId,
          thinkingLevel,
          workspacePath: project,
          mode: effectiveMode,
          runIntent: effectiveRunIntent,
          goalObjective: goalObjective || effectiveInitialGoal?.objective,
          initialGoal: effectiveInitialGoal,
          approvedPlanPath: approvedPlanPathByConvoRef.current.get(targetConvoId),
          conversationId: targetConvoId,
          authToken: token || undefined,
          maxOutputTokens,
          contextWindow: isVisible ? activeModelItemRef.current?.contextWindow : existing?.contextUsage?.totalTokens,
        });

        if (!res.success && res.error) {
          if (shouldNotifyAgentFailure(res)) {
            toast.error(agentFailureText(res, t));
          }
          setRunningConvoIds((prev) => {
            const next = new Set(prev);
            next.delete(targetConvoId);
            return next;
          });
          activeSessionMessagesRef.current.delete(targetConvoId);
        }
      } catch (err: any) {
        if (!err.message?.toLowerCase().includes("cancelled") && !err.message?.toLowerCase().includes("abort")) {
          if (isNetworkErrorText(err?.message)) {
            emitNetworkHint("offline");
            toast.error(t("toast.networkDisconnected"));
          } else {
            toast.error(err.message || t("toast.communicationError"));
          }
        }
        setRunningConvoIds((prev) => {
          const next = new Set(prev);
          next.delete(targetConvoId);
          return next;
        });
        activeSessionMessagesRef.current.delete(targetConvoId);
      } finally {
        sendingConversationsRef.current.delete(targetConvoId);
      }
    } else {
      sendingConversationsRef.current.delete(targetConvoId);
      setTimeout(() => {
        if (conversationIdRef.current !== targetConvoId) return;
        setMessages((prev) => {
          if (prev.length === 0) return prev;
          const lastIdx = prev.length - 1;
          const last = prev[lastIdx];
          if (!last || last.role !== "assistant") return prev;
          const next = [...prev];
          const updated: ChatMessage = {
            ...last,
            content: "Const Agent is ready! Running with complete workspace integration.",
          };
          next[lastIdx] = updated;
          return next;
        });
        setRunningConvoIds((prev) => {
          const next = new Set(prev);
          next.delete(targetConvoId);
          return next;
        });
        activeSessionMessagesRef.current.delete(targetConvoId);
      }, 600);
    }
  };
  handleSendMessageRef.current = handleSendMessage;

  const markRolledBackMutations = useCallback((ownerId: string, ids: Set<string>) => {
    const stored = loadConversations().find(item => item.id === ownerId);
    const visible = conversationIdRef.current === ownerId;
    const source = visible ? messagesRef.current : activeSessionMessagesRef.current.get(ownerId) || stored?.messages || [];
    const next = source.map(msg => ({ ...msg, mutations: msg.mutations?.map((mutation: FileMutationRecord) =>
      ids.has(mutation.id) ? { ...mutation, rolledBack: true } : mutation) }));
    if (visible) { messagesRef.current = next; setMessages(next); }
    if (activeSessionMessagesRef.current.has(ownerId)) activeSessionMessagesRef.current.set(ownerId, next);
    if (stored) saveConversation({ ...stored, messages: next, updatedAt: Date.now() });
    setConversations(loadConversations());
  }, []);

  const handleRollback = useCallback(async (record: FileMutationRecord) => {
    if (record.rolledBack) return;
    if (!window.electron?.rollbackFile) { toast.error(t("toast.rollbackDesktopOnly")); return; }
    try {
      const res = await window.electron.rollbackFile(record, conversationId);
      if (!res.success) { toast.error(res.message || t("common.failed")); return; }
      markRolledBackMutations(conversationId, new Set([record.id]));
      toast.success(res.message || t("toast.revertedFile").replace("{file}", record.targetFile));
    } catch (error) { toast.error(error instanceof Error ? error.message : t("common.failed")); }
  }, [t, conversationId, markRolledBackMutations]);

  const handleRollbackAll = useCallback(async (records: FileMutationRecord[]) => {
    if (!window.electron?.rollbackFile) { toast.error(t("toast.rollbackDesktopOnly")); return; }
    const unrolled = records.filter(record => !record.rolledBack);
    if (!unrolled.length) { toast.info(t("toast.allReverted")); return; }
    const reverted = new Set<string>();
    for (const record of [...unrolled].reverse()) {
      try {
        const res = await window.electron.rollbackFile(record, conversationId);
        if (!res.success) { toast.error(res.message || t("common.failed")); break; }
        reverted.add(record.id);
      } catch (error) { toast.error(error instanceof Error ? error.message : t("common.failed")); break; }
    }
    if (reverted.size) {
      markRolledBackMutations(conversationId, reverted);
      toast.success(t("toast.revertedFiles").replace("{count}", String(reverted.size)));
    }
  }, [t, conversationId, markRolledBackMutations]);

  const handleIntelligenceSubmitMessage = useCallback((prompt: string) => {
    const model = activeModelItemRef.current;
    handleSendMessageRef.current?.({
      prompt,
      project: currentProjectRef.current,
      mode: currentModeRef.current,
      model: model?.id || model?.name,
    });
  }, []);

  const handleAbort = async (targetId?: string) => {
    const rawTarget =
      typeof targetId === "string" && targetId.trim().length > 0
        ? targetId.trim()
        : null;
    const currentId = conversationIdRef.current || conversationId;
    const idToAbort = rawTarget || currentId;
    if (runningConvoIdsRef.current.has(idToAbort)) stoppingConversationsRef.current.add(idToAbort);

    // 1. Immediately transition UI out of executing mode
    setRunningConvoIds((prev) => {
      const next = new Set(prev);
      if (idToAbort) next.delete(idToAbort);
      return next;
    });
    setPendingApprovals((prev) => {
      const next = new Map(prev);
      if (idToAbort) next.delete(idToAbort);
      return next;
    });
    setPendingQuestions((prev) => {
      const next = new Map(prev);
      if (idToAbort) next.delete(idToAbort);
      return next;
    });

    // 1b. Immediately mark running subagents as killed in UI
    setConversationSubAgents((prev) => {
      const next = new Map(prev);
      const list = next.get(idToAbort) || [];
      if (list.length > 0) {
        next.set(
          idToAbort,
          list.map((a) =>
            a.status === "running"
              ? { ...a, status: "killed", endTime: Date.now() }
              : a
          )
        );
      }
      return next;
    });

    // 2. Capture and freeze execution duration
    const startTime =
      (idToAbort ? executionStartTimeMapRef.current.get(idToAbort) : undefined);
    const finalDuration = startTime ? Math.max(1000, Date.now() - startTime) : 1000;
    if (idToAbort) executionStartTimeMapRef.current.delete(idToAbort);

    // 3. Finalize assistant message and preserve execution trace
    let sessionMsgs: ChatMessage[] =
      (idToAbort ? activeSessionMessagesRef.current.get(idToAbort) : undefined) ||
      (idToAbort === currentId ? messagesRef.current : loadConversations().find((item) => item.id === idToAbort)?.messages) ||
      [];
    if (sessionMsgs && sessionMsgs.length > 0) {
      const lastIdx = sessionMsgs.length - 1;
      const last = sessionMsgs[lastIdx];
      if (last && last.role === "assistant") {
        const steps: TraceStep[] = (last.traceSteps || []).map((st) => {
          if (st.type === "thought" && st.startTime && !st.durationMs) {
            return {
              ...st,
              durationMs: Math.max(1000, Date.now() - st.startTime),
            };
          }
          if (st.type === "tool" && !st.result) {
            return {
              ...st,
              result: "Command or tool cancelled by user.",
              isError: true,
              durationMs: st.durationMs || 1000,
            };
          }
          return st;
        });

        // Ensure at least one trace step is present so ExecutionTrace accordion renders "Worked for Xs >"
        if (steps.length === 0) {
          steps.push({
            id: `thought_cancel_${Date.now()}`,
            type: "thought",
            content: last.thinking || "Task execution stopped by user.",
            durationMs: finalDuration,
          });
        }

        const cancelNote = "User cancelled agent execution.";
        const curContent = last.content ? last.content.trim() : "";
        const finalContent = curContent
          ? (curContent.includes(cancelNote) ? curContent : `${curContent}\n\n${cancelNote}`)
          : cancelNote;

        const updatedMsgs = [...sessionMsgs];
        updatedMsgs[lastIdx] = {
          ...last,
          id: last.id || `msg_${Date.now()}_assistant`,
          role: "assistant",
          content: finalContent,
          durationMs: finalDuration || last.durationMs || 1000,
          traceSteps: steps,
        };
        sessionMsgs = updatedMsgs;
      } else {
        // Assistant message hasn't been added yet, add cancelled assistant message
        const newAssistantMsg: ChatMessage = {
          id: `msg_${Date.now()}_assistant`,
          role: "assistant",
          content: "User cancelled agent execution.",
          durationMs: finalDuration,
          timestamp: Date.now(),
          traceSteps: [
            {
              id: `thought_cancel_${Date.now()}`,
              type: "thought",
              content: "Task execution stopped by user.",
              durationMs: finalDuration,
            },
          ],
        };
        sessionMsgs = [...sessionMsgs, newAssistantMsg];
      }

      if (idToAbort) activeSessionMessagesRef.current.set(idToAbort, sessionMsgs);
      if (idToAbort === currentId) {
        messagesRef.current = sessionMsgs;
        setMessages(sessionMsgs);
      }

      const stored = loadConversations();
      const target = stored.find((c) => c.id === idToAbort);
      if (target) {
        target.messages = sessionMsgs;
        target.updatedAt = Date.now();
        saveConversation(target);
        setConversations(loadConversations());
      }
    }

    // 4. Trigger backend abort in parallel to kill process trees and terminate LLM stream
    if (window.electron?.abortAgent) {
      window.electron.abortAgent(idToAbort).catch(() => {});
    }

    toast.info(t("toast.agentStopped"));
  };

  const handleRespondApproval = async (
    approvalId: string,
    decision: ApprovalDecision,
    feedback?: string
  ) => {
    const respondApproval = window.electron?.respondApproval;
    if (!respondApproval) return;
    const targetConvoId = conversationId;
    const key = approvalResponseKey(targetConvoId, approvalId);
    await approvalResponseGateRef.current.run(key, async () => {
      setRespondingApprovals((prev) => new Set(prev).add(key));
      try {
        const res = await respondApproval({
          conversationId: targetConvoId,
          approvalId,
          decision,
          feedback,
        });
        if (!res.success) {
          toast.error(res.error || t("toast.failedToSubmitApproval"));
        } else {
          if (decision === "full_access") {
            if (conversationIdRef.current === targetConvoId) setCurrentMode("full_access");
            try {
              localStorage.setItem("const_harness_default_mode", "full_access");
            } catch {}
          }
          setPendingApprovals((prev) => removeMatchingApproval(prev, targetConvoId, approvalId));
        }
      } catch (err: any) {
        toast.error(err?.message || t("toast.failedToSubmitApproval"));
      } finally {
        setRespondingApprovals((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    });
  };

  const handleNewChat = (targetProject?: any) => {
    navigationRevisionRef.current++;
    saveCurrentConversationRightPaneState();

    setIsScheduledTasksOpen(false);
    setIsSkillsOpen(false);
    setIsSettingsOpen(false);
    setIsRenameDialogOpen(false);
    setIsTrajectoryOpen(false);
    setTrajectoryTargetConversationId(null);
    setEditingMessageId(null);
    messagesRef.current = [];
    setMessages([]);
    setConversationTitle("");
    const newSessionId = remote ? `session_${crypto.randomUUID()}` : `session_${Date.now()}`;
    setConversationId(newSessionId);
    conversationIdRef.current = newSessionId;
    setEditingPrompt("");
    setCurrentMode(getDefaultAgentMode());

    // Reset right pane for fresh new chat session - default closed
    const freshRightPane: ConversationRightPaneState = {
      isOpen: false,
      isExpanded: false,
      tabs: [],
      activeTabId: null,
      reviewMutations: null,
    };
    convoRightPaneMapRef.current.set(newSessionId, freshRightPane);
    storeRightPaneState(newSessionId, freshRightPane);
    setIsRightSidebarOpen(false);
    setIsRightSidebarExpanded(false);
    setRightPaneTabs([]);
    setActiveRightPaneTabId(null);
    setSidebarReviewMutations(null);
    setIsOpeningNewTab(false);

    // Reset bottom panel for fresh new chat session
    const freshBottomPane: ConversationBottomPanelState = {
      isOpen: false,
      tabs: [],
      activeTabId: null,
      height: 260,
    };
    convoBottomPanelMapRef.current.set(newSessionId, freshBottomPane);
    setIsBottomPanelOpen(false);
    setBottomPanelTabs([]);
    setActiveBottomTabId(null);

    let resolvedProject = currentProject;
    // Only update project if targetProject is a valid string, not a MouseEvent or "[object Object]"
    if (
      typeof targetProject === "string" &&
      targetProject.trim() &&
      targetProject !== "[object Object]"
    ) {
      resolvedProject = targetProject;
      setCurrentProject(targetProject);
      try {
        localStorage.setItem("const_harness_current_project", targetProject);
      } catch {}
    }

    // Restore workspace model if this project has one
    if (resolvedProject && resolvedProject !== "Outside Project" && resolvedProject !== "[object Object]") {
      try {
        const wsSaved = localStorage.getItem(`const_harness_workspace_model_${resolvedProject}`);
        if (wsSaved) {
          const limit = getModelContextLimit(wsSaved);
          setActiveModelItem({
            id: wsSaved,
            name: wsSaved,
            provider: "const",
            providerName: "ConstRouter",
            supportsThinking: true,
            contextWindow: limit,
          });
        }
      } catch {}
    }
  };

  const handleSelectConversation = async (id: string) => {
    const navigationRevision = ++navigationRevisionRef.current;
    if (id === conversationIdRef.current) return;
    setIsScheduledTasksOpen(false);
    setIsSkillsOpen(false);
    setEditingMessageId(null);

    // Save outgoing conversation right pane state
    saveCurrentConversationRightPaneState();

    // If this conversation is currently executing in background, restore its live session messages
    const activeRunningMsgs = activeSessionMessagesRef.current.get(id);
    if (activeRunningMsgs) {
      let target = conversations.find((c) => c.id === id);
      setConversationId(id);
      conversationIdRef.current = id;
      setConversationTitle(target?.title || "Task");
      setCurrentProject(target?.project || "Outside Project");
      if (target?.mode) {
        setCurrentMode(target.mode);
      }
      let effectiveModel = target?.model;
      if (!effectiveModel && target?.project && target.project !== "Outside Project" && target.project !== "[object Object]") {
        try {
          const wsModel = localStorage.getItem(`const_harness_workspace_model_${target.project}`);
          if (wsModel) effectiveModel = wsModel;
        } catch {}
      }
      if (effectiveModel) {
        const limit = getModelContextLimit(effectiveModel, target?.telemetry?.context?.model === effectiveModel ? target.contextUsage?.totalTokens : undefined);
        setActiveModelItem((prev) => ({
          id: effectiveModel!,
          name: effectiveModel!,
          provider: prev?.provider || "const",
          providerName: prev?.providerName || "ConstRouter",
          contextWindow: limit,
        }));
        if (target?.project && target.project !== "Outside Project" && target.project !== "[object Object]") {
          try {
            localStorage.setItem(`const_harness_workspace_model_${target.project}`, effectiveModel);
          } catch {}
        }
      }
      messagesRef.current = [...activeRunningMsgs];
      setMessages(messagesRef.current);
      setEditingPrompt("");
      restoreConversationRightPaneState(id, target?.rightPaneState);
      return;
    }

    let target = conversations.find((c) => c.id === id);
    if ((!target || remote) && window.electron?.getConversation) {
      const diskConvo = await window.electron.getConversation(id);
      if (navigationRevisionRef.current !== navigationRevision) return;
      if (diskConvo) {
        cacheConversation(diskConvo);
        target = diskConvo;
        setConversations(prev => prev.map(item => item.id === id ? diskConvo : item));
      }
    }
    if (target) {
      syncConversationUi(target);
      hydrateConversationTelemetry(target);
      setConversationId(target.id);
      conversationIdRef.current = target.id;
      setConversationTitle(target.title);
      setCurrentProject(target.project || "Outside Project");
      if (target.mode) {
        setCurrentMode(target.mode);
      }
      let effectiveModel = target.model;
      if (!effectiveModel && target.project && target.project !== "Outside Project" && target.project !== "[object Object]") {
        try {
          const wsModel = localStorage.getItem(`const_harness_workspace_model_${target.project}`);
          if (wsModel) effectiveModel = wsModel;
        } catch {}
      }
      if (effectiveModel) {
        const limit = getModelContextLimit(effectiveModel, target?.telemetry?.context?.model === effectiveModel ? target.contextUsage?.totalTokens : undefined);
        setActiveModelItem((prev) => ({
          id: effectiveModel!,
          name: effectiveModel!,
          provider: prev?.provider || "const",
          providerName: prev?.providerName || "ConstRouter",
          contextWindow: limit,
        }));
        if (target.project && target.project !== "Outside Project" && target.project !== "[object Object]") {
          try {
            localStorage.setItem(`const_harness_workspace_model_${target.project}`, effectiveModel);
          } catch {}
        }
      }
      messagesRef.current = normalizeUiMessages(target.messages || []);
      setMessages(messagesRef.current);
      setEditingPrompt("");
      restoreConversationRightPaneState(target.id, target.rightPaneState);
    }
  };

  const handleDeleteConversation = (id: string) => {
    telemetryByConversationRef.current.delete(id);
    deleteConversation(id);
    convoRightPaneMapRef.current.delete(id);
    setRetainedBrowsers(previous => previous.filter(tab => tab.conversationId !== id));
    removeStoredRightPaneState(id);
    const updated = loadConversations();
    setConversations(updated);
    if (id === conversationId) {
      handleNewChat();
    }
  };

  const handleSelectConversationRef = useRef<((id: string) => Promise<void>) | null>(null);
  handleSelectConversationRef.current = handleSelectConversation;

  useEffect(() => {
    const offFocus = window.electron?.constdive?.onFocusConversation?.((id) => {
      if (id) void handleSelectConversationRef.current?.(id);
    });
    return () => {
      offFocus?.();
    };
  }, []);

  const handleRenameConversation = (id: string, title: string) => {
    renameConversation(id, title);
    const updated = loadConversations();
    setConversations(updated);
    if (id === conversationId) {
      setConversationTitle(title);
    }
  };

  const handleArchiveConversation = (id: string) => {
    archiveConversation(id);
    const updated = loadConversations();
    setConversations(updated);
    if (id === conversationId) {
      handleNewChat();
    }
    toast.success(t("toast.convoArchived"));
  };

  const handleUnarchiveConversation = async (id: string) => {
    await unarchiveConversation(id);
    const updated = loadConversations();
    setConversations(updated);
    toast.success(t("toast.convoRestored"));
  };

  const handleTogglePinConversation = async (id: string) => {
    const target = conversations.find((c) => c.id === id);
    const nextPinned = !target?.isPinned;
    await pinConversation(id, nextPinned);
    const updated = loadConversations();
    setConversations(updated);
    toast.success(nextPinned ? t("toast.taskPinned") : t("toast.taskUnpinned"));
  };

  const handleOpenWorkspaceFromPalette = async () => {
    if (window.electron?.openDirectoryDialog) {
      const selectedDir = await window.electron.openDirectoryDialog();
      if (selectedDir) {
        setCurrentProject(selectedDir);
        localStorage.setItem("const_harness_current_project", selectedDir);
        const existingRaw = localStorage.getItem("const_harness_workspaces");
        let list: string[] = [];
        try {
          list = existingRaw ? JSON.parse(existingRaw) : [];
        } catch {}
        if (!list.includes(selectedDir)) {
          list.unshift(selectedDir);
          localStorage.setItem("const_harness_workspaces", JSON.stringify(list));
        }
        handleNewChat(selectedDir);
      }
    }
  };

  // Find in Task matches calculation & auto-scroll
  const taskFindMatches = useMemo(() => {
    if (!taskFindQuery.trim()) return [];
    const q = taskFindQuery.toLowerCase();
    const matches: number[] = [];
    messages.forEach((m, idx) => {
      const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content || "");
      if (text.toLowerCase().includes(q)) {
        matches.push(idx);
      }
    });
    return matches;
  }, [messages, taskFindQuery]);

  useEffect(() => {
    if (!isTaskFindOpen || taskFindMatches.length === 0) return;
    const targetIdx = taskFindMatches[taskFindIndex];
    if (targetIdx !== undefined && messages[targetIdx]) {
      const targetMsg = messages[targetIdx];
      const el = document.querySelector(`[data-chat-anchor-key="${targetMsg.id}"]`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }, [isTaskFindOpen, taskFindIndex, taskFindMatches, messages]);

  // Task Navigation History (for Navigate Back Ctrl+[ and Navigate Forward Ctrl+])
  const visitedHistoryRef = useRef<string[]>([]);
  const forwardHistoryRef = useRef<string[]>([]);
  const isNavigatingHistoryRef = useRef(false);

  useEffect(() => {
    if (!conversationId) return;
    if (isNavigatingHistoryRef.current) {
      isNavigatingHistoryRef.current = false;
      return;
    }
    const stack = visitedHistoryRef.current;
    if (stack[stack.length - 1] !== conversationId) {
      stack.push(conversationId);
      forwardHistoryRef.current = [];
    }
  }, [conversationId]);

  const handleNavigateBack = useCallback(() => {
    const stack = visitedHistoryRef.current;
    if (stack.length > 1) {
      const current = stack.pop()!;
      forwardHistoryRef.current.push(current);
      const prevId = stack[stack.length - 1];
      if (prevId) {
        isNavigatingHistoryRef.current = true;
        handleSelectConversation(prevId);
      }
    }
  }, [handleSelectConversation]);

  const handleNavigateForward = useCallback(() => {
    const forward = forwardHistoryRef.current;
    if (forward.length > 0) {
      const nextId = forward.pop()!;
      visitedHistoryRef.current.push(nextId);
      isNavigatingHistoryRef.current = true;
      handleSelectConversation(nextId);
    }
  }, [handleSelectConversation]);

  const handlePreviousTask = useCallback(() => {
    const list = conversationsRef.current;
    if (!list || list.length === 0) return;
    const curIdx = list.findIndex((c) => c.id === conversationIdRef.current);
    if (curIdx > 0 && list[curIdx - 1]) {
      handleSelectConversation(list[curIdx - 1]!.id);
    }
  }, [handleSelectConversation]);

  const handleNextTask = useCallback(() => {
    const list = conversationsRef.current;
    if (!list || list.length === 0) return;
    const curIdx = list.findIndex((c) => c.id === conversationIdRef.current);
    if (curIdx >= 0 && curIdx < list.length - 1 && list[curIdx + 1]) {
      handleSelectConversation(list[curIdx + 1]!.id);
    }
  }, [handleSelectConversation]);

  const handleCycleSessionMode = useCallback(() => {
    const modes: Array<"ask_before_changes" | "request_review" | "full_access"> = [
      "ask_before_changes",
      "request_review",
      "full_access",
    ];
    const curIdx = modes.indexOf(currentModeRef.current);
    const nextMode = modes[(curIdx + 1) % modes.length] ?? "ask_before_changes";
    setCurrentMode(nextMode);
    toast({
      title: "Session Mode Changed",
      description: `Mode set to: ${nextMode.replace(/_/g, " ")}`,
    });
  }, []);

  const handleCloseCurrentContext = useCallback(() => {
    if (isSettingsOpen) {
      setIsSettingsOpen(false);
      return;
    }
    if (isSearchOpen) {
      setIsSearchOpen(false);
      return;
    }
    if (isScheduledTasksOpen) {
      setIsScheduledTasksOpen(false);
      return;
    }
    if (isSkillsOpen) {
      setIsSkillsOpen(false);
      return;
    }
    if (isTaskFindOpen) {
      setIsTaskFindOpen(false);
      return;
    }
    if (isRightSidebarOpenRef.current) {
      if (activeRightPaneTabIdRef.current) {
        handleCloseTab(activeRightPaneTabIdRef.current);
      } else {
        handleCloseRightSidebar();
      }
    }
  }, [isSettingsOpen, isSearchOpen, isScheduledTasksOpen, isSkillsOpen, isTaskFindOpen, handleCloseTab, handleCloseRightSidebar]);

  // Global Keyboard Shortcuts matching ZCode Reference
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      const activeShortcuts = getSavedShortcuts();
      const check = (id: string) => matchesShortcutCommand(e, id, activeShortcuts);

      // 1. Open Command Center: Ctrl+K or Ctrl+Shift+P (or Ctrl+P)
      if (check("open_command_center") || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p")) {
        e.preventDefault();
        setIsSearchOpen(true);
        return;
      }

      // 2. Open Settings: Ctrl+,
      if (check("open_settings")) {
        e.preventDefault();
        setIsSettingsOpen((prev) => !prev);
        return;
      }

      // 3. Find in Task: Ctrl+F
      if (check("find_in_task")) {
        e.preventDefault();
        setIsTaskFindOpen(true);
        window.dispatchEvent(new CustomEvent("const:find-in-task"));
        return;
      }

      // 4. Toggle Sidebar: Ctrl+B
      if (check("toggle_sidebar")) {
        e.preventDefault();
        setIsSidebarOpen((prev) => !prev);
        return;
      }

      // 5. Toggle Light/Dark Theme: Ctrl+Shift+L
      if (check("toggle_theme")) {
        e.preventDefault();
        const curTheme = getSavedTheme();
        const isDark = curTheme === "dark" || (curTheme === "system" && getSystemTheme() === "dark");
        setSavedTheme(isDark ? "light" : "dark");
        return;
      }

      // 6. Toggle Terminal: Ctrl+J
      if (check("toggle_terminal")) {
        e.preventDefault();
        handleToggleBottomPanel();
        return;
      }

      // 7. Toggle Side Pane: Ctrl+Alt+B
      if (check("toggle_side_pane")) {
        e.preventDefault();
        handleToggleRightSidebar();
        return;
      }

      // 8. Previous Task: Ctrl+Shift+[
      if (check("previous_task")) {
        e.preventDefault();
        handlePreviousTask();
        return;
      }

      // 9. Next Task: Ctrl+Shift+]
      if (check("next_task")) {
        e.preventDefault();
        handleNextTask();
        return;
      }

      // 10. Navigate Back: Ctrl+[
      if (check("navigate_back") && !isInput) {
        e.preventDefault();
        handleNavigateBack();
        return;
      }

      // 11. Navigate Forward: Ctrl+]
      if (check("navigate_forward") && !isInput) {
        e.preventDefault();
        handleNavigateForward();
        return;
      }

      // 12. Open Model Menu: Ctrl+M
      if (check("open_model_menu")) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("const:open-model-menu"));
        return;
      }

      // 13. Cycle Session Mode: Ctrl+Shift+M
      if (check("cycle_session_mode")) {
        e.preventDefault();
        handleCycleSessionMode();
        return;
      }

      // 14. Cycle Thought Level: Ctrl+T
      if (check("cycle_thought_level")) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("const:cycle-thought-level"));
        return;
      }

      // 15. New Task: Ctrl+N (Reference from ZCode)
      if (check("new_task")) {
        const isInModal = target?.closest?.("[role='dialog'], [data-modal]");
        if (!isInModal) {
          e.preventDefault();
          handleNewChat();
          return;
        }
      }

      // 16. Open Workspace: Ctrl+O
      if (check("open_workspace")) {
        e.preventDefault();
        handleOpenWorkspaceFromPalette();
        return;
      }

      // 17. Close Current Context: Ctrl+W
      if (check("close_current_context")) {
        e.preventDefault();
        handleCloseCurrentContext();
        return;
      }

      // 18. Zoom In: Ctrl++
      if (check("zoom_in")) {
        e.preventDefault();
        zoomIn();
        return;
      }

      // 19. Zoom Out: Ctrl+-
      if (check("zoom_out")) {
        e.preventDefault();
        zoomOut();
        return;
      }

      // 20. Reset Zoom: Ctrl+0
      if (check("reset_zoom")) {
        e.preventDefault();
        resetZoom();
        return;
      }
    };

    const handleOpenCommandPalette = () => setIsSearchOpen(true);

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("const:open-command-palette", handleOpenCommandPalette);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("const:open-command-palette", handleOpenCommandPalette);
    };
  }, [
    handleNewChat,
    handleOpenTerminal,
    handleToggleBottomPanel,
    handleToggleRightSidebar,
    handleOpenWorkspaceFromPalette,
    handlePreviousTask,
    handleNextTask,
    handleNavigateBack,
    handleNavigateForward,
    handleCycleSessionMode,
    handleCloseCurrentContext,
  ]);

  const hasActivity = !!(activeTodos?.length || activeSubAgents?.length || backgroundJobs.length || sessionChanges.length || sessionMediaAttachments.length);
  const showActivity = isActivityVisible && (hasActivity || activityRequested);
  const activityControl = (
    <button data-activity-toggle type="button" aria-label={t("activity.title")} aria-expanded={showActivity}
      onMouseDown={event => event.preventDefault()} onClick={() => {
        setActivityRequested(true);
        if (remote?.mobile && isRightSidebarOpen) { handleCloseRightSidebar(); setIsActivityVisible(true); }
        else setIsActivityVisible(!showActivity);
      }} title={t("activity.title")}
      className={cn("flex size-7 items-center justify-center rounded-md outline-none focus-visible:bg-black/5 dark:focus-visible:bg-white/10 text-[#666666] hover:bg-black/5 dark:text-[#999999] dark:hover:bg-white/10", showActivity && "bg-black/5 dark:bg-white/10 dark:text-white")}>
      <LayoutList className="size-4" />
    </button>
  );
  return (
    <div
      className={cn(
        "workspace-shell h-full w-full max-w-full flex bg-[#ececee] dark:bg-[#101011] text-[#262626] dark:text-[#d4d4d4] overflow-hidden select-none p-2.5",
        isSidebarOpen ? "gap-2.5" : "gap-0"
      )}
      data-right-open={isRightSidebarOpen ? "true" : "false"}
    >
      <SafeWalletObserver enabled={Boolean(user)} onAvailableUsdChange={setWalletAvailableUsd} />
      {remote?.mobile && !isRightSidebarOpen && (
        <button
          type="button"
          className="remote-sidebar-toggle"
          data-sidebar-toggle
          aria-label={t(isSidebarOpen ? "sidebar.collapseSidebar" : "topToolbar.toggleSidebar")}
          aria-expanded={isSidebarOpen}
          aria-controls="workspace-sidebar"
          onClick={() => setIsSidebarOpen((prev) => !prev)}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
            <path className="remote-menu-line remote-menu-line-top" d="M3 8h18" />
            <path className="remote-menu-line remote-menu-line-bottom" d="M3 16h18" />
          </svg>
        </button>
      )}
      {remote?.mobile && isSidebarOpen && <button className="remote-sidebar-backdrop" aria-label={t("common.close")} onClick={() => setIsSidebarOpen(false)} />}
      {/* 1. Left Sidebar (Collapsible with smooth slide, NO bouncing) */}
      <div
        id="workspace-sidebar"
        aria-hidden={remote?.mobile && !isSidebarOpen ? true : undefined}
        inert={remote?.mobile && !isSidebarOpen ? true : undefined}
        className={`workspace-sidebar shrink-0 overflow-hidden transition-[width,opacity] duration-250 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] ${
          isSidebarOpen ? "w-[268px] opacity-100" : "w-0 opacity-0 pointer-events-none"
        }`}
      >
        <div className="w-[268px] h-full">
          <Sidebar
            user={effectiveUser}
            onSignOut={onSignOut}
            onSwitchAccount={onSwitchAccount}
            onCollapse={() => setIsSidebarOpen(false)}
            onNewChat={(project) => { handleNewChat(project); if (remote?.mobile) setIsSidebarOpen(false); }}
            onNewChatOutside={() => { handleNewChat("Outside Project"); if (remote?.mobile) setIsSidebarOpen(false); }}
            conversations={conversations}
            activeConversationId={conversationId}
            runningConvoIds={runningConvoIds}
            pendingApprovals={pendingApprovals}
            onSelectConversation={(id) => { if (remote?.mobile) setIsSidebarOpen(false); void handleSelectConversation(id); }}
            onDeleteConversation={handleDeleteConversation}
            onRenameConversation={handleRenameConversation}
            onArchiveConversation={handleArchiveConversation}
            onUnarchiveConversation={handleUnarchiveConversation}
            onOpenSettings={(tab) => handleOpenSettings(tab || "general")}
            onOpenScheduledTasks={() => {
              if (remote?.mobile) setIsSidebarOpen(false);
              setIsScheduledTasksOpen(true);
              setIsSkillsOpen(false);
            }}
            isScheduledTasksActive={isScheduledTasksOpen}
            onOpenSkills={() => {
              if (remote?.mobile) setIsSidebarOpen(false);
              setIsSkillsOpen(true);
              setIsScheduledTasksOpen(false);
            }}
            isSkillsActive={isSkillsOpen}
            onOpenSearch={() => { setIsSearchOpen(true); if (remote?.mobile) setIsSidebarOpen(false); }}
          />
        </div>
      </div>

      {/* 2. Main Content Area */}
      <main
        ref={mainContainerRef}
        className="flex-1 min-w-0 h-full relative overflow-hidden"
      >
        {isSkillsOpen ? (
          <div className="h-full w-full flex flex-col overflow-hidden bg-[#f8f8f8] dark:bg-[#161616] text-[#262626] dark:text-[#d4d4d4] rounded-[10px] border border-[#dedee2] dark:border-[#282828] shadow-xs">
            {/* Top Toolbar matching ScheduledTasks / TopToolbar */}
            <div
              className="h-10 px-4 flex items-center justify-between shrink-0 select-none relative z-30"
              style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
            >
              <div
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                className="flex items-center gap-1.5 text-[13px]"
              >
                <button
                  type="button"
                  onClick={() => setIsSkillsOpen(false)}
                  className="flex items-center gap-1.5 text-xs text-[#969696] hover:text-foreground hover:bg-[#dedee2]/60 dark:hover:bg-[#222222] px-2.5 py-1 rounded-md transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t("common.back")}</span>
                </button>
              </div>

              {/* Window Controls matching ScheduledTasksView and TopToolbar */}
              <div
                className="flex items-center gap-0.5 text-[#969696] shrink-0 ml-auto"
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <button
                  type="button"
                  data-native-control onClick={() => window.electron?.minimize?.()}
                  className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                  title={t("common.minimize")}
                  aria-label={t("common.minimize")}
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-native-control onClick={() => window.electron?.maximize?.()}
                  className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                  title={isWindowMaximized ? t("common.restore") : t("common.maximize")}
                  aria-label={isWindowMaximized ? t("common.restore") : t("common.maximize")}
                >
                  {isWindowMaximized ? (
                    <Copy className="w-3 h-3 rotate-180" />
                  ) : (
                    <Square className="w-3 h-3" />
                  )}
                </button>
                <button
                  type="button"
                  data-native-control onClick={() => window.electron?.close?.()}
                  className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-[#e81123] hover:text-white transition-colors cursor-pointer"
                  title={t("common.close")}
                  aria-label={t("common.close")}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Scroll Area with SkillsSettings */}
            <ScrollArea className="flex-1 w-full h-full min-h-0">
              <div className="max-w-7xl mx-auto px-6 sm:px-10 py-7 space-y-9">
                <SkillsSettings
                  workspacePath={currentProject === "Outside Project" ? undefined : currentProject}
                  isSidebarOpen={isSidebarOpen}
                  onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
                />
              </div>
            </ScrollArea>
          </div>
        ) : isScheduledTasksOpen ? (
          <div className="h-full w-full flex flex-col overflow-hidden bg-[#f8f8f8] dark:bg-[#161616] text-[#262626] dark:text-[#d4d4d4] rounded-[10px] border border-[#dedee2] dark:border-[#282828] shadow-xs">
            <ScheduledTasksView
              onBackToWorkspace={() => setIsScheduledTasksOpen(false)}
              onOpenSession={(sessionId) => {
                setIsScheduledTasksOpen(false);
                handleSelectConversation(sessionId);
              }}
              currentWorkspacePath={currentProject === "Outside Project" ? undefined : currentProject}
            />
          </div>
        ) : (
          <>
            {/* Center Main Chat Panel Card */}
            <div
              className="workspace-chat h-full bg-[#f8f8f8] dark:bg-[#161616] text-[#262626] dark:text-[#d4d4d4] border border-[#dedee2] dark:border-[#282828] shadow-xs flex flex-col overflow-hidden relative rounded-[10px] motion-reduce:!transition-none [contain:paint]"
              style={{
                width: !isRightSidebarOpen
                  ? "100%"
                  : `calc(100% - ${rightSidebarWidth + 10}px)`,
                transition: isDraggingRightSidebar ? "none" : `width ${SIDE_PANEL_MOTION}`,
              }}
            >
              {(() => {
                const activeConvo = conversations.find((c) => c.id === conversationId);
                return (
                  <TopToolbar
                    isSidebarOpen={isSidebarOpen}
                    onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
                    onNewChat={() => handleNewChat()}
                    conversationTitle={conversationTitle}
                    project={displayProject}
                    conversationId={conversationId}
                    isPinned={Boolean(activeConvo?.isPinned)}
                    workspacePath={currentProject === "Outside Project" ? undefined : currentProject}
                    onTogglePin={() => handleTogglePinConversation(conversationId)}
                    onOpenRename={() => setIsRenameDialogOpen(true)}
                    onArchive={() => handleArchiveConversation(conversationId)}
                    onOpenSettings={handleOpenSettings}
                    onOpenTrajectory={() => handleOpenTrajectory()}
                    isRightSidebarOpen={isRightSidebarOpen}
                    isDraggingRightSidebar={isDraggingRightSidebar}
                    onToggleRightSidebar={handleToggleRightSidebar}
                    onOpenTerminal={handleToggleBottomPanel}
                    isBottomPanelOpen={isBottomPanelOpen}
                    onToggleBottomPanel={handleToggleBottomPanel}
                    activityControl={remote?.mobile ? undefined : activityControl}
                  />
                );
              })()}

              {/* Main Conversation Canvas (Landing or Stream) */}
              <div className="flex-1 min-w-0 flex flex-col relative overflow-hidden">
                {showActivity && <div className="absolute top-4 right-3 sm:right-6 z-30 max-w-[calc(100%-24px)] pointer-events-none">
                  <FloatingWorkbenchCard key={conversationId} todos={activeTodos || []} subagents={activeSubAgents || EMPTY_SUBAGENTS}
                    jobs={backgroundJobs} changes={sessionChanges} sources={sessionMediaAttachments} isExecuting={isExecuting}
                    onSelectSubAgent={handleOpenSubAgent} onKillAgent={handleKillSubAgent}
                    onSelectJob={handleSelectRunningTask} onStopJob={handleStopBackgroundTask}
                    onSelectChange={change => handleOpenReview(allSessionMutations.filter(record =>
                      !record.rolledBack && (record.filePath || record.targetFile) === (change.filePath || change.targetFile)))}
                    onSelectSource={handleOpenSource}
                    onClose={() => setIsActivityVisible(false)} className="pointer-events-auto" />
                </div>}
                {/* Dynamic Canvas: Landing Layout when 0 messages vs Active Stream Layout */}
                {messages.length === 0 ? (
          <div className="workspace-landing flex-1 min-w-0 relative flex flex-col items-center justify-center px-3.5 sm:px-6 md:px-8 pt-6 pb-6 overflow-hidden">
            {/* Centered Conversation Container */}
            <div
              className={cn(
                "relative flex flex-col items-center w-full max-w-full z-10 transition-transform duration-200",
                !isOnline ? "translate-y-0 sm:translate-y-2" : "translate-y-6 sm:translate-y-8",
                landingWidthClass,
              )}
            >

              {/* Greeting Text */}
              <h1
                className={cn(
                  "text-2xl sm:text-[28px] font-medium tracking-tight text-[#262626] dark:text-[#d4d4d4] text-center z-10 font-sans transition-[margin] duration-200",
                  !isOnline ? "mb-4" : "mb-6",
                )}
              >
                {greeting}
              </h1>

              {!isOnline && (
                <OfflineBanner
                  isChecking={isCheckingNetwork}
                  localModelAvailable={isActiveLlmLocal(
                    conversations.find((c) => c.id === conversationId)?.model ||
                      activeModelItem?.id ||
                      activeModelItem?.name,
                  )}
                  onRetry={() => void recheckNetwork()}
                  className="mb-3 z-10"
                />
              )}

              {/* Floating Chat Input Card */}
              <div className="w-full max-w-full z-10 min-w-0">
                <ChatCard
                  key={conversationId}
                  conversationId={conversationId}
                  initialModel={
                    conversations.find((c) => c.id === conversationId)?.model ||
                    (currentProject && currentProject !== "Outside Project" && currentProject !== "[object Object]"
                      ? localStorage.getItem(`const_harness_workspace_model_${currentProject}`) || undefined
                      : undefined) ||
                    activeModelItem?.name ||
                    activeModelItem?.id
                  }
                  onSendMessage={handleSendMessage}
                  onSlashCommand={handleSlashCommand}
                  activeRunIntent={runIntentByConvo.get(conversationId) || "default"}
                  activeGoalObjective={goalByConvo.get(conversationId)?.objective}
                  onRunIntentChange={handleRunIntentChange}
                  isExecuting={isExecuting}
                  onAbort={() => handleAbort()}
                  compact={remote?.mobile}
                  showProjectHeader={true}
                  metrics={remote?.mobile ? conversationMetrics || emptyConversationMetrics : undefined}
                  contextUsage={remote?.mobile ? contextUsage : undefined}
                  showContextUsage={!!remote?.mobile}
                  project={currentProject}
                  onProjectChange={setSafeCurrentProject}
                  onOpenSettings={(tab) => handleOpenSettings(tab || "model-settings")}
                  initialPrompt={editingPrompt}
                  incomingAttachment={pendingBrowserAttachment}
                  onConsumeIncomingAttachment={() => setPendingBrowserAttachment(null)}
                  onModelChange={handleModelChange}
                  mode={currentMode}
                  onModeChange={handleModeChange}
                  conversations={conversations}
                  sessionMedia={sessionMediaAttachments}
                  onOpenFilePreview={handleOpenFilePreview}
                  onOpenTrajectory={handleOpenTrajectory}
                  queuedMessages={currentQueuedMessages}
                  onQueueMessage={handleQueueMessage}
                  onRemoveQueuedMessage={handleRemoveQueuedMessage}
                  onEditQueuedMessage={handleEditQueuedMessage}
                  onSteerMessage={handleSteerMessage}
                  onSteerAllQueuedMessages={handleSteerAllQueuedMessages}
                  onSteerDraft={handleSteerDraft}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-w-0 overflow-hidden flex flex-col relative">
            {/* Left Vertical Mini-Timeline Navigator (TurnTimelineNav matching const-harness) */}
            {!remote?.mobile && <ChatIndicator
              messages={messages}
              isExecuting={isExecuting}
              scrollContainerRef={chatScrollRef}
              conversationTitle={conversationTitle}
            />}

            {/* In-Task Find Bar (Ctrl+F) */}
            {isTaskFindOpen && (
              <div className="absolute top-4 right-6 z-40 flex items-center gap-1.5 p-1.5 rounded-xl border border-[#dedee2] dark:border-[#38383c] bg-white dark:bg-[#1c1c1e] shadow-xl text-xs text-[#262626] dark:text-white animate-in fade-in slide-in-from-top-2 duration-150">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 text-[#737373] dark:text-[#888888] pointer-events-none" />
                  <input
                    type="text"
                    autoFocus
                    value={taskFindQuery}
                    onChange={(e) => {
                      setTaskFindQuery(e.target.value);
                      setTaskFindIndex(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (taskFindMatches.length > 0) {
                          if (e.shiftKey) {
                            setTaskFindIndex((prev) => (prev - 1 + taskFindMatches.length) % taskFindMatches.length);
                          } else {
                            setTaskFindIndex((prev) => (prev + 1) % taskFindMatches.length);
                          }
                        }
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setIsTaskFindOpen(false);
                      }
                    }}
                    placeholder={t("workbench.findInTask")}
                    className="w-48 pl-8 pr-2 py-1 text-xs rounded-lg border border-[#e2e2e4] dark:border-[#2f2f32] bg-[#f9f9fb] dark:bg-[#141416] text-[#262626] dark:text-white placeholder-[#888888] dark:placeholder-[#666666] outline-none focus:border-[#737373] dark:focus:border-[#6e6e72]"
                  />
                </div>

                <span className="text-[11px] text-[#737373] dark:text-[#888888] px-1 select-none whitespace-nowrap min-w-[50px] text-center">
                  {taskFindQuery.trim()
                    ? taskFindMatches.length > 0
                      ? `${taskFindIndex + 1} of ${taskFindMatches.length}`
                      : t("workbench.noResults")
                    : ""}
                </span>

                <button
                  type="button"
                  disabled={taskFindMatches.length === 0}
                  onClick={() =>
                    setTaskFindIndex((prev) => (prev - 1 + taskFindMatches.length) % taskFindMatches.length)
                  }
                  className="p-1 rounded text-[#737373] hover:text-[#262626] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30 cursor-pointer"
                  title={t("workbench.previousMatch")}
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={taskFindMatches.length === 0}
                  onClick={() =>
                    setTaskFindIndex((prev) => (prev + 1) % taskFindMatches.length)
                  }
                  className="p-1 rounded text-[#737373] hover:text-[#262626] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30 cursor-pointer"
                  title={t("workbench.nextMatch")}
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsTaskFindOpen(false)}
                  className="p-1 rounded text-[#737373] hover:text-[#262626] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer ml-0.5"
                  title={t("workbench.closeEsc")}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Scrollable Message Stream with @const/ui ScrollArea */}
            <ScrollArea
              ref={chatScrollRef}
              data-chat-viewport="true"
              className="flex-1 w-full h-full min-w-0 select-text [&>div>div[style]]:!block"
            >
              <div className={cn("w-full max-w-full mx-auto px-3.5 sm:px-6 md:px-8 py-6 flex flex-col gap-6 select-text", streamWidthClass)}>
                {messages.map((msg, idx) => (
                  <div key={msg.id} data-chat-anchor-key={msg.id} className="w-full flex flex-col group select-text cursor-text [content-visibility:auto] [contain-intrinsic-size:auto_100px]">
                    <ChatMessageItem
                      message={msg}
                      isConversationBusy={isExecuting}
                      onIntelligenceStateChange={handleIntelligenceStateChange}
                      onIntelligenceSubmit={handleIntelligenceSubmitMessage}
                      idx={idx}
                      isExecuting={isExecuting && idx === messages.length - 1}
                      liveDurationMs={isExecuting && idx === messages.length - 1 ? liveDurationMs : undefined}
                      activeApproval={idx === messages.length - 1 ? activeApproval : undefined}
                      expandedUserMessageId={expandedUserMessageId === msg.id ? expandedUserMessageId : null}
                      onToggleExpandUserMessage={setExpandedUserMessageId}
                      copiedId={copiedId === msg.id ? copiedId : null}
                      onCopyMessage={handleCopyMessage}
                      onFeedback={handleFeedback}
                      feedback={feedbackMap[msg.id]}
                      isEditing={editingMessageId === msg.id}
                      onStartEdit={handleStartEditMessage}
                      onCancelEdit={handleCancelEditMessage}
                      onSubmitEdit={handleSubmitEditMessage}
                      onRollback={handleRollback}
                      onRollbackAll={handleRollbackAll}
                      onAnswerQuestion={handleAnswerQuestion}
                      onOpenFileDiff={handleOpenFileDiff}
                      onOpenFilePreview={handleOpenFilePreview}
                      onOpenTrajectory={handleOpenTrajectory}
                      onOpenBrowser={handleOpenBrowser}
                      onOpenReview={handleOpenReview}
                      onOpenSubAgent={handleOpenSubAgentFromTrace}
                      renderAttachment={renderMessageAttachment}
                      userBubbleWidthClass={userBubbleWidthClass}
                    />
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>
            </ScrollArea>

            {/* Anchored Bottom Card: Swapped with SmoothCardMorph between ChatCard and ApprovalCard */}
            <div className="w-full px-3.5 sm:px-6 md:px-8 pb-4 pt-2 flex justify-center bg-[#f8f8f8] dark:bg-[#161616] shrink-0 min-w-0 relative z-20">
              <div className={cn("w-full max-w-full min-w-0 relative", streamWidthClass)}>
                {/* Floating Scroll to Bottom Button directly above Bottom Card */}
                {showScrollBottomBtn && (
                  <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 z-30 pointer-events-auto">
                    <button
                      type="button"
                      onClick={scrollToBottom}
                      className="w-8 h-8 rounded-full bg-white dark:bg-[#252528] hover:bg-[#f4f4f5] dark:hover:bg-[#323236] border border-[#e2e2e4] dark:border-[#383838] shadow-md text-[#555555] hover:text-[#171717] dark:text-[#d4d4d4] dark:hover:text-white transition-all flex items-center justify-center animate-in fade-in zoom-in-95 duration-150 cursor-pointer"
                      title={t("workbench.scrollToBottom")}
                      aria-label={t("workbench.scrollToBottom")}
                    >
                      <ChevronDown className="w-4 h-4 stroke-[2.5]" />
                    </button>
                  </div>
                )}

                {!isOnline && (
                  <OfflineBanner
                    isChecking={isCheckingNetwork}
                    localModelAvailable={isActiveLlmLocal(
                      conversations.find((c) => c.id === conversationId)?.model ||
                        activeModelItem?.id ||
                        activeModelItem?.name,
                    )}
                    onRetry={() => void recheckNetwork()}
                    className="mb-2.5"
                  />
                )}

                <SmoothCardMorph
                  activeKey={
                    activeQuestion
                      ? `question_${activeQuestion.toolCallId}`
                      : activeApproval
                      ? `approval_${activeApproval.approvalId || activeApproval.id || "active"}`
                      : "chat"
                  }
                >
                  {activeQuestion ? (
                    <QuestionCard
                      toolCallId={activeQuestion.toolCallId}
                      questions={activeQuestion.questions}
                      onAnswer={handleAnswerQuestion}
                      onDismiss={() => handleAnswerQuestion(activeQuestion.toolCallId, "Dismissed")}
                    />
                  ) : activeApproval ? (
                    <ApprovalCard
                      request={activeApproval}
                      project={currentProject}
                      isResponding={isRespondingApproval}
                      onDecide={(decision, feedback) =>
                        handleRespondApproval(
                          activeApproval.approvalId || activeApproval.id,
                          decision,
                          feedback
                        )
                      }
                    />
                  ) : (
                    <ChatCard
                      key={conversationId}
                      conversationId={conversationId}
                      initialModel={
                        conversations.find((c) => c.id === conversationId)?.model ||
                        (currentProject && currentProject !== "Outside Project" && currentProject !== "[object Object]"
                          ? localStorage.getItem(`const_harness_workspace_model_${currentProject}`) || undefined
                          : undefined) ||
                        activeModelItem?.name ||
                        activeModelItem?.id
                      }
                      compact
                      isExecuting={isExecuting}
                      onSendMessage={handleSendMessage}
                      onSlashCommand={handleSlashCommand}
                      activeRunIntent={runIntentByConvo.get(conversationId) || "default"}
                      activeGoalObjective={goalByConvo.get(conversationId)?.objective}
                      onRunIntentChange={handleRunIntentChange}
                      onAbort={() => handleAbort()}
                      showContextUsage={true}
                      contextUsage={contextUsage}
                      metrics={conversationMetrics}
                      project={currentProject}
                      onProjectChange={setSafeCurrentProject}
                      onOpenSettings={(tab) => handleOpenSettings(tab || "model-settings")}
                      initialPrompt={editingPrompt}
                      incomingAttachment={pendingBrowserAttachment}
                      onConsumeIncomingAttachment={() => setPendingBrowserAttachment(null)}
                      onModelChange={handleModelChange}
                      mode={currentMode}
                      onModeChange={handleModeChange}
                      conversations={conversations}
                      sessionMedia={sessionMediaAttachments}
                      onOpenFilePreview={handleOpenFilePreview}
                      onOpenTrajectory={handleOpenTrajectory}
                      queuedMessages={currentQueuedMessages}
                      onQueueMessage={handleQueueMessage}
                      onRemoveQueuedMessage={handleRemoveQueuedMessage}
                      onEditQueuedMessage={handleEditQueuedMessage}
                      onSteerMessage={handleSteerMessage}
                      onSteerAllQueuedMessages={handleSteerAllQueuedMessages}
                      onSteerDraft={handleSteerDraft}
                    />
                  )}
                </SmoothCardMorph>
              </div>
            </div>
          </div>
        )}
              </div>

              {/* Bottom Panel (Docked Terminal matching reference video) */}
              <div
                className={cn(
                  "w-full shrink-0 overflow-hidden z-30 motion-reduce:!transition-none",
                  isBottomPanelOpen && bottomPanelTabs.length > 0
                    ? "opacity-100"
                    : "h-0 opacity-0 pointer-events-none"
                )}
                style={{
                  height: isBottomPanelOpen && bottomPanelTabs.length > 0 ? `${bottomPanelHeight}px` : 0,
                  transition: isDraggingBottomPanel
                    ? "none"
                    : `height ${SIDE_PANEL_MOTION}, opacity ${SIDE_PANEL_MOTION}`,
                  
                }}
              >
                {bottomPanelTabs.length > 0 && (
                  <BottomPanel
                    height={bottomPanelHeight}
                    onHeightChange={setBottomPanelHeight}
                    tabs={bottomPanelTabs}
                    activeTabId={activeBottomTabId}
                    onSelectTab={setActiveBottomTabId}
                    onCloseTab={handleCloseBottomTab}
                    onNewTab={handleNewBottomTab}
                    onReorderTabs={handleReorderBottomTabs}
                    onClearTerminal={handleClearBottomTerminal}
                    onTerminalReady={handleBottomTerminalReady}
                    onClose={() => setIsBottomPanelOpen(false)}
                    onDraggingChange={setIsDraggingBottomPanel}
                  />
                )}
              </div>
            </div>

            {/* Splitter resize handle in the 10px gap between Main Chat and SidePanel */}
            <div
              onMouseDown={handleMouseDownRightResize}
              onDoubleClick={() => setRightSidebarWidth(clampRightSidebarWidth(620))}
              className={cn(
                "absolute top-0 bottom-0 cursor-col-resize select-none flex items-center justify-center z-25 overflow-hidden",
                "motion-reduce:!transition-none",
                isRightSidebarOpen && !isRightSidebarExpanded
                  ? "opacity-100 pointer-events-auto"
                  : "opacity-0 pointer-events-none"
              )}
              style={{
                right: `${rightSidebarWidth}px`,
                width: "10px",
                transform: isRightSidebarOpen ? "translateX(0)" : `translateX(${rightSidebarWidth + 10}px)`,
                transition: isDraggingRightSidebar ? "none" : `transform ${SIDE_PANEL_MOTION}, opacity ${SIDE_PANEL_MOTION}`,
                willChange: isRightSidebarTransitioning || isDraggingRightSidebar ? "transform, opacity" : "auto",
              }}
              title={t("rightPane.dragToResize")}
            >
              <div className="w-[1px] h-full bg-transparent group-hover:bg-[#dedee2] dark:group-hover:bg-[#282828] transition-colors" />
            </div>

            {/* Keep tab contents at their final size while panel and chat edges move together. */}
            <div
              aria-hidden={!isRightSidebarOpen}
              inert={!isRightSidebarOpen}
              className={cn(
                "workspace-right-pane absolute top-0 bottom-0 right-0 h-full overflow-hidden flex flex-row justify-end z-30 motion-reduce:!transition-none",
                isRightSidebarOpen ? "pointer-events-auto" : "pointer-events-none"
              )}
              style={{
                width: remote?.mobile ? "100%"
                  : isRightSidebarExpanded
                  ? (mainContainerWidth ? `${mainContainerWidth}px` : "100%")
                  : `${rightSidebarWidth}px`,
                transform: isRightSidebarOpen ? "translateX(0)" : "translateX(calc(100% + 10px))",
                visibility: isRightSidebarOpen ? "visible" : "hidden",
                pointerEvents: isRightSidebarTransitioning ? "none" : (isRightSidebarOpen ? "auto" : "none"),
                transition: isDraggingRightSidebar ? "none"
                  : `transform ${SIDE_PANEL_MOTION}, visibility 0s linear ${isRightSidebarOpen ? 0 : SIDE_PANEL_DURATION_MS}ms`,
                willChange: isRightSidebarTransitioning || isDraggingRightSidebar ? "transform" : "auto",
              }}
            >
              <div
                className="h-full overflow-hidden shrink-0"
                style={{
                  width: remote?.mobile ? "100%" : isRightSidebarExpanded
                    ? (mainContainerWidth ? `${mainContainerWidth}px` : "100%")
                    : `${rightSidebarWidth}px`,
                  minWidth: remote?.mobile ? "100%" : isRightSidebarExpanded
                    ? (mainContainerWidth ? `${mainContainerWidth}px` : "100%")
                    : `${rightSidebarWidth}px`,
                }}
              >
                <RightPane
                  width={remote?.mobile ? mainContainerWidth || window.innerWidth : isRightSidebarExpanded ? (mainContainerWidth || (typeof window !== "undefined" ? window.innerWidth : 1280)) : rightSidebarWidth}
                  maxWidth={clampRightSidebarWidth(window.innerWidth)}
                  minWidth={300}
                  onWidthChange={(w) => setRightSidebarWidth(clampRightSidebarWidth(w))}
                  onDraggingChange={setIsDraggingRightSidebar}
                  tabs={rightPaneTabs}
                  browserTabs={retainedBrowsers}
                  activeTabId={activeRightPaneTabId}
                  isOpeningNewTab={isOpeningNewTab}
                  onSelectTab={handleSelectRightPaneTab}
                  onCloseTab={handleCloseTab}
                  onNewTab={handleNewTab}
                  onOpenTabType={handleOpenTabType}
                  onReorderTabs={handleReorderTabs}
                  workspacePath={currentProject === "Outside Project" ? undefined : currentProject}
                  mutations={currentReviewMutations}
                  onRollbackFile={handleRollback}
                  onRollbackAll={handleRollbackAll}
                  onOpenFileDiff={handleOpenFileDiff}
                  onStopTask={handleStopBackgroundTask}
                  onUpdateTab={handleUpdateTab}
                  onSelectElementForChat={handleSelectElementForChat}
                  onAttachScreenshotToChat={handleAttachScreenshotToChat}
                  subagents={activeSubAgents || EMPTY_SUBAGENTS}
                  onKillAgent={handleKillSubAgent}
                  parentMessages={messages}
                  parentConversationTitle={conversationTitle}
                  parentConversationId={conversationId}
                  defaultModel={
                    activeModelItem?.id ||
                    activeModelItem?.name ||
                    conversations.find((c) => c.id === conversationId)?.model ||
                    undefined
                  }
                  onOpenFilePreview={handleOpenFilePreview}
                  onOpenTrajectory={handleOpenTrajectory}
                  onOpenBrowser={handleOpenBrowser}
                  conversations={conversations}
                  onInsertToMainPrompt={(text) => {
                    setEditingPrompt((prev) => (prev ? `${prev}\n\n${text}` : text));
                  }}
                  onCollapse={handleCloseRightSidebar}
                  isExpanded={isRightSidebarExpanded}
                  onToggleExpand={() => setIsRightSidebarExpanded((prev) => !prev)}
                />
              </div>
            </div>

            {/* Unified Stationary Top-Right Window Controls & Sidebar Actions */}
            <div
              className="absolute top-0 right-0 h-11 flex items-center pr-3 z-40 select-none pointer-events-none"
              style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
            >
              <div className="flex items-center gap-0.5 pointer-events-auto">
                {(!isRightSidebarOpen || remote?.mobile) && activityControl}
                {/* When Sidepanel is CLOSED, show the stationary Terminal icon in window header (desktop only) */}
                {!isRightSidebarOpen && !remote?.mobile && (
                  <>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        handleToggleBottomPanel();
                      }}
                      className={cn(
                        "w-7 h-7 flex items-center justify-center rounded-md outline-none focus:outline-none focus-visible:outline-none ring-0 focus-visible:ring-0 active:bg-transparent transition-colors cursor-pointer select-none",
                        isBottomPanelOpen
                          ? "text-black dark:text-white bg-black/5 dark:bg-white/10"
                          : "text-[#666666] dark:text-[#999999] hover:text-black dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10"
                      )}
                      title={isBottomPanelOpen ? t("bottomPanel.closePanel") : t("topToolbar.openTerminal")}
                      aria-label={t("rightPane.terminal")}
                    >
                      <SquareTerminal className="w-4 h-4" />
                    </button>
                  </>
                )}

                {/* Expand / Restore SidePanel (Visible on desktop when sidebar is open) */}
                {isRightSidebarOpen && !remote?.mobile && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setIsRightSidebarExpanded((prev) => !prev);
                    }}
                    className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10 text-[#666666] dark:text-[#999999] hover:text-black dark:hover:text-white outline-none focus:outline-none focus-visible:outline-none ring-0 focus-visible:ring-0 active:bg-transparent transition-colors cursor-pointer select-none mr-0.5"
                    title={isRightSidebarExpanded ? t("rightPane.restorePanel") : t("rightPane.expandPanel")}
                    aria-label={isRightSidebarExpanded ? t("rightPane.restorePanel") : t("rightPane.expandPanel")}
                  >
                    {isRightSidebarExpanded ? (
                      <Minimize2 className="w-3.5 h-3.5" />
                    ) : (
                      <Maximize2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}

                {/* Toggle SidePanel (PanelRight) - Stays stationary in place at all times */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    handleToggleRightSidebar();
                  }}
                  className={cn(
                    "w-7 h-7 flex items-center justify-center rounded-md outline-none focus:outline-none focus-visible:outline-none ring-0 focus-visible:ring-0 active:bg-transparent transition-colors cursor-pointer select-none",
                    isRightSidebarOpen
                      ? "text-[#666666] dark:text-[#999999] hover:text-black dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10"
                      : "text-[#262626] dark:text-[#d4d4d4] hover:text-black dark:hover:text-white hover:bg-black/5 dark:hover:bg-[#222222]"
                  )}
                  title={isRightSidebarOpen ? t("rightPane.hidePanel") : t("topToolbar.openRightSidebar")}
                  aria-label={t("topToolbar.toggleRightPane")}
                >
                  <PanelRight className="w-4 h-4" />
                </button>

                {/* Hairline Divider */}
                <div data-native-control className="w-[1px] h-3.5 bg-[#dedee2] dark:bg-[#383838]/70 mx-1" />

                {/* Minimize Window */}
                <button data-native-control
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    window.electron?.minimize?.();
                  }}
                  className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10 text-[#666666] dark:text-[#999999] hover:text-black dark:hover:text-white outline-none focus:outline-none focus-visible:outline-none ring-0 focus-visible:ring-0 active:bg-transparent transition-colors cursor-pointer select-none"
                  title={t("common.minimize")}
                  aria-label={t("common.minimize")}
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>

                {/* Maximize / Restore Window */}
                <button data-native-control
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    window.electron?.maximize?.();
                  }}
                  className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10 text-[#666666] dark:text-[#999999] hover:text-black dark:hover:text-white outline-none focus:outline-none focus-visible:outline-none ring-0 focus-visible:ring-0 active:bg-transparent transition-colors cursor-pointer select-none"
                  title={isWindowMaximized ? t("common.restore") : t("common.maximize")}
                  aria-label={isWindowMaximized ? t("common.restore") : t("common.maximize")}
                >
                  {isWindowMaximized ? (
                    <Copy className="w-3 h-3 rotate-180" />
                  ) : (
                    <Square className="w-3 h-3" />
                  )}
                </button>

                {/* Close Window */}
                <button data-native-control
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    window.electron?.close?.();
                  }}
                  className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-[#e81123] text-[#666666] dark:text-[#999999] hover:text-white outline-none focus:outline-none focus-visible:outline-none ring-0 focus-visible:ring-0 active:bg-[#e81123] transition-colors cursor-pointer select-none"
                  title={t("common.close")}
                  aria-label={t("common.close")}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </>
        )}
      </main>

      {/* Media Lightbox Preview Modal */}
      {previewMedia && (
        <ImageLightbox
          src={previewMedia.path ? localMediaUrl(previewMedia.path) : (previewMedia.url || previewMedia.base64 || "")}
          fallbackBase64={previewMedia.base64}
          filePath={previewMedia.path}
          alt={previewMedia.name}
          type={previewMedia.type}
          fileSize={previewMedia.size}
          onClose={() => setPreviewMedia(null)}
        />
      )}

      {/* Review Changes Modal Dialog */}
      <ReviewDialog
        open={Boolean(reviewingMutations && reviewingMutations.length > 0)}
        onOpenChange={(open: boolean) => {
          if (!open) setReviewingMutations(null);
        }}
        mutations={reviewingMutations || []}
        onRollbackFile={handleRollback}
        onRollbackAll={handleRollbackAll}
      />

      {/* Command Palette / Quick Search Modal (1:1 with const-harness) */}
      <CommandPaletteModal
        open={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        conversations={conversations}
        activeConversationId={conversationId}
        currentProject={currentProject}
        onSelectConversation={handleSelectConversation}
        onNewChat={() => handleNewChat()}
        onOpenWorkspace={handleOpenWorkspaceFromPalette}
        onOpenScheduledTasks={() => {
          setIsScheduledTasksOpen(true);
          setIsSkillsOpen(false);
        }}
        onOpenSkills={() => {
          setIsSkillsOpen(true);
          setIsScheduledTasksOpen(false);
        }}
        onOpenArchive={() => {
          window.dispatchEvent(new CustomEvent("const:open-archive-modal"));
        }}
        onOpenSettings={handleOpenSettings}
        onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
      />

      {/* Rename Task Dialog */}
      <RenameTaskDialog
        open={isRenameDialogOpen}
        currentTitle={conversationTitle || ""}
        onClose={() => setIsRenameDialogOpen(false)}
        onConfirm={(newTitle) => handleRenameConversation(conversationId, newTitle)}
      />

      {/* Trajectory Modal Dialog */}
      {(() => {
        const activeTrajectoryConvoId = trajectoryTargetConversationId || conversationId;
        const allConvos = conversations.length > 0 ? conversations : loadConversations();
        const targetConvo =
          activeTrajectoryConvoId === conversationId
            ? null
            : allConvos.find((c) => c.id === activeTrajectoryConvoId);
        const activeTrajectoryTitle = targetConvo?.title || (activeTrajectoryConvoId === conversationId ? conversationTitle : "Session Trajectory");
        const activeTrajectoryMessages = targetConvo?.messages || (activeTrajectoryConvoId === conversationId ? messages : []);

        return (
          <TrajectoryDialog
            open={isTrajectoryOpen}
            onClose={() => {
              setIsTrajectoryOpen(false);
              setTrajectoryTargetConversationId(null);
            }}
            conversationId={activeTrajectoryConvoId}
            conversationTitle={activeTrajectoryTitle}
            messages={activeTrajectoryMessages}
            onOpenFilePreview={handleOpenFilePreview}
            onOpenFileDiff={handleOpenFileDiff}
            onOpenTrajectory={handleOpenTrajectory}
          />
        );
      })()}

      {/* Settings Modal (Antigravity Style Pop-up) */}
      <SettingsView
        open={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onBackToWorkspace={() => setIsSettingsOpen(false)}
        initialTab={settingsTab}
        currentProject={currentProject}
        user={effectiveUser}
        onSignOut={onSignOut}
        onSwitchAccount={onSwitchAccount}
      />
    </div>
  );
}

export default function App() {
  const { t, language } = useTranslation();
  const { isOnline, isChecking: isCheckingNetwork, recheck: recheckNetwork } = useNetworkStatus();
  const [token, setToken] = useState<string | null>(() => {
    return (
      localStorage.getItem("const_harness_auth_token") ||
      localStorage.getItem("const_sso_token")
    );
  });
  const [isWaitingAuth, setIsWaitingAuth] = useState(false);
  const isWaitingAuthRef = useRef(false);
  isWaitingAuthRef.current = isWaitingAuth;
  const [manualToken, setManualToken] = useState("");
  const [showManualInput, setShowManualInput] = useState(false);

  // Set Accounts Hub URL: Default to production accounts.const.web.id
  const accountsBaseUrl =
    (import.meta.env.VITE_ACCOUNTS_URL as string) || "https://accounts.const.web.id";

  // Listen for deep link callback in Electron or browser redirect
  useEffect(() => {
    // 1. Electron deep-link listener
    if (window.electron?.onAuthCallback) {
      const unsubscribe = window.electron.onAuthCallback(
        (data: { url: string; token?: string; cancelled?: boolean; error?: string }) => {
          // If cancelled by main process or state invalidated
          if (data.cancelled) {
            toast.info(t("toast.signInCancelled"));
            return;
          }

          // Strict UI guard: If user is no longer waiting (clicked Cancel), reject callback
          if (!isWaitingAuthRef.current) {
            toast.info(t("toast.signInCancelled"));
            return;
          }

          if (data.token) {
            localStorage.setItem("const_harness_auth_token", data.token);
            localStorage.setItem("const_sso_token", data.token);
            setToken(data.token);
            setIsWaitingAuth(false);
            isWaitingAuthRef.current = false;
            toast.success(t("toast.signedIn"));
          }
        }
      );
      return () => unsubscribe();
    }

    // 2. Storage event listener (sync across windows or tabs)
    const handleStorage = (e: StorageEvent) => {
      if ((e.key === "const_harness_auth_token" || e.key === "const_sso_token") && e.newValue && isWaitingAuthRef.current) {
        setToken(e.newValue);
        setIsWaitingAuth(false);
        isWaitingAuthRef.current = false;
      }
    };
    window.addEventListener("storage", handleStorage);

    // 3. Browser query param fallback (if tested in browser)
    const searchParams = new URLSearchParams(window.location.search);
    const urlToken = searchParams.get("token");
    if (urlToken && isWaitingAuthRef.current) {
      localStorage.setItem("const_harness_auth_token", urlToken);
      localStorage.setItem("const_sso_token", urlToken);
      setToken(urlToken);
      setIsWaitingAuth(false);
      isWaitingAuthRef.current = false;
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    return () => {
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  // Poll localStorage while waiting for authentication
  useEffect(() => {
    if (!isWaitingAuth) return;
    const interval = setInterval(() => {
      const saved = localStorage.getItem("const_harness_auth_token") || localStorage.getItem("const_sso_token");
      if (saved) {
        setToken(saved);
        setIsWaitingAuth(false);
        isWaitingAuthRef.current = false;
      }
    }, 800);
    return () => clearInterval(interval);
  }, [isWaitingAuth]);

  const handleSignIn = async () => {
    if (!isOnline) {
      toast.error(t("toast.offlineSignInUnavailable"));
      return;
    }
    setIsWaitingAuth(true);
    isWaitingAuthRef.current = true;

    if (window.electron?.startAuth) {
      try {
        const res = await window.electron.startAuth({
          accountsUrl: accountsBaseUrl,
        });
        if (!res.success) {
          toast.error(res.error || "Failed to start authentication");
          setIsWaitingAuth(false);
          isWaitingAuthRef.current = false;
        }
      } catch (err: any) {
        toast.error(err.message || "Failed to start authentication server");
        setIsWaitingAuth(false);
        isWaitingAuthRef.current = false;
      }
    } else {
      const continueTarget = `${window.location.origin}${window.location.pathname}`;
      const base = accountsBaseUrl.replace(/\/+$/, "");
      const targetUrl = `${base}/?continue=${encodeURIComponent(continueTarget)}&prompt=select_account&app=harness`;
      window.location.href = targetUrl;
    }
  };

  const handleCancelAuth = async () => {
    setIsWaitingAuth(false);
    isWaitingAuthRef.current = false;
    setShowManualInput(false);
    setManualToken("");

    if (window.electron?.cancelAuth) {
      try {
        await window.electron.cancelAuth();
      } catch {}
    }

    localStorage.removeItem("const_harness_auth_token");
    localStorage.removeItem("const_sso_token");
    toast.info(t("toast.signInCancelled"));
  };

  const handleManualTokenSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanToken = manualToken.trim();
    if (!cleanToken || cleanToken.length < 10 || !/^[A-Za-z0-9_\-\.\+\=\|\~]+$/.test(cleanToken)) {
      toast.error("Invalid token format");
      return;
    }
    localStorage.setItem("const_harness_auth_token", cleanToken);
    localStorage.setItem("const_sso_token", cleanToken);
    setToken(cleanToken);
    setIsWaitingAuth(false);
    toast.success(t("toast.signedIn"));
  };

  const handleSignOut = async () => {
    try { await window.electron?.remote?.stopSession(); }
    catch { toast.error(t("remoteControl.actionError")); return; }
    localStorage.removeItem("const_harness_auth_token");
    localStorage.removeItem("const_sso_token");
    localStorage.removeItem("const_custom_user_profile");
    localStorage.removeItem("const_cached_user");
    void window.electron?.syncHubAccount?.({ loggedIn: false }).catch(() => {});
    setToken(null);
    setIsWaitingAuth(false);
  };

  const handleSwitchAccount = async () => {
    try { await window.electron?.remote?.stopSession(); }
    catch { toast.error(t("remoteControl.actionError")); return; }
    localStorage.removeItem("const_harness_auth_token");
    localStorage.removeItem("const_sso_token");
    localStorage.removeItem("const_custom_user_profile");
    localStorage.removeItem("const_cached_user");
    setToken(null);
    setIsWaitingAuth(true);

    if (window.electron?.startAuth) {
      try {
        const res = await window.electron.startAuth({
          accountsUrl: accountsBaseUrl,
          action: "switch_account",
        });
        if (!res.success) {
          toast.error(res.error || "Failed to switch account");
          setIsWaitingAuth(false);
        }
      } catch (err: any) {
        toast.error(err.message || "Failed to switch account");
        setIsWaitingAuth(false);
      }
    } else {
      const continueTarget = `${window.location.origin}${window.location.pathname}`;
      const base = accountsBaseUrl.replace(/\/+$/, "");
      const targetUrl = `${base}/?continue=${encodeURIComponent(continueTarget)}&action=switch_account&app=harness`;
      window.location.href = targetUrl;
    }
  };

  // -------------------------------------------------------------
  // 1. Authenticated View: Sidebar + Left-Rounded Canvas
  // -------------------------------------------------------------
  if (token) {
    return (
      <ConvexClientProvider token={token} signOut={handleSignOut}>
        <AuthenticatedContent
          onSignOut={handleSignOut}
          onSwitchAccount={handleSwitchAccount}
        />
      </ConvexClientProvider>
    );
  }

  // -------------------------------------------------------------
  // 2. Unauthenticated View: Redesigned Split Login Page with @const/ui
  // -------------------------------------------------------------
  return (
    <div className="h-full max-h-full w-full overflow-hidden flex flex-col bg-background text-foreground selection:bg-primary selection:text-primary-foreground">
      {/* Top Header Drag & Window Controls Strip */}
      <LoginTitleBar />

      {/* Split Content Area */}
      <div className="flex-1 min-h-0 w-full overflow-hidden flex">
        {/* Left Column: Sign-in Card */}
        <div className="flex h-full w-full flex-col justify-between p-6 sm:p-8 lg:p-10 lg:w-1/2 overflow-hidden">
          {/* Brand Mark */}
          <div className="flex items-center gap-2.5 shrink-0">
            <ConstLogoIcon brand="harness" size="sm" className="w-6 h-6 text-foreground shrink-0" />
            <div className="flex items-center gap-2">
              <span className="font-serif text-lg font-normal tracking-tight text-foreground">
                Const
              </span>
              <span className="text-[10px] font-mono tracking-wider uppercase px-2 py-0.5 rounded-full bg-secondary text-muted-foreground border border-border/50">
                Harness
              </span>
            </div>
          </div>

          {/* Center: Sign in content */}
          <div className="my-auto mx-auto w-full max-w-sm shrink-0 py-2">
            <h1 className="font-serif text-3xl font-normal tracking-tight text-foreground sm:text-4xl">
              {t("auth.signInTitle")}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {t("auth.signInDesc")}
            </p>

            <div className="mt-8 min-h-[148px]">
              {!isOnline && (
                <OfflineBanner
                  isChecking={isCheckingNetwork}
                  onRetry={() => void recheckNetwork()}
                  className="mb-4"
                />
              )}
              {!isWaitingAuth ? (
                <Button
                  onClick={handleSignIn}
                  size="lg"
                  className="w-full h-12 rounded-xl text-sm font-medium gap-2 cursor-pointer transition-all active:scale-[0.99]"
                >
                  <LogIn className="h-4 w-4" />
                  {t("auth.signInButton")}
                </Button>
              ) : (
                <div className="space-y-3 animate-in fade-in duration-300">
                  {/* Button 1: Waiting state matching user reference image */}
                  <div className="w-full h-12 rounded-xl text-sm font-medium gap-2.5 flex items-center justify-center bg-[#222222] border border-[#383838] text-[#969696] select-none cursor-wait transition-all">
                    <Loader2 className="h-4 w-4 animate-spin text-[#969696]" />
                    <span>{t("auth.waitingAuth")}</span>
                  </div>

                  {/* Button 2: Cancel button smoothly animated in */}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleCancelAuth}
                    className="w-full h-12 rounded-xl text-sm font-medium border border-[#383838] bg-[#2b2b2b] hover:bg-[#383838] text-[#d4d4d4] hover:text-white cursor-pointer transition-all active:scale-[0.99] animate-in fade-in slide-in-from-top-1 duration-200"
                  >
                    {t("common.cancel")}
                  </Button>

                  {/* Manual token fallback */}
                  <div className="pt-2 text-center">
                    {!showManualInput ? (
                      <button
                        type="button"
                        onClick={() => setShowManualInput(true)}
                        className="text-[11px] text-[#5d5d5d] hover:text-[#969696] underline underline-offset-4 cursor-pointer transition-colors"
                      >
                        {t("auth.havingTrouble")}
                      </button>
                    ) : (
                      <form
                        onSubmit={handleManualTokenSubmit}
                        className="space-y-2 text-left mt-2 p-3 rounded-xl bg-[#222222] border border-[#383838] animate-in fade-in duration-200"
                      >
                        <label className="text-[11px] font-medium text-[#969696]">
                          {t("auth.pasteToken")}
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={manualToken}
                            onChange={(e) => setManualToken(e.target.value)}
                            placeholder="eyJhbGciOi..."
                            className="flex-1 h-9 px-3 text-xs bg-[#2b2b2b] border border-[#383838] rounded-xl text-[#d4d4d4] placeholder-[#5d5d5d] focus:outline-none focus:border-[#5d5d5d]"
                          />
                          <Button
                            type="submit"
                            size="sm"
                            className="h-9 px-3 text-xs rounded-xl"
                          >
                            {t("auth.verify")}
                          </Button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bottom Footer */}
          <div className="flex items-center justify-between pt-4 text-xs text-muted-foreground shrink-0">
            <div className="flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground">
              <Globe className="h-3.5 w-3.5" />
              <span>{language === "id" ? "Indonesia" : language === "ja" ? "日本語" : language === "zh" ? "中文" : language === "es" ? "Español" : "English"}</span>
            </div>
            <span>{t("auth.allRightsReserved")}</span>
          </div>
        </div>

        {/* Right Column: Artwork image (Desktop only) */}
        <div className="hidden lg:flex lg:w-1/2 h-full p-4 overflow-hidden items-center justify-center">
          <div className="relative h-full w-full max-h-full overflow-hidden rounded-3xl border border-border shadow-inner">
            <img
              src={authArt}
              alt="Const Harness Art"
              className="h-full w-full object-cover select-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
