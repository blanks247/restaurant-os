"use client";

import React, { useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { Phase6Nav } from "../../components/phase6-nav";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

interface CostItem {
  recipeId: string;
  nameI18n: Record<string, string>;
  ingredientCostPaise: string;
  packagingCostPaise: string;
  laborCostPaise: string;
  totalRecipeCostPaise: string;
  sellingPricePaise: string;
  foodCostBps: number;
  contributionMarginPaise: string;
  contributionMarginBps: number;
  isLowMarginAlert: boolean;
  unitsSold30d: number;
  menuEngineeringQuadrant: "STAR" | "PLOWHORSE" | "PUZZLE" | "DOG";
}

export default function FoodCostingPage() {
  const { locale, t } = useLocale();
  const [items, setItems] = useState<CostItem[]>([]);
  const [disclaimer, setDisclaimer] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const localName = (m: Record<string, string>) =>
    m[locale] || m["en-IN"] || Object.values(m)[0] || "";
  const fmt = (p: string) => formatCurrency(Number(p || "0") / 100, locale);

  useEffect(() => {
    (async () => {
      try {
        const oid = await ensureActiveOutletId();
        if (!oid) return;
        const res = await apiRequest<{ disclaimer: string; items: CostItem[] }>(
          `/api/v1/food-costing?outletId=${oid}`,
        );
        setItems(res.items);
        setDisclaimer(res.disclaimer);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load food costing");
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
          {t("recipes.foodCostingTitle")}
        </h1>
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-900">
          {t("recipes.notNetProfit")} {disclaimer}
        </div>
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">{t("recipes.product")}</th>
                <th className="px-4 py-3">Ingredients</th>
                <th className="px-4 py-3">Packaging</th>
                <th className="px-4 py-3">Labor</th>
                <th className="px-4 py-3">Total Cost</th>
                <th className="px-4 py-3">Selling Price</th>
                <th className="px-4 py-3">{t("recipes.foodCostPct")}</th>
                <th className="px-4 py-3">{t("recipes.contributionMargin")}</th>
                <th className="px-4 py-3">Menu Eng.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center text-slate-500">
                    Loading...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                    {t("recipes.noRecipes")}
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={row.recipeId} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {localName(row.nameI18n)}
                      {row.isLowMarginAlert && (
                        <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-800">
                          {t("recipes.lowMarginAlert")}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">{fmt(row.ingredientCostPaise)}</td>
                    <td className="px-4 py-3">{fmt(row.packagingCostPaise)}</td>
                    <td className="px-4 py-3">{fmt(row.laborCostPaise)}</td>
                    <td className="px-4 py-3 font-semibold">
                      {fmt(row.totalRecipeCostPaise)}
                    </td>
                    <td className="px-4 py-3">{fmt(row.sellingPricePaise)}</td>
                    <td className="px-4 py-3 font-semibold">
                      {(row.foodCostBps / 100).toFixed(2)}%
                    </td>
                    <td className="px-4 py-3 font-bold text-emerald-700">
                      {fmt(row.contributionMarginPaise)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-800">
                        {row.menuEngineeringQuadrant} ({row.unitsSold30d})
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
