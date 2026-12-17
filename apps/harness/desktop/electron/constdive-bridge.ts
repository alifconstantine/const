import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export type BridgeRpcHandler = (...args: any[]) => unknown | Promise<unknown>;

export interface ConstHarnessBridgeServerOptions {
  harnessHomeDir: string;
  version?: string;
  handlers: Record<string, BridgeRpcHandler>;
}

const MAX_LINE_BYTES = 16 * 1024 * 1024;

function computeEndpoint(harnessHomeDir: string): string {
  if (process.platform === "win32") {
    const hash = crypto
      .createHash("sha256")
      .update(path.resolve(harnessHomeDir))
      .digest("hex")
      .slice(0, 8);
    return `\\\\.\\pipe\\ConstHarness.LocalBridge.${hash}`;
  }
  return path.join(harnessHomeDir, "const-harness-bridge.sock");
}

function timingSafeMatch(expected: string, received: unknown): boolean {
  if (typeof received !== "string" || !received) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Localhost IPC server (Named Pipe on Windows, Unix domain socket on POSIX)
 * with 32-byte random token authentication for the standalone ConstDive app.
 */
export class ConstHarnessBridgeServer {
  private readonly endpoint: string;
  private readonly bridgeFile: string;
  private readonly token: string;
  private server: net.Server | null = null;
  private readonly allSockets = new Set<net.Socket>();
  private readonly authedSockets = new Set<net.Socket>();
  private disposed = false;

  constructor(private readonly options: ConstHarnessBridgeServerOptions) {
    this.endpoint = computeEndpoint(options.harnessHomeDir);
    this.bridgeFile = path.join(options.harnessHomeDir, "bridge.json");
    this.token = crypto.randomBytes(32).toString("hex");
  }

  public getEndpoint(): string {
    return this.endpoint;
  }

  public getDiscoveryFile(): string {
    return this.bridgeFile;
  }

  public getToken(): string {
    return this.token;
  }

  public start(): Promise<void> {
    if (this.server || this.disposed) return Promise.resolve();

    fs.mkdirSync(this.options.harnessHomeDir, { recursive: true });
    if (process.platform !== "win32" && fs.existsSync(this.endpoint)) {
      try {
        fs.unlinkSync(this.endpoint);
      } catch {}
    }

    return new Promise<void>((resolve, reject) => {
      const server = net.createServer((sock) => this.handleConnection(sock));
      this.server = server;

      const onError = (err: Error) => {
        server.off("listening", onListening);
        if (this.server === server) {
          console.warn("[ConstDive Bridge] Failed to start bridge server:", err);
        }
        reject(err);
      };

      const onListening = () => {
        server.off("error", onError);
        try {
          const payload = {
            endpoint: this.endpoint,
            pid: process.pid,
            token: this.token,
            startedAt: Date.now(),
            ...(this.options.version ? { version: this.options.version } : {}),
          };
          fs.writeFileSync(this.bridgeFile, JSON.stringify(payload, null, 2), {
            encoding: "utf-8",
            mode: 0o600,
          });
        } catch (err) {
          console.warn("[ConstDive Bridge] Failed to write bridge.json:", err);
        }
        resolve();
      };

      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(this.endpoint);
    });
  }

  public stop(): void {
    this.disposed = true;
    for (const sock of this.allSockets) {
      try {
        sock.destroy();
      } catch {}
    }
    this.allSockets.clear();
    this.authedSockets.clear();

    if (this.server) {
      try {
        this.server.close();
      } catch {}
      this.server = null;
    }

    try {
      if (fs.existsSync(this.bridgeFile)) {
        fs.unlinkSync(this.bridgeFile);
      }
    } catch {}

    if (process.platform !== "win32") {
      try {
        if (fs.existsSync(this.endpoint)) {
          fs.unlinkSync(this.endpoint);
        }
      } catch {}
    }
  }

  public broadcast(channel: string, payload?: unknown): void {
    if (this.disposed || this.authedSockets.size === 0) return;
    const frame = JSON.stringify({ type: "event", channel, payload }) + "\n";
    for (const sock of this.authedSockets) {
      if (sock.destroyed || !sock.writable) continue;
      try {
        sock.write(frame);
      } catch {}
    }
  }

  private handleConnection(sock: net.Socket): void {
    this.allSockets.add(sock);
    let authenticated = false;
    let buffer = "";

    const cleanup = () => {
      this.allSockets.delete(sock);
      this.authedSockets.delete(sock);
    };

    sock.on("close", cleanup);
    sock.on("error", cleanup);

    sock.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (Buffer.byteLength(buffer, "utf8") > MAX_LINE_BYTES) {
        sock.destroy();
        return;
      }

      let idx = buffer.indexOf("\n");
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) {
          let msg: any;
          try {
            msg = JSON.parse(line);
          } catch {
            sock.destroy();
            return;
          }

          if (!msg || typeof msg !== "object") {
            sock.destroy();
            return;
          }

          if (!authenticated) {
            if (msg.type !== "hello" || !timingSafeMatch(this.token, msg.token)) {
              sock.destroy();
              return;
            }
            authenticated = true;
            this.authedSockets.add(sock);
            try {
              sock.write(JSON.stringify({ type: "hello_ok" }) + "\n");
            } catch {
              sock.destroy();
              return;
            }
          } else if (msg.type === "req" && typeof msg.id === "number" && typeof msg.method === "string") {
            void this.dispatchRpc(sock, msg.id, msg.method, Array.isArray(msg.params) ? msg.params : []);
          }
        }
        idx = buffer.indexOf("\n");
      }
    });
  }

  private async dispatchRpc(
    sock: net.Socket,
    id: number,
    method: string,
    params: unknown[],
  ): Promise<void> {
    const sendRes = (body: { ok: boolean; result?: unknown; error?: string }) => {
      if (sock.destroyed || !sock.writable) return;
      try {
        sock.write(JSON.stringify({ type: "res", id, ...body }) + "\n");
      } catch {}
    };

    try {
      if (method === "ping" && !this.options.handlers.ping) {
        sendRes({ ok: true, result: { ok: true, pid: process.pid } });
        return;
      }

      const handler = Object.prototype.hasOwnProperty.call(this.options.handlers, method)
        ? this.options.handlers[method]
        : undefined;
      if (typeof handler !== "function") {
        sendRes({ ok: false, error: `UNKNOWN_METHOD:${method}` });
        return;
      }

      const result = await handler(...params);
      sendRes({ ok: true, result: result === undefined ? null : result });
    } catch (err) {
      sendRes({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
