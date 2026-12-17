import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { classifyOpenTarget, findStartMenuShortcut } from "./app-opener";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("app-opener safety & resolution", () => {
  it("accepts safe URLs and bare domains while rejecting dangerous schemes & shell injection", () => {
    assert.deepEqual(classifyOpenTarget("https://github.com/const"), {
      kind: "url",
      url: "https://github.com/const",
    });
    assert.deepEqual(classifyOpenTarget("openai.com"), {
      kind: "url",
      url: "https://openai.com/",
    });
    assert.equal(classifyOpenTarget("javascript:alert(1)").kind, "rejected");
    assert.equal(classifyOpenTarget("file:///C:/Windows/win.ini").kind, "rejected");
    assert.equal(classifyOpenTarget("notepad & calc").kind, "rejected");
    assert.equal(classifyOpenTarget("notepad; rm -rf /").kind, "rejected");
  });

  it("maps English and Indonesian app aliases cleanly", () => {
    const kalk = classifyOpenTarget("Kalkulator");
    assert.equal(kalk.kind, "known_app");
    if (kalk.kind === "known_app") {
      assert.equal(kalk.executable, "calc.exe");
    }
    const edge = classifyOpenTarget("Microsoft Edge");
    assert.equal(edge.kind, "known_app");
    if (edge.kind === "known_app") {
      assert.equal(edge.executable, "msedge.exe");
    }
    const vscode = classifyOpenTarget("vscode");
    assert.equal(vscode.kind, "known_app");
    if (vscode.kind === "known_app") {
      assert.equal(vscode.executable, "code.exe");
      assert.ok(vscode.startMenuNames?.includes("Visual Studio Code"));
    }
  });

  it("finds Start Menu .lnk shortcuts recursively", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "constdive-startmenu-"));
    tempDirs.push(root);
    const sub = path.join(root, "Utilities");
    fs.mkdirSync(sub, { recursive: true });
    const lnk = path.join(sub, "My Cool App.lnk");
    fs.writeFileSync(lnk, "", "utf8");

    assert.equal(findStartMenuShortcut("cool app", [root]), lnk);
    assert.equal(findStartMenuShortcut("nonexistent", [root]), null);
  });
});
