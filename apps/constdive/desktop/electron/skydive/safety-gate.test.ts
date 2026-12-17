import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateSafetyGate } from "./safety-gate";

const DEFAULT_CFG = {
  confirmationPolicy: "risky_only" as const,
  requireConfirmRisky: true,
};

describe("evaluateSafetyGate", () => {
  it("hard-blocks all OS input actions in guide and dry_run modes", () => {
    const guideClick = evaluateSafetyGate(
      {
        mode: "guide",
        actionKind: "input_steps",
        steps: [{ type: "click", x: 100, y: 200 }],
      },
      DEFAULT_CFG,
    );
    assert.equal(guideClick.decision, "deny");
    assert.equal(guideClick.risk, "hard_deny");

    const dryUia = evaluateSafetyGate(
      {
        mode: "dry_run",
        actionKind: "uia_act",
        uiaAction: "invoke",
        targetName: "OK",
      },
      DEFAULT_CFG,
    );
    assert.equal(dryUia.decision, "deny");

    const annotate = evaluateSafetyGate(
      {
        mode: "guide",
        actionKind: "annotate",
      },
      DEFAULT_CFG,
    );
    assert.equal(annotate.decision, "allow");
  });

  it("hard-denies obfuscated destructive shell or typed commands even under never policy", () => {
    const neverCfg = { confirmationPolicy: "never" as const, requireConfirmRisky: false };
    const rmObf = evaluateSafetyGate(
      {
        mode: "drive",
        actionKind: "input_steps",
        steps: [{ type: "type", text: 'r""m   -rf   /' }],
      },
      neverCfg,
    );
    assert.equal(rmObf.decision, "deny");
    assert.equal(rmObf.risk, "hard_deny");

    const psEnc = evaluateSafetyGate(
      {
        mode: "background",
        actionKind: "shell",
        shellCommand: "powershell.exe -EncodedCommand SQBFAFgA",
      },
      neverCfg,
    );
    assert.equal(psEnc.decision, "deny");
    assert.equal(psEnc.risk, "hard_deny");
  });

  it("requires confirmation on risky combos and Indonesian/English risky buttons", () => {
    const altF4 = evaluateSafetyGate(
      {
        mode: "drive",
        actionKind: "input_steps",
        steps: [{ type: "key", key: "F4", modifiers: ["Alt"] }],
      },
      DEFAULT_CFG,
    );
    assert.equal(altF4.decision, "confirm");

    for (const label of ["Kirim Pesan", "Hapus File", "Pay Now", "Send Email"]) {
      const res = evaluateSafetyGate(
        {
          mode: "background",
          actionKind: "uia_act",
          uiaAction: "invoke",
          targetName: label,
        },
        DEFAULT_CFG,
      );
      assert.equal(res.decision, "confirm", `expected confirm for "${label}"`);
    }
  });

  it("allows benign UIA/click actions under risky_only and confirms under every_click", () => {
    const benign = evaluateSafetyGate(
      {
        mode: "background",
        actionKind: "uia_act",
        uiaAction: "invoke",
        targetName: "Next Page",
      },
      DEFAULT_CFG,
    );
    assert.equal(benign.decision, "allow");

    const strict = evaluateSafetyGate(
      {
        mode: "drive",
        actionKind: "input_steps",
        steps: [{ type: "click", x: 10, y: 10 }],
      },
      { confirmationPolicy: "every_click", requireConfirmRisky: true },
    );
    assert.equal(strict.decision, "confirm");

    const strokeGuide = evaluateSafetyGate(
      {
        mode: "guide",
        actionKind: "input_steps",
        steps: [{ type: "stroke", points: [[10, 10], [50, 50]] }],
      },
      DEFAULT_CFG,
    );
    assert.equal(strokeGuide.decision, "deny");

    const strokeStrict = evaluateSafetyGate(
      {
        mode: "drive",
        actionKind: "input_steps",
        steps: [{ type: "stroke", points: [[10, 10], [50, 50]] }],
      },
      { confirmationPolicy: "every_click", requireConfirmRisky: true },
    );
    assert.equal(strokeStrict.decision, "confirm");
  });
});
