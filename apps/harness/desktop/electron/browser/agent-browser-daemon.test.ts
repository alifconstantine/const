import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AgentBrowserDaemon, resolveAgentBrowserBinary } from "./agent-browser-daemon.js";

function touchFile(filePath: string): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "stub", "utf8");
  return filePath;
}

test("resolveAgentBrowserBinary resolves win32/arm64 native binary first and falls back to x64 emulation", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "const-ab-resolve-"));
  try {
    const x64PkgManifest = touchFile(
      path.join(tempRoot, "node_modules", "@agent-browser", "cli-win32-x64-msvc", "package.json"),
    );
    const x64PkgBin = touchFile(path.join(path.dirname(x64PkgManifest), "bin", "agent-browser.exe"));

    const resolvePkg = (id: string) => {
      if (id === "@agent-browser/cli-win32-x64-msvc/package.json") return x64PkgManifest;
      throw new Error(`Not installed: ${id}`);
    };

    // Without a native arm64 package, win32/arm64 falls back to the x64 package for Windows emulation.
    const fallbackResolved = resolveAgentBrowserBinary("win32", "arm64", {
      envOverride: "",
      resourcesPath: "",
      cwd: tempRoot,
      requireResolve: resolvePkg,
    });
    assert.equal(fallbackResolved, x64PkgBin);

    // When a native arm64 package IS present, it takes precedence over x64.
    const arm64PkgManifest = touchFile(
      path.join(tempRoot, "node_modules", "@agent-browser", "cli-win32-arm64-msvc", "package.json"),
    );
    const arm64PkgBin = touchFile(path.join(path.dirname(arm64PkgManifest), "bin", "agent-browser.exe"));

    const nativeResolved = resolveAgentBrowserBinary("win32", "arm64", {
      envOverride: "",
      resourcesPath: "",
      cwd: tempRoot,
      requireResolve: (id: string) => {
        if (id === "@agent-browser/cli-win32-arm64-msvc/package.json") return arm64PkgManifest;
        return resolvePkg(id);
      },
    });
    assert.equal(nativeResolved, arm64PkgBin);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("resolveAgentBrowserBinary supports main package bin fallback on win32/arm64 and packaged resourcesPath", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "const-ab-fallback-"));
  try {
    const mainManifest = touchFile(path.join(tempRoot, "pkg", "agent-browser", "package.json"));
    const x64Bin = touchFile(path.join(tempRoot, "pkg", "agent-browser", "bin", "agent-browser-win32-x64.exe"));

    const resolvedFromMain = resolveAgentBrowserBinary("win32", "arm64", {
      envOverride: "",
      resourcesPath: "",
      cwd: tempRoot,
      requireResolve: (id: string) => {
        if (id === "agent-browser/package.json") return mainManifest;
        throw new Error(`Not installed: ${id}`);
      },
    });
    assert.equal(resolvedFromMain, x64Bin);

    const resourcesDir = path.join(tempRoot, "resources");
    const unpackedBin = touchFile(
      path.join(resourcesDir, "app.asar.unpacked", "node_modules", "agent-browser", "bin", "agent-browser-darwin-arm64"),
    );

    const resolvedFromResources = resolveAgentBrowserBinary("darwin", "arm64", {
      envOverride: "",
      resourcesPath: resourcesDir,
      cwd: tempRoot,
      requireResolve: () => {
        throw new Error("module resolution unavailable");
      },
    });
    assert.equal(resolvedFromResources, unpackedBin);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("AgentBrowserDaemon kills hung child process and cleans stale sidecars on startup timeout", async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "const-ab-timeout-"));
  try {
    const socketDir = path.join(tempRoot, "daemon");
    const profileDir = path.join(tempRoot, "profile");
    const downloadDir = path.join(tempRoot, "downloads");
    fs.mkdirSync(socketDir, { recursive: true });

    // Pre-create stale sidecars including .lock with a dead PID.
    const session = "timeout-test";
    for (const ext of ["pid", "port", "sock", "stream", "lock"]) {
      fs.writeFileSync(path.join(socketDir, `${session}.${ext}`), ext === "pid" ? "99999999" : "stale", "utf8");
    }

    let killedWith: string | number | undefined;
    const fakeSpawn = (() => {
      const child = new EventEmitter() as any;
      child.stderr = new EventEmitter();
      child.killed = false;
      child.kill = (sig?: string | number) => {
        killedWith = sig ?? "SIGTERM";
        child.killed = true;
        return true;
      };
      return child;
    }) as any;

    const daemon = new AgentBrowserDaemon({
      session,
      socketDir,
      profileDir,
      downloadDir,
      binaryPath: process.execPath,
      startupTimeoutMs: 120,
      spawnImpl: fakeSpawn,
    });

    await assert.rejects(() => daemon.ensureStarted(), /Timed out waiting for agent-browser daemon/);
    assert.equal(killedWith, "SIGKILL");
    for (const ext of ["pid", "port", "sock", "stream", "lock"]) {
      assert.equal(fs.existsSync(path.join(socketDir, `${session}.${ext}`)), false, `Expected .${ext} to be removed`);
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
