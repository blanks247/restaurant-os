"use client";

import React, { useEffect, useMemo, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "@/components/app-shell";
import { useLocale } from "@/components/locale-provider";
import { apiRequest, ensureActiveOutletId, getActiveOutletId } from "@/lib/api";

interface CashMovementRecord {
  id: string;
  movementType: "CASH_IN" | "CASH_OUT";
  amountRupees: number;
  reason: string;
  createdAt: string;
}

interface ShiftRecord {
  id: string;
  status: "OPEN" | "CLOSED";
  cashierUserId: string;
  cashierName?: string;
  openingFloatRupees: number;
  cashSalesRupees?: number;
  cashInRupees?: number;
  cashOutRupees?: number;
  cashRefundsRupees?: number;
  liveExpectedCashRupees?: number;
  expectedCashRupees: number | null;
  actualCashRupees: number | null;
  varianceRupees: number | null;
  varianceNote: string | null;
  openedAt: string;
  closedAt: string | null;
  cashMovements?: CashMovementRecord[];
}

export default function ShiftsPage() {
  const { t, locale } = useLocale();
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [openingFloat, setOpeningFloat] = useState("2000");
  const [moveType, setMoveType] = useState<"CASH_IN" | "CASH_OUT">("CASH_OUT");
  const [moveAmount, setMoveAmount] = useState("");
  const [moveReason, setMoveReason] = useState("");
  const [actualCash, setActualCash] = useState("");
  const [varianceNote, setVarianceNote] = useState("");
  const [filterDate, setFilterDate] = useState("");
  const [filterEmployee, setFilterEmployee] = useState("ALL");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const openShift = shifts.find((s) => s.status === "OPEN");
  const fmt = (val: number) => formatCurrency(val, "en-IN");

  const employeeNames = useMemo(
    () => Array.from(new Set(shifts.map((s) => s.cashierName ?? "Staff"))),
    [shifts],
  );

  const filteredShifts = useMemo(() => {
    return shifts.filter((s) => {
      if (filterEmployee !== "ALL" && (s.cashierName ?? "Staff") !== filterEmployee) {
        return false;
      }
      if (filterDate && !s.openedAt.startsWith(filterDate)) {
        return false;
      }
      return true;
    });
  }, [shifts, filterDate, filterEmployee]);

  async function loadShifts() {
    const outletId = await ensureActiveOutletId();
    if (!outletId) return;
    try {
      const data = await apiRequest<ShiftRecord[]>(
        `/api/v1/shifts?outletId=${outletId}`,
        { locale },
      );
      setShifts(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load shifts.");
    }
  }

  useEffect(() => {
    loadShifts();
  }, []);

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setError(null);
    setBusy(true);
    try {
      await apiRequest("/api/v1/shifts/open", {
        method: "POST",
        locale,
        body: {
          outletId: getActiveOutletId(),
          openingFloatRupees: Number(openingFloat),
        },
      });
      await loadShifts();
      setMsg("Cash shift started successfully. You can now record cash sales and drawer movements.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start shift.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCashMove(e: React.FormEvent) {
    e.preventDefault();
    if (!openShift) return;
    setMsg(null);
    setError(null);
    setBusy(true);
    try {
      await apiRequest(`/api/v1/shifts/${openShift.id}/cash-movement`, {
        method: "POST",
        locale,
        body: {
          movementType: moveType,
          amountRupees: Number(moveAmount),
          reason: moveReason,
        },
      });
      setMoveAmount("");
      setMoveReason("");
      await loadShifts();
      setMsg(
        moveType === "CASH_IN"
          ? "Cash addition recorded in drawer."
          : "Cash withdrawal / petty expense recorded.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record cash movement.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!openShift) return;
    setMsg(null);
    setError(null);
    setBusy(true);
    try {
      await apiRequest(`/api/v1/shifts/${openShift.id}/close`, {
        method: "POST",
        locale,
        body: {
          actualCashRupees: Number(actualCash),
          varianceNote: varianceNote.trim() || undefined,
        },
      });
      setActualCash("");
      setVarianceNote("");
      await loadShifts();
      setMsg("Shift closed and cash drawer reconciled.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to close shift.");
    } finally {
      setBusy(false);
    }
  }

  const liveExpected = openShift?.liveExpectedCashRupees ?? openShift?.openingFloatRupees ?? 0;
  const previewVariance =
    actualCash !== "" && Number.isFinite(Number(actualCash))
      ? Number(actualCash) - liveExpected
      : null;

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t("nav.shifts")}</h1>
            <p className="text-sm text-slate-500">
              Track opening cash, cash sales, petty expenses, drawer additions, and end-of-day cash reconciliation.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-bold ${
              openShift
                ? "bg-emerald-50 text-emerald-700"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                openShift ? "bg-emerald-600" : "bg-slate-400"
              }`}
            />
            {openShift ? "Shift Active (Register Open)" : "No Active Shift"}
          </span>
        </div>

        {msg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {msg}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {!openShift ? (
          <section className="max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-bold text-slate-900">Start New Cash Shift</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Count the starting cash (opening float) placed in your cash drawer before taking orders. Only one active shift is allowed per cashier per outlet.
            </p>
            <form onSubmit={handleOpenShift} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Opening Cash in Drawer (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  placeholder="e.g., 2000"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] w-full rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
              >
                Start Shift
              </button>
            </form>
          </section>
        ) : (
          <>
            {/* Real-Time Cash Drawer Summary Cards */}
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-medium text-slate-500">Opening Cash</div>
                <div className="mt-1 text-lg font-bold text-slate-900">
                  {fmt(openShift.openingFloatRupees)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-medium text-slate-500">+ Cash Sales</div>
                <div className="mt-1 text-lg font-bold text-emerald-700">
                  {fmt(openShift.cashSalesRupees ?? 0)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-medium text-slate-500">+ Cash Additions</div>
                <div className="mt-1 text-lg font-bold text-blue-700">
                  {fmt(openShift.cashInRupees ?? 0)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-medium text-slate-500">
                  − Withdrawals & Expenses
                </div>
                <div className="mt-1 text-lg font-bold text-amber-700">
                  {fmt((openShift.cashOutRupees ?? 0) + (openShift.cashRefundsRupees ?? 0))}
                </div>
              </div>
              <div className="rounded-xl border-2 border-brand/40 bg-orange-50 p-4 shadow-sm">
                <div className="text-xs font-semibold text-brand">Expected Closing Cash</div>
                <div className="mt-1 text-lg font-extrabold text-slate-900">
                  {fmt(liveExpected)}
                </div>
              </div>
            </section>

            {/* Cash Movement & Close Shift Forms */}
            <div className="grid gap-6 lg:grid-cols-2">
              <form
                onSubmit={handleCashMove}
                className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Record Cash Addition or Expense / Withdrawal
                  </h2>
                  <p className="text-xs text-slate-500">
                    Log petty cash expenses (milk, ice, delivery tip), safe drops, or extra cash added to the drawer.
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Movement Type
                    </label>
                    <select
                      value={moveType}
                      onChange={(e) => setMoveType(e.target.value as "CASH_IN" | "CASH_OUT")}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      <option value="CASH_OUT">Cash Withdrawal / Expense</option>
                      <option value="CASH_IN">Cash Addition (Top-up)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Amount (₹)
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      required
                      value={moveAmount}
                      onChange={(e) => setMoveAmount(e.target.value)}
                      placeholder="e.g., 250"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Mandatory Reason
                  </label>
                  <input
                    required
                    minLength={3}
                    value={moveReason}
                    onChange={(e) => setMoveReason(e.target.value)}
                    placeholder="e.g., Purchased milk & ice for kitchen"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[44px] rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  Save Cash Movement
                </button>

                {openShift.cashMovements && openShift.cashMovements.length > 0 && (
                  <div className="border-t border-slate-200 pt-3">
                    <div className="mb-2 text-xs font-bold uppercase text-slate-500">
                      Movements in Current Shift
                    </div>
                    <ul className="space-y-1.5 text-xs">
                      {openShift.cashMovements.map((m) => (
                        <li
                          key={m.id}
                          className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5"
                        >
                          <span>
                            <strong
                              className={
                                m.movementType === "CASH_IN"
                                  ? "text-blue-700"
                                  : "text-amber-700"
                              }
                            >
                              {m.movementType === "CASH_IN" ? "+ Addition" : "− Withdrawal"}
                            </strong>{" "}
                            · {m.reason}
                          </span>
                          <span className="font-bold text-slate-900">
                            {fmt(m.amountRupees)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </form>

              <form
                onSubmit={handleCloseShift}
                className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Close Shift & Reconcile Cash
                  </h2>
                  <p className="text-xs text-slate-500">
                    Count all physical cash currently in the drawer and enter the total below. Any shortage or excess is automatically calculated and audited.
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Actual Counted Cash in Drawer (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={actualCash}
                    onChange={(e) => setActualCash(e.target.value)}
                    placeholder="Count drawer cash and enter exact total"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                {previewVariance !== null && (
                  <div
                    className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                      previewVariance === 0
                        ? "bg-emerald-50 text-emerald-700"
                        : previewVariance < 0
                          ? "bg-red-50 text-red-700"
                          : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {previewVariance === 0
                      ? "Drawer matches expected cash exactly (₹0.00 variance)."
                      : previewVariance < 0
                        ? `Cash Shortage of ${fmt(Math.abs(previewVariance))} — explanation note required.`
                        : `Cash Excess of ${fmt(previewVariance)} — explanation note required.`}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Shortage / Excess Explanation Note
                  </label>
                  <input
                    value={varianceNote}
                    onChange={(e) => setVarianceNote(e.target.value)}
                    placeholder="Required if actual cash differs from expected cash"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[44px] w-full rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
                >
                  Close Shift & Generate Summary
                </button>
              </form>
            </div>
          </>
        )}

        {/* Shift Summary Report History with Date & Employee Filters */}
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Shift Summary Reports</h2>
              <p className="text-xs text-slate-500">
                Complete audit history of past and active shifts by date and cashier.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                aria-label="Filter by date"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <select
                value={filterEmployee}
                onChange={(e) => setFilterEmployee(e.target.value)}
                aria-label="Filter by employee"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Employees</option>
                {employeeNames.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredShifts.length === 0 ? (
            <p className="p-6 text-center text-sm text-slate-500">
              No cash shifts match the selected filters.
            </p>
          ) : (
            <div className="divide-y divide-slate-200">
              {filteredShifts.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          s.status === "OPEN"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {s.status}
                      </span>
                      <span className="font-semibold text-slate-900">
                        {s.cashierName ?? "Staff"}
                      </span>
                      <span className="text-xs text-slate-500">
                        Opened {new Date(s.openedAt).toLocaleString("en-IN")}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600">
                      Opening: {fmt(s.openingFloatRupees)} · Cash Sales:{" "}
                      {fmt(s.cashSalesRupees ?? 0)}
                      {s.expectedCashRupees !== null && (
                        <>
                          {" "}
                          · Expected: {fmt(s.expectedCashRupees)} · Actual:{" "}
                          {fmt(s.actualCashRupees ?? 0)}
                        </>
                      )}
                      {s.varianceNote && (
                        <span className="ml-2 italic text-slate-500">
                          ({s.varianceNote})
                        </span>
                      )}
                    </div>
                  </div>
                  {s.varianceRupees !== null && (
                    <span
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                        s.varianceRupees === 0
                          ? "bg-emerald-50 text-emerald-700"
                          : s.varianceRupees < 0
                            ? "bg-red-50 text-red-700"
                            : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {s.varianceRupees === 0
                        ? "Matched ₹0.00"
                        : s.varianceRupees < 0
                          ? `Shortage ${fmt(Math.abs(s.varianceRupees))}`
                          : `Excess +${fmt(s.varianceRupees)}`}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
