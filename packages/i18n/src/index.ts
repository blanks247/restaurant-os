import { DEFAULT_LOCALE, type SupportedLocale } from "@restaurant-os/types";
import enIN from "./locales/en-IN.json";
import hiIN from "./locales/hi-IN.json";
import teIN from "./locales/te-IN.json";

export type TranslationDictionary = typeof enIN;

export const dictionaries: Record<SupportedLocale, TranslationDictionary> = {
  "en-IN": enIN,
  "hi-IN": hiIN,
  "te-IN": teIN,
};

export const LOCALE_LABELS: Record<SupportedLocale, string> = {
  "en-IN": "English",
  "hi-IN": "हिन्दी",
  "te-IN": "తెలుగు",
};

function resolvePath(obj: Record<string, unknown>, path: string): string | undefined {
  const parts = path.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (current && typeof current === "object" && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof current === "string" ? current : undefined;
}

/**
 * Translates a dot-notated key (e.g., "pos.collectPayment") with fallback to English
 * and safe {{variable}} interpolation.
 */
export function t(
  locale: SupportedLocale,
  key: string,
  params?: Record<string, string | number>,
): string {
  const dict = dictionaries[locale] ?? dictionaries[DEFAULT_LOCALE];
  const raw =
    resolvePath(dict as unknown as Record<string, unknown>, key) ??
    resolvePath(dictionaries[DEFAULT_LOCALE] as unknown as Record<string, unknown>, key) ??
    key;

  if (!params) return raw;
  return raw.replace(/\{\{(\w+)\}\}/g, (_, token: string) =>
    token in params ? String(params[token]) : `{{${token}}}`,
  );
}
