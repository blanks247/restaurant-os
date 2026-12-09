"use client";

import { useParams } from "next/navigation";
import React, { useEffect, useState } from "react";
import { generateUuidV7 } from "@restaurant-os/offline";
import { formatCurrency } from "@restaurant-os/utils";
import { LanguageSwitcher, useLocale } from "../../../components/locale-provider";
import { API_BASE } from "../../../lib/api";

interface QrMenuData {
  table: { id: string; tableNumber: string; sectionName: string };
  outlet: { name: string };
  products: Array<{
    id: string;
    nameI18n: Record<string, string>;
    pricePaise: number;
    isAvailable: boolean;
  }>;
}

export default function QrTableMenuPage() {
  const params = useParams<{ qrToken: string }>();
  const qrToken = params?.qrToken ?? "";
  const { locale, t } = useLocale();

  const [data, setData] = useState<QrMenuData | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [guestName, setGuestName] = useState("");
  const [placedOrders, setPlacedOrders] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const localName = (m: Record<string, string>) =>
    m[locale] || m["en-IN"] || Object.values(m)[0] || "";

  useEffect(() => {
    if (!qrToken) return;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/v1/public/qr/${qrToken}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json?.message || "Invalid or revoked QR code");
        setData(json.data);
      } catch (e) {
        setError(e instanceof Error ? e.message : "QR menu unavailable");
      } finally {
        setLoading(false);
      }
    })();
  }, [qrToken]);

  async function handleOrder() {
    const items = Object.entries(cart).map(([productId, quantity]) => ({
      productId,
      quantity,
    }));
    if (items.length === 0) return;
    setError("");
    try {
      const res = await fetch(`${API_BASE}/api/v1/public/qr/${qrToken}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: guestName.trim() || undefined,
          customerLocale: locale,
          idempotencyKey: generateUuidV7(),
          items,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || "Order failed");
      setPlacedOrders((prev) => [
        json.data.onlineOrder?.order?.orderNumber || "Sent to Kitchen",
        ...prev,
      ]);
      setCart({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to place table order");
    }
  }

  if (loading) return <div className="p-8 text-center text-sm text-slate-500">Loading QR menu...</div>;
  if (!data) return <div className="p-8 text-center text-sm text-red-600">{error}</div>;

  const totalPaise = Object.entries(cart).reduce((s, [pid, qty]) => {
    const p = data.products.find((x) => x.id === pid);
    return s + (p ? p.pricePaise * qty : 0);
  }, 0);

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-4 py-3">
        <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-base font-bold text-slate-900">
              {data.outlet.name} · {t("online.qrTableTitle")} ({data.table.tableNumber})
            </h1>
            <p className="text-xs text-slate-500">{t("online.noLoginRequired")}</p>
          </div>
          <LanguageSwitcher />
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-4 p-4">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}
        {placedOrders.length > 0 && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
            Sent directly to Kitchen (KDS): {placedOrders.join(", ")}
          </div>
        )}

        <input
          placeholder="Your Name (optional)"
          value={guestName}
          onChange={(e) => setGuestName(e.target.value)}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        />

        <div className="space-y-2.5">
          {data.products.map((p) => {
            const qty = cart[p.id] || 0;
            return (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3.5"
              >
                <div>
                  <div className="font-semibold text-slate-900">{localName(p.nameI18n)}</div>
                  <div className="text-xs font-bold text-slate-600">
                    {formatCurrency(p.pricePaise / 100, locale)}
                  </div>
                </div>
                {!p.isAvailable ? (
                  <span className="rounded bg-red-100 px-2 py-0.5 text-xs text-red-700">
                    {t("online.outOfStock")}
                  </span>
                ) : (
                  <div className="flex items-center gap-2">
                    {qty > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) => {
                            const n = (prev[p.id] || 0) - 1;
                            const c = { ...prev };
                            if (n <= 0) delete c[p.id];
                            else c[p.id] = n;
                            return c;
                          })
                        }
                        className="h-7 w-7 rounded border border-slate-300 font-bold"
                      >
                        -
                      </button>
                    )}
                    {qty > 0 && <span className="text-sm font-bold">{qty}</span>}
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) => ({ ...prev, [p.id]: (prev[p.id] || 0) + 1 }))
                      }
                      className="rounded-lg bg-brand px-3 py-1 text-xs font-bold text-white"
                    >
                      +
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {totalPaise > 0 && (
          <button
            type="button"
            onClick={handleOrder}
            className="w-full rounded-xl bg-brand py-3 text-sm font-bold text-white shadow-lg"
          >
            {t("online.placeOrder")} · {formatCurrency(totalPaise / 100, locale)}
          </button>
        )}
      </main>
    </div>
  );
}
