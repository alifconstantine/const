import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ConstHarnessBridgeServer } from "./constdive-bridge";

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "const-bridge-test-"));
}

function sendNdjsonLine(sock: net.Socket, obj: unknown): void {
  sock.write(JSON.stringify(obj) + "\n");
}

test("ConstHarnessBridgeServer writes discovery file and cleans up on stop", async () => {
  const dir = createTempDir();
  const server = new ConstHarnessBridgeServer({
    harnessHomeDir: dir,
    version: "0.0.1-test",
    handlers: {},
  });

  try {
    await server.start();
    const discoveryPath = server.getDiscoveryFile();
    assert.equal(fs.existsSync(discoveryPath), true);
    const parsed = JSON.parse(fs.readFileSync(discoveryPath, "utf-8"));
    assert.equal(parsed.endpoint, server.getEndpoint());
    assert.match(parsed.token, /^[0-9a-f]{64}$/);
    assert.equal(parsed.version, "0.0.1-test");
  } finally {
    server.stop();
  }

  assert.equal(fs.existsSync(server.getDiscoveryFile()), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("ConstHarnessBridgeServer rejects invalid token and dispatches RPC + broadcast on valid token", async () => {
  const dir = createTempDir();
  const server = new ConstHarnessBridgeServer({
    harnessHomeDir: dir,
    handlers: {
      addNumbers: async (a: number, b: number) => a + b,
      failNow: async () => {
        throw new Error("BOOM");
      },
    },
  });

  await server.start();

  try {
    // 1. Invalid token should disconnect without hello_ok
    await new Promise<void>((resolve, reject) => {
      const badSock = net.createConnection(server.getEndpoint());
      let receivedHelloOk = false;
      badSock.on("connect", () => {
        sendNdjsonLine(badSock, { type: "hello", token: "wrong-token" });
      });
      badSock.on("data", (chunk) => {
        if (chunk.toString("utf8").includes("hello_ok")) {
          receivedHelloOk = true;
        }
      });
      badSock.on("close", () => {
        if (receivedHelloOk) {
          reject(new Error("Should not have received hello_ok"));
        } else {
          resolve();
        }
      });
      badSock.on("error", () => {
        // Expected on forced close
      });
    });

    // 2. Valid token authenticates, executes ping, custom RPC, error RPC, and receives broadcasts
    await new Promise<void>((resolve, reject) => {
      const sock = net.createConnection(server.getEndpoint());
      let buf = "";
      const seenEvents: Array<{ channel: string; payload: unknown }> = [];
      const rpcResults = new Map<number, any>();

      const timeout = setTimeout(() => {
        sock.destroy();
        reject(new Error("Bridge client test timed out"));
      }, 5000);

      sock.on("connect", () => {
        sendNdjsonLine(sock, { type: "hello", token: server.getToken() });
      });

      sock.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        let idx = buf.indexOf("\n");
        while (idx !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) {
            const msg = JSON.parse(line);
            if (msg.type === "hello_ok") {
              sendNdjsonLine(sock, { type: "req", id: 1, method: "ping", params: [] });
              sendNdjsonLine(sock, { type: "req", id: 2, method: "addNumbers", params: [4, 7] });
              sendNdjsonLine(sock, { type: "req", id: 3, method: "unknownMethod", params: [] });
              sendNdjsonLine(sock, { type: "req", id: 4, method: "failNow", params: [] });
            } else if (msg.type === "res") {
              rpcResults.set(msg.id, msg);
              if (rpcResults.size === 4) {
                server.broadcast("agent:stream-event", { type: "token", token: "hi" });
              }
            } else if (msg.type === "event") {
              seenEvents.push({ channel: msg.channel, payload: msg.payload });
              clearTimeout(timeout);
              try {
                assert.equal(rpcResults.get(1).ok, true);
                assert.equal(rpcResults.get(1).result.ok, true);
                assert.equal(rpcResults.get(2).ok, true);
                assert.equal(rpcResults.get(2).result, 11);
                assert.equal(rpcResults.get(3).ok, false);
                assert.match(rpcResults.get(3).error, /UNKNOWN_METHOD/);
                assert.equal(rpcResults.get(4).ok, false);
                assert.equal(rpcResults.get(4).error, "BOOM");
                assert.equal(seenEvents.length, 1);
                assert.equal(seenEvents[0]!.channel, "agent:stream-event");
                assert.deepEqual(seenEvents[0]!.payload, { type: "token", token: "hi" });
                sock.end();
                resolve();
              } catch (err) {
                sock.destroy();
                reject(err);
              }
            }
          }
          idx = buf.indexOf("\n");
        }
      });

      sock.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });
  } finally {
    server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
