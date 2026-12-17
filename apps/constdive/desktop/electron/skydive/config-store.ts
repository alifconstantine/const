import fs from "node:fs";
import path from "node:path";
import {
  createDefaultSkydiveConfig,
  SKYDIVE_LOCAL_MODEL_CATALOG,
  type SkydiveConfig,
  type SkydiveSecretSlot,
  type SkydiveSecretsStatus,
} from "./types";

const ALL_SECRET_SLOTS: readonly SkydiveSecretSlot[] = [
  "liveApiKey",
  "plannerApiKey",
  "decisionApiKey",
  "sttApiKey",
  "ttsApiKey",
];

interface SafeStorageLike {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}

const REMOVED_LOCAL_STT_MODELS = new Set([
  "whisper-base",
  "whisper-tiny",
  "zipformer-en-kroko",
]);

function clampIntRange(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.round(raw)));
}

function clampFloatRange(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  const clamped = Math.max(min, Math.min(max, raw));
  return Math.round(clamped * 100) / 100;
}

const LOCAL_STT_MODEL_IDS = new Set(
  SKYDIVE_LOCAL_MODEL_CATALOG.filter((m) => m.kind === "stt").map((m) => m.id),
);
const LOCAL_TTS_MODEL_IDS = new Set(
  SKYDIVE_LOCAL_MODEL_CATALOG.filter((m) => m.kind === "tts").map((m) => m.id),
);

function sanitizeLocalSttModel(sttEngine: unknown, rawModel: unknown, fallback: string): string {
  const model = typeof rawModel === "string" ? rawModel : fallback;
  if ((sttEngine ?? "sherpa-onnx") === "sherpa-onnx" && REMOVED_LOCAL_STT_MODELS.has(model)) {
    return fallback;
  }
  return model;
}

function getElectronSafeStorage(): SafeStorageLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require("electron") as typeof import("electron");
    if (electron?.safeStorage) {
      return electron.safeStorage;
    }
  } catch {
    // Running inside Node test runner without Electron runtime
  }
  return null;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

interface StoredSecretRecord {
  enc: "safeStorage";
  value: string;
}

type SecretsFile = Partial<Record<SkydiveSecretSlot, StoredSecretRecord>>;

/**
 * Persists Skydive non-secret configuration separately from OS safeStorage
 * encrypted API keys so secrets never land in plain JSON or renderer state.
 */
export class SkydiveConfigStore {
  private readonly configPath: string;
  private readonly secretsPath: string;
  private readonly safeStorageOverride?: SafeStorageLike | null;

  constructor(
    diveHomeDir: string,
    opts?: { safeStorage?: SafeStorageLike | null },
  ) {
    this.configPath = path.join(diveHomeDir, "skydive-config.json");
    this.secretsPath = path.join(diveHomeDir, "skydive-secrets.json");
    this.safeStorageOverride = opts?.safeStorage;
  }

  public loadConfig(): SkydiveConfig {
    const defaults = createDefaultSkydiveConfig();
    try {
      if (!fs.existsSync(this.configPath)) return defaults;
      const raw = JSON.parse(fs.readFileSync(this.configPath, "utf8"));
      if (!raw || typeof raw !== "object") return defaults;
      const loadedTtsEngine = (raw.ttsEngine ?? defaults.ttsEngine) as SkydiveConfig["ttsEngine"];
      const loadedSttEngine = (raw.sttEngine ?? defaults.sttEngine) as SkydiveConfig["sttEngine"];

      // Migrate legacy configs that shared sttModel/ttsModel between local & cloud engines
      let sttModel = sanitizeLocalSttModel(loadedSttEngine, raw.sttModel, defaults.sttModel);
      let cloudSttModel =
        typeof raw.cloudSttModel === "string" ? raw.cloudSttModel : defaults.cloudSttModel;
      if (loadedSttEngine === "cloud-api" && !cloudSttModel && typeof raw.sttModel === "string" && raw.sttModel.trim() && !LOCAL_STT_MODEL_IDS.has(raw.sttModel)) {
        cloudSttModel = raw.sttModel.trim();
        sttModel = defaults.sttModel;
      }

      let ttsModel = typeof raw.ttsModel === "string" ? raw.ttsModel : defaults.ttsModel;
      let cloudTtsModel =
        typeof raw.cloudTtsModel === "string" ? raw.cloudTtsModel : defaults.cloudTtsModel;
      if (loadedTtsEngine === "cloud-api" && !cloudTtsModel && typeof raw.ttsModel === "string" && raw.ttsModel.trim() && !LOCAL_TTS_MODEL_IDS.has(raw.ttsModel)) {
        cloudTtsModel = raw.ttsModel.trim();
        ttsModel = defaults.ttsModel;
      }

      return {
        ...defaults,
        ...raw,
        enabled: Boolean(raw.enabled ?? defaults.enabled),
        decisionAiEnabled: Boolean(
          raw.decisionAiEnabled ?? defaults.decisionAiEnabled,
        ),
        sttModel,
        cloudSttModel,
        ttsModel,
        cloudTtsModel,
        ttsVoice: typeof raw.ttsVoice === "string" ? raw.ttsVoice : defaults.ttsVoice,
        ttsLanguage:
          typeof raw.ttsLanguage === "string" && raw.ttsLanguage.trim()
            ? raw.ttsLanguage.trim()
            : defaults.ttsLanguage,
        ttsSpeed: clampFloatRange(raw.ttsSpeed, defaults.ttsSpeed, 0.6, 1.6),
        ttsNumSteps: clampIntRange(raw.ttsNumSteps, defaults.ttsNumSteps, 2, 16),
        micDeviceId:
          typeof raw.micDeviceId === "string" ? raw.micDeviceId : defaults.micDeviceId,
        continuousVoice: Boolean(raw.continuousVoice ?? defaults.continuousVoice),
        vadSilenceMs: clampIntRange(raw.vadSilenceMs, defaults.vadSilenceMs, 400, 5000),
        maxBrainTurns: clampIntRange(raw.maxBrainTurns, defaults.maxBrainTurns, 4, 40),
        completionSound: Boolean(raw.completionSound ?? defaults.completionSound),
        speakReplies: loadedTtsEngine !== "off",
        takeoverOnMouseMove: Boolean(
          raw.takeoverOnMouseMove ?? defaults.takeoverOnMouseMove,
        ),
        escTwiceKill: Boolean(raw.escTwiceKill ?? defaults.escTwiceKill),
        requireConfirmRisky: Boolean(
          raw.requireConfirmRisky ?? defaults.requireConfirmRisky,
        ),
        privateAppPid:
          typeof raw.privateAppPid === "number" &&
          Number.isFinite(raw.privateAppPid) &&
          raw.privateAppPid > 0
            ? raw.privateAppPid
            : null,
      };
    } catch {
      return defaults;
    }
  }

  public saveConfig(patch: Partial<SkydiveConfig>): SkydiveConfig {
    const current = this.loadConfig();
    const next: SkydiveConfig = {
      ...current,
      ...patch,
      hotkey:
        typeof patch.hotkey === "string" && patch.hotkey.trim()
          ? patch.hotkey.trim()
          : current.hotkey,
      liveModel:
        typeof patch.liveModel === "string" ? patch.liveModel : current.liveModel,
      liveEndpoint:
        typeof patch.liveEndpoint === "string"
          ? patch.liveEndpoint.trim()
          : current.liveEndpoint,
      plannerModel:
        typeof patch.plannerModel === "string"
          ? patch.plannerModel
          : current.plannerModel,
      plannerEndpoint:
        typeof patch.plannerEndpoint === "string"
          ? patch.plannerEndpoint.trim()
          : current.plannerEndpoint,
      grounderModel:
        typeof patch.grounderModel === "string"
          ? patch.grounderModel
          : current.grounderModel,
      decisionModel:
        typeof patch.decisionModel === "string"
          ? patch.decisionModel
          : current.decisionModel,
      decisionEndpoint:
        typeof patch.decisionEndpoint === "string"
          ? patch.decisionEndpoint.trim()
          : current.decisionEndpoint,
      sttModel: sanitizeLocalSttModel(
        patch.sttEngine !== undefined ? patch.sttEngine : current.sttEngine,
        typeof patch.sttModel === "string" ? patch.sttModel : current.sttModel,
        createDefaultSkydiveConfig().sttModel,
      ),
      cloudSttModel:
        typeof patch.cloudSttModel === "string"
          ? patch.cloudSttModel.trim()
          : current.cloudSttModel,
      sttEndpoint:
        typeof patch.sttEndpoint === "string"
          ? patch.sttEndpoint.trim()
          : current.sttEndpoint,
      ttsModel:
        typeof patch.ttsModel === "string" ? patch.ttsModel : current.ttsModel,
      cloudTtsModel:
        typeof patch.cloudTtsModel === "string"
          ? patch.cloudTtsModel.trim()
          : current.cloudTtsModel,
      ttsEndpoint:
        typeof patch.ttsEndpoint === "string"
          ? patch.ttsEndpoint.trim()
          : current.ttsEndpoint,
      ttsVoice:
        typeof patch.ttsVoice === "string" ? patch.ttsVoice : current.ttsVoice,
      ttsLanguage:
        typeof patch.ttsLanguage === "string" && patch.ttsLanguage.trim()
          ? patch.ttsLanguage.trim()
          : current.ttsLanguage,
      ttsSpeed: clampFloatRange(
        patch.ttsSpeed !== undefined ? patch.ttsSpeed : current.ttsSpeed,
        1.0,
        0.6,
        1.6,
      ),
      ttsNumSteps: clampIntRange(
        patch.ttsNumSteps !== undefined ? patch.ttsNumSteps : current.ttsNumSteps,
        5,
        2,
        16,
      ),
      micDeviceId:
        typeof patch.micDeviceId === "string"
          ? patch.micDeviceId
          : current.micDeviceId,
      continuousVoice: Boolean(
        patch.continuousVoice !== undefined
          ? patch.continuousVoice
          : current.continuousVoice,
      ),
      vadSilenceMs: clampIntRange(
        patch.vadSilenceMs !== undefined ? patch.vadSilenceMs : current.vadSilenceMs,
        1200,
        400,
        5000,
      ),
      maxBrainTurns: clampIntRange(
        patch.maxBrainTurns !== undefined ? patch.maxBrainTurns : current.maxBrainTurns,
        15,
        4,
        40,
      ),
      completionSound: Boolean(
        patch.completionSound !== undefined
          ? patch.completionSound
          : current.completionSound,
      ),
      speakReplies:
        (patch.ttsEngine !== undefined ? patch.ttsEngine : current.ttsEngine) !== "off",
      privateAppPid:
        patch.privateAppPid === undefined
          ? current.privateAppPid
          : typeof patch.privateAppPid === "number" &&
              Number.isFinite(patch.privateAppPid) &&
              patch.privateAppPid > 0
            ? patch.privateAppPid
            : null,
    };
    atomicWriteJson(this.configPath, next);
    return next;
  }

  public isVaultEncrypted(): boolean {
    const ss = this.resolveSafeStorage();
    return Boolean(ss && ss.isEncryptionAvailable());
  }

  public getSecretsStatus(): SkydiveSecretsStatus {
    const file = this.readSecretsFile();
    return {
      liveApiKey: Boolean(file.liveApiKey?.value),
      plannerApiKey: Boolean(file.plannerApiKey?.value),
      decisionApiKey: Boolean(file.decisionApiKey?.value),
      sttApiKey: Boolean(file.sttApiKey?.value),
      ttsApiKey: Boolean(file.ttsApiKey?.value),
    };
  }

  public setSecret(slot: SkydiveSecretSlot, value: string): SkydiveSecretsStatus {
    if (!ALL_SECRET_SLOTS.includes(slot)) {
      throw new Error(`Invalid secret slot: ${String(slot)}`);
    }
    const file = this.readSecretsFile();
    const trimmed = value.trim();
    if (!trimmed) {
      delete file[slot];
      atomicWriteJson(this.secretsPath, file);
      return this.getSecretsStatus();
    }

    const ss = this.resolveSafeStorage();
    if (!ss || !ss.isEncryptionAvailable()) {
      throw new Error("OS safeStorage encryption is unavailable");
    }

    const encrypted = ss.encryptString(trimmed).toString("base64");
    file[slot] = { enc: "safeStorage", value: encrypted };
    atomicWriteJson(this.secretsPath, file);
    return this.getSecretsStatus();
  }

  public getSecret(slot: SkydiveSecretSlot): string | null {
    const file = this.readSecretsFile();
    const record = file[slot];
    if (!record || record.enc !== "safeStorage" || !record.value) {
      return null;
    }
    const ss = this.resolveSafeStorage();
    if (!ss || !ss.isEncryptionAvailable()) {
      return null;
    }
    try {
      return ss.decryptString(Buffer.from(record.value, "base64"));
    } catch {
      return null;
    }
  }

  private resolveSafeStorage(): SafeStorageLike | null {
    if (this.safeStorageOverride !== undefined) {
      return this.safeStorageOverride;
    }
    return getElectronSafeStorage();
  }

  private readSecretsFile(): SecretsFile {
    try {
      if (!fs.existsSync(this.secretsPath)) return {};
      const parsed = JSON.parse(fs.readFileSync(this.secretsPath, "utf8"));
      if (!parsed || typeof parsed !== "object") return {};
      return parsed as SecretsFile;
    } catch {
      return {};
    }
  }
}
