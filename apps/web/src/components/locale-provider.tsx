"use client";

import React, { createContext, useContext, useState } from "react";
import { t as translate, LOCALE_LABELS } from "@restaurant-os/i18n";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type SupportedLocale } from "@restaurant-os/types";

interface LocaleContextValue {
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  initialLocale?: SupportedLocale;
  children: React.ReactNode;
}) {
  const [locale, setLocale] = useState<SupportedLocale>(initialLocale);

  return (
    <LocaleContext.Provider
      value={{
        locale,
        setLocale,
        t: (key, params) => translate(locale, key, params),
      }}
    >
      {children}
    </LocaleContext.Provider>
  );
}

export function useLocale() {
  const ctx = useContext(LocaleContext);
  if (!ctx) throw new Error("useLocale must be used inside LocaleProvider");
  return ctx;
}

export function LanguageSwitcher() {
  const { locale, setLocale } = useLocale();
  return (
    <div
      className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm"
      role="group"
      aria-label="Language switcher"
    >
      {SUPPORTED_LOCALES.map((loc) => (
        <button
          key={loc}
          type="button"
          onClick={() => setLocale(loc)}
          className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
            locale === loc
              ? "bg-brand text-white"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          {LOCALE_LABELS[loc]}
        </button>
      ))}
    </div>
  );
}
