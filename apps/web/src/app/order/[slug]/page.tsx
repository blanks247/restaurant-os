"use client";

import { useParams } from "next/navigation";
import React, { useEffect, useState } from "react";
import { generateUuidV7 } from "@restaurant-os/offline";
import { formatCurrency } from "@restaurant-os/utils";
import { LanguageSwitcher, useLocale } from "../../../components/locale-provider";
import { API_BASE } from "../../../lib/api";

interface StorefrontData {
  config: {
    brandTitle: string;
    primaryColor: string;
    enableDelivery: boolean;
    enablePickup: boolean;
    enableTakeaway: boolean;
    enableOnlinePayment: boolean;
    enableCashOnDelivery: boolean;
    supportWhatsappPhone: string | null;
  };
  outlet: { id: string; name: string; phone: string | null };
  categories: Array<{ id: string; nameI18n: Record<string, string> }>;
  products: Array<{
    id: string;
    categoryId: string;
    nameI18n: Record<string, string>;
    descriptionI18n: Record<string, string>;
    dietaryType: string;
    pricePaise: number;
    isAvailable: boolean;
  }>;
  deliveryZones: Array<{
    id: string;
    name: string;
    deliveryFeePaise: number;
    freeDeliveryAbovePaise: number | null;
    minOrderPaise: number;
    estimatedMinutes: number;
  }>;
}

export default function CustomerStorefrontPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? "";
  const { locale, t } = useLocale();

  const [data, setData] = useState<StorefrontData | null>(null);
  const [selectedCat, setSelectedCat] = useState<string>("ALL");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [orderType, setOrderType] = useState<"DELIVERY" | "PICKUP" | "TAKEAWAY">("DELIVERY");
  const [zoneId, setZoneId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [paymentMode, setPaymentMode] = useState<"COD" | "ONLINE">("COD");
  const [tracked, setTracked] = useState<{
    trackingToken: string;
    status: string;
    grandTotalPaise: string;
    order?: { orderNumber: string };
  } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const localName = (m: Record<string, string> | undefined) =>
    (m && (m[locale] || m["en-IN"] || Object.values(m)[0])) || "";

  useEffect(() => {
    if (!slug) return;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/v1/public/storefront/${slug}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json?.message || "Storefront unavailable");
        setData(json.data);
        if (json.data.deliveryZones?.[0]) {
          setZoneId(json.data.deliveryZones[0].id);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load storefront");
      } finally {
        setLoading(false);
      }
    })();
  }, [slug]);

  function addQty(productId: string, delta: number) {
    setCart((prev) => {
      const next = (prev[productId] || 0) + delta;
      if (next <= 0) {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      }
      return { ...prev, [productId]: next };
    });
  }

  async function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (!data) return;
    const items = Object.entries(cart).map(([productId, quantity]) => ({
      productId,
      quantity,
    }));
    if (items.length === 0) return;
    setError("");
    try {
      const res = await fetch(`${API_BASE}/api/v1/public/storefront/${slug}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderType,
          customerName,
          customerPhone,
          customerLocale: locale,
          deliveryZoneId: orderType === "DELIVERY" && zoneId ? zoneId : undefined,
          deliveryAddress:
            orderType === "DELIVERY" ? { line1: addressLine } : undefined,
          couponCode: couponCode.trim() || undefined,
          paymentMode,
          idempotencyKey: generateUuidV7(),
          items,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || "Order failed");
      setTracked(json.data.onlineOrder);
      setCart({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
    }
  }

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading menu...</div>;
  }
  if (!data) {
    return (
      <div className="p-8 text-center text-sm text-red-600">
        {error || "Storefront not found."}
      </div>
    );
  }

  const cartSubtotalPaise = Object.entries(cart).reduce((sum, [pid, qty]) => {
    const p = data.products.find((x) => x.id === pid);
    return sum + (p ? p.pricePaise * qty : 0);
  }, 0);

  const visibleProducts =
    selectedCat === "ALL"
      ? data.products
      : data.products.filter((p) => p.categoryId === selectedCat);

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      <header
        className="sticky top-0 z-20 border-b border-slate-200 bg-white px-4 py-3 shadow-sm"
      >
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{data.config.brandTitle}</h1>
            <p className="text-xs text-slate-500">{data.outlet.name}</p>
          </div>
          <LanguageSwitcher />
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 p-4">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        {tracked && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4">
            <div className="text-sm font-bold text-emerald-900">
              {t("online.trackOrder")}: {tracked.order?.orderNumber} — {tracked.status}
            </div>
            <div className="mt-1 text-xs text-emerald-800">
              Total: {formatCurrency(Number(tracked.grandTotalPaise || "0") / 100, locale)} ·
              Tracking ID: <span className="font-mono">{tracked.trackingToken}</span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Menu Column */}
          <div className="space-y-4 lg:col-span-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedCat("ALL")}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  selectedCat === "ALL"
                    ? "bg-brand text-white"
                    : "bg-white text-slate-700 border border-slate-200"
                }`}
              >
                All
              </button>
              {data.categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCat(c.id)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    selectedCat === c.id
                      ? "bg-brand text-white"
                      : "bg-white text-slate-700 border border-slate-200"
                  }`}
                >
                  {localName(c.nameI18n)}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {visibleProducts.map((p) => {
                const qty = cart[p.id] || 0;
                return (
                  <div
                    key={p.id}
                    className={`flex flex-col justify-between rounded-xl border bg-white p-4 ${
                      p.isAvailable ? "border-slate-200" : "border-slate-200 opacity-60"
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-semibold text-slate-900">
                          {localName(p.nameI18n)}
                        </h3>
                        <span className="text-sm font-bold text-slate-900">
                          {formatCurrency(p.pricePaise / 100, locale)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        {localName(p.descriptionI18n)}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-end">
                      {!p.isAvailable ? (
                        <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                          {t("online.outOfStock")}
                        </span>
                      ) : qty === 0 ? (
                        <button
                          type="button"
                          onClick={() => addQty(p.id, 1)}
                          className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          + Add
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => addQty(p.id, -1)}
                            className="h-7 w-7 rounded border border-slate-300 font-bold"
                          >
                            -
                          </button>
                          <span className="text-sm font-bold">{qty}</span>
                          <button
                            type="button"
                            onClick={() => addQty(p.id, 1)}
                            className="h-7 w-7 rounded bg-brand font-bold text-white"
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Checkout Column */}
          <form
            onSubmit={handleCheckout}
            className="h-fit space-y-3 rounded-xl border border-slate-200 bg-white p-4"
          >
            <h2 className="text-base font-bold text-slate-900">
              {t("online.guestCheckout")}
            </h2>

            <div className="grid grid-cols-3 gap-1.5">
              {(["DELIVERY", "PICKUP", "TAKEAWAY"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setOrderType(mode)}
                  className={`rounded-lg py-1.5 text-xs font-semibold ${
                    orderType === mode
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {mode === "DELIVERY"
                    ? t("online.delivery")
                    : mode === "PICKUP"
                      ? t("online.pickup")
                      : t("online.takeaway")}
                </button>
              ))}
            </div>

            <input
              required
              placeholder="Your Name"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              placeholder="Mobile Number"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />

            {orderType === "DELIVERY" && (
              <>
                {data.deliveryZones.length > 0 && (
                  <select
                    value={zoneId}
                    onChange={(e) => setZoneId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    {data.deliveryZones.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} (₹{(z.deliveryFeePaise / 100).toFixed(0)} · ~{z.estimatedMinutes}m)
                      </option>
                    ))}
                  </select>
                )}
                <input
                  required
                  placeholder="Delivery Address"
                  value={addressLine}
                  onChange={(e) => setAddressLine(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </>
            )}

            <input
              placeholder={t("online.applyCoupon")}
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />

            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value as "COD" | "ONLINE")}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="COD">Cash / Pay on Delivery</option>
              <option value="ONLINE">Online Payment (Razorpay)</option>
            </select>

            <div className="border-t border-slate-100 pt-2 text-sm font-bold text-slate-900">
              Subtotal: {formatCurrency(cartSubtotalPaise / 100, locale)}
            </div>

            <button
              type="submit"
              disabled={cartSubtotalPaise === 0}
              className="w-full rounded-lg bg-brand py-2.5 text-sm font-bold text-white disabled:opacity-40"
            >
              {t("online.placeOrder")}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
