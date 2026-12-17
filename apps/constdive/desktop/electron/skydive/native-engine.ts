import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type {
  SkydiveCaptureOutput,
  SkydiveHookEvent,
  SkydiveInputStep,
  SkydiveMode,
  SkydiveMonitorInfo,
  SkydiveUiaElement,
  SkydiveWindowEntry,
} from "./types";

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface SkydiveNativeEngineOptions {
  binaryPath?: string;
  args?: string[];
  onHookEvent?: (event: SkydiveHookEvent) => void;
  onExit?: (code: number | null) => void;
}

function getAppPathSafe(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require("electron") as typeof import("electron");
    return electron?.app?.getAppPath?.() || "";
  } catch {
    return "";
  }
}

export function resolveSkydiveEngineBinary(): string | null {
  if (process.platform !== "win32") return null;
  const override = process.env.CONST_SKYDIVE_ENGINE_BIN?.trim();
  if (override && fs.existsSync(override)) return override;

  const appPath = getAppPathSafe();
  const candidates = [
    path.join(process.resourcesPath || "", "native", "const-skydive-engine.exe"),
    appPath
      ? path.join(
          appPath,
          "native",
          "win-skydive-engine",
          "target",
          "release",
          "const-skydive-engine.exe",
        )
      : "",
    path.resolve(
      __dirname,
      "../../native/win-skydive-engine/target/release/const-skydive-engine.exe",
    ),
  ];

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Lazy-spawned NDJSON controller for `const-skydive-engine.exe`.
 * Keeps zero RAM/CPU/hook overhead until a Skydive session starts.
 */
export class SkydiveNativeEngine {
  private child: ChildProcess | null = null;
  private startPromise: Promise<void> | null = null;
  private stdoutBuf = "";
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();

  constructor(private readonly options: SkydiveNativeEngineOptions = {}) {}

  public isRunning(): boolean {
    return Boolean(this.child && !this.child.killed);
  }

  public async ensureStarted(): Promise<void> {
    if (this.isRunning()) return;
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise<void>((resolve, reject) => {
      const binPath = this.options.binaryPath || resolveSkydiveEngineBinary();
      if (!binPath) {
        this.startPromise = null;
        reject(new Error("const-skydive-engine binary not found"));
        return;
      }

      const child = spawn(binPath, this.options.args || [], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      this.child = child;
      this.stdoutBuf = "";

      let settled = false;
      const readyTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.forceCleanup(new Error("Skydive engine startup timed out"));
          reject(new Error("Skydive engine startup timed out"));
        }
      }, 6000);

      const finishReady = () => {
        if (settled) return;
        settled = true;
        clearTimeout(readyTimeout);
        resolve();
      };

      child.stdout?.on("data", (chunk: Buffer) => {
        this.stdoutBuf += chunk.toString("utf8");
        let nl = this.stdoutBuf.indexOf("\n");
        while (nl !== -1) {
          const line = this.stdoutBuf.slice(0, nl).trim();
          this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
          if (line) {
            try {
              const msg = JSON.parse(line);
              if (msg?.type === "ready") {
                finishReady();
              } else {
                this.handleMessage(msg);
              }
            } catch {
              // Ignore malformed stdout line
            }
          }
          nl = this.stdoutBuf.indexOf("\n");
        }
      });

      child.stderr?.on("data", () => {
        // Drain stderr so child never blocks
      });

      child.once("error", (err) => {
        clearTimeout(readyTimeout);
        this.forceCleanup(err);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      child.once("exit", (code) => {
        clearTimeout(readyTimeout);
        const err = new Error(`Skydive engine exited (${String(code)})`);
        this.forceCleanup(err);
        if (!settled) {
          settled = true;
          reject(err);
        }
        this.options.onExit?.(code);
      });
    }).finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  public async request<T = unknown>(
    cmd: Record<string, unknown>,
    timeoutMs = 8000,
  ): Promise<T> {
    await this.ensureStarted();
    const child = this.child;
    if (!child || child.killed || !child.stdin?.writable) {
      throw new Error("Skydive engine pipe closed");
    }

    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Skydive engine timeout on ${String(cmd.cmd)}`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      try {
        child.stdin!.write(`${JSON.stringify({ id, ...cmd })}\n`);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public ping(): Promise<{ ok: boolean; mode: SkydiveMode }> {
    return this.request({ cmd: "ping" });
  }

  public setMode(mode: SkydiveMode): Promise<{ mode: SkydiveMode }> {
    return this.request({ cmd: "set_mode", mode });
  }

  public listMonitors(): Promise<SkydiveMonitorInfo[]> {
    return this.request({ cmd: "list_monitors" });
  }

  public listWindows(): Promise<SkydiveWindowEntry[]> {
    return this.request({ cmd: "list_windows" });
  }

  public activeTarget(opts?: {
    excludePid?: number;
    privatePid?: number;
  }): Promise<SkydiveWindowEntry | null> {
    return this.request({
      cmd: "active_target",
      exclude_pid: opts?.excludePid,
      private_pid: opts?.privatePid,
    });
  }

  public capture(opts?: {
    display?: number;
    maxWidth?: number;
    quality?: number;
    force?: boolean;
    privatePid?: number;
  }): Promise<SkydiveCaptureOutput> {
    return this.request(
      {
        cmd: "capture",
        display: opts?.display ?? 1,
        max_width: opts?.maxWidth,
        quality: opts?.quality,
        force: Boolean(opts?.force),
        private_pid: opts?.privatePid,
      },
      10_000,
    );
  }

  public uiaSnapshot(opts?: {
    maxNodes?: number;
    includeValues?: boolean;
    privatePid?: number;
    excludePid?: number;
    targetHwnd?: number;
  }): Promise<SkydiveUiaElement[]> {
    return this.request({
      cmd: "uia_snapshot",
      max_nodes: opts?.maxNodes,
      include_values: Boolean(opts?.includeValues),
      private_pid: opts?.privatePid,
      exclude_pid: opts?.excludePid,
      target_hwnd: opts?.targetHwnd,
    });
  }

  public uiaAct(
    handle: number,
    action: string,
    text?: string,
  ): Promise<{ status: string }> {
    return this.request({ cmd: "uia_act", handle, action, text });
  }

  public input(steps: SkydiveInputStep[]): Promise<{ ok: boolean; steps: number }> {
    let totalStrokePoints = 0;
    for (const s of steps) {
      if (s.type === "stroke") {
        totalStrokePoints += s.points.length * 4;
      }
    }
    const timeoutMs = Math.max(15_000, Math.min(45_000, totalStrokePoints * 18 + 8000));
    return this.request({ cmd: "input", steps }, timeoutMs);
  }

  public armHooks(
    enabled: boolean,
    busy = false,
  ): Promise<{ armed: boolean; busy?: boolean }> {
    return this.request({ cmd: "arm_hooks", enabled, busy });
  }

  public releaseAll(): Promise<{ released: boolean }> {
    return this.request({ cmd: "release_all" });
  }

  public async stop(): Promise<void> {
    if (!this.child) return;
    try {
      await this.request({ cmd: "quit" }, 1000).catch(() => {});
    } finally {
      this.forceCleanup(new Error("Skydive engine stopped"));
    }
  }

  private handleMessage(msg: any): void {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "hook_event") {
      this.options.onHookEvent?.({
        kind: msg.kind,
        reason: String(msg.reason || ""),
      });
      return;
    }
    if (msg.type === "response" && typeof msg.id === "number") {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new Error(String(msg.error || "SKYDIVE_ENGINE_ERROR")));
      }
    }
  }

  private forceCleanup(err: Error): void {
    if (this.child && !this.child.killed) {
      try {
        this.child.kill();
      } catch {}
    }
    this.child = null;
    this.stdoutBuf = "";
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }
}
