"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { generateUuidV7 } from "@restaurant-os/offline";
import {
  calculateGst,
  calculateRoundOffPaise,
  formatCurrency,
  paiseToRupees,
  rupeesToPaise,
  type TaxComponentInput,
} from "@restaurant-os/utils";
import { AppShell } from "@/components/app-shell";
import { useLocale } from "@/components/locale-provider";
import { apiRequest, ensureActiveOutletId, getActiveOutletId } from "@/lib/api";

interface CatalogTaxGroup {
  id: string;
  name: string;
  isInclusive: boolean;
  components: TaxComponentInput[];
}

interface CatalogCategory {
  id: string;
  nameI18n: Record<string, string>;
}

interface CatalogProduct {
  id: string;
  categoryId: string;
  taxGroupId: string | null;
  shortCode: string | null;
  barcode: string | null;
  nameI18n: Record<string, string>;
  dietaryType: "VEG" | "NON_VEG" | "EGG";
  effectivePricePaise: number;
  effectivePriceRupees: number;
  isAvailable: boolean;
}

interface CatalogTable {
  id: string;
  tableNumber: string;
  sectionName: string;
  status: string;
}

interface CatalogSnapshot {
  outletId: string;
  taxGroups: CatalogTaxGroup[];
  categories: CatalogCategory[];
  products: CatalogProduct[];
  tables: CatalogTable[];
}

interface CartLine {
  product: CatalogProduct;
  quantity: number;
  notes: string;
}

interface OpenOrderRecord {
  id: string;
  orderNumber: string;
  orderType: string;
  status: string;
  items: Array<{
    id: string;
    productId: string;
    productNameSnapshot: string;
    quantity: number;
    unitPricePaise: number;
    status: string;
  }>;
  bill?: { id: string } | null;
}

interface FinalizedReceipt {
  invoiceNumber: string;
  grandTotalRupees: number;
  subtotalRupees: number;
  discountRupees: number;
  taxTotalRupees: number;
  roundOffRupees: number;
  status: string;
  billId: string;
  paidRupees: number;
  taxBreakdown: Array<{ name: string; ratePct: number; amountRupees: number }>;
}

export default function PosPage() {
  const { t, locale } = useLocale();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [catalog, setCatalog] = useState<CatalogSnapshot | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [orderType, setOrderType] = useState<
    "DINE_IN" | "TAKEAWAY" | "DELIVERY" | "PICKUP"
  >("DINE_IN");
  const [selectedTableId, setSelectedTableId] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discountRupees, setDiscountRupees] = useState("0");
  const [discountReason, setDiscountReason] = useState("");
  const [activeShiftId, setActiveShiftId] = useState<string | null>(null);
  const [openOrders, setOpenOrders] = useState<OpenOrderRecord[]>([]);
  const [ordersDrawerOpen, setOrdersDrawerOpen] = useState(false);
  const [mergeSelectedIds, setMergeSelectedIds] = useState<string[]>([]);
  const [splitTargetOrder, setSplitTargetOrder] = useState<OpenOrderRecord | null>(null);
  const [splitItemIds, setSplitItemIds] = useState<string[]>([]);
  const [resumedOrderId, setResumedOrderId] = useState<string | null>(null);

  // Checkout / Split Payment state
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [payMethod, setPayMethod] = useState<"CASH" | "UPI" | "CARD">("CASH");
  const [payAmount, setPayAmount] = useState("");
  const [payRef, setPayRef] = useState("");
  const [upiConfirmed, setUpiConfirmed] = useState(true);
  const [receipt, setReceipt] = useState<FinalizedReceipt | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function refreshOpenOrders(outletId?: string) {
    const oid = outletId ?? (await ensureActiveOutletId());
    if (!oid) return;
    try {
      const orders = await apiRequest<OpenOrderRecord[]>(
        `/api/v1/orders?outletId=${oid}`,
        { locale },
      );
      setOpenOrders(
        orders.filter(
          (o) => !o.bill && (o.status === "OPEN" || o.status === "HELD"),
        ),
      );
    } catch {
      // ignore background list errors
    }
  }

  useEffect(() => {
    async function loadCatalogAndShift() {
      const outletId = await ensureActiveOutletId();
      if (!outletId) return;
      try {
        const [snap, shifts] = await Promise.all([
          apiRequest<CatalogSnapshot>(`/api/v1/pos/catalog-snapshot?outletId=${outletId}`, {
            locale,
          }),
          apiRequest<Array<{ id: string; status: string }>>(
            `/api/v1/shifts?outletId=${outletId}`,
            { locale },
          ).catch(() => []),
        ]);
        setCatalog(snap);
        if (snap.tables.length > 0 && !selectedTableId) {
          setSelectedTableId(snap.tables[0].id);
        }
        const openShift = shifts.find((s) => s.status === "OPEN");
        setActiveShiftId(openShift?.id ?? null);
        await refreshOpenOrders(outletId);
      } catch (err) {
        setFeedback(err instanceof Error ? err.message : "Failed to load POS catalog.");
      }
    }
    loadCatalogAndShift();
  }, []);

  // Keyboard shortcuts: F2 search, F9 collect payment, Esc close modal
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "F2") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "F4" && cart.length > 0) {
        e.preventDefault();
        handleHoldCurrentCart();
      } else if (e.key === "F9" && cart.length > 0) {
        e.preventDefault();
        openPaymentFlow();
      } else if (e.key === "Escape") {
        setPaymentModalOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cart.length]);

  const taxGroupMap = useMemo(() => {
    return new Map((catalog?.taxGroups ?? []).map((tg) => [tg.id, tg]));
  }, [catalog]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (catalog?.products ?? []).filter((p) => {
      if (selectedCategory !== "ALL" && p.categoryId !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const allNames = Object.values(p.nameI18n).join(" ").toLowerCase();
      return (
        allNames.includes(q) ||
        (p.shortCode?.toLowerCase().includes(q) ?? false) ||
        (p.barcode?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [catalog, selectedCategory, search]);

  const totals = useMemo(() => {
    const rawSubtotalPaise = cart.reduce(
      (sum, line) => sum + line.product.effectivePricePaise * line.quantity,
      0,
    );
    const discPaise = Math.min(
      rawSubtotalPaise,
      rupeesToPaise(Math.max(0, Number(discountRupees) || 0)),
    );

    let taxablePaise = 0;
    let taxTotalPaise = 0;
    let remainingDisc = discPaise;

    cart.forEach((line, idx) => {
      const lineBase = line.product.effectivePricePaise * line.quantity;
      const isLast = idx === cart.length - 1;
      const lineDisc =
        rawSubtotalPaise === 0
          ? 0
          : isLast
            ? remainingDisc
            : Math.round((discPaise * lineBase) / rawSubtotalPaise);
      remainingDisc -= lineDisc;

      const tg = line.product.taxGroupId
        ? taxGroupMap.get(line.product.taxGroupId)
        : undefined;
      const res = calculateGst({
        amountRupees: paiseToRupees(lineBase),
        discountRupees: paiseToRupees(lineDisc),
        isTaxInclusive: tg?.isInclusive ?? false,
        components: tg?.components ?? [],
      });
      taxablePaise += res.taxablePaise;
      taxTotalPaise += res.taxTotalPaise;
    });

    const { roundOffPaise, payablePaise } = calculateRoundOffPaise(
      taxablePaise + taxTotalPaise,
    );
    return {
      subtotalRupees: paiseToRupees(taxablePaise),
      discountRupees: paiseToRupees(discPaise),
      taxTotalRupees: paiseToRupees(taxTotalPaise),
      roundOffRupees: paiseToRupees(roundOffPaise),
      grandTotalRupees: paiseToRupees(payablePaise),
    };
  }, [cart, discountRupees, taxGroupMap]);

  function addToCart(product: CatalogProduct) {
    if (!product.isAvailable) return;
    setCart((prev) => {
      const existing = prev.find((l) => l.product.id === product.id);
      if (existing) {
        return prev.map((l) =>
          l.product.id === product.id ? { ...l, quantity: l.quantity + 1 } : l,
        );
      }
      return [...prev, { product, quantity: 1, notes: "" }];
    });
  }

  function updateQty(productId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) =>
          l.product.id === productId
            ? { ...l, quantity: l.quantity + delta }
            : l,
        )
        .filter((l) => l.quantity > 0),
    );
  }

  async function handleHoldCurrentCart() {
    if (cart.length === 0) return;
    setBusy(true);
    setFeedback(null);
    try {
      const outletId = await ensureActiveOutletId();
      const orderRes = await apiRequest<{ order: { id: string; orderNumber: string } }>(
        "/api/v1/orders",
        {
          method: "POST",
          locale,
          body: {
            outletId,
            shiftId: activeShiftId ?? undefined,
            tableId: orderType === "DINE_IN" && selectedTableId ? selectedTableId : undefined,
            idempotencyKey: generateUuidV7(),
            orderType,
            items: cart.map((l) => ({
              productId: l.product.id,
              quantity: l.quantity,
              kitchenNotes: l.notes || undefined,
            })),
          },
        },
      );
      await apiRequest(`/api/v1/orders/${orderRes.order.id}/hold`, {
        method: "PATCH",
        locale,
      });
      setCart([]);
      setResumedOrderId(null);
      await refreshOpenOrders(outletId);
      setFeedback(`Order ${orderRes.order.orderNumber} placed on hold.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to hold bill.");
    } finally {
      setBusy(false);
    }
  }

  async function handleResumeOrder(order: OpenOrderRecord) {
    setBusy(true);
    setFeedback(null);
    try {
      if (order.status === "HELD") {
        await apiRequest(`/api/v1/orders/${order.id}/resume`, {
          method: "PATCH",
          locale,
        });
      }
      const productById = new Map((catalog?.products ?? []).map((p) => [p.id, p]));
      const restored: CartLine[] = [];
      for (const item of order.items.filter((i) => i.status === "ACTIVE")) {
        const prod = productById.get(item.productId);
        if (prod) {
          restored.push({ product: prod, quantity: item.quantity, notes: "" });
        }
      }
      setCart(restored);
      setResumedOrderId(order.id);
      setOrdersDrawerOpen(false);
      await refreshOpenOrders();
      setFeedback(`Resumed ${order.orderNumber}.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to resume order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmSplit() {
    if (!splitTargetOrder || splitItemIds.length === 0) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        sourceOrder: { orderNumber: string };
        newOrder: { orderNumber: string };
      }>(`/api/v1/orders/${splitTargetOrder.id}/split`, {
        method: "POST",
        locale,
        body: {
          idempotencyKey: generateUuidV7(),
          itemIds: splitItemIds,
        },
      });
      setSplitTargetOrder(null);
      setSplitItemIds([]);
      await refreshOpenOrders();
      setFeedback(
        `Split ${res.sourceOrder.orderNumber} into ${res.newOrder.orderNumber}.`,
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to split bill.");
    } finally {
      setBusy(false);
    }
  }

  async function handleMergeSelected() {
    if (mergeSelectedIds.length < 2) return;
    setBusy(true);
    setFeedback(null);
    try {
      const [targetOrderId, ...sourceOrderIds] = mergeSelectedIds;
      const merged = await apiRequest<{ orderNumber: string }>("/api/v1/orders/merge", {
        method: "POST",
        locale,
        body: { targetOrderId, sourceOrderIds },
      });
      setMergeSelectedIds([]);
      await refreshOpenOrders();
      setFeedback(`Merged ${sourceOrderIds.length + 1} orders into ${merged.orderNumber}.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to merge bills.");
    } finally {
      setBusy(false);
    }
  }

  async function openPaymentFlow() {
    if (cart.length === 0) return;
    setFeedback(null);
    setBusy(true);
    try {
      const outletId = await ensureActiveOutletId();
      let targetOrderId = resumedOrderId;

      if (!targetOrderId) {
        const orderRes = await apiRequest<{ order: { id: string } }>("/api/v1/orders", {
          method: "POST",
          locale,
          body: {
            outletId,
            shiftId: activeShiftId ?? undefined,
            tableId: orderType === "DINE_IN" && selectedTableId ? selectedTableId : undefined,
            idempotencyKey: generateUuidV7(),
            orderType,
            items: cart.map((l) => ({
              productId: l.product.id,
              quantity: l.quantity,
              kitchenNotes: l.notes || undefined,
            })),
          },
        });
        targetOrderId = orderRes.order.id;
      }

      const billRes = await apiRequest<{
        bill: {
          id: string;
          invoiceNumber: string;
          subtotalRupees: number;
          discountRupees: number;
          taxTotalRupees: number;
          roundOffRupees: number;
          grandTotalRupees: number;
          status: string;
          taxBreakdown: Array<{ name: string; ratePct: number; amountRupees: number }>;
        };
      }>(`/api/v1/orders/${targetOrderId}/finalize-bill`, {
        method: "POST",
        locale,
        body: {
          discountRupees: Number(discountRupees) || 0,
          discountReason: discountReason.trim() || undefined,
        },
      });

      setResumedOrderId(null);
      await refreshOpenOrders(outletId);

      setReceipt({
        billId: billRes.bill.id,
        invoiceNumber: billRes.bill.invoiceNumber,
        subtotalRupees: billRes.bill.subtotalRupees,
        discountRupees: billRes.bill.discountRupees,
        taxTotalRupees: billRes.bill.taxTotalRupees,
        roundOffRupees: billRes.bill.roundOffRupees,
        grandTotalRupees: billRes.bill.grandTotalRupees,
        status: billRes.bill.status,
        paidRupees: 0,
        taxBreakdown: billRes.bill.taxBreakdown ?? [],
      });
      setPayAmount(billRes.bill.grandTotalRupees.toFixed(2));
      setPaymentModalOpen(true);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to finalize bill.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCapturePayment(e: React.FormEvent) {
    e.preventDefault();
    if (!receipt) return;
    setBusy(true);
    setFeedback(null);
    try {
      const verificationStatus =
        payMethod === "CASH"
          ? "MANUAL_CONFIRMED"
          : upiConfirmed
            ? "MANUAL_CONFIRMED"
            : "PENDING_CONFIRMATION";

      const res = await apiRequest<{
        bill: {
          status: string;
          payments: Array<{ amountPaise: number; verificationStatus: string }>;
        };
      }>(`/api/v1/bills/${receipt.billId}/payments`, {
        method: "POST",
        locale,
        body: {
          idempotencyKey: generateUuidV7(),
          method: payMethod,
          amountRupees: Number(payAmount),
          verificationStatus,
          referenceNumber: payRef.trim() || undefined,
          shiftId: activeShiftId ?? undefined,
        },
      });

      const confirmedPaise = res.bill.payments
        .filter((p) =>
          ["MANUAL_CONFIRMED", "GATEWAY_CONFIRMED"].includes(p.verificationStatus),
        )
        .reduce((sum, p) => sum + p.amountPaise, 0);
      const paidRupees = paiseToRupees(confirmedPaise);
      const remaining = Math.max(0, receipt.grandTotalRupees - paidRupees);

      setReceipt({
        ...receipt,
        status: res.bill.status,
        paidRupees,
      });
      setPayAmount(remaining.toFixed(2));
      setPayRef("");

      if (res.bill.status === "PAID") {
        setCart([]);
        setDiscountRupees("0");
        setDiscountReason("");
        setFeedback(`Invoice ${receipt.invoiceNumber} settled cleanly.`);
      } else if (verificationStatus === "PENDING_CONFIRMATION") {
        setFeedback(
          "Payment recorded as PENDING CONFIRMATION (unverified UPI/Card is never marked PAID).",
        );
      } else {
        setFeedback(
          `Partial payment captured. Remaining balance: ${formatCurrency(remaining, locale)}`,
        );
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Payment capture failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT: Menu Search, Categories & Product Tiles */}
        <section className="space-y-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex flex-wrap gap-1.5">
              {(["DINE_IN", "TAKEAWAY", "DELIVERY", "PICKUP"] as const).map((ot) => {
                const keyMap = {
                  DINE_IN: "pos.dineIn",
                  TAKEAWAY: "pos.takeaway",
                  DELIVERY: "pos.delivery",
                  PICKUP: "pos.pickup",
                };
                return (
                  <button
                    key={ot}
                    type="button"
                    onClick={() => setOrderType(ot)}
                    className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      orderType === ot
                        ? "bg-brand text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {t(keyMap[ot])}
                  </button>
                );
              })}
            </div>

            {orderType === "DINE_IN" && catalog && catalog.tables.length > 0 && (
              <select
                value={selectedTableId}
                onChange={(e) => setSelectedTableId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium"
              >
                {catalog.tables.map((tbl) => (
                  <option key={tbl.id} value={tbl.id}>
                    {tbl.tableNumber} ({tbl.sectionName})
                  </option>
                ))}
              </select>
            )}
          </div>

          <input
            ref={searchInputRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`${t("pos.searchPlaceholder")} (F2)`}
            className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm shadow-sm focus:border-brand focus:outline-none"
          />

          <div className="flex gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategory("ALL")}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                selectedCategory === "ALL"
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-700"
              }`}
            >
              {t("pos.allCategories")}
            </button>
            {(catalog?.categories ?? []).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                  selectedCategory === cat.id
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-white text-slate-700"
                }`}
              >
                {cat.nameI18n[locale] ?? cat.nameI18n["en-IN"]}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {filteredProducts.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={!p.isAvailable}
                onClick={() => addToCart(p)}
                className={`flex min-h-[100px] flex-col justify-between rounded-xl border p-3.5 text-left shadow-sm transition-all ${
                  p.isAvailable
                    ? "border-slate-200 bg-white hover:border-brand hover:shadow"
                    : "cursor-not-allowed border-slate-200 bg-slate-100 opacity-60"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      p.dietaryType === "VEG"
                        ? "bg-green-600"
                        : p.dietaryType === "EGG"
                          ? "bg-amber-500"
                          : "bg-red-600"
                    }`}
                  />
                  {!p.isAvailable && (
                    <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                      {t("pos.outOfStock")}
                    </span>
                  )}
                </div>
                <div className="mt-2 line-clamp-2 text-sm font-semibold text-slate-900">
                  {p.nameI18n[locale] ?? p.nameI18n["en-IN"]}
                </div>
                <div className="mt-2 text-sm font-bold text-brand">
                  {formatCurrency(p.effectivePriceRupees, locale)}
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* RIGHT: Active Order Cart & Instant Totals */}
        <aside className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="text-base font-bold text-slate-900">
              {t("pos.currentOrder")} ({cart.reduce((s, l) => s + l.quantity, 0)})
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  refreshOpenOrders();
                  setOrdersDrawerOpen(true);
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                {t("pos.openHeldOrders", { count: openOrders.length })}
              </button>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setResumedOrderId(null);
                  }}
                  className="text-xs font-medium text-red-600 hover:underline"
                >
                  {t("pos.clearCart")}
                </button>
              )}
            </div>
          </div>

          {feedback && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              {feedback}
            </div>
          )}

          <div className="my-3 flex-1 divide-y divide-slate-100 overflow-y-auto">
            {cart.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-400">
                {t("pos.emptyCartHint")}
              </p>
            ) : (
              cart.map((line) => (
                <div key={line.product.id} className="py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900">
                      {line.product.nameI18n[locale] ?? line.product.nameI18n["en-IN"]}
                    </span>
                    <span className="text-sm font-semibold text-slate-900">
                      {formatCurrency(
                        paiseToRupees(
                          line.product.effectivePricePaise * line.quantity,
                        ),
                        locale,
                      )}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <input
                      value={line.notes}
                      onChange={(e) =>
                        setCart((prev) =>
                          prev.map((l) =>
                            l.product.id === line.product.id
                              ? { ...l, notes: e.target.value }
                              : l,
                          ),
                        )
                      }
                      placeholder={t("pos.kitchenNotePlaceholder")}
                      className="flex-1 rounded border border-slate-200 px-2 py-1 text-xs"
                    />
                    <div className="inline-flex items-center rounded-lg border border-slate-200">
                      <button
                        type="button"
                        onClick={() => updateQty(line.product.id, -1)}
                        className="px-2.5 py-1 text-sm font-bold text-slate-700"
                      >
                        -
                      </button>
                      <span className="px-2 text-sm font-semibold">{line.quantity}</span>
                      <button
                        type="button"
                        onClick={() => updateQty(line.product.id, 1)}
                        className="px-2.5 py-1 text-sm font-bold text-slate-700"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-3 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min="0"
                value={discountRupees}
                onChange={(e) => setDiscountRupees(e.target.value)}
                placeholder={`${t("pos.discount")} (₹)`}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
              <input
                value={discountReason}
                onChange={(e) => setDiscountReason(e.target.value)}
                placeholder={t("pos.discountReasonPlaceholder")}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="flex justify-between text-slate-600">
              <span>{t("pos.subtotal")}</span>
              <span>{formatCurrency(totals.subtotalRupees, locale)}</span>
            </div>
            {totals.discountRupees > 0 && (
              <div className="flex justify-between text-green-700">
                <span>{t("pos.discount")}</span>
                <span>-{formatCurrency(totals.discountRupees, locale)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600">
              <span>{t("pos.tax")}</span>
              <span>{formatCurrency(totals.taxTotalRupees, locale)}</span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
              <span>{t("pos.grandTotal")}</span>
              <span>{formatCurrency(totals.grandTotalRupees, locale)}</span>
            </div>

            <div className="mt-2 grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={busy || cart.length === 0}
                onClick={handleHoldCurrentCart}
                className="min-h-[48px] rounded-xl border border-slate-300 bg-white px-3 py-3 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                {t("pos.holdBill")} (F4)
              </button>
              <button
                type="button"
                disabled={busy || cart.length === 0}
                onClick={openPaymentFlow}
                className="col-span-2 min-h-[48px] rounded-xl bg-brand px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-brand-hover disabled:opacity-50"
              >
                {t("pos.collectPayment")} (F9)
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* Held / Open Orders Drawer (Resume, Split & Merge Bills) */}
      {ordersDrawerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-lg font-bold text-slate-900">
                {t("pos.openHeldOrders", { count: openOrders.length })}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setOrdersDrawerOpen(false);
                  setSplitTargetOrder(null);
                }}
                className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            {mergeSelectedIds.length >= 2 && (
              <div className="mt-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleMergeSelected}
                  className="min-h-[40px] w-full rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white"
                >
                  {t("pos.mergeSelected", { count: mergeSelectedIds.length })}
                </button>
              </div>
            )}

            {splitTargetOrder ? (
              <div className="mt-4 space-y-3">
                <h4 className="text-sm font-bold text-slate-900">
                  {t("pos.splitOrderTitle")} — {splitTargetOrder.orderNumber}
                </h4>
                <div className="space-y-2">
                  {splitTargetOrder.items
                    .filter((i) => i.status === "ACTIVE")
                    .map((item) => (
                      <label
                        key={item.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={splitItemIds.includes(item.id)}
                            onChange={(e) =>
                              setSplitItemIds((prev) =>
                                e.target.checked
                                  ? [...prev, item.id]
                                  : prev.filter((id) => id !== item.id),
                              )
                            }
                          />
                          {item.quantity}x {item.productNameSnapshot}
                        </span>
                        <span className="font-semibold">
                          {formatCurrency(
                            paiseToRupees(item.unitPricePaise * item.quantity),
                            locale,
                          )}
                        </span>
                      </label>
                    ))}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSplitTargetOrder(null);
                      setSplitItemIds([]);
                    }}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy || splitItemIds.length === 0}
                    onClick={handleConfirmSplit}
                    className="flex-1 rounded-lg bg-brand px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {t("pos.confirmSplit")}
                  </button>
                </div>
              </div>
            ) : openOrders.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                {t("pos.noOpenOrders")}
              </p>
            ) : (
              <div className="mt-4 space-y-2.5">
                {openOrders.map((ord) => (
                  <div
                    key={ord.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 text-sm"
                  >
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={mergeSelectedIds.includes(ord.id)}
                        onChange={(e) =>
                          setMergeSelectedIds((prev) =>
                            e.target.checked
                              ? [...prev, ord.id]
                              : prev.filter((id) => id !== ord.id),
                          )
                        }
                      />
                      <div>
                        <div className="font-semibold text-slate-900">
                          {ord.orderNumber}{" "}
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                            {ord.status}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500">
                          {ord.orderType} · {ord.items.length} items
                        </div>
                      </div>
                    </label>
                    <div className="flex gap-1.5">
                      {ord.items.length >= 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSplitTargetOrder(ord);
                            setSplitItemIds([]);
                          }}
                          className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700"
                        >
                          {t("pos.splitBill")}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleResumeOrder(ord)}
                        className="rounded-lg bg-brand px-2.5 py-1 text-xs font-semibold text-white"
                      >
                        {t("pos.resumeOrder")}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Split Payment & Thermal Receipt Modal */}
      {paymentModalOpen && receipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {receipt.invoiceNumber}
                </h3>
                <p className="text-xs text-slate-500">
                  {t("pos.paymentStatus")}: <strong className="text-slate-800">{receipt.status}</strong> · {t("pos.paidAmount")}:{" "}
                  {formatCurrency(receipt.paidRupees, locale)} /{" "}
                  {formatCurrency(receipt.grandTotalRupees, locale)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            {receipt.status !== "PAID" ? (
              <form onSubmit={handleCapturePayment} className="mt-4 space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  {(["CASH", "UPI", "CARD"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPayMethod(m)}
                      className={`min-h-[42px] rounded-lg border text-sm font-semibold ${
                        payMethod === m
                          ? "border-brand bg-orange-50 text-brand"
                          : "border-slate-200 text-slate-700"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold"
                />

                {payMethod !== "CASH" && (
                  <>
                    <input
                      value={payRef}
                      onChange={(e) => setPayRef(e.target.value)}
                      placeholder={t("pos.upiReferencePlaceholder")}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={upiConfirmed}
                        onChange={(e) => setUpiConfirmed(e.target.checked)}
                      />
                      {t("pos.upiConfirmedLabel")}
                    </label>
                  </>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[44px] w-full rounded-lg bg-brand px-4 py-2 text-sm font-bold text-white hover:bg-brand-hover"
                >
                  {t("pos.recordPayment", { method: payMethod })}
                </button>
              </form>
            ) : (
              <div className="mt-4 space-y-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 font-mono text-xs">
                <div className="text-center font-bold">TAX INVOICE (80mm Preview)</div>
                <div className="flex justify-between">
                  <span>Invoice:</span>
                  <span>{receipt.invoiceNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span>Taxable:</span>
                  <span>{formatCurrency(receipt.subtotalRupees, locale)}</span>
                </div>
                {receipt.taxBreakdown.map((tb) => (
                  <div key={tb.name} className="flex justify-between">
                    <span>
                      {tb.name} ({tb.ratePct}%):
                    </span>
                    <span>{formatCurrency(tb.amountRupees, locale)}</span>
                  </div>
                ))}
                <div className="flex justify-between border-t border-slate-300 pt-2 font-bold">
                  <span>TOTAL PAID:</span>
                  <span>{formatCurrency(receipt.grandTotalRupees, locale)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="mt-2 min-h-[40px] w-full rounded-lg bg-slate-900 px-3 py-2 font-sans text-xs font-semibold text-white"
                >
                  {t("pos.printReceipt")}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
