import { execFile } from "node:child_process";
import type {
  CodingAgentPendingApproval,
  CodingAgentSession,
} from "./types";

const EXTERNAL_AGENT_MATCHERS: ReadonlyArray<{
  id: string;
  label: string;
  patterns: RegExp[];
}> = [
  {
    id: "ext:claude",
    label: "Claude Code",
    patterns: [/^claude(?:\.exe)?$/i],
  },
  {
    id: "ext:codex",
    label: "Codex CLI",
    patterns: [/^codex(?:\.exe)?$/i],
  },
  {
    id: "ext:gemini",
    label: "Gemini CLI",
    patterns: [/^gemini(?:\.exe)?$/i],
  },
  {
    id: "ext:opencode",
    label: "OpenCode",
    patterns: [/^opencode(?:\.exe)?$/i],
  },
];

export function detectExternalAgentsFromProcessNames(
  names: string[],
  now = Date.now(),
): CodingAgentSession[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const raw of names) {
    const clean = raw.trim().replace(/^"|"$/g, "");
    if (!clean) continue;
    for (const matcher of EXTERNAL_AGENT_MATCHERS) {
      if (matcher.patterns.some((re) => re.test(clean))) {
        const prev = counts.get(matcher.id);
        counts.set(matcher.id, {
          label: matcher.label,
          count: (prev?.count ?? 0) + 1,
        });
        break;
      }
    }
  }

  return Array.from(counts.entries()).map(([id, info]) => ({
    id,
    source: "external",
    name: info.label,
    objective: info.count > 1 ? `${info.count} active` : "CLI active",
    status: "running",
    startedAt: now,
    instanceCount: info.count,
    pendingApproval: null,
  }));
}

export function parseWindowsTasklistCsv(stdout: string): string[] {
  const names: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^"([^"]+)"/.exec(trimmed);
    if (match?.[1]) {
      names.push(match[1]);
    }
  }
  return names;
}

export class CodingAgentsTracker {
  private readonly harnessSessions = new Map<string, CodingAgentSession>();
  private externalSessions: CodingAgentSession[] = [];
  private readonly externalFirstSeen = new Map<string, number>();
  private pollTimer: NodeJS.Timeout | null = null;
  private polling = false;
  private externalEnabled = true;

  constructor(private readonly onChange: () => void) {}

  public setDetectExternal(enabled: boolean): void {
    this.externalEnabled = enabled;
    if (!enabled) {
      const hadExternal = this.externalSessions.length > 0;
      this.externalSessions = [];
      this.externalFirstSeen.clear();
      this.stopPolling();
      if (hadExternal) this.onChange();
    } else {
      this.startPolling();
    }
  }

  public startPolling(): void {
    if (!this.externalEnabled || this.pollTimer) return;
    void this.pollExternalOnce();
    this.pollTimer = setInterval(() => {
      void this.pollExternalOnce();
    }, 3500);
  }

  public stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public dispose(): void {
    this.stopPolling();
    this.harnessSessions.clear();
    this.externalSessions = [];
  }

  public onHarnessSessionStarted(info: {
    conversationId: string;
    runId: string;
    objective: string;
    startedAt: number;
  }): void {
    this.harnessSessions.set(info.conversationId, {
      id: `harness:${info.conversationId}`,
      source: "harness",
      conversationId: info.conversationId,
      runId: info.runId,
      name: "Const Harness",
      objective: info.objective.trim() || "Running task",
      status: "running",
      startedAt: info.startedAt,
      pendingApproval: null,
    });
    this.onChange();
  }

  public onHarnessAgentEvent(
    conversationId: string,
    runId: string,
    event: any,
  ): void {
    const session = this.harnessSessions.get(conversationId);
    if (!session || session.runId !== runId || !event) return;

    let dirty = false;
    if (event.type === "tool_call") {
      session.status = "calling_tool";
      session.activeTool = event.toolName || event.name || session.activeTool;
      dirty = true;
    } else if (event.type === "tool_result") {
      session.status = "running";
      session.activeTool = undefined;
      dirty = true;
    } else if (event.type === "approval_request") {
      const approvalId = String(event.approvalId || event.id || "");
      const pending: CodingAgentPendingApproval = {
        approvalId,
        toolName: String(event.toolName || event.name || "action"),
        command: typeof event.command === "string" ? event.command : undefined,
        description:
          typeof event.description === "string"
            ? event.description
            : typeof event.reason === "string"
              ? event.reason
              : undefined,
        targetFile:
          typeof event.targetFile === "string"
            ? event.targetFile
            : typeof event.filePath === "string"
              ? event.filePath
              : undefined,
        createdAt: Date.now(),
      };
      session.status = "waiting_approval";
      session.pendingApproval = pending;
      dirty = true;
    } else if (event.type === "approval_resolved") {
      session.pendingApproval = null;
      session.status = "running";
      dirty = true;
    } else if (event.type === "ask_question") {
      session.status = "waiting_question";
      dirty = true;
    } else if (event.type === "error") {
      session.status = "error";
      session.activeTool = undefined;
      dirty = true;
    } else if (event.type === "status" && typeof event.status === "string") {
      if (event.status === "calling_tool") session.status = "calling_tool";
      else if (event.status === "waiting_approval")
        session.status = "waiting_approval";
      else if (event.status === "error") session.status = "error";
      else session.status = "running";
      dirty = true;
    }

    if (dirty) {
      this.onChange();
    }
  }

  public onHarnessSessionEnded(conversationId: string, runId?: string): void {
    const existing = this.harnessSessions.get(conversationId);
    if (!existing) return;
    if (runId && existing.runId && existing.runId !== runId) return;
    this.harnessSessions.delete(conversationId);
    this.onChange();
  }

  public clearApproval(conversationId: string, approvalId: string): void {
    const session = this.harnessSessions.get(conversationId);
    if (!session || session.pendingApproval?.approvalId !== approvalId) return;
    session.pendingApproval = null;
    session.status = "running";
    this.onChange();
  }

  public list(): CodingAgentSession[] {
    const harness = Array.from(this.harnessSessions.values()).sort((a, b) => {
      const aWait = a.pendingApproval ? 1 : 0;
      const bWait = b.pendingApproval ? 1 : 0;
      if (aWait !== bWait) return bWait - aWait;
      return b.startedAt - a.startedAt;
    });
    return [...harness, ...this.externalSessions];
  }

  private async pollExternalOnce(): Promise<void> {
    if (!this.externalEnabled || this.polling) return;
    this.polling = true;
    try {
      const names = await readProcessNames();
      const detected = detectExternalAgentsFromProcessNames(names);
      const next = detected.map((d) => {
        const first = this.externalFirstSeen.get(d.id) ?? d.startedAt;
        this.externalFirstSeen.set(d.id, first);
        return { ...d, startedAt: first };
      });
      for (const key of Array.from(this.externalFirstSeen.keys())) {
        if (!detected.some((d) => d.id === key)) {
          this.externalFirstSeen.delete(key);
        }
      }

      const prevSig = this.externalSessions
        .map((s) => `${s.id}:${s.instanceCount ?? 1}`)
        .join("|");
      const nextSig = next
        .map((s) => `${s.id}:${s.instanceCount ?? 1}`)
        .join("|");
      if (prevSig !== nextSig) {
        this.externalSessions = next;
        this.onChange();
      }
    } catch {
      // Ignore transient process inspection failures
    } finally {
      this.polling = false;
    }
  }
}

function readProcessNames(): Promise<string[]> {
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      execFile(
        "tasklist.exe",
        ["/FO", "CSV", "/NH"],
        { timeout: 2500, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
        (err, stdout) => {
          if (err || !stdout) return resolve([]);
          resolve(parseWindowsTasklistCsv(stdout));
        },
      );
      return;
    }
    execFile(
      "ps",
      ["-eo", "comm"],
      { timeout: 2500, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        resolve(
          stdout
            .split(/\r?\n/)
            .map((l) => l.trim().split("/").pop() || "")
            .filter(Boolean),
        );
      },
    );
  });
}
