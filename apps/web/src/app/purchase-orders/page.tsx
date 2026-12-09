"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  formatCurrency,
  microUnitsToDisplay,
  quantityToMicroUnits,
} from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { Phase6Nav } from "../../components/phase6-nav";
import { API_BASE, apiRequest, ensureActiveOutletId, getSessionToken } from "../../lib/api";

interface PoRow {
  id: string;
  poNumber: string;
  status: string;
  grandTotalPaise: string;
  supplier: { id: string; code: string; name: string };
  items: Array<{
    id: string;
    orderedMicro: string;
    receivedMicro: string;
    unitCostPaise: string;
    item: { id: string; sku: string; nameI18n: Record<string, string>; baseUnit: string };
  }>;
}

export default function PurchaseOrdersPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [pos, setPos] = useState<PoRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string; code: string }>>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; nameI18n: Record<string, string> }>>([]);
  const [supplierId, setSupplierId] = useState("");
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("5000");
  const [unitCostPaise, setUnitCostPaise] = useState("24");
  const [taxRatePct, setTaxRatePct] = useState("5");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const localName = (m: Record<string, string>) =>
    m[locale] || m["en-IN"] || Object.values(m)[0] || "";

  const load = useCallback(async (oid: string) => {
    try {
      const [poRes, supRes, invRes] = await Promise.all([
        apiRequest<{
          purchaseOrders: PoRow[];
          pagination?: { hasMore: boolean; nextCursor: string | null };
        }>(`/api/v1/purchase-orders?outletId=${oid}&limit=25`),
        apiRequest<{ suppliers: Array<{ id: string; name: string; code: string }> }>("/api/v1/suppliers"),
        apiRequest<{ items: Array<{ id: string; sku: string; nameI18n: Record<string, string> }> }>(
          `/api/v1/inventory/items?outletId=${oid}`,
        ),
      ]);
      setPos(poRes.purchaseOrders);
      setNextCursor(poRes.pagination?.nextCursor ?? null);
      setSuppliers(supRes.suppliers);
      setItems(invRes.items);
      if (supRes.suppliers[0]) setSupplierId((p) => p || supRes.suppliers[0].id);
      if (invRes.items[0]) setItemId((p) => p || invRes.items[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load POs");
    }
  }, []);

  useEffect(() => {
    (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) {
        setOutletId(oid);
        await load(oid);
      }
    })();
  }, [load]);

  async function handleCreatePo(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !supplierId || !itemId) return;
    setError("");
    try {
      await apiRequest("/api/v1/purchase-orders", {
        method: "POST",
        body: {
          outletId,
          supplierId,
          items: [
            {
              itemId,
              orderedMicro: quantityToMicroUnits(Number(qty), 1).toString(),
              unitCostPaise: String(Math.round(Number(unitCostPaise) || 0)),
              taxRateBps: Math.round((Number(taxRatePct) || 0) * 100),
            },
          ],
        },
      });
      setNotice("Purchase order created.");
      await load(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create PO");
    }
  }

  async function handleAction(poId: string, action: "submit" | "approve") {
    setError("");
    try {
      await apiRequest(`/api/v1/purchase-orders/${poId}/${action}`, {
        method: "POST",
        body: {},
      });
      setNotice(`PO ${action} succeeded.`);
      await load(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : `PO ${action} failed`);
    }
  }

  async function handleDownloadPdf(poId: string, poNumber: string) {
    setError("");
    try {
      const token = getSessionToken();
      const res = await fetch(`${API_BASE}/api/v1/purchase-orders/${poId}/pdf`, {
        method: "GET",
        credentials: "include",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(outletId ? { "X-Outlet-Id": outletId } : {}),
        },
      });
      if (!res.ok) {
        throw new Error(`PDF generation failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${poNumber}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNotice(`Downloaded GST PDF for ${poNumber}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download GST PO PDF");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <Phase6Nav />
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-slate-900">{t("procurement.poTitle")}</h1>
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {t("procurement.printPo")}
          </button>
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

        <form
          onSubmit={handleCreatePo}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-6"
        >
          <select
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} - {s.name}
              </option>
            ))}
          </select>
          <select
            value={itemId}
            onChange={(e) => setItemId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.sku} - {localName(i.nameI18n)}
              </option>
            ))}
          </select>
          <input
            type="number"
            placeholder="Ordered Qty"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="number"
            placeholder="Unit cost (paise)"
            value={unitCostPaise}
            onChange={(e) => setUnitCostPaise(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="number"
            placeholder="GST %"
            value={taxRatePct}
            onChange={(e) => setTaxRatePct(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
          >
            {t("procurement.createPo")}
          </button>
        </form>

        <div className="space-y-3">
          {pos.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
              {t("procurement.emptyState")}
            </div>
          ) : (
            pos.map((po) => (
              <div
                key={po.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"
              >
                <div>
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {po.poNumber}
                    <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                      {po.status}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-600">
                    {po.supplier.name} · Total:{" "}
                    <strong>
                      {formatCurrency(Number(po.grandTotalPaise || "0") / 100, locale)}
                    </strong>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {po.items.map((l) => (
                      <span key={l.id} className="mr-3">
                        {localName(l.item.nameI18n)}:{" "}
                        {microUnitsToDisplay(l.receivedMicro)}/
                        {microUnitsToDisplay(l.orderedMicro)} {l.item.baseUnit}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadPdf(po.id, po.poNumber)}
                    className="rounded-lg border border-brand px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand/5"
                  >
                    {t("procurement.downloadGstPdf")}
                  </button>
                  {po.status === "DRAFT" && (
                    <button
                      type="button"
                      onClick={() => handleAction(po.id, "submit")}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
                    >
                      {t("procurement.submitPo")}
                    </button>
                  )}
                  {(po.status === "DRAFT" || po.status === "PENDING_APPROVAL") && (
                    <button
                      type="button"
                      onClick={() => handleAction(po.id, "approve")}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      {t("procurement.approvePo")}
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
          {nextCursor && (
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={async () => {
                  const more = await apiRequest<{
                    purchaseOrders: PoRow[];
                    pagination?: { nextCursor: string | null };
                  }>(`/api/v1/purchase-orders?outletId=${outletId}&limit=25&cursor=${encodeURIComponent(nextCursor)}`);
                  setPos((prev) => [...prev, ...more.purchaseOrders]);
                  setNextCursor(more.pagination?.nextCursor ?? null);
                }}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {t("procurement.loadMore")}
              </button>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
