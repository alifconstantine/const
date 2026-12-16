import fs from "node:fs";
import path from "node:path";
import {
  createDefaultConstDiveConfig,
  createDefaultPersistedData,
  mergeConstDiveConfig,
  type ConstDiveConfig,
  type PersistedConstDiveData,
} from "./types";

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmp, filePath);
}

export class ConstDiveStore {
  private readonly configFile: string;
  private readonly dataFile: string;

  constructor(harnessHomeDir: string) {
    this.configFile = path.join(harnessHomeDir, "constdive-config.json");
    this.dataFile = path.join(harnessHomeDir, "constdive-data.json");
  }

  public loadConfig(): ConstDiveConfig {
    const defaults = createDefaultConstDiveConfig();
    try {
      if (!fs.existsSync(this.configFile)) return defaults;
      const raw = JSON.parse(fs.readFileSync(this.configFile, "utf-8"));
      return mergeConstDiveConfig(defaults, raw);
    } catch {
      return defaults;
    }
  }

  public saveConfig(config: ConstDiveConfig): ConstDiveConfig {
    const normalized = mergeConstDiveConfig(
      createDefaultConstDiveConfig(),
      config,
    );
    try {
      writeJsonAtomic(this.configFile, normalized);
    } catch (err) {
      console.warn("[ConstDive] Failed to save config:", err);
    }
    return normalized;
  }

  public loadData(): PersistedConstDiveData {
    const defaults = createDefaultPersistedData();
    try {
      if (!fs.existsSync(this.dataFile)) return defaults;
      const raw = JSON.parse(fs.readFileSync(this.dataFile, "utf-8"));
      if (!raw || typeof raw !== "object") return defaults;
      return {
        notes: Array.isArray(raw.notes)
          ? raw.notes.filter(
              (n: any) =>
                n && typeof n.id === "string" && typeof n.text === "string",
            )
          : [],
        calendarEvents: Array.isArray(raw.calendarEvents)
          ? raw.calendarEvents.filter(
              (e: any) =>
                e &&
                typeof e.id === "string" &&
                typeof e.date === "string" &&
                typeof e.title === "string",
            )
          : [],
        shelfItems: Array.isArray(raw.shelfItems)
          ? raw.shelfItems.filter(
              (s: any) =>
                s &&
                typeof s.id === "string" &&
                typeof s.name === "string" &&
                typeof s.path === "string",
            )
          : [],
      };
    } catch {
      return defaults;
    }
  }

  public saveData(data: PersistedConstDiveData): void {
    try {
      writeJsonAtomic(this.dataFile, data);
    } catch (err) {
      console.warn("[ConstDive] Failed to save data:", err);
    }
  }
}
