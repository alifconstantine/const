import { en } from "./en";
import { id } from "./id";
import { ja } from "./ja";
import { zh } from "./zh";
import { es } from "./es";
import type { SupportedLanguage, TranslationDictionary } from "./types";

export type { SupportedLanguage, TranslationDictionary } from "./types";

export const DEFAULT_LANGUAGE: SupportedLanguage = "en";

export const SUPPORTED_LANGUAGES: Array<{
  code: SupportedLanguage;
  name: string;
}> = [
  { code: "en", name: "English" },
  { code: "id", name: "Bahasa Indonesia" },
  { code: "ja", name: "日本語" },
  { code: "zh", name: "中文" },
  { code: "es", name: "Español" },
];

export const LOCALE_BUNDLES: Record<SupportedLanguage, TranslationDictionary> = {
  en,
  id,
  ja,
  zh,
  es,
};

export function normalizeLanguage(lang: unknown): SupportedLanguage {
  if (typeof lang !== "string") return DEFAULT_LANGUAGE;
  const code = lang.trim().toLowerCase().split("-")[0];
  if (code === "en" || code === "id" || code === "ja" || code === "zh" || code === "es") {
    return code;
  }
  return DEFAULT_LANGUAGE;
}

export function detectBrowserLanguage(): SupportedLanguage {
  if (typeof navigator === "undefined") return DEFAULT_LANGUAGE;
  return normalizeLanguage(navigator.language);
}

export function getDictionary(language: SupportedLanguage): TranslationDictionary {
  return LOCALE_BUNDLES[language] ?? LOCALE_BUNDLES[DEFAULT_LANGUAGE];
}
