import { execFile } from "node:child_process";
import type {
  CodingAgentPendingApproval,
  CodingAgentSession,
} from "./types";

const EXTERNAL_AGENT_MATCHERS: ReadonlyArray<{
  id: string;
  label: string;
  providerBrand: string;
  patterns: RegExp[];
}> = [
  {
    id: "ext:claude",
    label: "Claude Code",
    providerBrand: "claude",
    patterns: [/^claude(?:\.exe)?$/i],
  },
  {
    id: "ext:codex",
    label: "Codex CLI",
    providerBrand: "openai",
    patterns: [/^codex(?:\.exe)?$/i],
  },
  {
    id: "ext:gemini",
    label: "Gemini CLI",
    providerBrand: "gemini",
    patterns: [/^gemini(?:\.exe)?$/i],
  },
  {
    id: "ext:opencode",
    label: "OpenCode",
    providerBrand: "opencode",
    patterns: [/^opencode(?:\.exe)?$/i],
  },
  {
    id: "ext:omp",
    label: "OMP",
    providerBrand: "omp",
    patterns: [/^omp(?:\.exe)?$/i],
  },
];

export function detectExternalAgentsFromProcessNames(
  names: string[],
  now = Date.now(),
): CodingAgentSession[] {
  const counts = new Map<
    string,
    { label: string; providerBrand: string; count: number }
  >();
  for (const raw of names) {
    const clean = raw.trim().replace(/^"|"$/g, "");
    if (!clean) continue;
    for (const matcher of EXTERNAL_AGENT_MATCHERS) {
      if (matcher.patterns.some((re) => re.test(clean))) {
        const prev = counts.get(matcher.id);
        counts.set(matcher.id, {
          label: matcher.label,
          providerBrand: matcher.providerBrand,
          count: (prev?.count ?? 0) + 1,
        });
        break;
      }
    }
  }

  return Array.from(counts.entries()).map(([id, info]) => ({
    id,
    source: "external",
    providerBrand: info.providerBrand,
    name: info.label,
    objective: info.count > 1 ? `${info.count} active` : "CLI active",
    status: "running",
    startedAt: now,
    instanceCount: info.count,
    pendingApproval: null,
  }));
}

export function parseWindowsTasklistCsv(stdout: string): string[] {
  return parseWindowsTasklistCsvEntries(stdout).map((e) => e.name);
}

export function parseWindowsTasklistCsvEntries(
  stdout: string,
): Array<{ name: string; pid: number }> {
  const entries: Array<{ name: string; pid: number }> = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^"([^"]+)","(\d+)"/.exec(trimmed);
    if (match?.[1] && match[2]) {
      const pid = Number(match[2]);
      if (Number.isInteger(pid) && pid > 0) {
        entries.push({ name: match[1], pid });
      }
      continue;
    }
    const nameOnly = /^"([^"]+)"/.exec(trimmed);
    if (nameOnly?.[1]) {
      entries.push({ name: nameOnly[1], pid: 0 });
    }
  }
  return entries;
}

/**
 * Excludes background GUI app helper daemons (e.g. Microsoft Store Codex app-server
 * or bundled MCP/LSP helpers) from interactive terminal CLI detection.
 */
export function isBackgroundDaemonProcess(info: {
  executablePath?: string;
  commandLine?: string;
}): boolean {
  const exe = (info.executablePath || "").trim();
  const cmd = (info.commandLine || "").trim();

  if (
    /[\\/]WindowsApps[\\/]/i.test(exe) ||
    /[\\/]app[\\/]resources[\\/]/i.test(exe) ||
    /[\\/]resources[\\/]app(?:\.asar\.unpacked)?[\\/]/i.test(exe)
  ) {
    return true;
  }

  if (
    /\b(?:app-server|mcp-server|language-server|sandbox-service)\b/i.test(cmd) ||
    /--mcp-server\b/i.test(cmd)
  ) {
    return true;
  }

  return false;
}

export class CodingAgentsTracker {
  private readonly harnessSessions = new Map<string, CodingAgentSession>();
  private externalSessions: CodingAgentSession[] = [];
  private readonly externalFirstSeen = new Map<string, number>();
  private readonly pidVerdictCache = new Map<number, boolean>();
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
      this.pidVerdictCache.clear();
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
    this.pidVerdictCache.clear();
  }

  public onHarnessSessionStarted(info: {
    conversationId: string;
    runId: string;
    objective: string;
    startedAt: number;
    name?: string;
    providerBrand?: string;
  }): void {
    this.harnessSessions.set(info.conversationId, {
      id: `harness:${info.conversationId}`,
      source: "harness",
      providerBrand: info.providerBrand || "const",
      conversationId: info.conversationId,
      runId: info.runId,
      name: info.name || "Const Harness",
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
    const activeBrands = new Set(
      harness
        .map((h) => (h.providerBrand || "").toLowerCase())
        .filter((b) => Boolean(b) && b !== "const"),
    );
    const external = this.externalSessions.filter(
      (ext) =>
        !ext.providerBrand || !activeBrands.has(ext.providerBrand.toLowerCase()),
    );
    return [...harness, ...external];
  }

  private async pollExternalOnce(): Promise<void> {
    if (!this.externalEnabled || this.polling) return;
    this.polling = true;
    try {
      let names: string[];
      if (process.platform === "win32") {
        const entries = await readWindowsProcessEntries();
        const livePids = new Set(entries.map((e) => e.pid).filter((p) => p > 0));
        for (const cachedPid of Array.from(this.pidVerdictCache.keys())) {
          if (!livePids.has(cachedPid)) {
            this.pidVerdictCache.delete(cachedPid);
          }
        }

        const matched = entries.filter((entry) =>
          EXTERNAL_AGENT_MATCHERS.some((m) =>
            m.patterns.some((re) => re.test(entry.name)),
          ),
        );
        const uncachedPids = matched
          .map((e) => e.pid)
          .filter((pid) => pid > 0 && !this.pidVerdictCache.has(pid));

        if (uncachedPids.length > 0) {
          const inspected = await inspectWindowsProcessesByPids(uncachedPids);
          for (const [pid, info] of inspected.entries()) {
            this.pidVerdictCache.set(pid, !isBackgroundDaemonProcess(info));
          }
        }

        names = matched
          .filter((e) => e.pid > 0 && this.pidVerdictCache.get(e.pid) === true)
          .map((e) => e.name);
      } else {
        names = await readPosixProcessNames();
      }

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

function readWindowsProcessEntries(): Promise<Array<{ name: string; pid: number }>> {
  return new Promise((resolve) => {
    execFile(
      "tasklist.exe",
      ["/FO", "CSV", "/NH"],
      { timeout: 2500, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        resolve(parseWindowsTasklistCsvEntries(stdout));
      },
    );
  });
}

function inspectWindowsProcessesByPids(
  pids: number[],
): Promise<Map<number, { executablePath?: string; commandLine?: string }>> {
  const validPids = Array.from(
    new Set(pids.filter((pid) => Number.isInteger(pid) && pid > 0)),
  );
  if (validPids.length === 0) return Promise.resolve(new Map());

  const filterExpr = validPids.map((pid) => `ProcessId=${pid}`).join(" OR ");
  const psScript = `Get-CimInstance Win32_Process -Filter "${filterExpr}" | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress`;

  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      { timeout: 3000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        const result = new Map<
          number,
          { executablePath?: string; commandLine?: string }
        >();
        if (err || !stdout) {
          resolve(result);
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout).trim());
          const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
          for (const row of rows) {
            if (!row || typeof row !== "object") continue;
            const pid = Number((row as Record<string, unknown>).ProcessId);
            if (!Number.isInteger(pid) || pid <= 0) continue;
            result.set(pid, {
              executablePath:
                typeof (row as Record<string, unknown>).ExecutablePath === "string"
                  ? ((row as Record<string, unknown>).ExecutablePath as string)
                  : undefined,
              commandLine:
                typeof (row as Record<string, unknown>).CommandLine === "string"
                  ? ((row as Record<string, unknown>).CommandLine as string)
                  : undefined,
            });
          }
        } catch {}
        resolve(result);
      },
    );
  });
}

function readPosixProcessNames(): Promise<string[]> {
  return new Promise((resolve) => {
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
