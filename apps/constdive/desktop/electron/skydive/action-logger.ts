import fs from "node:fs";
import path from "node:path";
import type { SkydiveActionLogEntry } from "./types";

const MAX_LOG_BYTES = 2 * 1024 * 1024;

export function redactSecrets(raw: string): string {
  if (!raw) return raw;
  let s = raw;
  // Redact Bearer tokens and common API key prefixes
  s = s.replace(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, "Bearer [REDACTED]");
  s = s.replace(/\bsk-(?:or-v1-|proj-|ant-)?[A-Za-z0-9._\-]{10,}/g, "[REDACTED_KEY]");
  s = s.replace(/\bAIza[A-Za-z0-9_\-]{12,}/g, "[REDACTED_KEY]");
  s = s.replace(/\b(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, "$1=[REDACTED]");
  // Mask very long raw typed strings to avoid leaking sensitive user text
  s = s.replace(/Type\s+"([^"]{41,})"/g, (_m, inner: string) => {
    return `Type "${inner.slice(0, 12)}...[REDACTED:${inner.length}ch]"`;
  });
  return s;
}

/**
 * Bounded, rotating JSONL action logger under `<diveHomeDir>/logs/dive-actions.jsonl`.
 * Automatically redacts API keys, Bearer tokens, and long typed payloads.
 */
export class SkydiveActionLogger {
  private readonly logsDir: string;
  private readonly logPath: string;
  private readonly prevPath: string;
  private readonly maxBytes: number;

  constructor(diveHomeDir: string, opts?: { maxBytes?: number }) {
    this.logsDir = path.join(diveHomeDir, "logs");
    this.logPath = path.join(this.logsDir, "dive-actions.jsonl");
    this.prevPath = path.join(this.logsDir, "dive-actions.prev.jsonl");
    this.maxBytes = opts?.maxBytes ?? MAX_LOG_BYTES;
  }

  public getLogPath(): string {
    return this.logPath;
  }

  public ensureExists(): string {
    fs.mkdirSync(this.logsDir, { recursive: true });
    if (!fs.existsSync(this.logPath)) {
      fs.writeFileSync(this.logPath, "", "utf8");
    }
    return this.logPath;
  }

  public log(entry: Omit<SkydiveActionLogEntry, "ts">): void {
    try {
      fs.mkdirSync(this.logsDir, { recursive: true });
      this.rotateIfNeeded();
      const record: SkydiveActionLogEntry = {
        ts: new Date().toISOString(),
        ...entry,
        detail: entry.detail ? redactSecrets(entry.detail) : undefined,
      };
      fs.appendFileSync(this.logPath, `${JSON.stringify(record)}\n`, "utf8");
    } catch {
      // Never crash Dive execution due to logging I/O
    }
  }

  public getRecent(limit = 50): SkydiveActionLogEntry[] {
    try {
      if (!fs.existsSync(this.logPath)) return [];
      const raw = fs.readFileSync(this.logPath, "utf8");
      const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const sliced = lines.slice(-Math.max(1, limit));
      const out: SkydiveActionLogEntry[] = [];
      for (let i = sliced.length - 1; i >= 0; i--) {
        try {
          out.push(JSON.parse(sliced[i]!) as SkydiveActionLogEntry);
        } catch {
          // Ignore corrupted trailing line
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  private rotateIfNeeded(): void {
    try {
      if (!fs.existsSync(this.logPath)) return;
      const st = fs.statSync(this.logPath);
      if (st.size >= this.maxBytes) {
        if (fs.existsSync(this.prevPath)) {
          fs.unlinkSync(this.prevPath);
        }
        fs.renameSync(this.logPath, this.prevPath);
      }
    } catch {}
  }
}
