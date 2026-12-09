"use client";

import React, { useCallback, useEffect, useState } from "react";
import { generateUuidV7 } from "@restaurant-os/offline";
import {
  formatCurrency,
  microUnitsToDisplay,
  quantityToMicroUnits,
} from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { Phase6Nav } from "../../components/phase6-nav";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

interface GrnRow {
  id: string;
  grnNumber: string;
  grandTotalPaise: string;
  receivedAt: string;
  supplier: { name: string };
  purchaseOrder: { poNumber: string } | null;
  items: Array<{
    id: string;
    receivedMicro: string;
    rejectedMicro: string;
    unitCostPaise: string;
    batchNumber: string | null;
    item: { nameI18n: Record<string, string>; baseUnit: string };
  }>;
}

export default function GrnPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [grns, setGrns] = useState<GrnRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [pos, setPos] = useState<Array<{ id: string; poNumber: string; status: string; supplier: { id: string } }>>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; nameI18n: Record<string, string> }>>([]);

  const [purchaseOrderId, setPurchaseOrderId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [itemId, setItemId] = useState("");
  const [receivedQty, setReceivedQty] = useState("5000");
  const [rejectedQty, setRejectedQty] = useState("0");
  const [unitCostPaise, setUnitCostPaise] = useState("26");
  const [batchNumber, setBatchNumber] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const localName = (m: Record<string, string>) =>
    m[locale] || m["en-IN"] || Object.values(m)[0] || "";

  const load = useCallback(async (oid: string) => {
    try {
      const [gRes, supRes, poRes, invRes] = await Promise.all([
        apiRequest<{
          grns: GrnRow[];
          pagination?: { nextCursor: string | null };
        }>(`/api/v1/grn?outletId=${oid}&limit=25`),
        apiRequest<{ suppliers: Array<{ id: string; name: string }> }>("/api/v1/suppliers"),
        apiRequest<{ purchaseOrders: Array<{ id: string; poNumber: string; status: string; supplier: { id: string } }> }>(
          `/api/v1/purchase-orders?outletId=${oid}`,
        ),
        apiRequest<{ items: Array<{ id: string; sku: string; nameI18n: Record<string, string> }> }>(
          `/api/v1/inventory/items?outletId=${oid}`,
        ),
      ]);
      setGrns(gRes.grns);
      setNextCursor(gRes.pagination?.nextCursor ?? null);
      setSuppliers(supRes.suppliers);
      setPos(
        poRes.purchaseOrders.filter(
          (p) => p.status === "APPROVED" || p.status === "PARTIALLY_RECEIVED",
        ),
      );
      setItems(invRes.items);
      if (supRes.suppliers[0]) setSupplierId((p) => p || supRes.suppliers[0].id);
      if (invRes.items[0]) setItemId((p) => p || invRes.items[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load GRNs");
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

  async function handlePostGrn(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !supplierId || !itemId) return;
    setError("");
    try {
      const res = await apiRequest<{ recalculatedRecipes: number }>("/api/v1/grn", {
        method: "POST",
        body: {
          outletId,
          supplierId,
          purchaseOrderId: purchaseOrderId || undefined,
          idempotencyKey: generateUuidV7(),
          items: [
            {
              itemId,
              receivedMicro: quantityToMicroUnits(Number(receivedQty), 1).toString(),
              rejectedMicro: quantityToMicroUnits(Number(rejectedQty) || 0, 1).toString(),
              unitCostPaise: String(Math.round(Number(unitCostPaise) || 0)),
              batchNumber: batchNumber.trim() || undefined,
            },
          ],
        },
      });
      setBatchNumber("");
      setNotice(
        `GRN posted! WAC updated & ${res.recalculatedRecipes} affected recipe(s) recalculated.`,
      );
      await load(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to post GRN");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <Phase6Nav />
        <h1 className="text-2xl font-bold text-slate-900">{t("procurement.grnTitle")}</h1>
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
          onSubmit={handlePostGrn}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4"
        >
          <select
            value={purchaseOrderId}
            onChange={(e) => {
              setPurchaseOrderId(e.target.value);
              const matched = pos.find((p) => p.id === e.target.value);
              if (matched) setSupplierId(matched.supplier.id);
            }}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Direct Purchase (No PO)</option>
            {pos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.poNumber} ({p.status})
              </option>
            ))}
          </select>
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
            placeholder="Batch # (optional)"
            value={batchNumber}
            onChange={(e) => setBatchNumber(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="number"
            placeholder="Received Qty"
            value={receivedQty}
            onChange={(e) => setReceivedQty(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="number"
            placeholder="Rejected Qty"
            value={rejectedQty}
            onChange={(e) => setRejectedQty(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="number"
            placeholder="Rate (paise/base unit)"
            value={unitCostPaise}
            onChange={(e) => setUnitCostPaise(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
          >
            {t("procurement.postGrn")}
          </button>
        </form>

        <div className="space-y-3">
          {grns.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
              {t("procurement.emptyState")}
            </div>
          ) : (
            grns.map((g) => (
              <div key={g.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-sm font-bold">
                    {g.grnNumber} · {g.supplier.name}
                    {g.purchaseOrder && (
                      <span className="ml-2 rounded bg-blue-50 px-2 py-0.5 text-xs text-blue-700">
                        {g.purchaseOrder.poNumber}
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-bold text-slate-900">
                    {formatCurrency(Number(g.grandTotalPaise || "0") / 100, locale)}
                  </div>
                </div>
                <div className="mt-2 space-y-1 text-xs text-slate-600">
                  {g.items.map((l) => (
                    <div key={l.id}>
                      {localName(l.item.nameI18n)}: Received{" "}
                      <strong>
                        {microUnitsToDisplay(l.receivedMicro)} {l.item.baseUnit}
                      </strong>
                      {BigInt(l.rejectedMicro || "0") > 0n
                        ? ` (Rejected: ${microUnitsToDisplay(l.rejectedMicro)})`
                        : ""}
                      {l.batchNumber ? ` · Batch ${l.batchNumber}` : ""}
                    </div>
                  ))}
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
                    grns: GrnRow[];
                    pagination?: { nextCursor: string | null };
                  }>(`/api/v1/grn?outletId=${outletId}&limit=25&cursor=${encodeURIComponent(nextCursor)}`);
                  setGrns((prev) => [...prev, ...more.grns]);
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
