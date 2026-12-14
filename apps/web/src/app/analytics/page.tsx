"use client";

import React, { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

type TabId = "overview" | "products" | "hourly" | "cashiers" | "outlets";

interface OverviewRes {
  kpis: {
    billCount: number;
    grandTotalPaise: string;
    avgOrderValuePaise: string;
    salesGrowthBps: number | null;
    wastageCostPaise: string;
    repeatRateBps: number;
    discountsPaise: string;
    refundsPaise: string;
  };
  channelSplit: {
    onlineSalesPaise: string;
    onlineBillCount: number;
    offlinePosSalesPaise: string;
    offlineBillCount: number;
  };
  paymentMethods: Record<string, string>;
  dailySeries: Array<{ date: string; bills: number; grandTotalPaise: string }>;
}

interface ProductsRes {
  products: Array<{
    productId: string;
    nameI18n: Record<string, string>;
    quantitySold: number;
    revenuePaise: string;
  }>;
  categories: Array<{
    categoryId: string;
    nameI18n: Record<string, string>;
    quantitySold: number;
    revenuePaise: string;
  }>;
}

interface HourlyRes {
  peakHour: string | null;
  hourly: Array<{ hour: number; label: string; billCount: number; salesPaise: string }>;
}

interface CashiersRes {
  cashiers: Array<{
    userId: string;
    fullName: string;
    billsFinalized: number;
    voidedBills: number;
    netSalesPaise: string;
    discountsAppliedPaise: string;
  }>;
}

interface OutletsRes {
  outlets: Array<{
    outletId: string;
    outletName: string;
    outletCode: string;
    billCount: number;
    onlineOrderCount: number;
    grandTotalPaise: string;
    expensesPaise: string;
    avgOrderValuePaise: string;
  }>;
}

export default function AnalyticsPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [tab, setTab] = useState<TabId>("overview");
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [overview, setOverview] = useState<OverviewRes | null>(null);
  const [products, setProducts] = useState<ProductsRes | null>(null);
  const [hourly, setHourly] = useState<HourlyRes | null>(null);
  const [cashiers, setCashiers] = useState<CashiersRes | null>(null);
  const [outlets, setOutlets] = useState<OutletsRes | null>(null);
  const [error, setError] = useState("");

  const fmt = (p: string | undefined) =>
    formatCurrency(Number(p || "0") / 100, locale);
  const localName = (m: Record<string, string> | undefined) =>
    (m && (m[locale] || m["en-IN"] || Object.values(m)[0])) || "";

  const loadAll = useCallback(async (oid: string, from: string, to: string) => {
    setError("");
    try {
      const qs = `outletId=${oid}&from=${from}&to=${to}`;
      const [ov, pr, hr, cs, ot] = await Promise.all([
        apiRequest<OverviewRes>(`/api/v1/analytics/overview?${qs}`),
        apiRequest<ProductsRes>(`/api/v1/analytics/products?${qs}`),
        apiRequest<HourlyRes>(`/api/v1/analytics/hourly?${qs}`),
        apiRequest<CashiersRes>(`/api/v1/analytics/cashiers?${qs}`),
        apiRequest<OutletsRes>(`/api/v1/analytics/outlets?from=${from}&to=${to}`),
      ]);
      setOverview(ov);
      setProducts(pr);
      setHourly(hr);
      setCashiers(cs);
      setOutlets(ot);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load analytics");
    }
  }, []);

  useEffect(() => {
    (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) {
        setOutletId(oid);
        await loadAll(oid, fromDate, toDate);
      }
    })();
  }, [loadAll, fromDate, toDate]);

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">{t("analytics.title")}</h1>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <span className="text-xs text-slate-500">→</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          {(
            [
              ["overview", t("analytics.tabOverview")],
              ["products", t("analytics.tabProducts")],
              ["hourly", t("analytics.tabHourly")],
              ["cashiers", t("analytics.tabCashiers")],
              ["outlets", t("analytics.tabOutlets")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold ${
                tab === id
                  ? "bg-brand text-white"
                  : "bg-white text-slate-700 hover:bg-slate-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "overview" && overview && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{t("analytics.totalBills")}</div>
                <div className="mt-1 text-xl font-bold text-slate-900">
                  {overview.kpis.billCount}
                </div>
                <div className="mt-1 text-xs text-slate-600">
                  Total: {fmt(overview.kpis.grandTotalPaise)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{t("analytics.avgOrderValue")}</div>
                <div className="mt-1 text-xl font-bold text-slate-900">
                  {fmt(overview.kpis.avgOrderValuePaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Discounts: {fmt(overview.kpis.discountsPaise)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{t("analytics.onlineVsPos")}</div>
                <div className="mt-1 text-sm font-bold text-slate-900">
                  Online: {fmt(overview.channelSplit.onlineSalesPaise)} (
                  {overview.channelSplit.onlineBillCount})
                </div>
                <div className="text-xs text-slate-600">
                  POS: {fmt(overview.channelSplit.offlinePosSalesPaise)} (
                  {overview.channelSplit.offlineBillCount})
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{t("analytics.wastageCost")}</div>
                <div className="mt-1 text-xl font-bold text-amber-700">
                  {fmt(overview.kpis.wastageCostPaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {t("analytics.repeatRate")}: {(overview.kpis.repeatRateBps / 100).toFixed(1)}%
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="text-sm font-bold text-slate-900">Daily Sales Trend</h2>
              {overview.dailySeries.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">{t("analytics.noData")}</p>
              ) : (
                <div className="mt-3 space-y-1.5 text-xs">
                  {overview.dailySeries.map((d) => (
                    <div
                      key={d.date}
                      className="flex items-center justify-between rounded bg-slate-50 px-3 py-2"
                    >
                      <span className="font-mono font-semibold text-slate-700">{d.date}</span>
                      <span>{d.bills} bills</span>
                      <span className="font-bold text-slate-900">{fmt(d.grandTotalPaise)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "products" && products && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="text-sm font-bold text-slate-900">Product Performance</h2>
              <div className="mt-3 space-y-1.5 text-xs">
                {products.products.length === 0 ? (
                  <p className="text-slate-500">{t("analytics.noData")}</p>
                ) : (
                  products.products.map((p) => (
                    <div
                      key={p.productId}
                      className="flex items-center justify-between rounded bg-slate-50 px-3 py-2"
                    >
                      <span className="font-semibold text-slate-800">{localName(p.nameI18n)}</span>
                      <span>{p.quantitySold} sold</span>
                      <span className="font-bold">{fmt(p.revenuePaise)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="text-sm font-bold text-slate-900">Category Performance</h2>
              <div className="mt-3 space-y-1.5 text-xs">
                {products.categories.length === 0 ? (
                  <p className="text-slate-500">{t("analytics.noData")}</p>
                ) : (
                  products.categories.map((c) => (
                    <div
                      key={c.categoryId}
                      className="flex items-center justify-between rounded bg-slate-50 px-3 py-2"
                    >
                      <span className="font-semibold text-slate-800">{localName(c.nameI18n)}</span>
                      <span>{c.quantitySold} sold</span>
                      <span className="font-bold">{fmt(c.revenuePaise)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "hourly" && hourly && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Hourly Sales (IST)</h2>
              <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-brand">
                {t("analytics.peakHour")}: {hourly.peakHour ?? "—"}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-6">
              {hourly.hourly
                .filter((h) => h.billCount > 0)
                .map((h) => (
                  <div key={h.hour} className="rounded-lg bg-slate-50 p-2.5 text-xs">
                    <div className="font-mono font-bold text-slate-700">{h.label}</div>
                    <div className="mt-1 font-semibold text-slate-900">{fmt(h.salesPaise)}</div>
                    <div className="text-[11px] text-slate-500">{h.billCount} bills</div>
                  </div>
                ))}
              {hourly.hourly.every((h) => h.billCount === 0) && (
                <p className="col-span-full text-xs text-slate-500">{t("analytics.noData")}</p>
              )}
            </div>
          </div>
        )}

        {tab === "cashiers" && cashiers && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-bold text-slate-900">Cashier Accountability</h2>
            <div className="mt-3 space-y-2 text-xs">
              {cashiers.cashiers.length === 0 ? (
                <p className="text-slate-500">{t("analytics.noData")}</p>
              ) : (
                cashiers.cashiers.map((c) => (
                  <div
                    key={c.userId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-3 py-2"
                  >
                    <span className="font-bold text-slate-800">{c.fullName}</span>
                    <span>
                      Bills: {c.billsFinalized} · Voids: {c.voidedBills}
                    </span>
                    <span>Discounts: {fmt(c.discountsAppliedPaise)}</span>
                    <span className="font-bold text-slate-900">{fmt(c.netSalesPaise)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "outlets" && outlets && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 text-sm font-bold text-slate-900">
              Multi-Outlet Comparison ({outletId ? "Authorized Branches" : "All"})
            </h2>
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Outlet</th>
                  <th className="px-3 py-2">Bills</th>
                  <th className="px-3 py-2">Online Orders</th>
                  <th className="px-3 py-2">Total Sales</th>
                  <th className="px-3 py-2">AOV</th>
                  <th className="px-3 py-2">Expenses</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {outlets.outlets.map((o) => (
                  <tr key={o.outletId}>
                    <td className="px-3 py-2 font-bold text-slate-900">
                      {o.outletName} ({o.outletCode})
                    </td>
                    <td className="px-3 py-2">{o.billCount}</td>
                    <td className="px-3 py-2">{o.onlineOrderCount}</td>
                    <td className="px-3 py-2 font-semibold">{fmt(o.grandTotalPaise)}</td>
                    <td className="px-3 py-2">{fmt(o.avgOrderValuePaise)}</td>
                    <td className="px-3 py-2 text-red-700">{fmt(o.expensesPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
