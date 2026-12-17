import { useCallback, useEffect, useState } from "react";
import { ScrollArea, Switch } from "@const/ui";
import {
  Activity,
  Camera,
  CheckCircle2,
  EyeOff,
  FileText,
  FolderOpen,
  Hash,
  KeyRound,
  Play,
  RefreshCw,
  Shield,
  Square,
  Trash2,
} from "lucide-react";
import {
  createDefaultSkydiveConfig,
  type SkydiveActionLogEntry,
  type SkydiveAiPath,
  type SkydiveConfig,
  type SkydiveConfirmationPolicy,
  type SkydiveMode,
  type SkydiveSecretSlot,
  type SkydiveSecretsStatus,
  type SkydiveSessionState,
  type SkydiveVoiceActivation,
  type SkydiveWindowEntry,
} from "../../../../electron/skydive/types";
import { useTranslation } from "../../../lib/i18n";
import {
  SettingsChoice,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  settingsButton,
  settingsInput,
  settingsPrimaryButton,
} from "../settings-controls";

function SecretKeyRow({
  label,
  configured,
  draft,
  onDraftChange,
  onSave,
  onClear,
  configuredText,
  notConfiguredText,
  saveLabel,
  clearLabel,
}: {
  label: string;
  configured: boolean;
  draft: string;
  onDraftChange: (v: string) => void;
  onSave: () => void;
  onClear: () => void;
  configuredText: string;
  notConfiguredText: string;
  saveLabel: string;
  clearLabel: string;
}) {
  return (
    <SettingsRow
      label={label}
      hint={configured ? configuredText : notConfiguredText}
    >
      <div className="flex items-center gap-1.5 w-72 max-w-full">
        <div className="relative flex-1 min-w-0">
          <input
            type="password"
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            placeholder={configured ? "••••••••••••" : "sk-... / AIza..."}
            autoComplete="off"
            className={`${settingsInput} pr-7`}
          />
          <KeyRound className="size-3.5 text-neutral-400 dark:text-[#969696] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
        <button
          type="button"
          onClick={onSave}
          disabled={!draft.trim()}
          className={settingsButton}
        >
          {saveLabel}
        </button>
        {configured && (
          <button
            type="button"
            onClick={onClear}
            title={clearLabel}
            aria-label={clearLabel}
            className={settingsButton}
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>
    </SettingsRow>
  );
}

export function ConstDiveSkydiveSettings() {
  const { t } = useTranslation();
  const [config, setConfig] = useState<SkydiveConfig>(() => createDefaultSkydiveConfig());
  const [secrets, setSecrets] = useState<SkydiveSecretsStatus>({
    liveApiKey: false,
    plannerApiKey: false,
    decisionApiKey: false,
    sttApiKey: false,
    ttsApiKey: false,
  });
  const [secretDrafts, setSecretDrafts] = useState<Record<SkydiveSecretSlot, string>>({
    liveApiKey: "",
    plannerApiKey: "",
    decisionApiKey: "",
    sttApiKey: "",
    ttsApiKey: "",
  });
  const [session, setSession] = useState<SkydiveSessionState | null>(null);
  const [windows, setWindows] = useState<SkydiveWindowEntry[]>([]);
  const [diagStatus, setDiagStatus] = useState<string>("");
  const [busyDiag, setBusyDiag] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [recentLogs, setRecentLogs] = useState<SkydiveActionLogEntry[]>([]);
  const [turnsDraft, setTurnsDraft] = useState(() =>
    String(createDefaultSkydiveConfig().maxBrainTurns),
  );

  const loadAll = useCallback(async () => {
    const api = window.electron?.skydive;
    if (!api) return;
    const [cfg, sec, st] = await Promise.all([
      api.getConfig(),
      api.getSecretsStatus(),
      api.getState(),
    ]);
    if (cfg) {
      setConfig(cfg);
      setTurnsDraft(String(cfg.maxBrainTurns || 15));
    }
    if (sec) setSecrets(sec);
    if (st) setSession(st);
  }, []);

  useEffect(() => {
    void loadAll();
    const api = window.electron?.skydive;
    if (!api) return;
    const offCfg = api.onConfigUpdated((cfg) => {
      if (cfg) {
        setConfig(cfg);
        setTurnsDraft(String(cfg.maxBrainTurns || 15));
      }
    });
    const offState = api.onStateUpdated((st) => {
      if (st) setSession(st);
    });
    return () => {
      offCfg?.();
      offState?.();
    };
  }, [loadAll]);

  const updatePatch = useCallback(async (patch: Partial<SkydiveConfig>) => {
    const api = window.electron?.skydive;
    if (!api) return;
    const next = await api.updateConfig(patch);
    if (next) {
      setConfig(next);
      setTurnsDraft(String(next.maxBrainTurns || 15));
    }
  }, []);

  const commitMaxTurns = useCallback(
    (rawValue: string) => {
      const parsed = Number.parseInt(rawValue, 10);
      if (!Number.isFinite(parsed)) {
        setTurnsDraft(String(config.maxBrainTurns || 15));
        return;
      }
      const clamped = Math.max(4, Math.min(40, Math.round(parsed)));
      setTurnsDraft(String(clamped));
      if (clamped !== config.maxBrainTurns) {
        void updatePatch({ maxBrainTurns: clamped });
      }
    },
    [config.maxBrainTurns, updatePatch],
  );

  const saveSecret = useCallback(
    async (slot: SkydiveSecretSlot, clear = false) => {
      const api = window.electron?.skydive;
      if (!api) return;
      const val = clear ? "" : secretDrafts[slot];
      const next = await api.setSecret(slot, val);
      setSecrets(next);
      setSecretDrafts((prev) => ({ ...prev, [slot]: "" }));
    },
    [secretDrafts],
  );

  const refreshWindows = useCallback(async () => {
    const api = window.electron?.skydive;
    if (!api) return;
    try {
      const list = await api.listWindows();
      setWindows(list || []);
    } catch (err) {
      setDiagStatus(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const runDiag = useCallback(async (fn: () => Promise<string>) => {
    setBusyDiag(true);
    try {
      setDiagStatus(await fn());
    } catch (err) {
      setDiagStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyDiag(false);
    }
  }, []);

  const activeMode = config.defaultMode === "dry_run" ? "guide" : config.defaultMode;
  const isSessionActive = Boolean(session?.active);

  return (
    <div className="w-full min-w-0 space-y-6 pb-6">
      <SettingsSection title={t("constDive.skydiveCoreSection")}>
        <SettingsRow
          label={t("constDive.skydiveMasterLabel")}
          htmlFor="skydive-master-toggle"
          hint={t("constDive.skydiveMasterHint")}
        >
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs text-neutral-500 dark:text-[#969696]">
              <span
                className={`size-2 rounded-full ${
                  config.enabled ? "bg-emerald-500" : "bg-neutral-400 dark:bg-[#5d5d5d]"
                }`}
              />
              <span>
                {config.enabled ? t("constDive.statusActive") : t("constDive.statusInactive")}
              </span>
            </span>
            <Switch
              id="skydive-master-toggle"
              checked={config.enabled}
              onCheckedChange={(enabled) => void updatePatch({ enabled })}
            />
          </div>
        </SettingsRow>

        <SettingsRow label={t("constDive.skydiveOverlayTitle")}>
          <button
            type="button"
            onClick={() => void window.electron?.skydive?.toggleSession()}
            className={isSessionActive ? settingsButton : settingsPrimaryButton}
          >
            {isSessionActive ? (
              <>
                <Square className="size-3.5" />
                <span>{t("constDive.skydiveStopOverlay")}</span>
              </>
            ) : (
              <>
                <Play className="size-3.5" />
                <span>{t("constDive.skydiveLaunchOverlay")}</span>
              </>
            )}
          </button>
        </SettingsRow>

        <SettingsRow
          label={t("constDive.skydiveDefaultModeLabel")}
          hint={t("constDive.skydiveDefaultModeHint")}
        >
          <SettingsChoice<SkydiveMode>
            label={t("constDive.skydiveDefaultModeLabel")}
            value={activeMode}
            onChange={(defaultMode) => void updatePatch({ defaultMode })}
            options={[
              { value: "guide", label: t("constDive.skydiveModeGuide") },
              { value: "background", label: t("constDive.skydiveModeBackground") },
              { value: "drive", label: t("constDive.skydiveModeDrive") },
            ]}
          />
        </SettingsRow>

        <SettingsRow label={t("constDive.skydiveHotkeyLabel")}>
          <input
            type="text"
            value={config.hotkey}
            onChange={(e) => void updatePatch({ hotkey: e.target.value })}
            placeholder={t("constDive.skydiveHotkeyPlaceholder")}
            className={`${settingsInput} w-64`}
          />
        </SettingsRow>

        <SettingsRow label={t("constDive.skydiveVoiceActivationLabel")}>
          <SettingsChoice<SkydiveVoiceActivation>
            label={t("constDive.skydiveVoiceActivationLabel")}
            value={config.voiceActivation}
            onChange={(voiceActivation) => void updatePatch({ voiceActivation })}
            options={[
              { value: "toggle", label: t("constDive.skydiveActivationToggle") },
              { value: "push_to_talk", label: t("constDive.skydiveActivationPush") },
            ]}
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.skydiveMaxTurnsLabel")}
          hint={t("constDive.skydiveMaxTurnsHint")}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {[8, 15, 25].map((preset) => {
              const isAct = config.maxBrainTurns === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => void updatePatch({ maxBrainTurns: preset })}
                  className={isAct ? settingsPrimaryButton : settingsButton}
                >
                  <span className="tabular-nums">{preset}</span>
                </button>
              );
            })}
            <input
              type="number"
              min={4}
              max={40}
              step={1}
              value={turnsDraft}
              onChange={(e) => {
                setTurnsDraft(e.target.value);
                const n = Number.parseInt(e.target.value, 10);
                if (Number.isFinite(n) && n >= 4 && n <= 40) {
                  void updatePatch({ maxBrainTurns: Math.round(n) });
                }
              }}
              onBlur={(e) => commitMaxTurns(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  commitMaxTurns(turnsDraft);
                  (e.target as HTMLInputElement).blur();
                }
              }}
              className={`${settingsInput} w-16 text-right tabular-nums`}
            />
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title={t("constDive.skydiveAiSection")}>
        <SettingsRow label={t("constDive.skydiveAiPathLabel")}>
          <SettingsChoice<SkydiveAiPath>
            label={t("constDive.skydiveAiPathLabel")}
            value={config.aiPath}
            onChange={(aiPath) => void updatePatch({ aiPath })}
            options={[
              { value: "modular", label: t("constDive.skydivePathModular") },
              { value: "live", label: t("constDive.skydivePathLive") },
            ]}
          />
        </SettingsRow>

        {config.aiPath === "live" ? (
          <>
            <SettingsRow label={t("constDive.skydiveProviderLabel")}>
              <SettingsSelect
                label={t("constDive.skydiveProviderLabel")}
                value={config.liveProvider}
                onChange={(liveProvider) => void updatePatch({ liveProvider })}
                options={[
                  { value: "gemini-live", label: "Gemini Live" },
                  { value: "openai-realtime", label: "OpenAI Realtime" },
                  { value: "custom", label: "Custom WebSocket" },
                ]}
              />
            </SettingsRow>
            <SettingsRow label={t("constDive.skydiveModelNameLabel")}>
              <input
                type="text"
                value={config.liveModel}
                onChange={(e) => void updatePatch({ liveModel: e.target.value })}
                placeholder="gemini-live-duplex-1 / gpt-realtime-2.1"
                className={`${settingsInput} w-72`}
              />
            </SettingsRow>
            <SettingsRow label={t("constDive.skydiveEndpointLabel")}>
              <input
                type="text"
                value={config.liveEndpoint}
                onChange={(e) => void updatePatch({ liveEndpoint: e.target.value })}
                placeholder="wss://..."
                className={`${settingsInput} w-72`}
              />
            </SettingsRow>
            <SecretKeyRow
              label={t("constDive.skydiveApiKeyLabel")}
              configured={secrets.liveApiKey}
              draft={secretDrafts.liveApiKey}
              onDraftChange={(v) => setSecretDrafts((p) => ({ ...p, liveApiKey: v }))}
              onSave={() => void saveSecret("liveApiKey", false)}
              onClear={() => void saveSecret("liveApiKey", true)}
              configuredText={t("constDive.skydiveKeyConfigured")}
              notConfiguredText={t("constDive.skydiveKeyNotConfigured")}
              saveLabel={t("constDive.skydiveSaveKey")}
              clearLabel={t("constDive.skydiveClearKey")}
            />
          </>
        ) : (
          <>
            <SettingsRow label={t("constDive.skydiveProviderLabel")}>
              <SettingsSelect
                label={t("constDive.skydiveProviderLabel")}
                value={config.plannerProvider}
                onChange={(plannerProvider) => void updatePatch({ plannerProvider })}
                options={[
                  { value: "openrouter", label: "OpenRouter" },
                  { value: "openai", label: "OpenAI" },
                  { value: "gemini", label: "Google Gemini" },
                  { value: "anthropic", label: "Anthropic Claude" },
                  { value: "const-router", label: "Const Router" },
                  { value: "custom", label: "Custom OpenAI-Compatible" },
                ]}
              />
            </SettingsRow>
            <SettingsRow label={t("constDive.skydiveModelNameLabel")}>
              <input
                type="text"
                value={config.plannerModel}
                onChange={(e) => void updatePatch({ plannerModel: e.target.value })}
                placeholder="gpt-6.1-terra / claude-fable-5.2 / gemini-3.8-flash"
                className={`${settingsInput} w-72`}
              />
            </SettingsRow>
            <SettingsRow label={t("constDive.skydiveGrounderModelLabel")}>
              <input
                type="text"
                value={config.grounderModel}
                onChange={(e) => void updatePatch({ grounderModel: e.target.value })}
                placeholder="ui-tars-2 / qwen-vl / ..."
                className={`${settingsInput} w-72`}
              />
            </SettingsRow>
            <SettingsRow label={t("constDive.skydiveEndpointLabel")}>
              <input
                type="text"
                value={config.plannerEndpoint}
                onChange={(e) => void updatePatch({ plannerEndpoint: e.target.value })}
                placeholder="https://..."
                className={`${settingsInput} w-72`}
              />
            </SettingsRow>
            <SecretKeyRow
              label={t("constDive.skydiveApiKeyLabel")}
              configured={secrets.plannerApiKey}
              draft={secretDrafts.plannerApiKey}
              onDraftChange={(v) => setSecretDrafts((p) => ({ ...p, plannerApiKey: v }))}
              onSave={() => void saveSecret("plannerApiKey", false)}
              onClear={() => void saveSecret("plannerApiKey", true)}
              configuredText={t("constDive.skydiveKeyConfigured")}
              notConfiguredText={t("constDive.skydiveKeyNotConfigured")}
              saveLabel={t("constDive.skydiveSaveKey")}
              clearLabel={t("constDive.skydiveClearKey")}
            />

            <SettingsRow
              label={t("constDive.skydiveDecisionAiLabel")}
              htmlFor="skydive-decision-toggle"
              hint={t("constDive.skydiveDecisionAiHint")}
            >
              <Switch
                id="skydive-decision-toggle"
                checked={config.decisionAiEnabled}
                onCheckedChange={(decisionAiEnabled) => void updatePatch({ decisionAiEnabled })}
              />
            </SettingsRow>

            {config.decisionAiEnabled && (
              <>
                <SettingsRow label={t("constDive.skydiveProviderLabel")}>
                  <SettingsSelect
                    label={t("constDive.skydiveProviderLabel")}
                    value={config.decisionProvider}
                    onChange={(decisionProvider) => void updatePatch({ decisionProvider })}
                    options={[
                      { value: "openai", label: "OpenAI" },
                      { value: "gemini", label: "Google Gemini" },
                      { value: "openrouter", label: "OpenRouter" },
                      { value: "custom", label: "Custom" },
                    ]}
                  />
                </SettingsRow>
                <SettingsRow label={t("constDive.skydiveModelNameLabel")}>
                  <input
                    type="text"
                    value={config.decisionModel}
                    onChange={(e) => void updatePatch({ decisionModel: e.target.value })}
                    placeholder="gpt-6-luna / gemini-3.5-flash-lite"
                    className={`${settingsInput} w-72`}
                  />
                </SettingsRow>
                <SettingsRow label={t("constDive.skydiveEndpointLabel")}>
                  <input
                    type="text"
                    value={config.decisionEndpoint}
                    onChange={(e) => void updatePatch({ decisionEndpoint: e.target.value })}
                    placeholder="https://..."
                    className={`${settingsInput} w-72`}
                  />
                </SettingsRow>
                <SecretKeyRow
                  label={t("constDive.skydiveApiKeyLabel")}
                  configured={secrets.decisionApiKey}
                  draft={secretDrafts.decisionApiKey}
                  onDraftChange={(v) => setSecretDrafts((p) => ({ ...p, decisionApiKey: v }))}
                  onSave={() => void saveSecret("decisionApiKey", false)}
                  onClear={() => void saveSecret("decisionApiKey", true)}
                  configuredText={t("constDive.skydiveKeyConfigured")}
                  notConfiguredText={t("constDive.skydiveKeyNotConfigured")}
                  saveLabel={t("constDive.skydiveSaveKey")}
                  clearLabel={t("constDive.skydiveClearKey")}
                />
              </>
            )}
          </>
        )}
      </SettingsSection>

      <SettingsSection title={t("constDive.skydiveSafetySection")}>
        <SettingsRow label={t("constDive.skydiveConfirmPolicyLabel")}>
          <SettingsChoice<SkydiveConfirmationPolicy>
            label={t("constDive.skydiveConfirmPolicyLabel")}
            value={config.confirmationPolicy}
            onChange={(confirmationPolicy) =>
              void updatePatch({
                confirmationPolicy,
                requireConfirmRisky: confirmationPolicy !== "never",
              })
            }
            options={[
              { value: "risky_only", label: t("constDive.skydiveConfirmRiskyOnly") },
              { value: "every_click", label: t("constDive.skydiveConfirmEveryClick") },
              { value: "never", label: t("constDive.skydiveConfirmNever") },
            ]}
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.skydiveTakeoverLabel")}
          htmlFor="skydive-takeover-toggle"
          hint={t("constDive.skydiveTakeoverHint")}
        >
          <Switch
            id="skydive-takeover-toggle"
            checked={config.takeoverOnMouseMove}
            onCheckedChange={(takeoverOnMouseMove) => void updatePatch({ takeoverOnMouseMove })}
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.skydiveEscKillLabel")}
          htmlFor="skydive-esckill-toggle"
        >
          <Switch
            id="skydive-esckill-toggle"
            checked={config.escTwiceKill}
            onCheckedChange={(escTwiceKill) => void updatePatch({ escTwiceKill })}
          />
        </SettingsRow>

        <SettingsRow label={t("constDive.skydivePrivateAppLabel")}>
          <div className="flex items-center gap-2">
            <SettingsSelect
              label={t("constDive.skydivePrivateAppLabel")}
              value={config.privateAppPid ? String(config.privateAppPid) : "none"}
              onChange={(val) =>
                void updatePatch({
                  privateAppPid: val === "none" ? null : Number.parseInt(val, 10) || null,
                })
              }
              options={[
                { value: "none", label: t("constDive.skydivePrivateAppNone") },
                ...windows.map((w) => ({
                  value: String(w.pid),
                  label: `${w.process_name} (PID ${w.pid})`,
                  hint: w.title,
                })),
              ]}
            />
            <button
              type="button"
              onClick={() => void refreshWindows()}
              title={t("constDive.skydiveRefreshWindows")}
              className={settingsButton}
            >
              <EyeOff className="size-3.5" />
              <RefreshCw className="size-3" />
            </button>
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title={t("constDive.skydiveDiagnosticsSection")}>
        <div className="py-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyDiag}
              onClick={() =>
                void runDiag(async () => {
                  const res = await window.electron!.skydive.pingEngine();
                  return `OK (${res.mode})`;
                })
              }
              className={settingsButton}
            >
              <Activity className="size-3.5" />
              <span>{t("constDive.skydivePingEngine")}</span>
            </button>

            <button
              type="button"
              disabled={busyDiag}
              onClick={() =>
                void runDiag(async () => {
                  const res = await window.electron!.skydive.testCapture();
                  return `${res.width}×${res.height} · ${res.capture_ms}ms · MAD ${res.mad.toFixed(2)}`;
                })
              }
              className={settingsButton}
            >
              <Camera className="size-3.5" />
              <span>{t("constDive.skydiveTestCapture")}</span>
            </button>

            <button
              type="button"
              disabled={busyDiag}
              onClick={() =>
                void runDiag(async () => {
                  const els = await window.electron!.skydive.testUia();
                  const sample = els
                    .slice(0, 3)
                    .map((e) => e.name || e.role)
                    .filter(Boolean)
                    .join(", ");
                  return `${els.length} UIA nodes${sample ? ` (${sample})` : ""}`;
                })
              }
              className={settingsButton}
            >
              <Shield className="size-3.5" />
              <span>{t("constDive.skydiveTestUia")}</span>
            </button>

            <button
              type="button"
              disabled={busyDiag}
              onClick={() =>
                void runDiag(async () => {
                  const st = await window.electron!.skydive.showNumbers(true);
                  return `#${st.uiaElements.length}`;
                })
              }
              className={settingsButton}
            >
              <Hash className="size-3.5" />
              <span>{t("constDive.skydiveShowNumbersBtn")}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (showLogs) {
                  setShowLogs(false);
                } else {
                  setShowLogs(true);
                  void window.electron?.skydive?.getRecentLogs?.(20).then((rows) => {
                    setRecentLogs(rows || []);
                  });
                }
              }}
              className={showLogs ? settingsPrimaryButton : settingsButton}
            >
              <FileText className="size-3.5" />
              <span>{t("constDive.skydiveViewLogs")}</span>
            </button>

            <button
              type="button"
              onClick={() => void window.electron?.skydive?.openLogFile?.()}
              className={settingsButton}
            >
              <FolderOpen className="size-3.5" />
              <span>{t("constDive.skydiveOpenLogFile")}</span>
            </button>
          </div>

          {diagStatus && (
            <div className="inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-[#d4d4d4]">
              <CheckCircle2 className="size-3.5 text-emerald-500 shrink-0" />
              <span className="truncate">{diagStatus}</span>
            </div>
          )}

          {showLogs && (
            <div className="rounded-xl bg-white dark:bg-[#1b1b1b] p-3">
              {recentLogs.length === 0 ? (
                <p className="text-xs text-neutral-500 dark:text-[#969696]">
                  {t("constDive.skydiveNoLogs")}
                </p>
              ) : (
                <ScrollArea className="max-h-56" scrollBarClassName="w-1.5">
                  <div className="space-y-1.5 pr-2 font-mono text-[11px]">
                    {recentLogs.map((entry, idx) => (
                      <div
                        key={`${entry.ts}-${idx}`}
                        className="flex items-start justify-between gap-2 text-neutral-700 dark:text-[#d4d4d4]"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold">{entry.event}</span>
                          {entry.mode && (
                            <span className="ml-1.5 text-[10px] opacity-65">[{entry.mode}]</span>
                          )}
                          {entry.detail && (
                            <span className="ml-1.5 break-all opacity-80">{entry.detail}</span>
                          )}
                        </div>
                        <span className="text-[10px] opacity-55 shrink-0 tabular-nums">
                          {entry.ts.slice(11, 19)}
                        </span>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </div>
          )}
        </div>
      </SettingsSection>
    </div>
  );
}
