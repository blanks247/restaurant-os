"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useLocale } from "./locale-provider";
import { API_BASE, apiRequest, getSessionToken } from "../lib/api";

interface ScheduleRow {
  id: string;
  name: string;
  scheduleType: string;
  startTime: string;
  endTime: string;
  discountBps: number;
  isActive: boolean;
  isActiveNow: boolean;
}

export function MenuSchedulesSection({
  outletId,
  onImported,
}: {
  outletId: string;
  onImported?: () => void;
}) {
  const { t } = useLocale();
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [name, setName] = useState("Evening Happy Hour");
  const [scheduleType, setScheduleType] = useState("HAPPY_HOUR");
  const [startTime, setStartTime] = useState("16:00");
  const [endTime, setEndTime] = useState("19:00");
  const [discountPct, setDiscountPct] = useState("15");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadSchedules = useCallback(async (oid: string) => {
    if (!oid) return;
    try {
      const res = await apiRequest<{ schedules: ScheduleRow[] }>(
        `/api/v1/menu/schedules?outletId=${oid}`,
      );
      setSchedules(res.schedules);
    } catch {
      // ignore if unauthorized
    }
  }, []);

  useEffect(() => {
    if (outletId) void loadSchedules(outletId);
  }, [outletId, loadSchedules]);

  async function handleAddSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId) return;
    setError("");
    try {
      await apiRequest("/api/v1/menu/schedules", {
        method: "POST",
        body: {
          outletId,
          name,
          scheduleType,
          startTime,
          endTime,
          discountBps: Math.round((Number(discountPct) || 0) * 100),
        },
      });
      setNotice("Menu schedule created.");
      await loadSchedules(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create schedule");
    }
  }

  async function handleExportMenuCsv() {
    setError("");
    try {
      const token = getSessionToken();
      const res = await fetch(`${API_BASE}/api/v1/menu/export-csv`, {
        credentials: "include",
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "restaurantos-menu.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice("Menu CSV exported.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    }
  }

  async function handleSampleBulkImport() {
    setError("");
    try {
      const res = await apiRequest<{ imported: number; failed: number }>(
        "/api/v1/menu/bulk-import",
        {
          method: "POST",
          body: {
            rows: [
              {
                categoryName: "Seasonal Specials",
                nameEn: "Mango Lassi",
                nameHi: "मैंगो लस्सी",
                nameTe: "మామిడి లస్సీ",
                shortCode: "ML1",
                basePricePaise: 14000,
                foodType: "VEG",
              },
            ],
          },
        },
      );
      setNotice(`Bulk imported ${res.imported} menu item(s).`);
      onImported?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk import failed");
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-slate-900">{t("menuSchedules.title")}</h2>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleExportMenuCsv}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {t("menuSchedules.exportCsv")}
          </button>
          <button
            type="button"
            onClick={handleSampleBulkImport}
            className="rounded-lg border border-brand px-3 py-1.5 text-xs font-semibold text-brand hover:bg-orange-50"
          >
            {t("menuSchedules.importCsv")}
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded bg-red-50 px-3 py-1.5 text-xs text-red-700">{error}</div>
      )}

      <form
        onSubmit={handleAddSchedule}
        className="grid grid-cols-1 gap-2 sm:grid-cols-6"
      >
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Schedule Name"
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <select
          value={scheduleType}
          onChange={(e) => setScheduleType(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        >
          <option value="HAPPY_HOUR">HAPPY_HOUR</option>
          <option value="BREAKFAST">BREAKFAST</option>
          <option value="LUNCH">LUNCH</option>
          <option value="DINNER">DINNER</option>
          <option value="SEASONAL">SEASONAL</option>
        </select>
        <input
          type="time"
          value={startTime}
          onChange={(e) => setStartTime(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <input
          type="time"
          value={endTime}
          onChange={(e) => setEndTime(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <input
          type="number"
          min="0"
          max="80"
          value={discountPct}
          onChange={(e) => setDiscountPct(e.target.value)}
          placeholder="Discount %"
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <button
          type="submit"
          className="rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white"
        >
          {t("menuSchedules.addSchedule")}
        </button>
      </form>

      {schedules.length > 0 && (
        <div className="space-y-1.5 text-xs">
          {schedules.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between rounded-lg bg-slate-50 px-3 py-2"
            >
              <div>
                <span className="font-bold text-slate-900">{s.name}</span>{" "}
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold">
                  {s.scheduleType}
                </span>
                {s.isActiveNow && (
                  <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                    LIVE NOW
                  </span>
                )}
              </div>
              <span className="text-slate-600">
                {s.startTime}–{s.endTime} IST · {(s.discountBps / 100).toFixed(0)}% off
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
