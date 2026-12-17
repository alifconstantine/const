import type { SkydiveConfig, SkydiveInputStep, SkydiveMode } from "./types";

export interface SafetyGateInput {
  mode: SkydiveMode;
  actionKind: "annotate" | "input_steps" | "uia_act" | "shell";
  steps?: SkydiveInputStep[];
  uiaAction?: string;
  targetName?: string;
  shellCommand?: string;
}

export interface SafetyDecision {
  decision: "allow" | "confirm" | "deny";
  reason: string;
  risk: "none" | "confirm" | "hard_deny";
}

const HARD_DENY_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  {
    pattern: /\brm\s+-[a-z]*[rf][a-z]*\s+(\/|\*|~|%|\$home|c:\\|d:\\)/i,
    reason: "Destructive recursive delete command blocked",
  },
  {
    pattern: /\b(del|erase)\b[^\n]*\/s\b[^\n]*\/q\b/i,
    reason: "Destructive silent recursive Windows del command blocked",
  },
  {
    pattern: /\b(rmdir|rd)\b[^\n]*\/s\b/i,
    reason: "Recursive Windows directory removal command blocked",
  },
  {
    pattern: /\b(format\s+[a-z]:|diskpart|vssadmin\s+delete\s+shadows|bcdedit\s+\/delete|cipher\s+\/w)/i,
    reason: "System disk or volume destruction command blocked",
  },
  {
    pattern: /\breg\s+delete\b/i,
    reason: "Windows Registry deletion command blocked",
  },
  {
    pattern: /\bpowershell(?:\.exe)?\b[^\n]*(?:-enc|-encodedcommand|invoke-expression|\biex\s*\()/i,
    reason: "Encoded or dynamic PowerShell execution blocked",
  },
  {
    pattern: /\bshutdown\s+\/[sr]\b|\btaskkill\s+\/f\s+\/im\s+(?:csrss|lsass|wininit|winlogon|smss)(?:\.exe)?\b/i,
    reason: "Critical OS shutdown or system process termination blocked",
  },
];

const ALWAYS_CONFIRM_HOTKEYS: readonly {
  modifiers: readonly string[];
  key: string;
  reason: string;
}[] = [
  { modifiers: ["alt"], key: "f4", reason: "Closing active window (Alt+F4)" },
  { modifiers: ["ctrl"], key: "w", reason: "Closing active tab or window (Ctrl+W)" },
  { modifiers: ["shift"], key: "delete", reason: "Permanent delete (Shift+Delete)" },
  { modifiers: ["ctrl", "shift"], key: "delete", reason: "Clear browsing data (Ctrl+Shift+Delete)" },
  { modifiers: ["ctrl"], key: "enter", reason: "Immediate submit/send shortcut (Ctrl+Enter)" },
  { modifiers: ["win"], key: "l", reason: "Lock Windows workstation (Win+L)" },
];

const RISKY_TARGET_REGEX =
  /\b(send|kirim|delete|hapus|remove|buang|pay|bayar|purchase|beli|checkout|transfer|submit|kirimkan|publish|publikasi|posting|confirm\s+order|uninstall|format|sign\s*out|logout)\b/i;

function normalizeTextForInspection(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/["'`^]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeMods(mods?: readonly string[]): string[] {
  return (mods || [])
    .map((m) => m.trim().toLowerCase())
    .map((m) => (m === "control" ? "ctrl" : m === "meta" || m === "super" ? "win" : m))
    .sort();
}

function matchesConfirmHotkey(key: string, modifiers?: readonly string[]): string | null {
  const normKey = key.trim().toLowerCase();
  const normMods = normalizeMods(modifiers);
  for (const combo of ALWAYS_CONFIRM_HOTKEYS) {
    const targetMods = [...combo.modifiers].sort();
    if (
      normKey === combo.key &&
      normMods.length === targetMods.length &&
      normMods.every((m, idx) => m === targetMods[idx])
    ) {
      return combo.reason;
    }
  }
  return null;
}

export function evaluateSafetyGate(
  input: SafetyGateInput,
  config: Pick<SkydiveConfig, "confirmationPolicy" | "requireConfirmRisky">,
): SafetyDecision {
  // Annotations & read-only operations are always allowed
  if (input.actionKind === "annotate") {
    return { decision: "allow", reason: "Annotation-only action", risk: "none" };
  }

  // Layer 1: Hard mode lock — Guide & Dry-run never emit OS input or UIA mutations
  if (input.mode === "guide" || input.mode === "dry_run") {
    return {
      decision: "deny",
      reason: "GUIDE_MODE_INPUT_BLOCKED",
      risk: "hard_deny",
    };
  }

  // Layer 2: Hard-deny destructive shell or typed commands (survives confirmation policy)
  const inspectStrings: string[] = [];
  if (input.shellCommand) inspectStrings.push(input.shellCommand);
  if (input.targetName) inspectStrings.push(input.targetName);
  for (const step of input.steps || []) {
    if (step.type === "type" && step.text) {
      inspectStrings.push(step.text);
    }
  }

  for (const candidate of inspectStrings) {
    const normalized = normalizeTextForInspection(candidate);
    for (const rule of HARD_DENY_PATTERNS) {
      if (rule.pattern.test(normalized)) {
        return {
          decision: "deny",
          reason: rule.reason,
          risk: "hard_deny",
        };
      }
    }
  }

  // Layer 3: Policy & risky target checks
  const policy = config.confirmationPolicy || "risky_only";

  for (const step of input.steps || []) {
    if (step.type === "key") {
      const hotkeyReason = matchesConfirmHotkey(step.key, step.modifiers);
      if (hotkeyReason && (config.requireConfirmRisky || policy !== "never")) {
        return {
          decision: "confirm",
          reason: hotkeyReason,
          risk: "confirm",
        };
      }
    }
    if (step.type === "type" && /\r|\n/.test(step.text)) {
      if (config.requireConfirmRisky || policy === "every_click") {
        return {
          decision: "confirm",
          reason: "Multiline text input may trigger submission",
          risk: "confirm",
        };
      }
    }
  }

  if (input.targetName) {
    const normalizedTarget = normalizeTextForInspection(input.targetName);
    if (RISKY_TARGET_REGEX.test(normalizedTarget)) {
      if (config.requireConfirmRisky || policy !== "never") {
        return {
          decision: "confirm",
          reason: `Risky target action: "${input.targetName.trim()}"`,
          risk: "confirm",
        };
      }
    }
  }

  if (policy === "every_click") {
    const hasInteractiveClick =
      input.actionKind === "uia_act" ||
      (input.steps || []).some(
        (s) => s.type === "click" || s.type === "drag" || s.type === "stroke",
      );
    if (hasInteractiveClick) {
      return {
        decision: "confirm",
        reason: "Confirmation required for every click/action",
        risk: "confirm",
      };
    }
  }

  return { decision: "allow", reason: "Safe action", risk: "none" };
}
