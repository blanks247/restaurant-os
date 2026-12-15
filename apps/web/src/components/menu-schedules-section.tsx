"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useLocale } from "./locale-provider";
import { API_BASE, apiRequest, getSessionToken } from "../lib/api";

interface ScheduleRow {
  id: string;
  name: string;
  scheduleType: "HAPPY_HOUR" | "BREAKFAST" | "LUNCH" | "DINNER" | "SEASONAL" | "CUSTOM";
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  discountBps: number;
  categoryIds?: string[];
  orderTypes?: Array<"DINE_IN" | "TAKEAWAY" | "DELIVERY">;
  isActive: boolean;
  isActiveNow: boolean;
}

const DAY_LABELS = [
  { idx: 0, label: "Sun" },
  { idx: 1, label: "Mon" },
  { idx: 2, label: "Tue" },
  { idx: 3, label: "Wed" },
  { idx: 4, label: "Thu" },
  { idx: 5, label: "Fri" },
  { idx: 6, label: "Sat" },
];

const ORDER_TYPES: Array<{ id: "DINE_IN" | "TAKEAWAY" | "DELIVERY"; label: string }> = [
  { id: "DINE_IN", label: "Dine-In" },
  { id: "TAKEAWAY", label: "Takeaway" },
  { id: "DELIVERY", label: "Delivery" },
];

export function MenuSchedulesSection({
  outletId,
  categories = [],
  onImported,
}: {
  outletId: string;
  categories?: Array<{ id: string; nameI18n: Record<string, string> }>;
  onImported?: () => void;
}) {
  const { t, locale } = useLocale();
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [scheduleType, setScheduleType] =
    useState<ScheduleRow["scheduleType"]>("BREAKFAST");
  const [startTime, setStartTime] = useState("07:00");
  const [endTime, setEndTime] = useState("11:00");
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [orderTypes, setOrderTypes] = useState<Array<"DINE_IN" | "TAKEAWAY" | "DELIVERY">>([
    "DINE_IN",
    "TAKEAWAY",
    "DELIVERY",
  ]);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [discountPct, setDiscountPct] = useState("0");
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

  function resetForm() {
    setEditingId(null);
    setName("");
    setScheduleType("BREAKFAST");
    setStartTime("07:00");
    setEndTime("11:00");
    setDaysOfWeek([0, 1, 2, 3, 4, 5, 6]);
    setOrderTypes(["DINE_IN", "TAKEAWAY", "DELIVERY"]);
    setSelectedCategoryIds([]);
    setDiscountPct("0");
  }

  function startEdit(s: ScheduleRow) {
    setEditingId(s.id);
    setName(s.name);
    setScheduleType(s.scheduleType);
    setStartTime(s.startTime);
    setEndTime(s.endTime);
    setDaysOfWeek(s.daysOfWeek?.length ? s.daysOfWeek : [0, 1, 2, 3, 4, 5, 6]);
    setOrderTypes(
      s.orderTypes?.length ? s.orderTypes : ["DINE_IN", "TAKEAWAY", "DELIVERY"],
    );
    setSelectedCategoryIds(s.categoryIds ?? []);
    setDiscountPct(String(Math.round((s.discountBps ?? 0) / 100)));
    setError("");
    setNotice("");
  }

  function toggleDay(dayIdx: number) {
    setDaysOfWeek((prev) =>
      prev.includes(dayIdx) ? prev.filter((d) => d !== dayIdx) : [...prev, dayIdx].sort(),
    );
  }

  function toggleOrderType(ot: "DINE_IN" | "TAKEAWAY" | "DELIVERY") {
    setOrderTypes((prev) =>
      prev.includes(ot) ? prev.filter((x) => x !== ot) : [...prev, ot],
    );
  }

  async function handleSaveSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId) return;
    setError("");
    setNotice("");

    if (daysOfWeek.length === 0) {
      setError("Select at least one day of the week.");
      return;
    }
    if (orderTypes.length === 0) {
      setError("Select at least one order type (Dine-In, Takeaway, or Delivery).");
      return;
    }
    if (startTime >= endTime) {
      setError("End time must be after start time.");
      return;
    }

    try {
      if (editingId) {
        await apiRequest(`/api/v1/menu/schedules/${editingId}`, {
          method: "PATCH",
          body: {
            name: name.trim(),
            scheduleType,
            daysOfWeek,
            startTime,
            endTime,
            orderTypes,
            categoryIds: selectedCategoryIds,
            discountBps: Math.round((Number(discountPct) || 0) * 100),
          },
        });
        setNotice("Menu schedule updated.");
      } else {
        await apiRequest("/api/v1/menu/schedules", {
          method: "POST",
          body: {
            outletId,
            name: name.trim(),
            scheduleType,
            daysOfWeek,
            startTime,
            endTime,
            orderTypes,
            categoryIds: selectedCategoryIds,
            discountBps: Math.round((Number(discountPct) || 0) * 100),
          },
        });
        setNotice("Menu schedule created.");
      }
      resetForm();
      await loadSchedules(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save schedule.");
    }
  }

  async function handleToggleActive(s: ScheduleRow) {
    setError("");
    try {
      await apiRequest(`/api/v1/menu/schedules/${s.id}/toggle`, {
        method: "PATCH",
        body: { isActive: !s.isActive },
      });
      await loadSchedules(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle schedule.");
    }
  }

  async function handleDelete(id: string) {
    setError("");
    try {
      await apiRequest(`/api/v1/menu/schedules/${id}`, { method: "DELETE" });
      if (editingId === id) resetForm();
      setNotice("Menu schedule deleted.");
      await loadSchedules(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete schedule.");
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

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {t("menuSchedules.title")}
          </h2>
          <p className="text-xs text-slate-500">
            Control when specific menus or promotional pricing windows are active (e.g., Breakfast 07:00–11:00, Lunch 12:00–15:00, Dinner 19:00–23:00).
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportMenuCsv}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          {t("menuSchedules.exportCsv")}
        </button>
      </div>

      {notice && (
        <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
      )}

      <form
        onSubmit={handleSaveSchedule}
        className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
      >
        <div className="flex items-center justify-between">
          <div className="text-xs font-bold uppercase text-slate-700">
            {editingId ? "Edit Time-Based Schedule" : "Create New Schedule Window"}
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Schedule name (e.g., Breakfast Menu)"
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:col-span-2"
          />
          <select
            value={scheduleType}
            onChange={(e) =>
              setScheduleType(e.target.value as ScheduleRow["scheduleType"])
            }
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="BREAKFAST">Breakfast</option>
            <option value="LUNCH">Lunch</option>
            <option value="DINNER">Dinner</option>
            <option value="HAPPY_HOUR">Happy Hour</option>
            <option value="SEASONAL">Seasonal</option>
            <option value="CUSTOM">Custom Window</option>
          </select>
          <input
            type="time"
            required
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            aria-label="Start time"
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            type="time"
            required
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            aria-label="End time"
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-slate-700">Days:</span>
            {DAY_LABELS.map((d) => {
              const active = daysOfWeek.includes(d.idx);
              return (
                <button
                  key={d.idx}
                  type="button"
                  onClick={() => toggleDay(d.idx)}
                  className={`rounded-md px-2 py-1 text-xs font-semibold ${
                    active
                      ? "bg-brand text-white"
                      : "border border-slate-300 bg-white text-slate-600"
                  }`}
                >
                  {d.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-slate-700">Order Types:</span>
            {ORDER_TYPES.map((ot) => {
              const active = orderTypes.includes(ot.id);
              return (
                <button
                  key={ot.id}
                  type="button"
                  onClick={() => toggleOrderType(ot.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                    active
                      ? "bg-slate-900 text-white"
                      : "border border-slate-300 bg-white text-slate-600"
                  }`}
                >
                  {ot.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-slate-700">Optional Discount %:</span>
            <input
              type="number"
              min="0"
              max="80"
              value={discountPct}
              onChange={(e) => setDiscountPct(e.target.value)}
              className="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs"
            />
          </div>
        </div>

        {categories.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-semibold text-slate-700">
              Categories (leave unselected for all):
            </span>
            {categories.map((c) => {
              const selected = selectedCategoryIds.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() =>
                    setSelectedCategoryIds((prev) =>
                      prev.includes(c.id)
                        ? prev.filter((x) => x !== c.id)
                        : [...prev, c.id],
                    )
                  }
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    selected
                      ? "bg-orange-100 text-brand ring-1 ring-brand"
                      : "border border-slate-300 bg-white text-slate-600"
                  }`}
                >
                  {c.nameI18n[locale] ?? c.nameI18n["en-IN"]}
                </button>
              );
            })}
          </div>
        )}

        <button
          type="submit"
          className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
        >
          {editingId ? "Update Schedule" : "Save Schedule"}
        </button>
      </form>

      {/* Active & Upcoming Schedules List */}
      {schedules.length === 0 ? (
        <p className="py-3 text-xs text-slate-500">
          No time-based menu schedules configured yet. All menu items are available all day by default.
        </p>
      ) : (
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
          {schedules.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">{s.name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      s.isActiveNow
                        ? "bg-emerald-50 text-emerald-700"
                        : s.isActive
                          ? "bg-blue-50 text-blue-700"
                          : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {s.isActiveNow ? "Active Now" : s.isActive ? "Upcoming / Scheduled" : "Disabled"}
                  </span>
                  {s.discountBps > 0 && (
                    <span className="rounded bg-orange-50 px-2 py-0.5 font-semibold text-brand">
                      {(s.discountBps / 100).toFixed(0)}% OFF
                    </span>
                  )}
                </div>
                <div className="text-slate-600">
                  {s.startTime} – {s.endTime} · Days:{" "}
                  {(s.daysOfWeek ?? [])
                    .map((d) => DAY_LABELS.find((x) => x.idx === d)?.label)
                    .filter(Boolean)
                    .join(", ")}{" "}
                  · Channels: {(s.orderTypes ?? ["DINE_IN", "TAKEAWAY", "DELIVERY"]).join(", ")}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleToggleActive(s)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {s.isActive ? "Disable" : "Enable"}
                </button>
                <button
                  type="button"
                  onClick={() => startEdit(s)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(s.id)}
                  className="rounded-lg border border-red-200 px-2.5 py-1 font-semibold text-red-700 hover:bg-red-50"
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
