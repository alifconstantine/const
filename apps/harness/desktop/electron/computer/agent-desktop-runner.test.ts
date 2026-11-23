import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resolveAgentDesktopBinary } from "./agent-desktop-runner.js";

function touchFile(filePath: string): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "stub", "utf8");
  return filePath;
}

test("resolveAgentDesktopBinary resolves win32/arm64 native binary and falls back to x64 if omitted", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "const-ad-resolve-"));
  try {
    const manifest = touchFile(path.join(tempRoot, "node_modules", "agent-desktop", "package.json"));
    const binDir = path.join(path.dirname(manifest), "bin");
    const x64Bin = touchFile(path.join(binDir, "agent-desktop-win32-x64.exe"));

    const resolvePkg = (id: string) => {
      if (id === "agent-desktop/package.json") return manifest;
      throw new Error(`Not installed: ${id}`);
    };

    const fallbackResolved = resolveAgentDesktopBinary("win32", "arm64", {
      envOverride: "",
      resourcesPath: "",
      cwd: tempRoot,
      requireResolve: resolvePkg,
    });
    assert.equal(fallbackResolved?.binaryPath, x64Bin);

    const arm64Bin = touchFile(path.join(binDir, "agent-desktop-win32-arm64.exe"));
    const nativeResolved = resolveAgentDesktopBinary("win32", "arm64", {
      envOverride: "",
      resourcesPath: "",
      cwd: tempRoot,
      requireResolve: resolvePkg,
    });
    assert.equal(nativeResolved?.binaryPath, arm64Bin);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("resolveAgentDesktopBinary pairs platform helpers on darwin and linux", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "const-ad-helpers-"));
  try {
    const manifest = touchFile(path.join(tempRoot, "node_modules", "agent-desktop", "package.json"));
    const binDir = path.join(path.dirname(manifest), "bin");
    const macBin = touchFile(path.join(binDir, "agent-desktop-darwin-arm64"));
    const macHelper = touchFile(path.join(binDir, "agent-desktop-macos-helper"));
    const linuxBin = touchFile(path.join(binDir, "agent-desktop-linux-x64"));
    const linuxHelper = touchFile(path.join(binDir, "agent-desktop-linux-clipboard-owner"));

    const resolvePkg = (id: string) => {
      if (id === "agent-desktop/package.json") return manifest;
      throw new Error(`Not installed: ${id}`);
    };

    const macResolved = resolveAgentDesktopBinary("darwin", "arm64", {
      envOverride: "",
      resourcesPath: "",
      cwd: tempRoot,
      requireResolve: resolvePkg,
    });
    assert.deepEqual(macResolved, {
      binaryPath: macBin,
      helperPath: macHelper,
      helperEnvKey: "AGENT_DESKTOP_MACOS_HELPER_PATH",
    });

    const linuxResolved = resolveAgentDesktopBinary("linux", "x64", {
      envOverride: "",
      resourcesPath: "",
      cwd: tempRoot,
      requireResolve: resolvePkg,
    });
    assert.deepEqual(linuxResolved, {
      binaryPath: linuxBin,
      helperPath: linuxHelper,
      helperEnvKey: "AGENT_DESKTOP_LINUX_CLIPBOARD_HELPER_PATH",
    });
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
