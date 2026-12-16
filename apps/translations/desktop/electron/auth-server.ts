import crypto from "node:crypto";
import http from "node:http";
import type net from "node:net";
import { isValidAuthToken, matchesAuthState } from "./auth-state";

export interface AuthServerResult {
  port: number;
  state: string;
  callbackUrl: string;
}

export interface StartLoopbackAuthOptions {
  basePort?: number;
  maxPortAttempts?: number;
  timeoutMs?: number;
}

const DEFAULT_BASE_PORT = 24225;
const DEFAULT_MAX_PORT_ATTEMPTS = 10;
const DEFAULT_AUTH_TIMEOUT_MS = 5 * 60 * 1000;

const ALLOWED_ORIGINS = new Set([
  "https://accounts.const.web.id",
  "https://const.web.id",
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:3002",
  "http://localhost:5179",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
  "http://127.0.0.1:3002",
  "http://127.0.0.1:5179",
]);

let activeServer: http.Server | null = null;
let activeState: string | null = null;
let authTimeout: NodeJS.Timeout | null = null;
const activeSockets = new Set<net.Socket>();

function applySecurityHeaders(res: http.ServerResponse, origin?: string) {
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Vary", "Origin");
  }
}

function renderSuccessHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Authenticated · Const Translations</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background-color: #161616;
      color: #d4d4d4;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100vh;
      padding: 24px;
      text-align: center;
      user-select: none;
    }
    .card {
      background-color: #222222;
      border: 1px solid #383838;
      border-radius: 16px;
      padding: 36px 40px;
      max-width: 440px;
      width: 100%;
    }
    .icon-wrap {
      width: 44px;
      height: 44px;
      border-radius: 14px;
      background: #2b2b2b;
      border: 1px solid #383838;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 18px auto;
      color: #4ade80;
      font-size: 18px;
      font-weight: 600;
    }
    h1 { font-size: 20px; font-weight: 500; color: #ffffff; margin-bottom: 8px; }
    p { font-size: 13px; color: #969696; line-height: 1.5; margin-bottom: 24px; }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      font-weight: 500;
      background: #1b1b1b;
      border: 1px solid #2e2e2e;
      color: #969696;
      padding: 4px 12px;
      border-radius: 9999px;
    }
    .dot { width: 6px; height: 6px; border-radius: 50%; background: #4ade80; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon-wrap">&#10003;</div>
    <h1>Authenticated successfully</h1>
    <p>You can close this tab and return to Const Translations.</p>
    <div class="badge"><span class="dot"></span>Session verified</div>
  </div>
  <script>
    try { window.history.replaceState({}, "", "/callback"); } catch (e) {}
    setTimeout(() => { try { window.close(); } catch (e) {} }, 900);
  </script>
</body>
</html>`;
}

/**
 * Starts a hardened single-use RFC 8252 loopback HTTP callback server on 127.0.0.1.
 */
export async function startLoopbackAuthServer(
  onTokenReceived: (token: string, refreshToken?: string) => void,
  options: StartLoopbackAuthOptions = {},
): Promise<AuthServerResult> {
  stopLoopbackAuthServer();

  const basePort = options.basePort ?? DEFAULT_BASE_PORT;
  const maxAttempts = options.maxPortAttempts ?? DEFAULT_MAX_PORT_ATTEMPTS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;

  const state = crypto.randomBytes(32).toString("hex");
  activeState = state;

  return new Promise((resolve, reject) => {
    let currentPort = basePort;
    let attempts = 0;

    function tryBind() {
      if (attempts >= maxAttempts) {
        activeState = null;
        return reject(
          new Error(
            `Unable to bind loopback auth server on ports ${basePort}-${basePort + maxAttempts - 1}`,
          ),
        );
      }

      const server = http.createServer((req, res) => {
        const origin = req.headers.origin;
        if (origin && !ALLOWED_ORIGINS.has(origin)) {
          applySecurityHeaders(res);
          res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Forbidden: Untrusted Origin");
          return;
        }

        applySecurityHeaders(res, origin);

        if (req.method === "OPTIONS") {
          if (!origin) {
            res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Forbidden: Missing Origin");
            return;
          }
          res.writeHead(204);
          res.end();
          return;
        }

        if (req.method !== "GET") {
          res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Method Not Allowed");
          return;
        }

        try {
          const reqUrl = new URL(req.url || "", `http://127.0.0.1:${currentPort}`);
          if (reqUrl.pathname !== "/callback") {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Not found");
            return;
          }

          const rawToken = reqUrl.searchParams.get("token")?.trim().replace(/\/+$/, "");
          const rawRefresh = reqUrl.searchParams.get("refreshToken")?.trim().replace(/\/+$/, "");
          const returnedState = reqUrl.searchParams.get("state")?.trim().replace(/\/+$/, "");

          if (!matchesAuthState(activeState, returnedState)) {
            res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Forbidden: Invalid authentication state nonce");
            return;
          }

          if (!rawToken || !isValidAuthToken(rawToken)) {
            res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Bad Request: Missing or malformed token");
            return;
          }

          if (rawRefresh && !isValidAuthToken(rawRefresh)) {
            res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Bad Request: Malformed refresh token");
            return;
          }

          // Single-use nonce: clear immediately to block replays.
          activeState = null;

          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy":
              "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
            Connection: "close",
          });
          res.end(renderSuccessHtml());

          onTokenReceived(rawToken, rawRefresh || undefined);
          setTimeout(() => {
            stopLoopbackAuthServer();
          }, 350);
        } catch {
          res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Internal server error");
        }
      });

      server.on("connection", (socket) => {
        activeSockets.add(socket);
        socket.once("close", () => {
          activeSockets.delete(socket);
        });
      });

      server.once("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE") {
          attempts += 1;
          currentPort += 1;
          tryBind();
        } else {
          activeState = null;
          reject(err);
        }
      });

      server.listen(currentPort, "127.0.0.1", () => {
        activeServer = server;
        const callbackUrl = `http://127.0.0.1:${currentPort}/callback`;

        authTimeout = setTimeout(() => {
          stopLoopbackAuthServer();
        }, timeoutMs);

        resolve({
          port: currentPort,
          state,
          callbackUrl,
        });
      });
    }

    tryBind();
  });
}

export function stopLoopbackAuthServer(): void {
  if (authTimeout) {
    clearTimeout(authTimeout);
    authTimeout = null;
  }
  activeState = null;

  if (activeServer) {
    if (typeof activeServer.closeAllConnections === "function") {
      activeServer.closeAllConnections();
    }
    for (const socket of activeSockets) {
      try {
        socket.destroy();
      } catch {
        // Ignore socket teardown errors.
      }
    }
    activeSockets.clear();
    try {
      activeServer.close();
    } catch {
      // Ignore server close errors.
    }
    activeServer = null;
  }
}
