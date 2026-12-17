import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  HarnessBridgeClient,
  readCachedHubUsage,
} from "./harness-bridge-client";

function makeTempEndpoint(): string {
  const id = `constdive-test-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return process.platform === "win32"
    ? `\\\\.\\pipe\\${id}`
    : path.join(os.tmpdir(), `${id}.sock`);
}

test("HarnessBridgeClient authenticates with token, runs RPC, and receives events", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "constdive-bridge-"));
  const endpoint = makeTempEndpoint();
  const token = "secret-test-token-123";
  let clientSocket: net.Socket | null = null;

  const server = net.createServer((sock) => {
    let authed = false;
    let buf = "";
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let nl = buf.indexOf("\n");
      while (nl !== -1) {
        const msg = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (!authed) {
          if (msg.type === "hello" && msg.token === token) {
            authed = true;
            clientSocket = sock;
            sock.write(JSON.stringify({ type: "hello_ok" }) + "\n");
          } else {
            sock.destroy();
            return;
          }
        } else if (msg.type === "req") {
          sock.write(
            JSON.stringify({
              type: "res",
              id: msg.id,
              ok: true,
              result: { echoMethod: msg.method, params: msg.params },
            }) + "\n",
          );
        }
        nl = buf.indexOf("\n");
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(endpoint, resolve));

  fs.writeFileSync(
    path.join(tmpDir, "bridge.json"),
    JSON.stringify({ endpoint, pid: process.pid, token, startedAt: Date.now() }),
  );

  const receivedEvents: Array<{ channel: string; payload: unknown }> = [];
  let connectedState = false;

  const client = new HarnessBridgeClient({
    harnessHomeDir: tmpDir,
    reconnectIntervalMs: 500,
    onEvent: (channel, payload) => {
      receivedEvents.push({ channel, payload });
    },
    onConnectionChange: (c) => {
      connectedState = c;
    },
  });

  try {
    client.start();
    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 3000;
      const timer = setInterval(() => {
        if (connectedState && client.isConnected()) {
          clearInterval(timer);
          resolve();
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          reject(new Error("Timed out waiting for bridge connection"));
        }
      }, 20);
    });

    const res = await client.request<{ echoMethod: string; params: unknown[] }>(
      "ping",
      ["hello"],
    );
    assert.equal(res.echoMethod, "ping");
    assert.deepEqual(res.params, ["hello"]);

    clientSocket!.write(
      JSON.stringify({
        type: "event",
        channel: "agent:stream-event",
        payload: { type: "token", token: "hi" },
      }) + "\n",
    );

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(receivedEvents.length, 1);
    assert.equal(receivedEvents[0]?.channel, "agent:stream-event");
  } finally {
    client.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("readCachedHubUsage parses Const credits and quotas offline", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "constdive-hub-"));
  try {
    fs.writeFileSync(
      path.join(tmpDir, "hub-status.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: 1000,
        loggedIn: true,
        account: { email: "alif@const.web.id" },
        credits: { availableUsd: 12.5, updatedAt: 2000 },
        quotas: [
          {
            provider: "openai-codex",
            planType: "pro",
            windows: [{ label: "5h", remainingPercent: 80 }],
            updatedAt: 3000,
          },
        ],
      }),
    );

    const providers = readCachedHubUsage(tmpDir);
    assert.equal(providers.length, 2);
    assert.equal(providers[0]?.id, "const-router");
    assert.equal(providers[0]?.availableUsd, 12.5);
    assert.equal(providers[0]?.email, "alif@const.web.id");
    assert.equal(providers[1]?.id, "openai-codex");
    assert.equal(providers[1]?.shortName, "Codex");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
