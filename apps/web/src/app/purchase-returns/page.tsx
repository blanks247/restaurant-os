"use client";

import React, { useCallback, useEffect, useState } from "react";
import { generateUuidV7 } from "@restaurant-os/offline";
import { formatCurrency, quantityToMicroUnits } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { Phase6Nav } from "../../components/phase6-nav";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

interface ReturnRow {
  id: string;
  returnNumber: string;
  totalDebitPaise: string;
  reason: string;
  createdAt: string;
  supplier: { name: string };
}

export default function PurchaseReturnsPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [returns, setReturns] = useState<ReturnRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; nameI18n: Record<string, string> }>>([]);
  const [supplierId, setSupplierId] = useState("");
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("500");
  const [unitCostPaise, setUnitCostPaise] = useState("24");
  const [reason, setReason] = useState("Damaged delivery");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const localName = (m: Record<string, string>) =>
    m[locale] || m["en-IN"] || Object.values(m)[0] || "";

  const load = useCallback(async (oid: string) => {
    try {
      const [rRes, supRes, invRes] = await Promise.all([
        apiRequest<{
          returns: ReturnRow[];
          pagination?: { nextCursor: string | null };
        }>(`/api/v1/purchase-returns?outletId=${oid}&limit=25`),
        apiRequest<{ suppliers: Array<{ id: string; name: string }> }>("/api/v1/suppliers"),
        apiRequest<{ items: Array<{ id: string; sku: string; nameI18n: Record<string, string> }> }>(
          `/api/v1/inventory/items?outletId=${oid}`,
        ),
      ]);
      setReturns(rRes.returns);
      setNextCursor(rRes.pagination?.nextCursor ?? null);
      setSuppliers(supRes.suppliers);
      setItems(invRes.items);
      if (supRes.suppliers[0]) setSupplierId((p) => p || supRes.suppliers[0].id);
      if (invRes.items[0]) setItemId((p) => p || invRes.items[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load returns");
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

  async function handleCreateReturn(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !supplierId || !itemId) return;
    setError("");
    try {
      await apiRequest("/api/v1/purchase-returns", {
        method: "POST",
        body: {
          outletId,
          supplierId,
          reason: reason.trim(),
          idempotencyKey: generateUuidV7(),
          items: [
            {
              itemId,
              quantityMicro: quantityToMicroUnits(Number(qty), 1).toString(),
              unitCostPaise: String(Math.round(Number(unitCostPaise) || 0)),
            },
          ],
        },
      });
      setNotice("Purchase return posted and deducted from stock.");
      await load(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Return failed");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <Phase6Nav />
        <h1 className="text-2xl font-bold text-slate-900">
          {t("procurement.returnsTitle")}
        </h1>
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
          onSubmit={handleCreateReturn}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-6"
        >
          <select
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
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
            placeholder="Return Qty"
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
            required
            placeholder="Reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white"
          >
            {t("procurement.createReturn")}
          </button>
        </form>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Return #</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Debit Value</th>
                <th className="px-4 py-3">Reason</th>
                <th className="px-4 py-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {returns.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    {t("procurement.emptyState")}
                  </td>
                </tr>
              ) : (
                returns.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-mono text-xs font-bold">
                      {r.returnNumber}
                    </td>
                    <td className="px-4 py-3">{r.supplier.name}</td>
                    <td className="px-4 py-3 font-bold text-red-700">
                      {formatCurrency(Number(r.totalDebitPaise || "0") / 100, locale)}
                    </td>
                    <td className="px-4 py-3 text-xs">{r.reason}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {new Date(r.createdAt).toLocaleString(locale)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {nextCursor && (
          <div className="text-center">
            <button
              type="button"
              onClick={async () => {
                const more = await apiRequest<{
                  returns: ReturnRow[];
                  pagination?: { nextCursor: string | null };
                }>(`/api/v1/purchase-returns?outletId=${outletId}&limit=25&cursor=${encodeURIComponent(nextCursor)}`);
                setReturns((prev) => [...prev, ...more.returns]);
                setNextCursor(more.pagination?.nextCursor ?? null);
              }}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {t("procurement.loadMore")}
            </button>
          </div>
        )}
      </div>
    </AppShell>
  );
}
