"use client";

import React, { useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "@/components/app-shell";
import { useLocale } from "@/components/locale-provider";
import { apiRequest, ensureActiveOutletId, getActiveOutletId } from "@/lib/api";

interface ShiftRecord {
  id: string;
  status: "OPEN" | "CLOSED";
  openingFloatRupees: number;
  expectedCashRupees: number | null;
  actualCashRupees: number | null;
  varianceRupees: number | null;
  varianceNote: string | null;
  openedAt: string;
  closedAt: string | null;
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
  const [msg, setMsg] = useState<string | null>(null);

  const openShift = shifts.find((s) => s.status === "OPEN");

  async function loadShifts() {
    const outletId = await ensureActiveOutletId();
    if (!outletId) return;
    try {
      const data = await apiRequest<ShiftRecord[]>(`/api/v1/shifts?outletId=${outletId}`, {
        locale,
      });
      setShifts(data);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to load shifts.");
    }
  }

  useEffect(() => {
    loadShifts();
  }, []);

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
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
      setMsg("Cash register shift opened.");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not open shift.");
    }
  }

  async function handleCashMove(e: React.FormEvent) {
    e.preventDefault();
    if (!openShift) return;
    setMsg(null);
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
      setMsg("Cash movement recorded.");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to record cash movement.");
    }
  }

  async function handleCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!openShift) return;
    setMsg(null);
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
      setMsg("Shift closed and reconciled.");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to close shift.");
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <h1 className="text-2xl font-bold text-slate-900">{t("nav.shifts")}</h1>

        {msg && (
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
            {msg}
          </div>
        )}

        {!openShift ? (
          <form
            onSubmit={handleOpenShift}
            className="max-w-md space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="font-semibold text-slate-900">Open Cash Register Shift</h2>
            <input
              type="number"
              min="0"
              required
              value={openingFloat}
              onChange={(e) => setOpeningFloat(e.target.value)}
              placeholder="Opening Float (₹)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="min-h-[44px] rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover"
            >
              Open Shift
            </button>
          </form>
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            <form
              onSubmit={handleCashMove}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h2 className="font-semibold text-slate-900">Record Cash-In / Cash-Out</h2>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={moveType}
                  onChange={(e) => setMoveType(e.target.value as "CASH_IN" | "CASH_OUT")}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="CASH_OUT">Cash Out (Drop / Petty Expense)</option>
                  <option value="CASH_IN">Cash In (Float Top-up)</option>
                </select>
                <input
                  type="number"
                  min="1"
                  required
                  value={moveAmount}
                  onChange={(e) => setMoveAmount(e.target.value)}
                  placeholder="Amount (₹)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <input
                required
                minLength={3}
                value={moveReason}
                onChange={(e) => setMoveReason(e.target.value)}
                placeholder="Mandatory reason (e.g., Bought ice / milk)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="min-h-[44px] rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
              >
                Save Movement
              </button>
            </form>

            <form
              onSubmit={handleCloseShift}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h2 className="font-semibold text-slate-900">Close Shift (Blind Count)</h2>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={actualCash}
                onChange={(e) => setActualCash(e.target.value)}
                placeholder="Actual Counted Cash in Drawer (₹)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={varianceNote}
                onChange={(e) => setVarianceNote(e.target.value)}
                placeholder="Variance note (required if cash differs)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="min-h-[44px] rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover"
              >
                Close & Reconcile Shift
              </button>
            </form>
          </div>
        )}

        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white shadow-sm">
          {shifts.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-sm"
            >
              <div>
                <span
                  className={`mr-2 rounded-full px-2 py-0.5 text-xs font-semibold ${
                    s.status === "OPEN"
                      ? "bg-green-50 text-green-700"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {s.status}
                </span>
                <span className="font-medium text-slate-900">
                  Float: {formatCurrency(s.openingFloatRupees, locale)}
                </span>
                {s.expectedCashRupees !== null && (
                  <span className="ml-3 text-slate-600">
                    Expected: {formatCurrency(s.expectedCashRupees, locale)} · Actual:{" "}
                    {formatCurrency(s.actualCashRupees ?? 0, locale)}
                  </span>
                )}
              </div>
              {s.varianceRupees !== null && (
                <span
                  className={`text-xs font-bold ${
                    s.varianceRupees === 0 ? "text-green-700" : "text-red-600"
                  }`}
                >
                  Variance: {formatCurrency(s.varianceRupees, locale)}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
