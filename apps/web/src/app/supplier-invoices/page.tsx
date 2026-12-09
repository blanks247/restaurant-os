"use client";

import React, { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { Phase6Nav } from "../../components/phase6-nav";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

interface InvRow {
  id: string;
  invoiceNumber: string;
  dueDate: string;
  totalPaise: string;
  debitAdjustmentPaise: string;
  paidPaise: string;
  status: string;
  supplier: { name: string };
  grn: { grnNumber: string } | null;
}

export default function SupplierInvoicesPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [invoices, setInvoices] = useState<InvRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [supplierId, setSupplierId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [subtotalRupees, setSubtotalRupees] = useState("1000");
  const [taxRupees, setTaxRupees] = useState("50");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const fmt = (p: string) => formatCurrency(Number(p || "0") / 100, locale);

  const load = useCallback(async (oid: string) => {
    try {
      const [invRes, supRes] = await Promise.all([
        apiRequest<{
          invoices: InvRow[];
          pagination?: { nextCursor: string | null };
        }>(`/api/v1/supplier-invoices?outletId=${oid}&limit=25`),
        apiRequest<{ suppliers: Array<{ id: string; name: string }> }>("/api/v1/suppliers"),
      ]);
      setInvoices(invRes.invoices);
      setNextCursor(invRes.pagination?.nextCursor ?? null);
      setSuppliers(supRes.suppliers);
      if (supRes.suppliers[0]) setSupplierId((p) => p || supRes.suppliers[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load invoices");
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

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !supplierId) return;
    setError("");
    try {
      await apiRequest("/api/v1/supplier-invoices", {
        method: "POST",
        body: {
          outletId,
          supplierId,
          invoiceNumber: invoiceNumber.trim(),
          subtotalPaise: String(Math.round((Number(subtotalRupees) || 0) * 100)),
          taxTotalPaise: String(Math.round((Number(taxRupees) || 0) * 100)),
        },
      });
      setInvoiceNumber("");
      setNotice("Supplier invoice recorded.");
      await load(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create invoice");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <Phase6Nav />
        <h1 className="text-2xl font-bold text-slate-900">
          {t("procurement.invoicesTitle")}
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
          onSubmit={handleCreate}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-5"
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
          <input
            required
            placeholder="Supplier Invoice #"
            value={invoiceNumber}
            onChange={(e) => setInvoiceNumber(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="any"
            placeholder="Subtotal (₹)"
            value={subtotalRupees}
            onChange={(e) => setSubtotalRupees(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="any"
            placeholder="Tax (₹)"
            value={taxRupees}
            onChange={(e) => setTaxRupees(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
          >
            {t("procurement.createInvoice")}
          </button>
        </form>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Invoice #</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Total</th>
                <th className="px-4 py-3">Debit Adj.</th>
                <th className="px-4 py-3">Paid</th>
                <th className="px-4 py-3">Due Date</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    {t("procurement.emptyState")}
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-4 py-3 font-mono text-xs font-bold">
                      {inv.invoiceNumber}
                    </td>
                    <td className="px-4 py-3">{inv.supplier.name}</td>
                    <td className="px-4 py-3 font-semibold">{fmt(inv.totalPaise)}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {fmt(inv.debitAdjustmentPaise)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-emerald-700">
                      {fmt(inv.paidPaise)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {new Date(inv.dueDate).toLocaleDateString(locale)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold">
                        {inv.status}
                      </span>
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
                  invoices: InvRow[];
                  pagination?: { nextCursor: string | null };
                }>(`/api/v1/supplier-invoices?outletId=${outletId}&limit=25&cursor=${encodeURIComponent(nextCursor)}`);
                setInvoices((prev) => [...prev, ...more.invoices]);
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
