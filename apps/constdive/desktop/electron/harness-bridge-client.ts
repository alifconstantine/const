import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import type { NotchAiUsageProvider } from "./constdive/types";

export interface HarnessBridgeDiscovery {
  endpoint: string;
  pid: number;
  token: string;
  startedAt: number;
  version?: string;
}

export interface HarnessBridgeClientOptions {
  harnessHomeDir: string;
  onEvent?: (channel: string, payload: unknown) => void;
  onConnectionChange?: (connected: boolean) => void;
  reconnectIntervalMs?: number;
}

interface PendingReq {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const PROVIDER_DISPLAY_META: Record<string, { name: string; shortName: string }> = {
  "const-router": { name: "Const Harness", shortName: "Const" },
  const: { name: "Const Harness", shortName: "Const" },
  "openai-codex": { name: "OpenAI (Codex)", shortName: "Codex" },
  "google-gemini-cli": { name: "Gemini", shortName: "Gemini" },
  anthropic: { name: "Claude (Anthropic)", shortName: "Claude" },
  "xai-oauth": { name: "xAI (SpaceXAI)", shortName: "xAI" },
  "kimi-code": { name: "Kimi", shortName: "Kimi" },
  zai: { name: "Z.AI (GLM)", shortName: "GLM" },
  openrouter: { name: "OpenRouter", shortName: "OpenRouter" },
};

/**
 * Reads `~/.const/harness/hub-status.json` as an offline fallback for UsageTab
 * when Const Harness is not currently running.
 */
export function readCachedHubUsage(harnessHomeDir: string): NotchAiUsageProvider[] {
  const statusFile = path.join(harnessHomeDir, "hub-status.json");
  try {
    if (!fs.existsSync(statusFile)) return [];
    const parsed = JSON.parse(fs.readFileSync(statusFile, "utf-8"));
    if (!parsed || typeof parsed !== "object") return [];

    const out: NotchAiUsageProvider[] = [
      {
        id: "const-router",
        name: "Const Harness",
        shortName: "Const",
        connected: Boolean(parsed.loggedIn),
        email:
          parsed.account && typeof parsed.account.email === "string"
            ? parsed.account.email
            : undefined,
        availableUsd:
          parsed.credits && typeof parsed.credits.availableUsd === "number"
            ? parsed.credits.availableUsd
            : undefined,
        windows: [],
        updatedAt:
          parsed.credits && typeof parsed.credits.updatedAt === "number"
            ? parsed.credits.updatedAt
            : typeof parsed.updatedAt === "number"
              ? parsed.updatedAt
              : undefined,
      },
    ];

    if (Array.isArray(parsed.quotas)) {
      for (const q of parsed.quotas) {
        if (!q || typeof q.provider !== "string" || !q.provider.trim()) continue;
        const id = q.provider.trim();
        const meta = PROVIDER_DISPLAY_META[id] ?? { name: id, shortName: id };
        if (id === "const-router" || id === "const") {
          out[0]!.windows = Array.isArray(q.windows) ? q.windows : [];
          continue;
        }
        out.push({
          id,
          name: meta.name,
          shortName: meta.shortName,
          connected: true,
          planType: typeof q.planType === "string" ? q.planType : undefined,
          windows: Array.isArray(q.windows) ? q.windows : [],
          updatedAt: typeof q.updatedAt === "number" ? q.updatedAt : undefined,
        });
      }
    }

    return out;
  } catch {
    return [];
  }
}

export class HarnessBridgeClient {
  private readonly bridgeFile: string;
  private socket: net.Socket | null = null;
  private buffer = "";
  private connected = false;
  private handshaking = false;
  private nextId = 1;
  private readonly pending = new Map<number, PendingReq>();
  private reconnectTimer: NodeJS.Timeout | null = null;
  private watcher: fs.FSWatcher | null = null;
  private disposed = false;

  constructor(private readonly options: HarnessBridgeClientOptions) {
    this.bridgeFile = path.join(options.harnessHomeDir, "bridge.json");
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public start(): void {
    if (this.disposed) return;
    this.watchDiscoveryDir();
    this.connectIfAvailable();
    if (!this.reconnectTimer) {
      const interval = this.options.reconnectIntervalMs ?? 4000;
      this.reconnectTimer = setInterval(() => {
        if (!this.connected && !this.socket && !this.disposed) {
          this.connectIfAvailable();
        }
      }, interval);
      this.reconnectTimer.unref?.();
    }
  }

  public stop(): void {
    this.disposed = true;
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    this.teardownSocket(new Error("Bridge client stopped"));
  }

  public async request<T = unknown>(
    method: string,
    params: unknown[] = [],
    timeoutMs = 10_000,
  ): Promise<T> {
    if (!this.connected || !this.socket || this.socket.destroyed) {
      throw new Error("HARNESS_BRIDGE_OFFLINE");
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`HARNESS_BRIDGE_TIMEOUT:${method}`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      try {
        this.socket!.write(
          JSON.stringify({ type: "req", id, method, params }) + "\n",
        );
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public connectIfAvailable(): void {
    if (this.disposed || this.socket) return;
    const discovery = this.readDiscovery();
    if (!discovery) return;

    this.handshaking = true;
    const sock = net.createConnection(discovery.endpoint);
    this.socket = sock;
    this.buffer = "";

    sock.on("connect", () => {
      if (this.socket !== sock || sock.destroyed) return;
      sock.write(
        JSON.stringify({ type: "hello", token: discovery.token }) + "\n",
      );
    });

    sock.on("data", (chunk) => {
      this.buffer += chunk.toString("utf8");
      let idx = this.buffer.indexOf("\n");
      while (idx !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (line) this.handleLine(line);
        idx = this.buffer.indexOf("\n");
      }
    });

    const handleDisconnect = () => {
      if (this.socket === sock) {
        this.teardownSocket(new Error("HARNESS_BRIDGE_DISCONNECTED"));
      }
    };

    sock.on("error", handleDisconnect);
    sock.on("close", handleDisconnect);
  }

  private readDiscovery(): HarnessBridgeDiscovery | null {
    try {
      if (!fs.existsSync(this.bridgeFile)) return null;
      const raw = JSON.parse(fs.readFileSync(this.bridgeFile, "utf-8"));
      if (
        !raw ||
        typeof raw.endpoint !== "string" ||
        !raw.endpoint.trim() ||
        typeof raw.token !== "string" ||
        !raw.token.trim()
      ) {
        return null;
      }
      return raw as HarnessBridgeDiscovery;
    } catch {
      return null;
    }
  }

  private handleLine(line: string): void {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "hello_ok") {
      this.handshaking = false;
      this.setConnected(true);
      return;
    }

    if (msg.type === "res" && typeof msg.id === "number") {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new Error(String(msg.error || "HARNESS_BRIDGE_RPC_ERROR")));
      }
      return;
    }

    if (msg.type === "event" && typeof msg.channel === "string") {
      this.options.onEvent?.(msg.channel, msg.payload);
    }
  }

  private setConnected(next: boolean): void {
    if (this.connected === next) return;
    this.connected = next;
    this.options.onConnectionChange?.(next);
  }

  private teardownSocket(err: Error): void {
    this.handshaking = false;
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch {}
      this.socket = null;
    }
    this.buffer = "";
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
    this.setConnected(false);
  }

  private watchDiscoveryDir(): void {
    if (this.watcher) return;
    try {
      fs.mkdirSync(this.options.harnessHomeDir, { recursive: true });
      this.watcher = fs.watch(this.options.harnessHomeDir, (_ev, filename) => {
        if (this.disposed) return;
        if (!filename || filename === "bridge.json") {
          if (!this.connected && !this.socket && !this.handshaking) {
            this.connectIfAvailable();
          }
        }
      });
    } catch {
      // Non-fatal fallback: reconnect interval handles polling.
    }
  }
}
