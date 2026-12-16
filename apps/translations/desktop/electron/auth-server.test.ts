import assert from "node:assert/strict";
import test from "node:test";
import { startLoopbackAuthServer, stopLoopbackAuthServer } from "./auth-server";

test("loopback auth server enforces strict origin, state nonce, headers, and anti-replay", async () => {
  let receivedToken: string | null = null;
  let receivedRefresh: string | undefined;

  const { port, state } = await startLoopbackAuthServer(
    (token, refresh) => {
      receivedToken = token;
      receivedRefresh = refresh;
    },
    { basePort: 24325, maxPortAttempts: 10, timeoutMs: 30_000 },
  );

  try {
    const base = `http://127.0.0.1:${port}`;

    // 1. Untrusted origin must be blocked with 403 and no wildcard CORS
    const badOriginRes = await fetch(`${base}/callback?token=abcdefghijklm&state=${state}`, {
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(badOriginRes.status, 403);
    assert.equal(badOriginRes.headers.get("access-control-allow-origin"), null);

    // 2. OPTIONS without trusted origin must never return *
    const optNoOrigin = await fetch(`${base}/callback`, { method: "OPTIONS" });
    assert.equal(optNoOrigin.status, 403);
    assert.notEqual(optNoOrigin.headers.get("access-control-allow-origin"), "*");

    // 3. Invalid state nonce must be rejected with 403
    const badStateRes = await fetch(`${base}/callback?token=abcdefghijklm&state=wrong-nonce`);
    assert.equal(badStateRes.status, 403);

    // 4. Malformed token must be rejected with 400
    const badTokenRes = await fetch(`${base}/callback?token=short&state=${state}`);
    assert.equal(badTokenRes.status, 400);

    // 5. Valid callback succeeds with security headers and delivers token once
    const validRes = await fetch(
      `${base}/callback?token=eyJhbGciOiJIUzI1NiJ9.eyJuYW1lIjoiQWxpZiJ9.sig123456&refreshToken=ref_1234567890&state=${state}`,
      { headers: { Origin: "https://accounts.const.web.id" } },
    );
    assert.equal(validRes.status, 200);
    assert.equal(validRes.headers.get("referrer-policy"), "no-referrer");
    assert.equal(validRes.headers.get("cache-control"), "no-store");
    assert.equal(validRes.headers.get("access-control-allow-origin"), "https://accounts.const.web.id");
    assert.equal(receivedToken, "eyJhbGciOiJIUzI1NiJ9.eyJuYW1lIjoiQWxpZiJ9.sig123456");
    assert.equal(receivedRefresh, "ref_1234567890");

    // 6. Replay with same state must fail (403 or connection closed after auto-shutdown)
    let replayBlocked = false;
    try {
      const replayRes = await fetch(
        `${base}/callback?token=eyJhbGciOiJIUzI1NiJ9.eyJuYW1lIjoiQWxpZiJ9.sig123456&state=${state}`,
      );
      replayBlocked = replayRes.status === 403;
    } catch {
      replayBlocked = true;
    }
    assert.equal(replayBlocked, true);
  } finally {
    stopLoopbackAuthServer();
  }
});
