import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type net from "node:net";
import { safeStorage, shell } from "electron";
import type { OptionalAccountSnapshot } from "./constdive/types";

const DEFAULT_ACCOUNTS_URL = "https://accounts.const.web.id";
const BASE_PORT = 24255;
const MAX_PORT_ATTEMPTS = 10;

const ALLOWED_ORIGINS = new Set([
  "https://accounts.const.web.id",
  "https://const.web.id",
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:5180",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:5180",
]);

function matchesAuthState(expected: string | null, received: string | undefined): boolean {
  if (!expected || !received) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isValidToken(token: unknown): token is string {
  if (typeof token !== "string") return false;
  const trimmed = token.trim().replace(/\/+$/, "");
  if (trimmed.length < 10 || trimmed.length > 8192) return false;
  return /^[A-Za-z0-9_\-.+=|~]+$/.test(trimmed);
}

function parseJwtDisplayProfile(token: string): {
  name: string;
  email: string | null;
  image: string | null;
} {
  const fallback = { name: "Const Account", email: null, image: null };
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return fallback;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<
      string,
      unknown
    >;
    const email = typeof payload.email === "string" && payload.email.trim() ? payload.email.trim() : null;
    const name =
      typeof payload.name === "string" && payload.name.trim()
        ? payload.name.trim()
        : email
          ? email.split("@")[0] || "Const Account"
          : "Const Account";
    let image: string | null = null;
    const rawImg = typeof payload.picture === "string" ? payload.picture : typeof payload.image === "string" ? payload.image : "";
    if (rawImg.startsWith("https://")) image = rawImg;
    return { name, email, image };
  } catch {
    return fallback;
  }
}

export class OptionalConstAuth {
  private readonly accountFile: string;
  private activeServer: http.Server | null = null;
  private activeState: string | null = null;
  private authTimeout: NodeJS.Timeout | null = null;
  private readonly activeSockets = new Set<net.Socket>();
  private token: string | null = null;

  constructor(private readonly diveHomeDir: string) {
    this.accountFile = path.join(diveHomeDir, "account.enc");
    this.token = this.loadStoredToken();
  }

  public getSnapshot(): OptionalAccountSnapshot {
    const encryptionAvailable = safeStorage.isEncryptionAvailable();
    if (!this.token) {
      return {
        status: "unauthenticated",
        user: null,
        encryptionAvailable,
      };
    }
    return {
      status: "authenticated",
      user: parseJwtDisplayProfile(this.token),
      encryptionAvailable,
    };
  }

  public async signIn(onUpdated: (snap: OptionalAccountSnapshot) => void): Promise<boolean> {
    this.stopServer();
    const state = crypto.randomBytes(32).toString("hex");
    this.activeState = state;

    const { callbackUrl } = await this.startCallbackServer((token) => {
      this.token = token;
      this.saveStoredToken(token);
      onUpdated(this.getSnapshot());
    });

    const authUrl = `${DEFAULT_ACCOUNTS_URL}/sign-in?redirect_uri=${encodeURIComponent(callbackUrl)}&state=${encodeURIComponent(state)}&app=constdive`;
    await shell.openExternal(authUrl);
    return true;
  }

  public signOut(): OptionalAccountSnapshot {
    this.stopServer();
    this.token = null;
    try {
      if (fs.existsSync(this.accountFile)) {
        fs.unlinkSync(this.accountFile);
      }
    } catch {}
    return this.getSnapshot();
  }

  public dispose(): void {
    this.stopServer();
  }

  private loadStoredToken(): string | null {
    try {
      if (!fs.existsSync(this.accountFile)) return null;
      const raw = JSON.parse(fs.readFileSync(this.accountFile, "utf-8"));
      if (!raw || typeof raw !== "object") return null;
      if (raw.encrypted && typeof raw.data === "string" && safeStorage.isEncryptionAvailable()) {
        const plain = safeStorage.decryptString(Buffer.from(raw.data, "base64"));
        return isValidToken(plain) ? plain : null;
      }
      if (!raw.encrypted && typeof raw.data === "string") {
        return isValidToken(raw.data) ? raw.data : null;
      }
      return null;
    } catch {
      return null;
    }
  }

  private saveStoredToken(token: string): void {
    try {
      fs.mkdirSync(this.diveHomeDir, { recursive: true });
      const canEncrypt = safeStorage.isEncryptionAvailable();
      const payload = canEncrypt
        ? {
            encrypted: true,
            data: safeStorage.encryptString(token).toString("base64"),
          }
        : { encrypted: false, data: token };
      const tmp = `${this.accountFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), { encoding: "utf-8", mode: 0o600 });
      fs.renameSync(tmp, this.accountFile);
    } catch {}
  }

  private startCallbackServer(
    onToken: (token: string) => void,
  ): Promise<{ callbackUrl: string }> {
    return new Promise((resolve, reject) => {
      let port = BASE_PORT;
      let attempts = 0;

      const tryBind = () => {
        if (attempts >= MAX_PORT_ATTEMPTS) {
          this.activeState = null;
          reject(new Error("Unable to bind loopback auth server"));
          return;
        }
        const server = http.createServer((req, res) => {
          const origin = req.headers.origin;
          if (origin && !ALLOWED_ORIGINS.has(origin)) {
            res.writeHead(403, { "Content-Type": "text/plain" });
            res.end("Forbidden");
            return;
          }
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Referrer-Policy", "no-referrer");
          if (origin) {
            res.setHeader("Access-Control-Allow-Origin", origin);
          }
          try {
            const url = new URL(req.url || "", `http://127.0.0.1:${port}`);
            if (url.pathname !== "/callback") {
              res.writeHead(404);
              res.end("Not found");
              return;
            }
            const returnedState = url.searchParams.get("state")?.trim();
            const rawToken = url.searchParams.get("token")?.trim().replace(/\/+$/, "");
            if (!matchesAuthState(this.activeState, returnedState) || !isValidToken(rawToken)) {
              res.writeHead(400);
              res.end("Invalid auth callback");
              return;
            }
            this.activeState = null;
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end(
              "<!doctype html><html><body style='background:#161616;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh'><div>ConstDive signed in. You may close this tab.</div><script>setTimeout(()=>window.close(),800)</script></body></html>",
            );
            onToken(rawToken);
            setTimeout(() => this.stopServer(), 300);
          } catch {
            res.writeHead(500);
            res.end("Internal error");
          }
        });

        server.on("connection", (socket) => {
          this.activeSockets.add(socket);
          socket.once("close", () => this.activeSockets.delete(socket));
        });

        server.once("error", (err: NodeJS.ErrnoException) => {
          if (err.code === "EADDRINUSE") {
            attempts += 1;
            port += 1;
            tryBind();
          } else {
            this.activeState = null;
            reject(err);
          }
        });

        server.listen(port, "127.0.0.1", () => {
          this.activeServer = server;
          this.authTimeout = setTimeout(() => this.stopServer(), 5 * 60 * 1000);
          resolve({ callbackUrl: `http://127.0.0.1:${port}/callback` });
        });
      };

      tryBind();
    });
  }

  private stopServer(): void {
    if (this.authTimeout) {
      clearTimeout(this.authTimeout);
      this.authTimeout = null;
    }
    this.activeState = null;
    if (this.activeServer) {
      for (const s of this.activeSockets) {
        try {
          s.destroy();
        } catch {}
      }
      this.activeSockets.clear();
      try {
        this.activeServer.close();
      } catch {}
      this.activeServer = null;
    }
  }
}
