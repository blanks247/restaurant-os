"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { generateUuidV7 } from "@restaurant-os/offline";
import { AppShell } from "@/components/app-shell";
import { useLocale } from "@/components/locale-provider";
import {
  API_BASE,
  apiRequest,
  ensureActiveOutletId,
  getSessionToken,
} from "@/lib/api";

interface KotItem {
  orderItemId: string;
  productId?: string;
  name: string;
  quantity: number;
  notes?: string | null;
  status: "NEW" | "PREPARING" | "READY" | "CANCELLED";
}

interface KotRecord {
  id: string;
  kotNumber: string;
  stationId: string | null;
  status: "NEW" | "ACCEPTED" | "QUEUED" | "PREPARING" | "READY" | "SERVED" | "CANCELLED";
  priority: number;
  itemsSnapshot: KotItem[];
  firedAt: string;
  station?: { id: string; name: string; code: string } | null;
  order?: {
    orderNumber: string;
    orderType: string;
    table?: { tableNumber: string; sectionName: string } | null;
  };
}

interface Station {
  id: string;
  name: string;
  code: string;
}

interface MenuItem {
  id: string;
  nameI18n: Record<string, string>;
  isAvailable: boolean;
  availabilityStatus?: string;
  unavailabilityReason?: string | null;
}

type QueueTab = "ALL" | "DINE_IN" | "TAKEAWAY" | "DELIVERY";

function formatElapsed(firedAtIso: string, nowMs: number): { label: string; mins: number } {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(firedAtIso).getTime()) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return {
    label: `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`,
    mins,
  };
}

function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

export default function KdsPage() {
  const { t, locale } = useLocale();
  const [kots, setKots] = useState<KotRecord[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [selectedStation, setSelectedStation] = useState<string>("ALL");
  const [queueTab, setQueueTab] = useState<QueueTab>("ALL");
  const [wsConnected, setWsConnected] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const [availabilityOpen, setAvailabilityOpen] = useState(false);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const seenEventsRef = useRef<Set<string>>(new Set());

  async function fetchKotsFromServer() {
    const outletId = await ensureActiveOutletId();
    if (!outletId) return;
    try {
      const stationParam =
        selectedStation !== "ALL" ? `&stationId=${selectedStation}` : "";
      const res = await apiRequest<{ serverTime: string; kots: KotRecord[] }>(
        `/api/v1/kitchen/kots?outletId=${outletId}${stationParam}`,
        { locale },
      );
      setKots(res.kots);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to load kitchen orders.");
    }
  }

  async function loadStationsAndMenu() {
    const outletId = await ensureActiveOutletId();
    if (!outletId) return;
    try {
      const [stns, prods] = await Promise.all([
        apiRequest<Station[]>(`/api/v1/kitchen-stations?outletId=${outletId}`, {
          locale,
        }),
        apiRequest<MenuItem[]>(`/api/v1/products?outletId=${outletId}`, { locale }),
      ]);
      setStations(stns);
      setMenuItems(prods);
    } catch {
      // ignore if user role lacks station/menu fetch
    }
  }

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    loadStationsAndMenu();
    fetchKotsFromServer();
  }, [selectedStation]);

  useEffect(() => {
    let socket: Socket | null = null;
    let pollTimer: number | null = null;

    async function connectSocket() {
      const outletId = await ensureActiveOutletId();
      const token = getSessionToken();
      if (!outletId || !token) return;

      socket = io(`${API_BASE}/ws/kds`, {
        auth: {
          token,
          outletId,
          ...(selectedStation !== "ALL" ? { stationId: selectedStation } : {}),
        },
        reconnection: true,
        reconnectionDelay: 2000,
      });

      socket.on("connect", () => {
        setWsConnected(true);
        fetchKotsFromServer();
      });

      socket.on("disconnect", () => {
        setWsConnected(false);
      });

      const handleKotEvent = (envelope: { eventId?: string; kot?: KotRecord }) => {
        if (envelope.eventId && seenEventsRef.current.has(envelope.eventId)) return;
        if (envelope.eventId) seenEventsRef.current.add(envelope.eventId);
        const incoming = envelope.kot;
        if (!incoming) return;
        if (selectedStation !== "ALL" && incoming.stationId !== selectedStation) return;
        setKots((prev) => {
          if (incoming.status === "SERVED" || incoming.status === "CANCELLED") {
            return prev.filter((k) => k.id !== incoming.id);
          }
          const exists = prev.some((k) => k.id === incoming.id);
          const next = exists
            ? prev.map((k) => (k.id === incoming.id ? incoming : k))
            : [...prev, incoming];
          return next.sort(
            (a, b) =>
              b.priority - a.priority ||
              new Date(a.firedAt).getTime() - new Date(b.firedAt).getTime(),
          );
        });
      };

      socket.on("kot.created", handleKotEvent);
      socket.on("kot.updated", handleKotEvent);
      socket.on(
        "menu.availability_changed",
        (payload: { productId: string; isAvailable: boolean }) => {
          setMenuItems((prev) =>
            prev.map((m) =>
              m.id === payload.productId ? { ...m, isAvailable: payload.isAvailable } : m,
            ),
          );
        },
      );
    }

    connectSocket();

    pollTimer = window.setInterval(() => {
      if (!socket?.connected) fetchKotsFromServer();
    }, 10_000);

    return () => {
      if (pollTimer) window.clearInterval(pollTimer);
      socket?.disconnect();
    };
  }, [selectedStation]);

  async function advanceKotStatus(
    kot: KotRecord,
    nextStatus: "ACCEPTED" | "PREPARING" | "READY" | "SERVED",
  ) {
    try {
      await apiRequest(`/api/v1/kitchen/kots/${kot.id}/status`, {
        method: "PATCH",
        locale,
        body: { status: nextStatus, idempotencyKey: generateUuidV7() },
      });
      await fetchKotsFromServer();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Status update failed.");
    }
  }

  async function togglePriority(kot: KotRecord) {
    try {
      await apiRequest(`/api/v1/kitchen/kots/${kot.id}/priority`, {
        method: "PATCH",
        locale,
        body: { priority: kot.priority > 0 ? 0 : 2 },
      });
      await fetchKotsFromServer();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Priority update failed.");
    }
  }

  async function toggleItemReady(kot: KotRecord, item: KotItem) {
    const nextStatus = item.status === "READY" ? "PREPARING" : "READY";
    try {
      await apiRequest(
        `/api/v1/kitchen/kots/${kot.id}/items/${item.orderItemId}/status`,
        { method: "PATCH", locale, body: { status: nextStatus } },
      );
      await fetchKotsFromServer();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Item update failed.");
    }
  }

  async function handleToggleAvailability(item: MenuItem) {
    const outletId = await ensureActiveOutletId();
    if (!outletId) return;
    const nextAvailable = !item.isAvailable;
    try {
      await apiRequest(
        `/api/v1/outlets/${outletId}/products/${item.id}/availability`,
        {
          method: "PATCH",
          locale,
          body: {
            isAvailable: nextAvailable,
            availabilityStatus: nextAvailable ? "AVAILABLE" : "OUT_OF_STOCK",
          },
        },
      );
      await loadStationsAndMenu();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Availability update failed.");
    }
  }

  // Categorize active KOTs into Dine-In (table-wise), Takeaway, and Delivery queues
  const categorized = useMemo(() => {
    const dineIn: KotRecord[] = [];
    const takeaway: KotRecord[] = [];
    const delivery: KotRecord[] = [];
    for (const k of kots) {
      const type = k.order?.orderType ?? "DINE_IN";
      if (type === "DINE_IN") dineIn.push(k);
      else if (type === "DELIVERY") delivery.push(k);
      else takeaway.push(k); // TAKEAWAY + PICKUP
    }
    // Group Dine-In orders by Table Number for effortless kitchen identification
    const dineInByTable = new Map<string, KotRecord[]>();
    for (const k of dineIn) {
      const tableKey = k.order?.table
        ? `Table ${k.order.table.tableNumber}${k.order.table.sectionName ? ` (${k.order.table.sectionName})` : ""}`
        : "Unassigned Table";
      const list = dineInByTable.get(tableKey) ?? [];
      list.push(k);
      dineInByTable.set(tableKey, list);
    }
    return { dineIn, dineInByTable, takeaway, delivery };
  }, [kots]);

  function renderKotCard(kot: KotRecord) {
    const elapsed = formatElapsed(kot.firedAt, nowMs);
    const isDelayed = elapsed.mins >= 15;
    const isUrgent = kot.priority > 0;
    const orderType = kot.order?.orderType ?? "DINE_IN";

    const nextAction: {
      label: string;
      status: "ACCEPTED" | "PREPARING" | "READY" | "SERVED";
      btnClass: string;
    } =
      kot.status === "NEW" || kot.status === "QUEUED"
        ? {
            label: t("kds.acceptOrder"),
            status: "ACCEPTED",
            btnClass: "bg-blue-600 hover:bg-blue-700 text-white",
          }
        : kot.status === "ACCEPTED"
          ? {
              label: t("kds.startPreparing"),
              status: "PREPARING",
              btnClass: "bg-amber-600 hover:bg-amber-700 text-white",
            }
          : kot.status === "PREPARING"
            ? {
                label: t("kds.markReady"),
                status: "READY",
                btnClass: "bg-emerald-600 hover:bg-emerald-700 text-white",
              }
            : {
                label: t("kds.markServed"),
                status: "SERVED",
                btnClass: "bg-slate-800 hover:bg-slate-900 text-white",
              };

    return (
      <article
        key={kot.id}
        className={`flex flex-col justify-between rounded-xl border-2 bg-white p-4 shadow-sm transition-shadow hover:shadow-md ${
          isDelayed
            ? "border-red-500"
            : isUrgent
              ? "border-amber-500"
              : kot.status === "READY"
                ? "border-emerald-500"
                : "border-slate-200"
        }`}
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-base font-extrabold text-slate-900">
                  {kot.order?.orderNumber ?? kot.kotNumber}
                </span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">
                  {kot.kotNumber}
                </span>
                {isUrgent && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                    PRIORITY
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-semibold text-slate-700">
                  {orderType === "DINE_IN" && kot.order?.table
                    ? `Table ${kot.order.table.tableNumber}`
                    : orderType.replace("_", " ")}
                </span>
                <span>·</span>
                <span>Received {formatClockTime(kot.firedAt)}</span>
                {kot.station && (
                  <>
                    <span>·</span>
                    <span>{kot.station.name}</span>
                  </>
                )}
              </div>
            </div>

            <div className="text-right">
              <div
                className={`rounded-lg px-2 py-1 font-mono text-xs font-bold ${
                  isDelayed
                    ? "bg-red-100 text-red-700"
                    : "bg-slate-100 text-slate-800"
                }`}
              >
                ⏱ {elapsed.label}
              </div>
              <span className="mt-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand">
                {kot.status}
              </span>
            </div>
          </div>

          <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100 pt-2">
            {(kot.itemsSnapshot ?? []).map((item) => (
              <li key={item.orderItemId} className="py-2">
                <button
                  type="button"
                  onClick={() => toggleItemReady(kot, item)}
                  className="flex w-full items-start justify-between gap-2 text-left"
                >
                  <div>
                    <span
                      className={`text-sm font-semibold ${
                        item.status === "READY"
                          ? "text-emerald-600 line-through"
                          : "text-slate-900"
                      }`}
                    >
                      {item.quantity}× {item.name}
                    </span>
                    {item.notes && (
                      <div className="mt-0.5 rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
                        Note: {item.notes}
                      </div>
                    )}
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                      item.status === "READY"
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {item.status === "READY" ? "READY" : "PREP"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => advanceKotStatus(kot, nextAction.status)}
            className={`min-h-[40px] flex-1 rounded-lg px-3 py-2 text-xs font-bold transition-colors ${nextAction.btnClass}`}
          >
            {nextAction.label}
          </button>
          <button
            type="button"
            onClick={() => togglePriority(kot)}
            title="Toggle Priority Rush"
            className="min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            {isUrgent ? "Normal" : "Rush"}
          </button>
        </div>
      </article>
    );
  }

  return (
    <AppShell>
      <div className="space-y-5">
        {/* Header & Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t("nav.kds")}</h1>
            <p className="text-xs text-slate-500">
              Live kitchen order queues organized by Dine-In tables, Takeaway, and Delivery.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                wsConnected
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-amber-50 text-amber-800"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  wsConnected ? "bg-emerald-600" : "bg-amber-500"
                }`}
              />
              {wsConnected ? t("kds.wsLive") : t("kds.pollingFallback")}
            </span>

            {stations.length > 0 && (
              <select
                value={selectedStation}
                onChange={(e) => setSelectedStation(e.target.value)}
                aria-label="Filter Kitchen Station"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold"
              >
                <option value="ALL">All Kitchen Stations</option>
                {stations.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setAvailabilityOpen((v) => !v)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Item Availability ({menuItems.filter((m) => !m.isAvailable).length} Out of Stock)
            </button>
          </div>
        </div>

        {/* Category Queue Tabs */}
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["ALL", `All Queues (${kots.length})`],
              ["DINE_IN", `Dine-In (${categorized.dineIn.length})`],
              ["TAKEAWAY", `Takeaway & Pickup (${categorized.takeaway.length})`],
              ["DELIVERY", `Delivery (${categorized.delivery.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setQueueTab(id)}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                queueTab === id
                  ? "bg-brand text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {msg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
            {msg}
          </div>
        )}

        {/* Item Availability Drawer (replaces confusing 86'd jargon) */}
        {availabilityOpen && (
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Kitchen Item Availability
                </h2>
                <p className="text-xs text-slate-500">
                  Mark items Out of Stock or restore Availability immediately across all POS terminals.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAvailabilityOpen(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {menuItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {item.nameI18n[locale] ?? item.nameI18n["en-IN"]}
                    </div>
                    {item.unavailabilityReason && (
                      <div className="text-[11px] text-amber-700">
                        {item.unavailabilityReason}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleAvailability(item)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      item.isAvailable
                        ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                        : "bg-red-50 text-red-700 hover:bg-red-100"
                    }`}
                  >
                    {item.isAvailable ? "Available" : "Out of Stock"}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 3-Queue Split View or Focused Queue View */}
        {kots.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
            <p className="text-base font-semibold text-slate-700">
              {t("kds.noActiveKots")}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              New Dine-In, Takeaway, and Delivery orders will appear here automatically in real time.
            </p>
          </div>
        ) : (
          <div
            className={`grid gap-6 ${
              queueTab === "ALL" ? "lg:grid-cols-3" : "grid-cols-1"
            }`}
          >
            {/* DINE-IN COLUMN (Table-wise grouped) */}
            {(queueTab === "ALL" || queueTab === "DINE_IN") && (
              <section className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-900">
                    🍽️ Dine-In (Table-Wise)
                  </h2>
                  <span className="rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-bold text-brand">
                    {categorized.dineIn.length}
                  </span>
                </div>
                {categorized.dineIn.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No active dine-in orders.
                  </p>
                ) : (
                  Array.from(categorized.dineInByTable.entries()).map(
                    ([tableLabel, tableKots]) => (
                      <div key={tableLabel} className="space-y-2.5">
                        <div className="flex items-center justify-between rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-slate-800 shadow-sm">
                          <span>{tableLabel}</span>
                          <span className="text-slate-500">
                            {tableKots.length} ticket(s)
                          </span>
                        </div>
                        <div className="space-y-3">
                          {tableKots.map((k) => renderKotCard(k))}
                        </div>
                      </div>
                    ),
                  )
                )}
              </section>
            )}

            {/* TAKEAWAY QUEUE */}
            {(queueTab === "ALL" || queueTab === "TAKEAWAY") && (
              <section className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-900">
                    🛍️ Takeaway & Pickup Queue
                  </h2>
                  <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-700">
                    {categorized.takeaway.length}
                  </span>
                </div>
                {categorized.takeaway.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No active takeaway orders.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {categorized.takeaway.map((k) => renderKotCard(k))}
                  </div>
                )}
              </section>
            )}

            {/* DELIVERY QUEUE */}
            {(queueTab === "ALL" || queueTab === "DELIVERY") && (
              <section className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-900">
                    🛵 Delivery Queue
                  </h2>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                    {categorized.delivery.length}
                  </span>
                </div>
                {categorized.delivery.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No active delivery orders.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {categorized.delivery.map((k) => renderKotCard(k))}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
