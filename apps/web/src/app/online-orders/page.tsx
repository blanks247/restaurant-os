"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

type TabId = "orders" | "storefront" | "qr" | "profitability";

interface OnlineOrderRow {
  id: string;
  channel: string;
  status: string;
  customerName: string;
  customerPhone: string;
  grandTotalPaise: string;
  deliveryStatus: string;
  deliveryPartnerName: string | null;
  trackingToken: string;
  order?: { orderNumber: string };
}

interface TableRow {
  id: string;
  tableNumber: string;
  sectionName: string;
  qrToken: string | null;
}

interface ProfitRow {
  channel: string;
  orderCount: number;
  grossItemSalesPaise: string;
  discountsPaise: string;
  platformCommissionPaise: string;
  gatewayFeePaise: string;
  packagingCostPaise: string;
  deliveryCostPaise: string;
  refundsPaise: string;
  contributionMarginPaise: string;
  contributionMarginBps: number;
}

export default function OnlineOrdersStaffPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [tab, setTab] = useState<TabId>("orders");
  const [orders, setOrders] = useState<OnlineOrderRow[]>([]);
  const [tables, setTables] = useState<TableRow[]>([]);
  const [profit, setProfit] = useState<{ disclaimer: string; platforms: ProfitRow[] } | null>(null);
  const [slug, setSlug] = useState("chapter-gudivada");
  const [brandTitle, setBrandTitle] = useState("CHAPTER Cafe");
  const [zoneName, setZoneName] = useState("Gudivada Town (0-5km)");
  const [zoneFeeRupees, setZoneFeeRupees] = useState("30");
  const [coupons, setCoupons] = useState<
    Array<{ id: string; code: string; discountType: string; discountValue: number; isActive: boolean }>
  >([]);
  const [couponCode, setCouponCode] = useState("SAVE10");
  const [couponPct, setCouponPct] = useState("10");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const fmt = (p: string) => formatCurrency(Number(p || "0") / 100, locale);

  const loadAll = useCallback(async (oid: string) => {
    setError("");
    try {
      const [ordRes, cfgRes, tblRes, profRes, cpnRes] = await Promise.all([
        apiRequest<{ onlineOrders: OnlineOrderRow[] }>(
          `/api/v1/online-orders?outletId=${oid}&limit=25`,
        ),
        apiRequest<{ slug?: string; brandTitle?: string } | null>(
          `/api/v1/online-orders/storefront-config?outletId=${oid}`,
        ),
        apiRequest<TableRow[] | { tables?: TableRow[] }>(`/api/v1/tables?outletId=${oid}`),
        apiRequest<{ disclaimer: string; platforms: ProfitRow[] }>(
          `/api/v1/online-orders/profitability?outletId=${oid}`,
        ),
        apiRequest<{ coupons: Array<{ id: string; code: string; discountType: string; discountValue: number; isActive: boolean }> }>(
          `/api/v1/online-orders/coupons`,
        ).catch(() => ({ coupons: [] })),
      ]);
      setOrders(ordRes.onlineOrders);
      if (cfgRes?.slug) setSlug(cfgRes.slug);
      if (cfgRes?.brandTitle) setBrandTitle(cfgRes.brandTitle);
      setTables(Array.isArray(tblRes) ? tblRes : tblRes.tables ?? []);
      setProfit(profRes);
      setCoupons(cpnRes.coupons ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load online orders");
    }
  }, []);

  useEffect(() => {
    (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) {
        setOutletId(oid);
        await loadAll(oid);
      }
    })();
  }, [loadAll]);

  async function handleStatus(id: string, status: string) {
    setError("");
    try {
      await apiRequest(`/api/v1/online-orders/${id}/status`, {
        method: "PATCH",
        body: { status },
      });
      setNotice(`Order updated to ${status}`);
      await loadAll(outletId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Status update failed");
    }
  }

  async function handleSaveStorefront(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiRequest("/api/v1/online-orders/storefront-config", {
        method: "PUT",
        body: { outletId, slug, brandTitle },
      });
      setNotice(`Storefront saved! Live URL: /order/${slug}`);
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save storefront");
    }
  }

  async function handleCreateZone(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiRequest("/api/v1/online-orders/delivery-zones", {
        method: "POST",
        body: {
          outletId,
          name: zoneName,
          deliveryFeePaise: Math.round((Number(zoneFeeRupees) || 0) * 100),
          minOrderPaise: 10000,
          estimatedMinutes: 30,
        },
      });
      setNotice("Delivery zone created.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add zone");
    }
  }

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiRequest("/api/v1/online-orders/coupons", {
        method: "POST",
        body: {
          code: couponCode.trim().toUpperCase(),
          discountType: "PERCENT",
          discountValue: Math.round((Number(couponPct) || 10) * 100),
          minOrderPaise: 5000,
          maxDiscountPaise: 10000,
        },
      });
      setNotice(`Coupon ${couponCode.trim().toUpperCase()} created.`);
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create coupon");
    }
  }

  async function handleQr(tableId: string, action: "regenerate" | "revoke") {
    setError("");
    try {
      await apiRequest(`/api/v1/online-orders/tables/${tableId}/qr/${action}`, {
        method: "POST",
        body: {},
      });
      setNotice(`Table QR ${action}d.`);
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "QR update failed");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold text-slate-900">{t("online.title")}</h1>
          <Link
            href={`/order/${slug}`}
            className="rounded-lg border border-orange-300 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-brand"
          >
            Open Storefront (/order/{slug}) →
          </Link>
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

        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          {(
            [
              ["orders", t("online.tabOrders")],
              ["storefront", t("online.tabStorefront")],
              ["qr", t("online.tabQr")],
              ["profitability", t("online.tabProfitability")],
            ] as Array<[TabId, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
                tab === id ? "bg-brand text-white" : "bg-white text-slate-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "orders" && (
          <div className="space-y-3">
            {orders.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
                {t("procurement.emptyState")}
              </div>
            ) : (
              orders.map((o) => (
                <div
                  key={o.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"
                >
                  <div>
                    <div className="font-mono text-sm font-bold">
                      {o.order?.orderNumber || o.id.slice(0, 8)} ·{" "}
                      <span className="rounded bg-blue-50 px-2 py-0.5 text-xs text-blue-700">
                        {o.channel}
                      </span>{" "}
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-800">
                        {o.status}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-600">
                      {o.customerName} ({o.customerPhone}) · Total:{" "}
                      <strong>{fmt(o.grandTotalPaise)}</strong> · Delivery: {o.deliveryStatus}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(o.status === "RECEIVED" || o.status === "PAYMENT_CONFIRMED") && (
                      <button
                        type="button"
                        onClick={() => handleStatus(o.id, "ACCEPTED")}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Accept
                      </button>
                    )}
                    {o.status === "ACCEPTED" && (
                      <button
                        type="button"
                        onClick={() => handleStatus(o.id, "PREPARING")}
                        className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Preparing
                      </button>
                    )}
                    {o.status === "PREPARING" && (
                      <button
                        type="button"
                        onClick={() => handleStatus(o.id, "READY")}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Ready
                      </button>
                    )}
                    {o.status === "READY" && (
                      <button
                        type="button"
                        onClick={() => handleStatus(o.id, "DISPATCHED")}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Dispatch
                      </button>
                    )}
                    {o.status === "DISPATCHED" && (
                      <button
                        type="button"
                        onClick={() => handleStatus(o.id, "DELIVERED")}
                        className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Delivered
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "storefront" && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <form
              onSubmit={handleSaveStorefront}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
            >
              <h2 className="text-base font-bold">Storefront Configuration</h2>
              <input
                required
                placeholder="Slug (e.g. chapter-gudivada)"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                placeholder="Brand Title"
                value={brandTitle}
                onChange={(e) => setBrandTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                Save Storefront
              </button>
            </form>

            <form
              onSubmit={handleCreateZone}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
            >
              <h2 className="text-base font-bold">Add Delivery Zone</h2>
              <input
                required
                placeholder="Zone Name"
                value={zoneName}
                onChange={(e) => setZoneName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="number"
                placeholder="Delivery Fee (₹)"
                value={zoneFeeRupees}
                onChange={(e) => setZoneFeeRupees(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
              >
                + Add Zone
              </button>
            </form>

            <form
              onSubmit={handleCreateCoupon}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 lg:col-span-2"
            >
              <h2 className="text-base font-bold">Discount Coupons</h2>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  required
                  placeholder="Coupon Code (e.g. SAVE10)"
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  min="1"
                  max="80"
                  placeholder="Discount %"
                  value={couponPct}
                  onChange={(e) => setCouponPct(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white"
                >
                  + Create Coupon
                </button>
              </div>
              {coupons.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {coupons.map((c) => (
                    <span
                      key={c.id}
                      className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800"
                    >
                      {c.code} ({c.discountType === "PERCENT" ? `${c.discountValue / 100}%` : fmt(String(c.discountValue))})
                    </span>
                  ))}
                </div>
              )}
            </form>
          </div>
        )}

        {tab === "qr" && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tables.map((tbl) => (
              <div
                key={tbl.id}
                className="space-y-2 rounded-xl border border-slate-200 bg-white p-4"
              >
                <div className="font-bold text-slate-900">
                  {tbl.tableNumber} ({tbl.sectionName})
                </div>
                <div className="font-mono text-xs text-slate-500">
                  {tbl.qrToken ? `/qr/${tbl.qrToken}` : "QR Revoked / Inactive"}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {tbl.qrToken && (
                    <Link
                      href={`/qr/${tbl.qrToken}`}
                      className="rounded bg-orange-50 px-2.5 py-1 text-xs font-semibold text-brand"
                    >
                      Open QR Menu →
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => handleQr(tbl.id, "regenerate")}
                    className="rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold"
                  >
                    {t("online.regenerateQr")}
                  </button>
                  {tbl.qrToken && (
                    <button
                      type="button"
                      onClick={() => handleQr(tbl.id, "revoke")}
                      className="rounded border border-red-300 px-2.5 py-1 text-xs font-semibold text-red-700"
                    >
                      {t("online.revokeQr")}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "profitability" && profit && (
          <div className="space-y-3">
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-900">
              {profit.disclaimer}
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Channel</th>
                    <th className="px-4 py-3">Orders</th>
                    <th className="px-4 py-3">Gross Sales</th>
                    <th className="px-4 py-3">Commissions</th>
                    <th className="px-4 py-3">Gateway + Pkg + Del</th>
                    <th className="px-4 py-3">Refunds</th>
                    <th className="px-4 py-3">Contribution Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {profit.platforms.map((p) => (
                    <tr key={p.channel}>
                      <td className="px-4 py-3 font-bold">{p.channel}</td>
                      <td className="px-4 py-3">{p.orderCount}</td>
                      <td className="px-4 py-3">{fmt(p.grossItemSalesPaise)}</td>
                      <td className="px-4 py-3 text-red-700">
                        {fmt(p.platformCommissionPaise)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {fmt(
                          (
                            BigInt(p.gatewayFeePaise) +
                            BigInt(p.packagingCostPaise) +
                            BigInt(p.deliveryCostPaise)
                          ).toString(),
                        )}
                      </td>
                      <td className="px-4 py-3">{fmt(p.refundsPaise)}</td>
                      <td className="px-4 py-3 font-bold text-emerald-700">
                        {fmt(p.contributionMarginPaise)} ({(p.contributionMarginBps / 100).toFixed(1)}%)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
