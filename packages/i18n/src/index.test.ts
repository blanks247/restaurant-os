import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "@restaurant-os/types";
import { dictionaries, t } from "./index";

function flattenKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...flattenKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe("Multilingual i18n Key Parity (en-IN, hi-IN, te-IN)", () => {
  const baseKeys = flattenKeys(dictionaries["en-IN"] as unknown as Record<string, unknown>);

  it("ensures every supported locale has identical keys and non-empty values", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const localeKeys = flattenKeys(dictionaries[locale] as unknown as Record<string, unknown>);
      expect(localeKeys).toEqual(baseKeys);

      for (const key of localeKeys) {
        const val = t(locale, key);
        expect(val.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("interpolates dynamic variables in English, Hindi, and Telugu", () => {
    expect(t("en-IN", "app.syncing", { count: 4 })).toBe("Syncing 4 bills...");
    expect(t("hi-IN", "app.syncing", { count: 4 })).toContain("4");
    expect(t("te-IN", "app.syncing", { count: 4 })).toContain("4");
  });
});
