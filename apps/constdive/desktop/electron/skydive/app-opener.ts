import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface KnownWindowsAppEntry {
  executable: string;
  args?: string[];
  displayName: string;
  startMenuNames?: string[];
  knownPaths?: () => string[];
}

export type OpenTargetClassification =
  | { kind: "url"; url: string }
  | ({ kind: "known_app" } & KnownWindowsAppEntry)
  | { kind: "app_name"; query: string }
  | { kind: "rejected"; reason: string };

const SHELL_META_REGEX = /[;|&$`><]/;
const UNSAFE_SCHEME_REGEX = /^(javascript|data|vbscript|file|ms-msdt|search-ms|smb):/i;

function envDir(name: string, fallback: string): string {
  return process.env[name]?.trim() || fallback;
}

const KNOWN_WINDOWS_APPS: Record<string, KnownWindowsAppEntry> = {
  notepad: { executable: "notepad.exe", displayName: "Notepad" },
  catatan: { executable: "notepad.exe", displayName: "Notepad" },
  calc: { executable: "calc.exe", displayName: "Calculator" },
  calculator: { executable: "calc.exe", displayName: "Calculator" },
  kalkulator: { executable: "calc.exe", displayName: "Calculator" },
  explorer: { executable: "explorer.exe", displayName: "File Explorer" },
  "file explorer": { executable: "explorer.exe", displayName: "File Explorer" },
  files: { executable: "explorer.exe", displayName: "File Explorer" },
  chrome: {
    executable: "chrome.exe",
    displayName: "Google Chrome",
    startMenuNames: ["Google Chrome", "Chrome"],
    knownPaths: () => [
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "Google", "Chrome", "Application", "chrome.exe"),
      path.join(envDir("ProgramFiles(x86)", "C:\\Program Files (x86)"), "Google", "Chrome", "Application", "chrome.exe"),
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "Google", "Chrome", "Application", "chrome.exe"),
    ],
  },
  "google chrome": {
    executable: "chrome.exe",
    displayName: "Google Chrome",
    startMenuNames: ["Google Chrome", "Chrome"],
    knownPaths: () => [
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "Google", "Chrome", "Application", "chrome.exe"),
      path.join(envDir("ProgramFiles(x86)", "C:\\Program Files (x86)"), "Google", "Chrome", "Application", "chrome.exe"),
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "Google", "Chrome", "Application", "chrome.exe"),
    ],
  },
  edge: {
    executable: "msedge.exe",
    displayName: "Microsoft Edge",
    startMenuNames: ["Microsoft Edge", "Edge"],
    knownPaths: () => [
      path.join(envDir("ProgramFiles(x86)", "C:\\Program Files (x86)"), "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "Microsoft", "Edge", "Application", "msedge.exe"),
    ],
  },
  "microsoft edge": {
    executable: "msedge.exe",
    displayName: "Microsoft Edge",
    startMenuNames: ["Microsoft Edge", "Edge"],
    knownPaths: () => [
      path.join(envDir("ProgramFiles(x86)", "C:\\Program Files (x86)"), "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "Microsoft", "Edge", "Application", "msedge.exe"),
    ],
  },
  msedge: {
    executable: "msedge.exe",
    displayName: "Microsoft Edge",
    startMenuNames: ["Microsoft Edge", "Edge"],
    knownPaths: () => [
      path.join(envDir("ProgramFiles(x86)", "C:\\Program Files (x86)"), "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "Microsoft", "Edge", "Application", "msedge.exe"),
    ],
  },
  brave: {
    executable: "brave.exe",
    displayName: "Brave",
    startMenuNames: ["Brave"],
    knownPaths: () => [
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
    ],
  },
  firefox: {
    executable: "firefox.exe",
    displayName: "Firefox",
    startMenuNames: ["Firefox", "Mozilla Firefox"],
    knownPaths: () => [
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "Mozilla Firefox", "firefox.exe"),
      path.join(envDir("ProgramFiles(x86)", "C:\\Program Files (x86)"), "Mozilla Firefox", "firefox.exe"),
    ],
  },
  vscode: {
    executable: "code.exe",
    displayName: "Visual Studio Code",
    startMenuNames: ["Visual Studio Code", "VS Code"],
    knownPaths: () => [
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "Programs", "Microsoft VS Code", "Code.exe"),
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "Microsoft VS Code", "Code.exe"),
    ],
  },
  "vs code": {
    executable: "code.exe",
    displayName: "Visual Studio Code",
    startMenuNames: ["Visual Studio Code", "VS Code"],
    knownPaths: () => [
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "Programs", "Microsoft VS Code", "Code.exe"),
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "Microsoft VS Code", "Code.exe"),
    ],
  },
  "visual studio code": {
    executable: "code.exe",
    displayName: "Visual Studio Code",
    startMenuNames: ["Visual Studio Code", "VS Code"],
    knownPaths: () => [
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "Programs", "Microsoft VS Code", "Code.exe"),
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "Microsoft VS Code", "Code.exe"),
    ],
  },
  code: {
    executable: "code.exe",
    displayName: "Visual Studio Code",
    startMenuNames: ["Visual Studio Code", "VS Code"],
    knownPaths: () => [
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "Programs", "Microsoft VS Code", "Code.exe"),
      path.join(envDir("ProgramFiles", "C:\\Program Files"), "Microsoft VS Code", "Code.exe"),
    ],
  },
  terminal: { executable: "wt.exe", displayName: "Windows Terminal", startMenuNames: ["Terminal", "Windows Terminal"] },
  "windows terminal": { executable: "wt.exe", displayName: "Windows Terminal", startMenuNames: ["Terminal", "Windows Terminal"] },
  cmd: { executable: "cmd.exe", displayName: "Command Prompt" },
  paint: { executable: "mspaint.exe", displayName: "Paint" },
  mspaint: { executable: "mspaint.exe", displayName: "Paint" },
  "snipping tool": { executable: "SnippingTool.exe", displayName: "Snipping Tool" },
  screenshot: { executable: "SnippingTool.exe", displayName: "Snipping Tool" },
  settings: { executable: "ms-settings:", displayName: "Windows Settings" },
  pengaturan: { executable: "ms-settings:", displayName: "Windows Settings" },
  "task manager": { executable: "taskmgr.exe", displayName: "Task Manager" },
  spotify: {
    executable: "Spotify.exe",
    displayName: "Spotify",
    startMenuNames: ["Spotify"],
    knownPaths: () => [
      path.join(envDir("APPDATA", path.join(os.homedir(), "AppData", "Roaming")), "Spotify", "Spotify.exe"),
    ],
  },
  discord: {
    executable: "Discord.exe",
    args: ["--processStart", "Discord.exe"],
    displayName: "Discord",
    startMenuNames: ["Discord"],
    knownPaths: () => [
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "Discord", "Update.exe"),
    ],
  },
  whatsapp: { executable: "WhatsApp:", displayName: "WhatsApp", startMenuNames: ["WhatsApp"] },
  slack: { executable: "slack.exe", displayName: "Slack", startMenuNames: ["Slack"] },
  word: { executable: "winword.exe", displayName: "Word", startMenuNames: ["Word", "Microsoft Word"] },
  excel: { executable: "excel.exe", displayName: "Excel", startMenuNames: ["Excel", "Microsoft Excel"] },
  powerpoint: { executable: "powerpnt.exe", displayName: "PowerPoint", startMenuNames: ["PowerPoint", "Microsoft PowerPoint"] },
  outlook: { executable: "olk.exe", displayName: "Outlook", startMenuNames: ["Outlook", "Microsoft Outlook"] },
  teams: { executable: "ms-teams.exe", displayName: "Microsoft Teams", startMenuNames: ["Microsoft Teams", "Teams"] },
  obsidian: {
    executable: "Obsidian.exe",
    displayName: "Obsidian",
    startMenuNames: ["Obsidian"],
    knownPaths: () => [
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "Programs", "Obsidian", "Obsidian.exe"),
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "Obsidian", "Obsidian.exe"),
    ],
  },
  notion: {
    executable: "Notion.exe",
    displayName: "Notion",
    startMenuNames: ["Notion"],
    knownPaths: () => [
      path.join(envDir("LOCALAPPDATA", path.join(os.homedir(), "AppData", "Local")), "Programs", "Notion", "Notion.exe"),
    ],
  },
};

export function classifyOpenTarget(rawTarget: string): OpenTargetClassification {
  const trimmed = rawTarget.trim().replace(/^["']|["']$/g, "").trim();
  if (!trimmed) {
    return { kind: "rejected", reason: "Empty open target" };
  }
  if (UNSAFE_SCHEME_REGEX.test(trimmed)) {
    return { kind: "rejected", reason: `Unsafe URI scheme rejected: ${trimmed}` };
  }
  if (SHELL_META_REGEX.test(trimmed)) {
    return { kind: "rejected", reason: `Unsafe characters in target: ${trimmed}` };
  }

  // Direct http/https URL
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return { kind: "url", url: parsed.toString() };
      }
      return { kind: "rejected", reason: `Unsupported protocol: ${parsed.protocol}` };
    } catch {
      return { kind: "rejected", reason: `Invalid URL: ${trimmed}` };
    }
  }

  // Bare domain like google.com or github.com/const
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s]*)?$/i.test(trimmed) && !/\.exe$/i.test(trimmed)) {
    try {
      const parsed = new URL(`https://${trimmed}`);
      return { kind: "url", url: parsed.toString() };
    } catch {
      // Fall through to app lookup
    }
  }

  const lower = trimmed.toLowerCase().replace(/\s+/g, " ");
  const known = KNOWN_WINDOWS_APPS[lower];
  if (known) {
    return { kind: "known_app", ...known };
  }

  if (!/^[a-zA-Z0-9 ._\-+()]+$/.test(trimmed)) {
    return { kind: "rejected", reason: `Invalid application name: ${trimmed}` };
  }

  return { kind: "app_name", query: trimmed };
}

export function findStartMenuShortcut(
  query: string,
  roots?: readonly string[],
): string | null {
  const clean = query.trim().toLowerCase();
  if (!clean) return null;

  const dirs = roots
    ? [...roots]
    : [
        path.join(envDir("APPDATA", path.join(os.homedir(), "AppData", "Roaming")), "Microsoft", "Windows", "Start Menu", "Programs"),
        path.join(envDir("ProgramData", "C:\\ProgramData"), "Microsoft", "Windows", "Start Menu", "Programs"),
      ];

  let fuzzyMatch: string | null = null;
  const walk = (dir: string, depth: number) => {
    if (depth > 4 || !fs.existsSync(dir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".lnk")) {
        const base = entry.name.slice(0, -4).toLowerCase();
        if (base === clean) {
          fuzzyMatch = full;
          return;
        }
        if (!fuzzyMatch && (base.includes(clean) || clean.includes(base))) {
          fuzzyMatch = full;
        }
      }
    }
  };

  for (const r of dirs) {
    walk(r, 0);
  }
  return fuzzyMatch;
}

export interface OpenTargetResult {
  ok: boolean;
  detail: string;
}

function getElectronShell(): typeof import("electron").shell | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require("electron") as typeof import("electron");
    return electron?.shell || null;
  } catch {
    return null;
  }
}

export async function openDesktopTarget(rawTarget: string): Promise<OpenTargetResult> {
  const classified = classifyOpenTarget(rawTarget);
  if (classified.kind === "rejected") {
    return { ok: false, detail: classified.reason };
  }

  const shell = getElectronShell();

  if (classified.kind === "url") {
    if (!shell) return { ok: false, detail: "Electron shell unavailable" };
    await shell.openExternal(classified.url);
    return { ok: true, detail: `Opened ${classified.url}` };
  }

  if (classified.kind === "known_app") {
    if (classified.executable.endsWith(":")) {
      if (!shell) return { ok: false, detail: "Electron shell unavailable" };
      await shell.openExternal(classified.executable);
      return { ok: true, detail: `Opened ${classified.displayName}` };
    }

    // 1. Check standard Windows installation directories directly
    if (classified.knownPaths) {
      for (const candidate of classified.knownPaths()) {
        if (candidate && fs.existsSync(candidate)) {
          const ok = await trySpawnDetached(candidate, classified.args || []);
          if (ok) return { ok: true, detail: `Opened ${classified.displayName}` };
        }
      }
    }

    // 2. Try spawning directly via PATH (works for notepad.exe, calc.exe, explorer.exe, wt.exe, etc.)
    if (await trySpawnDetached(classified.executable, [])) {
      return { ok: true, detail: `Opened ${classified.displayName}` };
    }

    // 3. Fallback to Start Menu .lnk shortcuts across aliases
    const queries = [...(classified.startMenuNames || []), classified.displayName, rawTarget];
    for (const q of queries) {
      const lnk = findStartMenuShortcut(q);
      if (lnk && shell) {
        const err = await shell.openPath(lnk);
        if (!err) return { ok: true, detail: `Opened ${classified.displayName}` };
      }
    }

    // 4. Safe Windows App Paths fallback via env var (zero string interpolation)
    if (process.platform === "win32" && (await tryWindowsStartProcess(classified.executable))) {
      return { ok: true, detail: `Opened ${classified.displayName}` };
    }

    return { ok: false, detail: `Could not launch ${classified.displayName}` };
  }

  // Generic safe app name lookup via Start Menu .lnk first, then detached spawn
  const lnk = findStartMenuShortcut(classified.query);
  if (lnk && shell) {
    const err = await shell.openPath(lnk);
    if (!err) return { ok: true, detail: `Opened ${path.basename(lnk, ".lnk")}` };
  }

  const exeName = classified.query.toLowerCase().endsWith(".exe")
    ? classified.query
    : `${classified.query}.exe`;
  if (await trySpawnDetached(exeName, [])) {
    return { ok: true, detail: `Opened ${classified.query}` };
  }
  if (process.platform === "win32" && (await tryWindowsStartProcess(exeName))) {
    return { ok: true, detail: `Opened ${classified.query}` };
  }

  return { ok: false, detail: `Application "${classified.query}" not found` };
}

async function tryWindowsStartProcess(target: string): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    try {
      const proc = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Start-Process -FilePath $env:CONST_OPEN_TARGET",
        ],
        {
          windowsHide: true,
          shell: false,
          env: { ...process.env, CONST_OPEN_TARGET: target },
          stdio: "ignore",
        },
      );
      let settled = false;
      proc.once("error", () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      });
      proc.once("close", (code) => {
        if (!settled) {
          settled = true;
          resolve(code === 0);
        }
      });
    } catch {
      resolve(false);
    }
  });
}

async function trySpawnDetached(executable: string, args: string[]): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    try {
      const child = spawn(executable, args, {
        detached: true,
        stdio: "ignore",
        shell: false,
        windowsHide: false,
      });
      let settled = false;
      child.once("error", () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      });
      child.once("spawn", () => {
        child.unref();
        if (!settled) {
          settled = true;
          resolve(true);
        }
      });
    } catch {
      resolve(false);
    }
  });
}
