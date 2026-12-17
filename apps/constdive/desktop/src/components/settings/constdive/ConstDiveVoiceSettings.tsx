import { useCallback, useEffect, useRef, useState } from "react";
import { Switch } from "@const/ui";
import {
  Check,
  Download,
  KeyRound,
  Mic,
  RefreshCw,
  Square,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import {
  createDefaultSkydiveConfig,
  SUPERTONIC_TTS_LANGUAGES,
  type SkydiveConfig,
  type SkydiveModelInstallState,
  type SkydiveSecretSlot,
  type SkydiveSecretsStatus,
  type SkydiveSttEngine,
  type SkydiveTtsEngine,
  type SkydiveTtsVoiceOption,
} from "../../../../electron/skydive/types";
import type { VoiceRuntimeStatus } from "../../../../electron/skydive/voice-runtime";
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

const DEFAULT_MIC_VALUE = "__default__";

function ModelCard({
  model,
  isActive,
  onDownload,
  onCancel,
  onSelect,
  onDelete,
  labels,
}: {
  model: SkydiveModelInstallState;
  isActive: boolean;
  onDownload: () => void;
  onCancel: () => void;
  onSelect: () => void;
  onDelete: () => void;
  labels: {
    download: string;
    cancel: string;
    use: string;
    active: string;
    recommended: string;
    delete: string;
    extracting: string;
  };
}) {
  return (
    <div className="rounded-xl border border-neutral-200/80 dark:border-[#383838]/70 bg-white dark:bg-[#1b1b1b] px-3.5 py-2.5 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13px] font-medium text-neutral-900 dark:text-white">
              {model.name}
            </span>
            {model.recommended && (
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-neutral-200/80 text-neutral-800 dark:bg-[#383838] dark:text-white">
                {labels.recommended}
              </span>
            )}
            {isActive && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
                <Check className="size-2.5" />
                {labels.active}
              </span>
            )}
          </div>
          <p className="text-xs text-neutral-500 dark:text-[#969696] leading-snug">
            {model.notes}
          </p>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="px-1.5 py-0.5 rounded text-[10px] tabular-nums bg-neutral-100 text-neutral-600 dark:bg-[#2b2b2b] dark:text-[#d4d4d4]">
              ~{model.approxSizeMb} MB
            </span>
            <span className="px-1.5 py-0.5 rounded text-[10px] uppercase bg-neutral-100 text-neutral-600 dark:bg-[#2b2b2b] dark:text-[#d4d4d4]">
              {model.languages.join(" / ")}
            </span>
            {model.streaming && (
              <span className="px-1.5 py-0.5 rounded text-[10px] bg-neutral-100 text-neutral-600 dark:bg-[#2b2b2b] dark:text-[#d4d4d4]">
                160ms streaming
              </span>
            )}
            {model.requiresVad && (
              <span className="px-1.5 py-0.5 rounded text-[10px] bg-neutral-100 text-neutral-600 dark:bg-[#2b2b2b] dark:text-[#d4d4d4]">
                Silero VAD
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {model.downloading ? (
            <button type="button" onClick={onCancel} className={settingsButton}>
              <X className="size-3.5" />
              <span>{labels.cancel}</span>
            </button>
          ) : model.installed ? (
            <>
              {!isActive && (
                <button type="button" onClick={onSelect} className={settingsPrimaryButton}>
                  <Check className="size-3.5" />
                  <span>{labels.use}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onDelete}
                title={labels.delete}
                aria-label={labels.delete}
                className={settingsButton}
              >
                <Trash2 className="size-3.5" />
              </button>
            </>
          ) : (
            <button type="button" onClick={onDownload} className={settingsButton}>
              <Download className="size-3.5" />
              <span>{labels.download}</span>
            </button>
          )}
        </div>
      </div>

      {model.downloading && (
        <div className="space-y-1">
          <div className="h-1.5 w-full rounded-full bg-neutral-200 dark:bg-[#2b2b2b] overflow-hidden">
            <div
              className="h-full bg-neutral-900 dark:bg-white transition-all duration-150"
              style={{ width: `${Math.max(4, model.percent)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-neutral-500 dark:text-[#969696] tabular-nums">
            <span>{model.extracting ? labels.extracting : `${model.percent}%`}</span>
            <span>
              {Math.round(model.bytesDownloaded / (1024 * 1024))} /{" "}
              {Math.max(1, Math.round(model.totalBytes / (1024 * 1024)))} MB
            </span>
          </div>
        </div>
      )}

      {model.error && (
        <p className="text-[11px] text-neutral-600 dark:text-[#d4d4d4]">{model.error}</p>
      )}
    </div>
  );
}

export function ConstDiveVoiceSettings() {
  const { t } = useTranslation();
  const [config, setConfig] = useState<SkydiveConfig>(() => createDefaultSkydiveConfig());
  const [models, setModels] = useState<SkydiveModelInstallState[]>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [ttsVoices, setTtsVoices] = useState<SkydiveTtsVoiceOption[]>([]);
  const [secrets, setSecrets] = useState<SkydiveSecretsStatus>({
    liveApiKey: false,
    plannerApiKey: false,
    decisionApiKey: false,
    sttApiKey: false,
    ttsApiKey: false,
  });
  const [sttKeyDraft, setSttKeyDraft] = useState("");
  const [ttsKeyDraft, setTtsKeyDraft] = useState("");
  const [silenceDraft, setSilenceDraft] = useState(() =>
    String(createDefaultSkydiveConfig().vadSilenceMs),
  );
  const [testPhrase, setTestPhrase] = useState("");
  const [voiceFeedback, setVoiceFeedback] = useState("");
  const [testingVoice, setTestingVoice] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<VoiceRuntimeStatus | null>(null);
  const [micDevices, setMicDevices] = useState<{ deviceId: string; label: string }[]>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micDb, setMicDb] = useState(-60);
  const [micTestError, setMicTestError] = useState("");
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micRafRef = useRef<number | null>(null);

  const loadAll = useCallback(async () => {
    const api = window.electron?.skydive;
    if (!api) return;
    const [cfg, list, sec, vs] = await Promise.all([
      api.getConfig(),
      api.listModels(),
      api.getSecretsStatus(),
      api.getVoiceStatus(),
    ]);
    if (cfg) {
      setConfig(cfg);
      setSilenceDraft(String(cfg.vadSilenceMs || 1200));
    }
    if (list) {
      setModels(list);
      setModelsLoaded(true);
    }
    if (sec) setSecrets(sec);
    if (vs) setVoiceStatus(vs);
  }, []);

  useEffect(() => {
    const api = window.electron?.skydive;
    if (!api?.listTtsVoices || config.ttsEngine === "off") {
      setTtsVoices([]);
      return;
    }
    let cancelled = false;
    void api
      .listTtsVoices({ engine: config.ttsEngine, model: config.ttsModel })
      .then((voices) => {
        if (!cancelled && Array.isArray(voices)) {
          setTtsVoices(voices);
        }
      })
      .catch(() => {
        if (!cancelled) setTtsVoices([]);
      });
    return () => {
      cancelled = true;
    };
  }, [config.ttsEngine, config.ttsModel]);

  const stopMicTest = useCallback(() => {
    if (micRafRef.current !== null) {
      window.cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (micCtxRef.current) {
      void micCtxRef.current.close().catch(() => {});
      micCtxRef.current = null;
    }
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    setTestingMic(false);
    setMicLevel(0);
    setMicDb(-60);
  }, []);

  const refreshMicDevices = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices?.enumerateDevices?.();
      if (!list) return;
      const seen = new Map<string, string>();
      let idx = 0;
      for (const d of list) {
        if (d.kind !== "audioinput") continue;
        const id = (d.deviceId || "").trim();
        if (!id || id === "default" || id === "communications" || seen.has(id)) {
          continue;
        }
        idx += 1;
        seen.set(id, d.label || `Microphone ${idx}`);
      }
      setMicDevices(Array.from(seen.entries(), ([deviceId, label]) => ({ deviceId, label })));
    } catch {}
  }, []);

  const toggleMicTest = useCallback(async () => {
    if (testingMic) {
      stopMicTest();
      return;
    }
    setMicTestError("");
    try {
      const baseAudio: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: config.micDeviceId
            ? { ...baseAudio, deviceId: { exact: config.micDeviceId } }
            : baseAudio,
        });
      } catch (err) {
        if (config.micDeviceId) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
        } else {
          throw err;
        }
      }
      micStreamRef.current = stream;
      void refreshMicDevices();
      const ctx = new AudioContext();
      await ctx.resume();
      micCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      setTestingMic(true);

      const pump = () => {
        if (!micStreamRef.current) return;
        analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = buf[i]!;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, buf.length));
        const db = 20 * Math.log10(Math.max(rms, 1e-6));
        setMicDb(Math.round(db));
        setMicLevel(Math.min(1, Math.max(0, (db + 55) / 40)));
        micRafRef.current = window.requestAnimationFrame(pump);
      };
      micRafRef.current = window.requestAnimationFrame(pump);
    } catch (err) {
      setMicTestError(err instanceof Error ? err.message : String(err));
      stopMicTest();
    }
  }, [config.micDeviceId, refreshMicDevices, stopMicTest, testingMic]);

  useEffect(() => {
    void loadAll();
    void refreshMicDevices();
    const api = window.electron?.skydive;
    if (!api) return;
    const offCfg = api.onConfigUpdated((cfg) => {
      if (cfg) {
        setConfig(cfg);
        setSilenceDraft(String(cfg.vadSilenceMs || 1200));
      }
    });
    const offProg = api.onModelProgress((updated) => {
      if (!updated) return;
      setModels((prev) =>
        prev.some((m) => m.id === updated.id)
          ? prev.map((m) => (m.id === updated.id ? updated : m))
          : prev,
      );
    });
    return () => {
      stopMicTest();
      offCfg?.();
      offProg?.();
    };
  }, [loadAll, refreshMicDevices, stopMicTest]);

  const updatePatch = useCallback(async (patch: Partial<SkydiveConfig>) => {
    const api = window.electron?.skydive;
    if (!api) return;
    const next = await api.updateConfig(patch);
    if (next) {
      setConfig(next);
      setSilenceDraft(String(next.vadSilenceMs || 1200));
    }
  }, []);

  const commitSilenceMs = useCallback(
    (rawValue: string) => {
      const parsed = Number.parseInt(rawValue, 10);
      if (!Number.isFinite(parsed)) {
        setSilenceDraft(String(config.vadSilenceMs || 1200));
        return;
      }
      const clamped = Math.max(400, Math.min(5000, Math.round(parsed)));
      setSilenceDraft(String(clamped));
      if (clamped !== config.vadSilenceMs) {
        void updatePatch({ vadSilenceMs: clamped });
      }
    },
    [config.vadSilenceMs, updatePatch],
  );

  const saveSecret = useCallback(async (slot: SkydiveSecretSlot, value: string) => {
    const api = window.electron?.skydive;
    if (!api) return;
    const next = await api.setSecret(slot, value);
    setSecrets(next);
    if (slot === "sttApiKey") setSttKeyDraft("");
    if (slot === "ttsApiKey") setTtsKeyDraft("");
  }, []);

  const handleDownload = useCallback(
    async (id: string) => {
      const api = window.electron?.skydive;
      if (!api) return;
      setVoiceFeedback("");
      try {
        await api.downloadModel(id);
        const list = await api.listModels();
        setModels(list);
        const item = list.find((m) => m.id === id);
        if (item?.installed) {
          if (item.kind === "tts") {
            const currentInstalled = list.some(
              (m) => m.kind === "tts" && m.id === config.ttsModel && m.installed,
            );
            if (!config.ttsModel || !currentInstalled) {
              await updatePatch({ ttsModel: id, ttsVoice: "" });
            }
          } else if (item.kind === "stt") {
            const currentInstalled = list.some(
              (m) => m.kind === "stt" && m.id === config.sttModel && m.installed,
            );
            if (!config.sttModel || !currentInstalled) {
              await updatePatch({ sttModel: id });
            }
          }
        }
      } catch (err) {
        setVoiceFeedback(err instanceof Error ? err.message : String(err));
        const list = await api.listModels();
        setModels(list);
      }
    },
    [config.sttModel, config.ttsModel, updatePatch],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      const api = window.electron?.skydive;
      if (!api) return;
      await api.deleteModel(id);
      if (config.ttsModel === id) {
        await updatePatch({ ttsModel: "" });
      }
      const list = await api.listModels();
      setModels(list);
    },
    [config.ttsModel, updatePatch],
  );

  const handleTestVoice = useCallback(async () => {
    const api = window.electron?.skydive;
    if (!api) return;
    const text = testPhrase.trim() || t("constDive.skydiveTestVoicePlaceholder");
    setTestingVoice(true);
    setVoiceFeedback("");
    try {
      const res = await api.testTts(text);
      if (!res.ok) {
        setVoiceFeedback(res.error || "TTS error");
      } else if (res.audioDataUrl) {
        const audio = new Audio(res.audioDataUrl);
        await audio.play();
      }
    } catch (err) {
      setVoiceFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingVoice(false);
    }
  }, [t, testPhrase]);

  const sttModels = models.filter((m) => m.kind === "stt");
  const ttsModels = models.filter((m) => m.kind === "tts");
  const cardLabels = {
    download: t("constDive.skydiveDownloadModel"),
    cancel: t("constDive.skydiveCancelDownload"),
    use: t("constDive.skydiveUseModel"),
    active: t("constDive.skydiveActiveModelBadge"),
    recommended: t("constDive.skydiveRecommendedBadge"),
    delete: t("constDive.skydiveDeleteModel"),
    extracting: t("constDive.skydiveExtractingLabel"),
  };

  return (
    <div className="w-full min-w-0 space-y-6 pb-6">
      <SettingsSection title={t("constDive.skydiveSttSection")}>
        <SettingsRow label={t("constDive.skydiveMicDeviceLabel")}>
          <div className="flex items-center gap-1.5">
            <SettingsSelect
              label={t("constDive.skydiveMicDeviceLabel")}
              value={
                config.micDeviceId && micDevices.some((d) => d.deviceId === config.micDeviceId)
                  ? config.micDeviceId
                  : DEFAULT_MIC_VALUE
              }
              onChange={(val) =>
                void updatePatch({ micDeviceId: val === DEFAULT_MIC_VALUE ? "" : val })
              }
              options={[
                { value: DEFAULT_MIC_VALUE, label: t("constDive.skydiveMicDefault") },
                ...micDevices.map((d) => ({
                  value: d.deviceId,
                  label: d.label,
                })),
              ]}
            />
            <button
              type="button"
              onClick={() => void refreshMicDevices()}
              className={settingsButton}
              title={t("constDive.skydiveRefreshWindows")}
            >
              <RefreshCw className="size-3.5" />
            </button>
          </div>
        </SettingsRow>

        <SettingsRow label={t("constDive.skydiveTestMicLabel")}>
          <div className="flex items-center gap-2.5 w-72 max-w-full">
            <button
              type="button"
              onClick={() => void toggleMicTest()}
              className={testingMic ? settingsPrimaryButton : settingsButton}
            >
              {testingMic ? <Square className="size-3.5" /> : <Mic className="size-3.5" />}
              <span>
                {testingMic
                  ? t("constDive.skydiveTestMicStop")
                  : t("constDive.skydiveTestMicStart")}
              </span>
            </button>
            <div className="flex-1 h-2 rounded-full bg-neutral-200 dark:bg-[#2b2b2b] overflow-hidden">
              <div
                className="h-full bg-neutral-900 dark:bg-white transition-all duration-75"
                style={{ width: `${Math.round(micLevel * 100)}%` }}
              />
            </div>
            <span className="text-[11px] tabular-nums text-neutral-500 dark:text-[#969696] w-12 text-right">
              {testingMic ? `${micDb}dB` : "--"}
            </span>
          </div>
        </SettingsRow>

        {micTestError && (
          <p className="pb-2 text-xs text-neutral-600 dark:text-[#d4d4d4]">{micTestError}</p>
        )}

        <SettingsRow
          label={t("constDive.skydiveContinuousVoiceLabel")}
          htmlFor="skydive-continuous-voice-toggle"
          hint={t("constDive.skydiveContinuousVoiceHint")}
        >
          <Switch
            id="skydive-continuous-voice-toggle"
            checked={config.continuousVoice}
            onCheckedChange={(continuousVoice) => void updatePatch({ continuousVoice })}
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.skydiveVadSilenceLabel")}
          hint={t("constDive.skydiveVadSilenceHint")}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {[700, 1200, 1800].map((preset) => {
              const isAct = config.vadSilenceMs === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => void updatePatch({ vadSilenceMs: preset })}
                  className={isAct ? settingsPrimaryButton : settingsButton}
                >
                  <span className="tabular-nums">{preset}ms</span>
                </button>
              );
            })}
            <div className="inline-flex items-center gap-1">
              <input
                type="number"
                min={400}
                max={5000}
                step={50}
                value={silenceDraft}
                onChange={(e) => {
                  setSilenceDraft(e.target.value);
                  const n = Number.parseInt(e.target.value, 10);
                  if (Number.isFinite(n) && n >= 400 && n <= 5000) {
                    void updatePatch({ vadSilenceMs: Math.round(n) });
                  }
                }}
                onBlur={(e) => commitSilenceMs(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    commitSilenceMs(silenceDraft);
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                className={`${settingsInput} w-20 text-right tabular-nums`}
              />
              <span className="text-xs text-neutral-500 dark:text-[#969696]">ms</span>
            </div>
          </div>
        </SettingsRow>

        <SettingsRow label={t("constDive.skydiveSttEngineLabel")}>
          <SettingsChoice<SkydiveSttEngine>
            label={t("constDive.skydiveSttEngineLabel")}
            value={config.sttEngine}
            onChange={(sttEngine) => void updatePatch({ sttEngine })}
            options={[
              { value: "sherpa-onnx", label: t("constDive.skydiveEngineLocalOnnx") },
              { value: "cloud-api", label: t("constDive.skydiveEngineCloudApi") },
            ]}
          />
        </SettingsRow>

        <SettingsRow label={t("constDive.skydiveSttLanguageLabel")}>
          <SettingsSelect
            label={t("constDive.skydiveSttLanguageLabel")}
            value={config.sttLanguage}
            onChange={(sttLanguage) => void updatePatch({ sttLanguage })}
            options={[
              { value: "auto", label: t("constDive.skydiveLangAuto") },
              { value: "id", label: "Bahasa Indonesia" },
              { value: "en", label: "English" },
              { value: "ja", label: "日本語" },
              { value: "zh", label: "中文" },
              { value: "es", label: "Español" },
            ]}
          />
        </SettingsRow>

        {config.sttEngine === "cloud-api" ? (
          <>
            <SettingsRow label={t("constDive.skydiveModelNameLabel")}>
              <input
                type="text"
                value={config.cloudSttModel}
                onChange={(e) => void updatePatch({ cloudSttModel: e.target.value })}
                placeholder="whisper-large-v3-turbo / gpt-4o-mini-transcribe"
                className={`${settingsInput} w-72`}
              />
            </SettingsRow>
            <SettingsRow label={t("constDive.skydiveEndpointLabel")}>
              <input
                type="text"
                value={config.sttEndpoint}
                onChange={(e) => void updatePatch({ sttEndpoint: e.target.value })}
                placeholder="https://api.groq.com/openai/v1/audio/transcriptions"
                className={`${settingsInput} w-72`}
              />
            </SettingsRow>
            <SettingsRow
              label={t("constDive.skydiveApiKeyLabel")}
              hint={
                secrets.sttApiKey
                  ? t("constDive.skydiveKeyConfigured")
                  : t("constDive.skydiveKeyNotConfigured")
              }
            >
              <div className="flex items-center gap-1.5 w-72">
                <div className="relative flex-1 min-w-0">
                  <input
                    type="password"
                    value={sttKeyDraft}
                    onChange={(e) => setSttKeyDraft(e.target.value)}
                    placeholder={secrets.sttApiKey ? "••••••••••••" : "sk-..."}
                    className={`${settingsInput} pr-7`}
                  />
                  <KeyRound className="size-3.5 text-neutral-400 dark:text-[#969696] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
                <button
                  type="button"
                  onClick={() => void saveSecret("sttApiKey", sttKeyDraft)}
                  disabled={!sttKeyDraft.trim()}
                  className={settingsButton}
                >
                  {t("constDive.skydiveSaveKey")}
                </button>
                {secrets.sttApiKey && (
                  <button
                    type="button"
                    onClick={() => void saveSecret("sttApiKey", "")}
                    className={settingsButton}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
            </SettingsRow>
          </>
        ) : (
          <div className="py-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-neutral-600 dark:text-[#969696]">
                {t("constDive.skydiveModelCatalogTitle")}
              </p>
              {voiceStatus && !voiceStatus.sherpaAvailable && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-amber-500/10 text-amber-500">
                  sherpa-onnx N/A
                </span>
              )}
            </div>
            <div className="space-y-2">
              {!modelsLoaded
                ? [0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-[78px] rounded-xl bg-neutral-200/60 dark:bg-[#1b1b1b] animate-pulse"
                    />
                  ))
                : sttModels.map((m) => (
                    <ModelCard
                      key={m.id}
                      model={m}
                      isActive={m.installed && config.sttModel === m.id}
                      onDownload={() => void handleDownload(m.id)}
                      onCancel={() => void window.electron?.skydive?.cancelDownload(m.id)}
                      onSelect={() => void updatePatch({ sttModel: m.id })}
                      onDelete={() => void handleDelete(m.id)}
                      labels={cardLabels}
                    />
                  ))}
            </div>
          </div>
        )}
      </SettingsSection>

      <SettingsSection title={t("constDive.skydiveTtsSection")}>
        <SettingsRow
          label={t("constDive.skydiveTtsEngineLabel")}
          hint={t("constDive.skydiveSpeakRepliesHint")}
        >
          <SettingsChoice<SkydiveTtsEngine>
            label={t("constDive.skydiveTtsEngineLabel")}
            value={config.ttsEngine}
            onChange={(ttsEngine) =>
              void updatePatch({
                ttsEngine,
                speakReplies: ttsEngine !== "off",
              })
            }
            options={[
              { value: "off", label: t("constDive.skydiveTtsOff") },
              { value: "sapi", label: t("constDive.skydiveTtsSapi") },
              { value: "local", label: t("constDive.skydiveTtsLocal") },
              { value: "cloud-api", label: t("constDive.skydiveEngineCloudApi") },
            ]}
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.skydiveCompletionSoundLabel")}
          htmlFor="skydive-completion-sound-toggle"
          hint={t("constDive.skydiveCompletionSoundHint")}
        >
          <Switch
            id="skydive-completion-sound-toggle"
            checked={config.completionSound}
            onCheckedChange={(completionSound) => void updatePatch({ completionSound })}
          />
        </SettingsRow>

        {config.ttsEngine === "cloud-api" && (
          <>
            <SettingsRow label={t("constDive.skydiveModelNameLabel")}>
              <input
                type="text"
                value={config.cloudTtsModel}
                onChange={(e) => void updatePatch({ cloudTtsModel: e.target.value })}
                placeholder="gpt-4o-mini-tts / tts-1"
                className={`${settingsInput} w-72`}
              />
            </SettingsRow>
            <SettingsRow label={t("constDive.skydiveEndpointLabel")}>
              <input
                type="text"
                value={config.ttsEndpoint}
                onChange={(e) => void updatePatch({ ttsEndpoint: e.target.value })}
                placeholder="https://..."
                className={`${settingsInput} w-72`}
              />
            </SettingsRow>
            <SettingsRow
              label={t("constDive.skydiveApiKeyLabel")}
              hint={
                secrets.ttsApiKey
                  ? t("constDive.skydiveKeyConfigured")
                  : t("constDive.skydiveKeyNotConfigured")
              }
            >
              <div className="flex items-center gap-1.5 w-72">
                <div className="relative flex-1 min-w-0">
                  <input
                    type="password"
                    value={ttsKeyDraft}
                    onChange={(e) => setTtsKeyDraft(e.target.value)}
                    placeholder={secrets.ttsApiKey ? "••••••••••••" : "sk-..."}
                    className={`${settingsInput} pr-7`}
                  />
                  <KeyRound className="size-3.5 text-neutral-400 dark:text-[#969696] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
                <button
                  type="button"
                  onClick={() => void saveSecret("ttsApiKey", ttsKeyDraft)}
                  disabled={!ttsKeyDraft.trim()}
                  className={settingsButton}
                >
                  {t("constDive.skydiveSaveKey")}
                </button>
                {secrets.ttsApiKey && (
                  <button
                    type="button"
                    onClick={() => void saveSecret("ttsApiKey", "")}
                    className={settingsButton}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
            </SettingsRow>
          </>
        )}

        {config.ttsEngine === "local" && (
          <div className="py-3 space-y-2">
            <p className="text-xs font-medium text-neutral-600 dark:text-[#969696]">
              {t("constDive.skydiveModelCatalogTitle")}
            </p>
            <div className="space-y-2">
              {!modelsLoaded
                ? [0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-[78px] rounded-xl bg-neutral-200/60 dark:bg-[#1b1b1b] animate-pulse"
                    />
                  ))
                : ttsModels.map((m) => (
                    <ModelCard
                      key={m.id}
                      model={m}
                      isActive={m.installed && config.ttsModel === m.id}
                      onDownload={() => void handleDownload(m.id)}
                      onCancel={() => void window.electron?.skydive?.cancelDownload(m.id)}
                      onSelect={() => void updatePatch({ ttsModel: m.id, ttsVoice: "" })}
                      onDelete={() => void handleDelete(m.id)}
                      labels={cardLabels}
                    />
                  ))}
            </div>
          </div>
        )}

        {config.ttsEngine !== "off" &&
          (config.ttsEngine !== "local" ||
            ttsModels.some((m) => m.id === config.ttsModel && m.installed)) && (
            <>
              {ttsVoices.length > 0 && (
                <SettingsRow label={t("constDive.skydiveTtsVoiceLabel")}>
                  <div className="flex flex-col items-end gap-1.5">
                    <SettingsSelect
                      label={t("constDive.skydiveTtsVoiceLabel")}
                      value={
                        ttsVoices.some((v) => v.id === config.ttsVoice)
                          ? config.ttsVoice
                          : ttsVoices[0]!.id
                      }
                      onChange={(ttsVoice) => void updatePatch({ ttsVoice })}
                      options={ttsVoices.map((v) => ({
                        value: v.id,
                        label: v.label,
                      }))}
                    />
                    {config.ttsEngine === "cloud-api" && (
                      <input
                        type="text"
                        value={config.ttsVoice}
                        onChange={(e) => void updatePatch({ ttsVoice: e.target.value })}
                        placeholder={t("constDive.skydiveTtsVoiceCustomPlaceholder")}
                        className={`${settingsInput} w-72 text-xs`}
                      />
                    )}
                  </div>
                </SettingsRow>
              )}

              {config.ttsEngine === "local" && config.ttsModel === "supertonic-3-int8" && (
                <>
                  <SettingsRow label={t("constDive.skydiveTtsLanguageLabel")}>
                    <SettingsSelect
                      label={t("constDive.skydiveTtsLanguageLabel")}
                      value={config.ttsLanguage || "auto"}
                      onChange={(ttsLanguage) => void updatePatch({ ttsLanguage })}
                      options={SUPERTONIC_TTS_LANGUAGES.map((lang) => ({
                        value: lang.code,
                        label:
                          lang.code === "auto"
                            ? t("constDive.skydiveLangAuto")
                            : lang.label,
                      }))}
                    />
                  </SettingsRow>
                  <SettingsRow label={t("constDive.skydiveTtsStepsLabel")}>
                    <SettingsChoice<string>
                      label={t("constDive.skydiveTtsStepsLabel")}
                      value={String(config.ttsNumSteps || 5)}
                      onChange={(val) =>
                        void updatePatch({ ttsNumSteps: Number.parseInt(val, 10) || 5 })
                      }
                      options={[
                        { value: "5", label: t("constDive.skydiveTtsStepsFast") },
                        { value: "8", label: t("constDive.skydiveTtsStepsBalanced") },
                        { value: "12", label: t("constDive.skydiveTtsStepsHigh") },
                      ]}
                    />
                  </SettingsRow>
                </>
              )}

              <SettingsRow label={t("constDive.skydiveTtsSpeedLabel")}>
                <SettingsChoice<string>
                  label={t("constDive.skydiveTtsSpeedLabel")}
                  value={String(config.ttsSpeed || 1)}
                  onChange={(val) =>
                    void updatePatch({ ttsSpeed: Number.parseFloat(val) || 1.0 })
                  }
                  options={[
                    { value: "0.85", label: "0.85×" },
                    { value: "1", label: "1.0×" },
                    { value: "1.15", label: "1.15×" },
                    { value: "1.35", label: "1.35×" },
                  ]}
                />
              </SettingsRow>
            </>
          )}

        {config.ttsEngine !== "off" && (
          <SettingsRow label={t("constDive.skydiveTestVoiceLabel")}>
            <div className="flex items-center gap-2 w-80 max-w-full">
              <input
                type="text"
                value={testPhrase}
                onChange={(e) => setTestPhrase(e.target.value)}
                placeholder={t("constDive.skydiveTestVoicePlaceholder")}
                className={settingsInput}
              />
              <button
                type="button"
                disabled={testingVoice}
                onClick={() => void handleTestVoice()}
                className={settingsButton}
              >
                <Volume2 className="size-3.5" />
                <span>{t("constDive.skydivePlayTestBtn")}</span>
              </button>
            </div>
          </SettingsRow>
        )}

        {voiceFeedback && (
          <p className="pb-2 text-xs text-neutral-600 dark:text-[#d4d4d4]">
            {voiceFeedback}
          </p>
        )}
      </SettingsSection>
    </div>
  );
}
