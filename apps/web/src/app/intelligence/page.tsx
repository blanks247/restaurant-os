"use client";

import React, { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import {
  API_BASE,
  apiRequest,
  ensureActiveOutletId,
  getSessionToken,
} from "../../lib/api";

interface HealthData {
  status: string;
  overallScore: number;
  grade: string;
  components: {
    foodCostScore: number;
    operatingMarginScore: number;
    wastageControlScore: number;
    inventoryHealthScore: number;
    customerRetentionScore: number;
  };
  recommendations: string[];
}

interface ForecastData {
  dataSufficiency: string;
  horizonDays: number;
  historicalDaysUsed: number;
  projectedTotalSalesPaise: string;
  projectedDailyAvgSalesPaise: string;
  projectedDailyAvgBills: number;
  trendDirection: string;
  basisExplanation: string;
  disclaimer: string;
}

interface InsightsData {
  bestSelling: Array<{
    productId: string;
    nameI18n: Record<string, string>;
    quantitySold: number;
    revenuePaise: string;
  }>;
  slowMoving: Array<{
    productId: string;
    nameI18n: Record<string, string>;
    quantitySold: number;
    revenuePaise: string;
  }>;
  dayOfWeekSales: Array<{ day: string; billCount: number; salesPaise: string }>;
  topWastedIngredients: Array<{
    itemId: string;
    nameI18n: Record<string, string>;
    totalCostPaise: string;
  }>;
  supplierPriceAnomalies: Array<{
    itemId: string;
    itemName: string;
    supplierName: string;
    changeBps: number;
  }>;
}

export default function IntelligencePage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [horizonDays, setHorizonDays] = useState("7");
  const [health, setHealth] = useState<HealthData | null>(null);
  const [forecast, setForecast] = useState<ForecastData | null>(null);
  const [insights, setInsights] = useState<InsightsData | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const fmt = (p: string | undefined) =>
    formatCurrency(Number(p || "0") / 100, locale);
  const localName = (m: Record<string, string> | undefined) =>
    (m && (m[locale] || m["en-IN"] || Object.values(m)[0])) || "";

  const translateDay = (day: string) => {
    const map: Record<string, string> = {
      Sun: t("bi.daySun"),
      Mon: t("bi.dayMon"),
      Tue: t("bi.dayTue"),
      Wed: t("bi.dayWed"),
      Thu: t("bi.dayThu"),
      Fri: t("bi.dayFri"),
      Sat: t("bi.daySat"),
    };
    return map[day] ?? day;
  };

  const translateSufficiency = (status: string) => {
    if (status === "SUFFICIENT") return t("bi.statusSufficient");
    if (status === "LIMITED") return t("bi.statusLimited");
    if (status === "INSUFFICIENT" || status === "INSUFFICIENT_DATA") {
      return t("bi.statusInsufficient");
    }
    return status;
  };

  const translateTrend = (trend: string) => {
    if (trend === "UP") return t("bi.trendUp");
    if (trend === "DOWN") return t("bi.trendDown");
    if (trend === "FLAT") return t("bi.trendFlat");
    return trend;
  };

  const loadAll = useCallback(async (oid: string, horizon: string) => {
    setError("");
    try {
      const [h, f, i] = await Promise.all([
        apiRequest<HealthData>(`/api/v1/bi/health-score?outletId=${oid}`),
        apiRequest<ForecastData>(
          `/api/v1/bi/forecast?outletId=${oid}&horizonDays=${horizon}`,
        ),
        apiRequest<InsightsData>(`/api/v1/bi/deep-insights?outletId=${oid}`),
      ]);
      setHealth(h);
      setForecast(f);
      setInsights(i);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load intelligence");
    }
  }, []);

  useEffect(() => {
    (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) {
        setOutletId(oid);
        await loadAll(oid, horizonDays);
      }
    })();
  }, [loadAll, horizonDays]);

  async function handleDownloadPdf() {
    setError("");
    try {
      const token = getSessionToken();
      const res = await fetch(
        `${API_BASE}/api/v1/bi/executive-summary/pdf?outletId=${outletId}`,
        {
          credentials: "include",
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(outletId ? { "X-Outlet-Id": outletId } : {}),
          },
        },
      );
      if (!res.ok) throw new Error(`PDF download failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `restaurantos-executive-summary.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(t("bi.pdfDownloaded"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "PDF export failed");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">{t("bi.title")}</h1>
          <div className="flex items-center gap-2">
            <select
              value={horizonDays}
              onChange={(e) => setHorizonDays(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
            >
              <option value="7">{t("bi.forecast7d")}</option>
              <option value="14">{t("bi.forecast14d")}</option>
              <option value="30">{t("bi.forecast30d")}</option>
            </select>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="rounded-lg border border-brand px-3 py-1.5 text-xs font-semibold text-brand hover:bg-orange-50"
            >
              {t("bi.downloadPdf")}
            </button>
          </div>
        </div>

        {notice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Health Score */}
          {health && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">
                  {t("bi.healthScore")}
                </h2>
                <span className="rounded-full bg-orange-50 px-3 py-1 text-sm font-bold text-brand">
                  {health.status === "COMPUTED"
                    ? `${health.overallScore}/100 (${t("bi.gradeLabel")} ${health.grade})`
                    : t("bi.statusInsufficientData")}
                </span>
              </div>
              {health.status === "COMPUTED" && (
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                  <div className="rounded bg-slate-50 p-2">
                    {t("bi.compFoodCost")}: <strong>{health.components.foodCostScore}</strong>
                  </div>
                  <div className="rounded bg-slate-50 p-2">
                    {t("bi.compOpMargin")}: <strong>{health.components.operatingMarginScore}</strong>
                  </div>
                  <div className="rounded bg-slate-50 p-2">
                    {t("bi.compWastage")}: <strong>{health.components.wastageControlScore}</strong>
                  </div>
                  <div className="rounded bg-slate-50 p-2">
                    {t("bi.compInventory")}: <strong>{health.components.inventoryHealthScore}</strong>
                  </div>
                  <div className="rounded bg-slate-50 p-2">
                    {t("bi.compRetention")}: <strong>{health.components.customerRetentionScore}</strong>
                  </div>
                </div>
              )}
              <ul className="space-y-1 text-xs text-slate-700">
                {health.recommendations.map((r, i) => (
                  <li key={i}>• {r}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Explainable Forecast */}
          {forecast && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">
                  {t("bi.forecastTitle")} ({forecast.horizonDays}
                  {t("bi.daysShort")})
                </h2>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                  {t("bi.dataLabel")}: {translateSufficiency(forecast.dataSufficiency)} ·{" "}
                  {t("bi.trendLabel")}: {translateTrend(forecast.trendDirection)}
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900">
                {fmt(forecast.projectedTotalSalesPaise)}
              </div>
              <div className="text-xs text-slate-600">
                {t("bi.dailyAvg")}: {fmt(forecast.projectedDailyAvgSalesPaise)} ·{" "}
                {forecast.projectedDailyAvgBills} {t("bi.billsPerDay")}
              </div>
              <p className="text-xs text-slate-600">{forecast.basisExplanation}</p>
              <div className="rounded bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
                {forecast.disclaimer}
              </div>
            </div>
          )}
        </div>

        {insights && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900">{t("bi.bestSellers")}</h3>
              <div className="mt-2 space-y-1.5 text-xs">
                {insights.bestSelling.length === 0 ? (
                  <p className="text-slate-500">{t("bi.noSalesYet")}</p>
                ) : (
                  insights.bestSelling.map((p) => (
                    <div
                      key={p.productId}
                      className="flex justify-between rounded bg-slate-50 px-2.5 py-1.5"
                    >
                      <span className="font-semibold">{localName(p.nameI18n)}</span>
                      <span>
                        {p.quantitySold} · {fmt(p.revenuePaise)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900">{t("bi.slowMovers")}</h3>
              <div className="mt-2 space-y-1.5 text-xs">
                {insights.slowMoving.length === 0 ? (
                  <p className="text-slate-500">{t("bi.noSalesYet")}</p>
                ) : (
                  insights.slowMoving.map((p) => (
                    <div
                      key={p.productId}
                      className="flex justify-between rounded bg-slate-50 px-2.5 py-1.5"
                    >
                      <span className="font-semibold">{localName(p.nameI18n)}</span>
                      <span>
                        {p.quantitySold} · {fmt(p.revenuePaise)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900">{t("bi.dayOfWeek")}</h3>
              <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs">
                {insights.dayOfWeekSales.map((d) => (
                  <div
                    key={d.day}
                    className="flex justify-between rounded bg-slate-50 px-2 py-1.5"
                  >
                    <span className="font-semibold">{translateDay(d.day)}</span>
                    <span>{fmt(d.salesPaise)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
