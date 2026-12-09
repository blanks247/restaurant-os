"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { useLocale } from "@/components/locale-provider";
import { apiRequest, getActiveOutletId } from "@/lib/api";

interface DiningTable {
  id: string;
  sectionName: string;
  tableNumber: string;
  capacity: number;
  status: string;
}

interface KitchenStation {
  id: string;
  name: string;
  code: string;
}

export default function TablesPage() {
  const { t, locale } = useLocale();
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [stations, setStations] = useState<KitchenStation[]>([]);
  const [tableNumber, setTableNumber] = useState("");
  const [sectionName, setSectionName] = useState("Main Hall");
  const [capacity, setCapacity] = useState("4");
  const [stationName, setStationName] = useState("");
  const [stationCode, setStationCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  async function loadAll() {
    const outletId = getActiveOutletId();
    if (!outletId) return;
    try {
      const [tbls, stns] = await Promise.all([
        apiRequest<DiningTable[]>(`/api/v1/tables?outletId=${outletId}`, { locale }),
        apiRequest<KitchenStation[]>(`/api/v1/kitchen-stations?outletId=${outletId}`, {
          locale,
        }),
      ]);
      setTables(tbls);
      setStations(stns);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Unable to load tables/stations.");
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleAddTable(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiRequest("/api/v1/tables", {
        method: "POST",
        locale,
        body: {
          outletId: getActiveOutletId(),
          tableNumber,
          sectionName,
          capacity: Number(capacity),
        },
      });
      setTableNumber("");
      await loadAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to add table.");
    }
  }

  async function handleAddStation(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiRequest("/api/v1/kitchen-stations", {
        method: "POST",
        locale,
        body: {
          outletId: getActiveOutletId(),
          name: stationName,
          code: stationCode,
        },
      });
      setStationName("");
      setStationCode("");
      await loadAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to add station.");
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <h1 className="text-2xl font-bold text-slate-900">
          {t("operations.tablesTitle")}
        </h1>

        {msg && (
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
            {msg}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-semibold text-slate-900">{t("operations.addTable")}</h2>
            <form onSubmit={handleAddTable} className="grid gap-3 sm:grid-cols-3">
              <input
                required
                value={tableNumber}
                onChange={(e) => setTableNumber(e.target.value)}
                placeholder={t("operations.tableNumber")}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={sectionName}
                onChange={(e) => setSectionName(e.target.value)}
                placeholder={t("operations.section")}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="number"
                min="1"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                placeholder={t("operations.capacity")}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="min-h-[44px] rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover sm:col-span-3"
              >
                {t("operations.addTable")}
              </button>
            </form>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {tables.map((tbl) => (
                <div
                  key={tbl.id}
                  className="rounded-lg border border-slate-200 p-3 text-sm"
                >
                  <div className="font-semibold text-slate-900">{tbl.tableNumber}</div>
                  <div className="text-xs text-slate-500">
                    {tbl.sectionName} · {tbl.capacity} {t("operations.capacity")}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-semibold text-slate-900">{t("operations.addStation")}</h2>
            <form onSubmit={handleAddStation} className="grid gap-3 sm:grid-cols-2">
              <input
                required
                value={stationName}
                onChange={(e) => setStationName(e.target.value)}
                placeholder={t("operations.stationName")}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                value={stationCode}
                onChange={(e) => setStationCode(e.target.value)}
                placeholder={t("operations.stationCode")}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="min-h-[44px] rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover sm:col-span-2"
              >
                {t("operations.addStation")}
              </button>
            </form>

            <div className="space-y-2">
              {stations.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm"
                >
                  <span className="font-medium text-slate-900">{s.name}</span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-mono text-slate-600">
                    {s.code}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
