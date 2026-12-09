"use client";

import React, { useEffect, useState } from "react";
import { formatCurrency, microUnitsToDisplay } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { Phase6Nav } from "../../components/phase6-nav";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

interface SuggestionRow {
  itemId: string;
  sku: string;
  nameI18n: Record<string, string>;
  baseUnit: string;
  onHandMicro: string;
  pendingPoMicro: string;
  recommendedMicro: string;
  expectedStockAfterMicro: string;
  estimatedCostPaise: string;
  preferredSupplier: { name: string; leadTimeDays: number } | null;
  reason: string;
}

export default function ReorderSuggestionsPage() {
  const { locale, t } = useLocale();
  const [suggestions, setSuggestions] = useState<SuggestionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const localName = (m: Record<string, string>) =>
    m[locale] || m["en-IN"] || Object.values(m)[0] || "";

  useEffect(() => {
    (async () => {
      try {
        const oid = await ensureActiveOutletId();
        if (!oid) return;
        const res = await apiRequest<{ suggestions: SuggestionRow[] }>(
          `/api/v1/reorder-suggestions?outletId=${oid}`,
        );
        setSuggestions(res.suggestions);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load reorder suggestions");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-4">
        <Phase6Nav />
        <h1 className="text-2xl font-bold text-slate-900">
          {t("procurement.reorderTitle")}
        </h1>
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
          {t("procurement.reorderDisclaimer")}
        </div>
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="space-y-3">
          {loading ? (
            <div className="text-sm text-slate-500">Loading...</div>
          ) : suggestions.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
              All tracked items are currently above minimum stock and lead-time demand thresholds.
            </div>
          ) : (
            suggestions.map((s) => (
              <div
                key={s.itemId}
                className="rounded-xl border border-slate-200 bg-white p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-bold text-slate-500">
                      {s.sku}
                    </span>
                    <span className="ml-2 text-base font-bold text-slate-900">
                      {localName(s.nameI18n)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="rounded-lg bg-orange-50 px-3 py-1 text-sm font-bold text-brand">
                      {t("procurement.recommendedQty")}:{" "}
                      {microUnitsToDisplay(s.recommendedMicro)} {s.baseUnit}
                    </span>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 text-xs text-slate-600 sm:grid-cols-3">
                  <div>
                    {t("procurement.preferredSupplier")}:{" "}
                    <strong>
                      {s.preferredSupplier
                        ? `${s.preferredSupplier.name} (${s.preferredSupplier.leadTimeDays}d lead)`
                        : "Unassigned"}
                    </strong>
                  </div>
                  <div>
                    {t("procurement.estimatedCost")}:{" "}
                    <strong>
                      {formatCurrency(Number(s.estimatedCostPaise || "0") / 100, locale)}
                    </strong>
                  </div>
                  <div>
                    Expected Stock After:{" "}
                    <strong>
                      {microUnitsToDisplay(s.expectedStockAfterMicro)} {s.baseUnit}
                    </strong>
                  </div>
                </div>
                <div className="mt-2 rounded bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
                  {s.reason}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </AppShell>
  );
}
