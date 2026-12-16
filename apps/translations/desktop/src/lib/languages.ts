export interface TranslationLanguageItem {
  code: string;
  label: string;
  bcp47: string;
}

export const TRANSLATION_LANGUAGES: readonly TranslationLanguageItem[] = [
  { code: "auto", label: "Auto Detect", bcp47: "en-US" },
  { code: "en", label: "English", bcp47: "en-US" },
  { code: "id", label: "Indonesian", bcp47: "id-ID" },
  { code: "ja", label: "Japanese", bcp47: "ja-JP" },
  { code: "zh", label: "Chinese (Simplified)", bcp47: "zh-CN" },
  { code: "ko", label: "Korean", bcp47: "ko-KR" },
  { code: "es", label: "Spanish", bcp47: "es-ES" },
  { code: "de", label: "German", bcp47: "de-DE" },
  { code: "fr", label: "French", bcp47: "fr-FR" },
  { code: "pt", label: "Portuguese", bcp47: "pt-PT" },
  { code: "ar", label: "Arabic", bcp47: "ar-SA" },
  { code: "ru", label: "Russian", bcp47: "ru-RU" },
  { code: "vi", label: "Vietnamese", bcp47: "vi-VN" },
  { code: "th", label: "Thai", bcp47: "th-TH" },
  { code: "nl", label: "Dutch", bcp47: "nl-NL" },
  { code: "it", label: "Italian", bcp47: "it-IT" },
] as const;

export const TARGET_TRANSLATION_LANGUAGES = TRANSLATION_LANGUAGES.filter(
  (item) => item.code !== "auto",
);

export function getLanguageLabel(code: string): string {
  return TRANSLATION_LANGUAGES.find((item) => item.code === code)?.label ?? code;
}

export function getLanguageBcp47(code: string): string {
  return TRANSLATION_LANGUAGES.find((item) => item.code === code)?.bcp47 ?? "en-US";
}
