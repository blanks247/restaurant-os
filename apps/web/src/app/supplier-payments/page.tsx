"use client";

import React, { useCallback, useEffect, useState } from "react";
import { generateUuidV7 } from "@restaurant-os/offline";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { Phase6Nav } from "../../components/phase6-nav";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

interface PayRow {
  id: string;
  amountPaise: string;
  method: string;
  referenceNumber: string | null;
  paidAt: string;
  supplier: { name: string };
  invoice: { invoiceNumber: string; status: string };
}

export default function SupplierPaymentsPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [payments, setPayments] = useState<PayRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [invoices, setInvoices] = useState<Array<{ id: string; invoiceNumber: string; status: string; supplier: { name: string } }>>([]);
  const [invoiceId, setInvoiceId] = useState("");
  const [amountRupees, setAmountRupees] = useState("500");
  const [method, setMethod] = useState("UPI");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async (oid: string) => {
    try {
      const [payRes, invRes] = await Promise.all([
        apiRequest<{
          payments: PayRow[];
          pagination?: { nextCursor: string | null };
        }>(`/api/v1/supplier-payments?outletId=${oid}&limit=25`),
        apiRequest<{ invoices: Array<{ id: string; invoiceNumber: string; status: string; supplier: { name: string } }> }>(
          `/api/v1/supplier-invoices?outletId=${oid}&limit=50`,
        ),
      ]);
      setPayments(payRes.payments);
      setNextCursor(payRes.pagination?.nextCursor ?? null);
      const unpaid = invRes.invoices.filter((i) => i.status !== "PAID");
      setInvoices(unpaid);
      if (unpaid[0]) setInvoiceId((p) => p || unpaid[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load payments");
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

  async function handlePay(e: React.FormEvent) {
    e.preventDefault();
    if (!invoiceId) return;
    setError("");
    try {
      await apiRequest("/api/v1/supplier-payments", {
        method: "POST",
        body: {
          invoiceId,
          amountPaise: String(Math.round((Number(amountRupees) || 0) * 100)),
          method,
          referenceNumber: referenceNumber.trim() || undefined,
          idempotencyKey: generateUuidV7(),
        },
      });
      setReferenceNumber("");
      setNotice("Supplier payment recorded.");
      await load(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <Phase6Nav />
        <h1 className="text-2xl font-bold text-slate-900">
          {t("procurement.paymentsTitle")}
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
          onSubmit={handlePay}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-5"
        >
          <select
            value={invoiceId}
            onChange={(e) => setInvoiceId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            {invoices.map((i) => (
              <option key={i.id} value={i.id}>
                {i.invoiceNumber} ({i.supplier.name} · {i.status})
              </option>
            ))}
          </select>
          <input
            type="number"
            step="any"
            placeholder="Amount (₹)"
            value={amountRupees}
            onChange={(e) => setAmountRupees(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="CASH">CASH</option>
            <option value="UPI">UPI</option>
            <option value="BANK_TRANSFER">BANK_TRANSFER</option>
            <option value="CHEQUE">CHEQUE</option>
          </select>
          <input
            placeholder="Reference / UTR #"
            value={referenceNumber}
            onChange={(e) => setReferenceNumber(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
          >
            {t("procurement.recordPayment")}
          </button>
        </form>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3">Reference</th>
                <th className="px-4 py-3">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    {t("procurement.emptyState")}
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {new Date(p.paidAt).toLocaleString(locale)}
                    </td>
                    <td className="px-4 py-3">{p.supplier.name}</td>
                    <td className="px-4 py-3 font-mono text-xs">{p.invoice.invoiceNumber}</td>
                    <td className="px-4 py-3 text-xs font-semibold">{p.method}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {p.referenceNumber || "—"}
                    </td>
                    <td className="px-4 py-3 font-bold text-emerald-700">
                      {formatCurrency(Number(p.amountPaise || "0") / 100, locale)}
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
                  payments: PayRow[];
                  pagination?: { nextCursor: string | null };
                }>(`/api/v1/supplier-payments?outletId=${outletId}&limit=25&cursor=${encodeURIComponent(nextCursor)}`);
                setPayments((prev) => [...prev, ...more.payments]);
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
