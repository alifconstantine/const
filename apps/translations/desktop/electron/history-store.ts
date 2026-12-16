import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ProviderId, TranslationTone } from "./providers";

export interface TranslationHistoryEntry {
  id: string;
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  tone: TranslationTone;
  providerId: ProviderId;
  model: string;
  latencyMs: number;
  createdAt: number;
}

export interface SaveHistoryInput {
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  tone: TranslationTone;
  providerId: ProviderId;
  model: string;
  latencyMs: number;
}

const MAX_HISTORY_ENTRIES = 500;

export class TranslationHistoryStore {
  private readonly storePath: string;
  private loaded = false;
  private entries: TranslationHistoryEntry[] = [];

  constructor(storePath?: string) {
    this.storePath =
      storePath ??
      path.join(os.homedir(), ".const", "translations", "history.json");
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(this.storePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.storePath, "utf8")) as unknown;
      if (!Array.isArray(parsed)) return;

      const clean: TranslationHistoryEntry[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        if (
          typeof rec.id === "string" &&
          typeof rec.sourceText === "string" &&
          typeof rec.translatedText === "string" &&
          typeof rec.sourceLang === "string" &&
          typeof rec.targetLang === "string" &&
          typeof rec.providerId === "string" &&
          typeof rec.model === "string" &&
          typeof rec.createdAt === "number"
        ) {
          clean.push({
            id: rec.id,
            sourceText: rec.sourceText,
            translatedText: rec.translatedText,
            sourceLang: rec.sourceLang,
            targetLang: rec.targetLang,
            tone:
              rec.tone === "formal" ||
              rec.tone === "casual" ||
              rec.tone === "technical"
                ? rec.tone
                : "natural",
            providerId: rec.providerId as ProviderId,
            model: rec.model,
            latencyMs: typeof rec.latencyMs === "number" ? rec.latencyMs : 0,
            createdAt: rec.createdAt,
          });
        }
        if (clean.length >= MAX_HISTORY_ENTRIES) break;
      }
      this.entries = clean;
    } catch {
      this.entries = [];
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.entries, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.renameSync(tmp, this.storePath);
  }

  public list(query?: string): TranslationHistoryEntry[] {
    this.ensureLoaded();
    const cleanQuery = query?.trim().toLowerCase() ?? "";
    if (!cleanQuery) {
      return [...this.entries];
    }
    return this.entries.filter(
      (entry) =>
        entry.sourceText.toLowerCase().includes(cleanQuery) ||
        entry.translatedText.toLowerCase().includes(cleanQuery) ||
        entry.model.toLowerCase().includes(cleanQuery),
    );
  }

  public save(input: SaveHistoryInput): TranslationHistoryEntry {
    this.ensureLoaded();
    const sourceText = input.sourceText.trim();
    const translatedText = input.translatedText.trim();
    if (!sourceText || !translatedText) {
      throw new Error("Both sourceText and translatedText are required.");
    }

    const top = this.entries[0];
    if (
      top &&
      top.sourceText === sourceText &&
      top.translatedText === translatedText &&
      top.targetLang === input.targetLang
    ) {
      return top;
    }

    const entry: TranslationHistoryEntry = {
      id: crypto.randomUUID(),
      sourceText,
      translatedText,
      sourceLang: input.sourceLang,
      targetLang: input.targetLang,
      tone: input.tone,
      providerId: input.providerId,
      model: input.model,
      latencyMs: input.latencyMs,
      createdAt: Date.now(),
    };

    this.entries = [entry, ...this.entries].slice(0, MAX_HISTORY_ENTRIES);
    this.persist();
    return entry;
  }

  public delete(id: string): boolean {
    this.ensureLoaded();
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.id !== id);
    if (this.entries.length === before) return false;
    this.persist();
    return true;
  }

  public clear(): void {
    this.ensureLoaded();
    this.entries = [];
    if (fs.existsSync(this.storePath)) {
      fs.unlinkSync(this.storePath);
    }
  }
}
