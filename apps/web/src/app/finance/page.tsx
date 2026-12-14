"use client";

import React, { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { generateUuidV7 } from "@restaurant-os/offline";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import {
  API_BASE,
  apiRequest,
  ensureActiveOutletId,
  getSessionToken,
} from "../../lib/api";

type TabId = "pnl" | "expenses" | "cashflow" | "gst";

const CATEGORIES = [
  "RENT",
  "ELECTRICITY",
  "UTILITIES",
  "PAYROLL",
  "STAFF_EXPENSE",
  "SUPPLIER_MISC",
  "MAINTENANCE",
  "MARKETING",
  "PACKAGING_MISC",
  "OTHER",
] as const;

const PAYMENT_METHODS = ["CASH", "UPI", "BANK_TRANSFER", "CARD", "CHEQUE"] as const;

interface ExpenseRow {
  id: string;
  category: string;
  title: string;
  vendorName: string | null;
  amountPaise: string;
  gstInputPaise: string;
  paymentMethod: string;
  receiptNumber: string | null;
  expenseDate: string;
  status: string;
  voidReason: string | null;
}

interface PnlData {
  billCount: number;
  expenseCount: number;
  grossSalesPaise: string;
  discountsPaise: string;
  refundsPaise: string;
  netSalesPaise: string;
  taxesCollectedPaise: string;
  cogsPaise: string;
  grossProfitPaise: string;
  grossMarginBps: number;
  operatingExpensesPaise: string;
  estimatedOperatingProfitPaise: string;
  operatingMarginBps: number;
  expensesByCategory: Record<string, string>;
  disclaimer: string;
}

interface CashFlowData {
  totalInflowsPaise: string;
  totalOutflowsPaise: string;
  netCashFlowPaise: string;
  refundOutflowsPaise: string;
  supplierOutflowsPaise: string;
  expenseOutflowsPaise: string;
  inflowsByMethod: Record<string, string>;
  outflowsByMethod: Record<string, string>;
}

interface GstData {
  invoiceCount: number;
  taxableSalesPaise: string;
  outputTaxPaise: string;
  cgstPaise: string;
  sgstPaise: string;
  igstPaise: string;
  inputGstFromPurchasesPaise: string;
  inputGstFromExpensesPaise: string;
  totalInputGstPaise: string;
  estimatedNetGstPayablePaise: string;
  disclaimer: string;
}

export default function FinancePage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [tab, setTab] = useState<TabId>("pnl");
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [pnl, setPnl] = useState<PnlData | null>(null);
  const [cashFlow, setCashFlow] = useState<CashFlowData | null>(null);
  const [gst, setGst] = useState<GstData | null>(null);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  // Expense Form
  const [category, setCategory] = useState<string>("ELECTRICITY");
  const [title, setTitle] = useState("");
  const [vendorName, setVendorName] = useState("");
  const [amountRupees, setAmountRupees] = useState("");
  const [gstRupees, setGstRupees] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<string>("UPI");
  const [expenseDate, setExpenseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const fmt = (paise: string | undefined) =>
    formatCurrency(Number(paise || "0") / 100, locale);

  const loadAll = useCallback(
    async (oid: string, from: string, to: string) => {
      setError("");
      try {
        const qs = `outletId=${oid}&from=${from}&to=${to}`;
        const [pnlRes, cfRes, gstRes, expRes] = await Promise.all([
          apiRequest<PnlData>(`/api/v1/finance/pnl?${qs}`),
          apiRequest<CashFlowData>(`/api/v1/finance/cash-flow?${qs}`),
          apiRequest<GstData>(`/api/v1/finance/gst-summary?${qs}`),
          apiRequest<{
            expenses: ExpenseRow[];
            pagination?: { nextCursor: string | null };
          }>(`/api/v1/finance/expenses?${qs}&limit=25`),
        ]);
        setPnl(pnlRes);
        setCashFlow(cfRes);
        setGst(gstRes);
        setExpenses(expRes.expenses);
        setNextCursor(expRes.pagination?.nextCursor ?? null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load finance data");
      }
    },
    [],
  );

  useEffect(() => {
    (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) {
        setOutletId(oid);
        await loadAll(oid, fromDate, toDate);
      }
    })();
  }, [loadAll, fromDate, toDate]);

  async function handleRecordExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId) return;
    setError("");
    try {
      await apiRequest("/api/v1/finance/expenses", {
        method: "POST",
        body: {
          outletId,
          category,
          title,
          vendorName: vendorName || undefined,
          amountPaise: String(Math.round((Number(amountRupees) || 0) * 100)),
          gstInputPaise: String(Math.round((Number(gstRupees) || 0) * 100)),
          paymentMethod,
          expenseDate: `${expenseDate}T12:00:00.000Z`,
          idempotencyKey: generateUuidV7(),
        },
      });
      setTitle("");
      setVendorName("");
      setAmountRupees("");
      setGstRupees("0");
      setNotice("Expense recorded and P&L updated.");
      await loadAll(outletId, fromDate, toDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record expense");
    }
  }

  async function handleVoidExpense(id: string) {
    const reason = window.prompt("Mandatory void reason (e.g. Duplicate entry):") ?? "";
    if (!reason.trim()) return;
    setError("");
    try {
      await apiRequest(`/api/v1/finance/expenses/${id}/void`, {
        method: "POST",
        body: { reason: reason.trim() },
      });
      setNotice("Expense voided (preserved in audit history).");
      await loadAll(outletId, fromDate, toDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to void expense");
    }
  }

  async function handleExportCsv() {
    setError("");
    try {
      const token = getSessionToken();
      const res = await fetch(
        `${API_BASE}/api/v1/finance/export-csv?outletId=${outletId}&from=${fromDate}&to=${toDate}`,
        {
          credentials: "include",
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(outletId ? { "X-Outlet-Id": outletId } : {}),
          },
        },
      );
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `restaurantos-accounting-${fromDate}-to-${toDate}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice("Accounting CSV exported.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSV export failed");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">{t("finance.title")}</h1>
          <div className="flex flex-wrap items-center gap-2">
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
            <button
              type="button"
              onClick={handleExportCsv}
              className="rounded-lg border border-brand px-3 py-1.5 text-xs font-semibold text-brand hover:bg-orange-50"
            >
              {t("finance.exportCsv")}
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

        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          {(
            [
              ["pnl", t("finance.tabPnl")],
              ["expenses", t("finance.tabExpenses")],
              ["cashflow", t("finance.tabCashFlow")],
              ["gst", t("finance.tabGst")],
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

        {tab === "pnl" && pnl && (
          <div className="space-y-4">
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
              {pnl.disclaimer}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{t("finance.netSales")}</div>
                <div className="mt-1 text-xl font-bold text-slate-900">
                  {fmt(pnl.netSalesPaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {t("finance.grossSales")}: {fmt(pnl.grossSalesPaise)} · {pnl.billCount} bills
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{t("finance.cogs")}</div>
                <div className="mt-1 text-xl font-bold text-slate-900">
                  {fmt(pnl.cogsPaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {t("finance.grossProfit")}: {fmt(pnl.grossProfitPaise)} (
                  {(pnl.grossMarginBps / 100).toFixed(1)}%)
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{t("finance.operatingExpenses")}</div>
                <div className="mt-1 text-xl font-bold text-red-700">
                  {fmt(pnl.operatingExpensesPaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {pnl.expenseCount} active entries
                </div>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
                <div className="text-xs font-semibold text-emerald-900">
                  {t("finance.estimatedOperatingProfit")}
                </div>
                <div className="mt-1 text-xl font-bold text-emerald-800">
                  {fmt(pnl.estimatedOperatingProfitPaise)}
                </div>
                <div className="mt-1 text-xs text-emerald-700">
                  Margin: {(pnl.operatingMarginBps / 100).toFixed(1)}% ·{" "}
                  {t("finance.taxesCollected")}: {fmt(pnl.taxesCollectedPaise)}
                </div>
              </div>
            </div>

            {Object.keys(pnl.expensesByCategory).length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="text-sm font-bold text-slate-900">
                  Operating Expenses by Category
                </h2>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {Object.entries(pnl.expensesByCategory).map(([cat, val]) => (
                    <div key={cat} className="rounded-lg bg-slate-50 p-3 text-xs">
                      <div className="font-semibold text-slate-600">{cat}</div>
                      <div className="mt-1 text-sm font-bold text-slate-900">{fmt(val)}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "expenses" && (
          <div className="space-y-4">
            <form
              onSubmit={handleRecordExpense}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4"
            >
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="Expense title (e.g. Monthly Electricity Bill)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                placeholder="Vendor / Payee (optional)"
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                placeholder="Amount (₹)"
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder="GST Input (₹)"
                value={gstRupees}
                onChange={(e) => setGstRupees(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
              >
                {t("finance.recordExpense")}
              </button>
            </form>

            <div className="space-y-2">
              {expenses.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
                  {t("finance.noExpenses")}
                </div>
              ) : (
                expenses.map((ex) => (
                  <div
                    key={ex.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${
                      ex.status === "VOIDED"
                        ? "border-slate-200 bg-slate-50 opacity-70"
                        : "border-slate-200 bg-white"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                        <span>{ex.title}</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {ex.category}
                        </span>
                        {ex.status === "VOIDED" && (
                          <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                            VOIDED
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {ex.expenseDate.slice(0, 10)} · {ex.paymentMethod}
                        {ex.vendorName ? ` · ${ex.vendorName}` : ""}
                        {Number(ex.gstInputPaise) > 0
                          ? ` · GST Input: ${fmt(ex.gstInputPaise)}`
                          : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-base font-bold text-slate-900">
                        {fmt(ex.amountPaise)}
                      </span>
                      {ex.status === "ACTIVE" && (
                        <button
                          type="button"
                          onClick={() => handleVoidExpense(ex.id)}
                          className="rounded border border-red-300 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          {t("finance.voidExpense")}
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
                        expenses: ExpenseRow[];
                        pagination?: { nextCursor: string | null };
                      }>(
                        `/api/v1/finance/expenses?outletId=${outletId}&from=${fromDate}&to=${toDate}&limit=25&cursor=${encodeURIComponent(nextCursor)}`,
                      );
                      setExpenses((prev) => [...prev, ...more.expenses]);
                      setNextCursor(more.pagination?.nextCursor ?? null);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold"
                  >
                    {t("procurement.loadMore")}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "cashflow" && cashFlow && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">{t("finance.totalInflows")}</div>
              <div className="mt-1 text-xl font-bold text-emerald-700">
                {fmt(cashFlow.totalInflowsPaise)}
              </div>
              <div className="mt-2 space-y-1 text-xs text-slate-600">
                {Object.entries(cashFlow.inflowsByMethod).map(([m, v]) => (
                  <div key={m} className="flex justify-between">
                    <span>{m}</span>
                    <span className="font-semibold">{fmt(v)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">{t("finance.totalOutflows")}</div>
              <div className="mt-1 text-xl font-bold text-red-700">
                {fmt(cashFlow.totalOutflowsPaise)}
              </div>
              <div className="mt-2 space-y-1 text-xs text-slate-600">
                <div className="flex justify-between">
                  <span>Operating Expenses</span>
                  <span>{fmt(cashFlow.expenseOutflowsPaise)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Supplier Payments</span>
                  <span>{fmt(cashFlow.supplierOutflowsPaise)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Refunds</span>
                  <span>{fmt(cashFlow.refundOutflowsPaise)}</span>
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">{t("finance.netCashFlow")}</div>
              <div className="mt-1 text-xl font-bold text-slate-900">
                {fmt(cashFlow.netCashFlowPaise)}
              </div>
            </div>
          </div>
        )}

        {tab === "gst" && gst && (
          <div className="space-y-4">
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs text-blue-900">
              {gst.disclaimer}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{t("finance.outputGst")}</div>
                <div className="mt-1 text-xl font-bold text-slate-900">
                  {fmt(gst.outputTaxPaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  CGST: {fmt(gst.cgstPaise)} · SGST: {fmt(gst.sgstPaise)} · IGST:{" "}
                  {fmt(gst.igstPaise)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{t("finance.inputGst")}</div>
                <div className="mt-1 text-xl font-bold text-emerald-700">
                  {fmt(gst.totalInputGstPaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  GRNs: {fmt(gst.inputGstFromPurchasesPaise)} · Expenses:{" "}
                  {fmt(gst.inputGstFromExpensesPaise)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{t("finance.netGstPayable")}</div>
                <div className="mt-1 text-xl font-bold text-brand">
                  {fmt(gst.estimatedNetGstPayablePaise)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {gst.invoiceCount} GST invoices · Taxable: {fmt(gst.taxableSalesPaise)}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
