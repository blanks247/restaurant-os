"use client";

import React, { useEffect, useRef, useState } from "react";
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
}

function formatElapsed(firedAtIso: string, nowMs: number): { label: string; mins: number } {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(firedAtIso).getTime()) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return {
    label: `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`,
    mins,
  };
}

export default function KdsPage() {
  const { t, locale } = useLocale();
  const [kots, setKots] = useState<KotRecord[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [selectedStation, setSelectedStation] = useState<string>("ALL");
  const [wsConnected, setWsConnected] = useState(false);
  const [darkKds, setDarkKds] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const [drawer86Open, setDrawer86Open] = useState(false);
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
      setMsg(err instanceof Error ? err.message : "Failed to load KDS orders.");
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

  // Live 1-second timer tick for preparation durations & delayed alerts
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    loadStationsAndMenu();
    fetchKotsFromServer();
  }, [selectedStation]);

  // Real-time WebSocket connection with automatic reconnection + 10s HTTP polling fallback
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
        // Full PostgreSQL state recovery on every connect/reconnect (zero lost orders)
        fetchKotsFromServer();
      });

      socket.on("disconnect", () => {
        setWsConnected(false);
      });

      const handleKotEvent = (envelope: { eventId?: string; kot?: KotRecord }) => {
        if (envelope.eventId && seenEventsRef.current.has(envelope.eventId)) {
          return;
        }
        if (envelope.eventId) {
          seenEventsRef.current.add(envelope.eventId);
        }
        const incoming = envelope.kot;
        if (!incoming) return;
        if (selectedStation !== "ALL" && incoming.stationId !== selectedStation) {
          return;
        }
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
              m.id === payload.productId
                ? { ...m, isAvailable: payload.isAvailable }
                : m,
            ),
          );
        },
      );
    }

    connectSocket();

    // HTTP polling fallback every 10s when WebSocket is disconnected
    pollTimer = window.setInterval(() => {
      if (!socket?.connected) {
        fetchKotsFromServer();
      }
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
        body: {
          status: nextStatus,
          idempotencyKey: generateUuidV7(),
        },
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
        {
          method: "PATCH",
          locale,
          body: { status: nextStatus },
        },
      );
      await fetchKotsFromServer();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Item update failed.");
    }
  }

  async function handleToggle86d(item: MenuItem) {
    const outletId = await ensureActiveOutletId();
    if (!outletId) return;
    try {
      await apiRequest(
        `/api/v1/outlets/${outletId}/products/${item.id}/availability`,
        {
          method: "PATCH",
          locale,
          body: { isAvailable: !item.isAvailable },
        },
      );
      setMenuItems((prev) =>
        prev.map((m) =>
          m.id === item.id ? { ...m, isAvailable: !item.isAvailable } : m,
        ),
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "86'd toggle failed.");
    }
  }

  function getNextAction(
    status: KotRecord["status"],
  ): { status: "ACCEPTED" | "PREPARING" | "READY" | "SERVED"; label: string } | null {
    if (status === "NEW" || status === "QUEUED") {
      return { status: "ACCEPTED", label: t("kds.acceptOrder") };
    }
    if (status === "ACCEPTED") {
      return { status: "PREPARING", label: t("kds.startPreparing") };
    }
    if (status === "PREPARING") {
      return { status: "READY", label: t("kds.markReady") };
    }
    if (status === "READY") {
      return { status: "SERVED", label: t("kds.markServed") };
    }
    return null;
  }

  return (
    <AppShell>
      <div
        className={`space-y-4 rounded-2xl p-4 transition-colors ${
          darkKds ? "bg-slate-950 text-white" : "bg-transparent text-slate-900"
        }`}
      >
        {/* Top KDS Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">{t("nav.kds")}</h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                wsConnected
                  ? "bg-green-100 text-green-800"
                  : "bg-amber-100 text-amber-900"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  wsConnected ? "bg-green-600" : "bg-amber-600"
                }`}
              />
              {wsConnected ? t("kds.wsLive") : t("kds.pollingFallback")}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawer86Open(true)}
              className="min-h-[40px] rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100"
            >
              {t("kds.toggle86d")}
            </button>
            <button
              type="button"
              onClick={() => setDarkKds((d) => !d)}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
            >
              {darkKds ? t("kds.lightMode") : t("kds.darkMode")}
            </button>
          </div>
        </div>

        {/* Station Filter Pills */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedStation("ALL")}
            className={`min-h-[40px] shrink-0 rounded-full px-4 py-1.5 text-xs font-bold ${
              selectedStation === "ALL"
                ? "bg-brand text-white"
                : "border border-slate-300 bg-white text-slate-800"
            }`}
          >
            {t("kds.allStations")}
          </button>
          {stations.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setSelectedStation(st.id)}
              className={`min-h-[40px] shrink-0 rounded-full px-4 py-1.5 text-xs font-bold ${
                selectedStation === st.id
                  ? "bg-brand text-white"
                  : "border border-slate-300 bg-white text-slate-800"
              }`}
            >
              {st.name}
            </button>
          ))}
        </div>

        {msg && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-900">
            {msg}
          </div>
        )}

        {/* Active KOT Grid */}
        {kots.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            {t("kds.noActiveKots")}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {kots.map((kot) => {
              const { label: elapsed, mins } = formatElapsed(kot.firedAt, nowMs);
              const isDelayed = mins >= 15;
              const isWarn = mins >= 10 && mins < 15;
              const headerBg = isDelayed
                ? "bg-red-600 text-white"
                : isWarn
                  ? "bg-amber-500 text-slate-950"
                  : kot.status === "READY"
                    ? "bg-green-600 text-white"
                    : "bg-slate-900 text-white";

              const nextAction = getNextAction(kot.status);
              const items = Array.isArray(kot.itemsSnapshot) ? kot.itemsSnapshot : [];

              return (
                <article
                  key={kot.id}
                  className={`flex flex-col overflow-hidden rounded-2xl border shadow-sm ${
                    darkKds
                      ? "border-slate-700 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-900"
                  }`}
                >
                  <div className={`flex items-center justify-between px-4 py-3 ${headerBg}`}>
                    <div>
                      <div className="flex items-center gap-2 text-sm font-bold">
                        <span>{kot.kotNumber}</span>
                        {kot.priority > 0 && (
                          <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-black text-red-700">
                            {t("kds.rushPriority")}
                          </span>
                        )}
                        {isDelayed && (
                          <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-black text-red-700">
                            {t("kds.delayedAlert")}
                          </span>
                        )}
                      </div>
                      <div className="text-xs opacity-90">
                        {kot.order?.orderType}
                        {kot.order?.table ? ` · ${kot.order.table.tableNumber}` : ""}
                        {kot.station ? ` · ${kot.station.name}` : ""}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-lg font-black">{elapsed}</div>
                      <button
                        type="button"
                        onClick={() => togglePriority(kot)}
                        className="text-[10px] underline opacity-90"
                      >
                        {kot.priority > 0 ? "Normal" : t("kds.rushPriority")}
                      </button>
                    </div>
                  </div>

                  {/* Item-Level Partial Completion List */}
                  <div className="flex-1 divide-y divide-slate-200/60 px-4 py-2">
                    {items.map((item) => (
                      <button
                        key={item.orderItemId ?? item.name}
                        type="button"
                        onClick={() => toggleItemReady(kot, item)}
                        className="flex w-full items-center justify-between gap-2 py-2.5 text-left"
                      >
                        <div>
                          <div
                            className={`text-base font-bold ${
                              item.status === "READY"
                                ? "text-green-600 line-through"
                                : item.status === "CANCELLED"
                                  ? "text-red-600 line-through"
                                  : ""
                            }`}
                          >
                            {item.quantity}× {item.name}
                          </div>
                          {item.notes && (
                            <div className="text-xs font-semibold text-amber-600">
                              • {item.notes}
                            </div>
                          )}
                        </div>
                        <span
                          className={`rounded-md px-2 py-1 text-xs font-bold ${
                            item.status === "READY"
                              ? "bg-green-100 text-green-800"
                              : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {item.status === "READY" ? "✓" : item.status}
                        </span>
                      </button>
                    ))}
                  </div>

                  {nextAction && (
                    <div className="p-3">
                      <button
                        type="button"
                        onClick={() => advanceKotStatus(kot, nextAction.status)}
                        className="min-h-[52px] w-full rounded-xl bg-brand px-4 py-3 text-base font-bold text-white shadow-sm hover:bg-brand-hover"
                      >
                        {nextAction.label}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* 86'd Quick Toggle Drawer */}
      {drawer86Open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-lg font-bold text-slate-900">
                {t("kds.toggle86d")}
              </h3>
              <button
                type="button"
                onClick={() => setDrawer86Open(false)}
                className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>
            <div className="mt-4 divide-y divide-slate-100">
              {menuItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 py-2.5 text-sm"
                >
                  <span className="font-medium text-slate-900">
                    {item.nameI18n[locale] ?? item.nameI18n["en-IN"]}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleToggle86d(item)}
                    className={`min-h-[38px] rounded-lg px-3 py-1 text-xs font-bold ${
                      item.isAvailable
                        ? "bg-green-50 text-green-700"
                        : "bg-red-100 text-red-700"
                    }`}
                  >
                    {item.isAvailable ? t("menu.available") : t("menu.unavailable")}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
