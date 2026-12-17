import { constDiveTranslations, type ConstDiveTranslations } from "./constdive";
import { workbenchLiteByLanguage } from "./workbench-lite";
import type { ConstDiveLanguage } from "../../electron/constdive/types";

export type SupportedLanguage = ConstDiveLanguage;
export const DEFAULT_LANGUAGE: SupportedLanguage = "en";

export type TranslationDictionary = {
  constDive: ConstDiveTranslations;
} & (typeof workbenchLiteByLanguage)["en"];

export const translations: Record<SupportedLanguage, TranslationDictionary> = {
  en: { constDive: constDiveTranslations.en, ...workbenchLiteByLanguage.en },
  id: { constDive: constDiveTranslations.id, ...workbenchLiteByLanguage.id },
  ja: { constDive: constDiveTranslations.ja, ...workbenchLiteByLanguage.ja },
  zh: { constDive: constDiveTranslations.zh, ...workbenchLiteByLanguage.zh },
  es: { constDive: constDiveTranslations.es, ...workbenchLiteByLanguage.es },
};
