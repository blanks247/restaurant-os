"use client";

import React, { useCallback, useEffect, useState } from "react";
import { generateUuidV7 } from "@restaurant-os/offline";
import {
  formatCurrency,
  microUnitsToDisplay,
  quantityToMicroUnits,
} from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { Phase6Nav } from "../../components/phase6-nav";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

type TabId = "stock" | "batches" | "wastage" | "counts" | "transfers" | "ledger";

interface InventoryItemRow {
  id: string;
  sku: string;
  nameI18n: Record<string, string>;
  categoryName: string;
  itemType: "RAW_MATERIAL" | "PACKAGING" | "SEMI_FINISHED";
  baseUnit: "GRAM" | "MILLILITER" | "PIECE";
  purchaseUnit: string;
  purchaseToBaseFactor: string;
  minStockMicro: string;
  trackBatches: boolean;
  isLowStock: boolean;
  balance: {
    onHandMicro: string;
    inTransitOutMicro: string;
    openingStockMicro: string;
    weightedAvgCostPaise: string;
    totalValuePaise: string;
    lastCountedAt: string | null;
  };
}

interface ValuationSummary {
  totalItemsTracked: number;
  totalValuePaise: string;
  rawMaterialValuePaise: string;
  packagingValuePaise: string;
  inTransitValuePaise: string;
  lowStockCount: number;
  expiringBatchesCount: number;
}

interface BatchRow {
  id: string;
  batchNumber: string;
  expiresAt: string | null;
  initialMicro: string;
  remainingMicro: string;
  unitCostPaise: string;
  status: "ACTIVE" | "EXPIRED" | "DEPLETED";
  item: { id: string; sku: string; nameI18n: Record<string, string>; baseUnit: string };
}

interface WastageRow {
  id: string;
  quantityMicro: string;
  costPaise: string;
  reason: string;
  notes: string | null;
  createdAt: string;
  item: { id: string; sku: string; nameI18n: Record<string, string>; baseUnit: string };
}

interface StockCountRow {
  id: string;
  countNumber: string;
  status: string;
  createdAt: string;
  items: Array<{
    id: string;
    theoreticalMicro: string;
    countedMicro: string;
    varianceMicro: string;
    varianceCostPaise: string;
    item: { id: string; sku: string; nameI18n: Record<string, string>; baseUnit: string };
  }>;
}

interface TransferRow {
  id: string;
  transferNumber: string;
  status: "DRAFT" | "DISPATCHED" | "RECEIVED" | "CANCELLED";
  fromOutlet: { id: string; name: string; code: string };
  toOutlet: { id: string; name: string; code: string };
  items: Array<{
    id: string;
    quantityMicro: string;
    unitCostPaise: string;
    item: { id: string; sku: string; nameI18n: Record<string, string>; baseUnit: string };
  }>;
}

interface MovementRow {
  id: string;
  movementType: string;
  deltaMicro: string;
  balanceAfterMicro: string;
  unitCostPaise: string;
  totalCostPaise: string;
  reasonCode: string | null;
  notes: string | null;
  createdAt: string;
  item: { id: string; sku: string; nameI18n: Record<string, string>; baseUnit: string };
}

interface OutletRow {
  id: string;
  name: string;
  code: string;
}

function unitShort(baseUnit: string): string {
  if (baseUnit === "GRAM") return "g";
  if (baseUnit === "MILLILITER") return "ml";
  return "pcs";
}

function paiseStrToRupees(paiseStr: string): number {
  return Number(paiseStr || "0") / 100;
}

export default function InventoryPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState<string>("");
  const [outlets, setOutlets] = useState<OutletRow[]>([]);
  const [activeTab, setActiveTab] = useState<TabId>("stock");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");

  const [items, setItems] = useState<InventoryItemRow[]>([]);
  const [valuation, setValuation] = useState<ValuationSummary | null>(null);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [wastageLogs, setWastageLogs] = useState<WastageRow[]>([]);
  const [counts, setCounts] = useState<StockCountRow[]>([]);
  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [movementsCursor, setMovementsCursor] = useState<string | null>(null);

  const [notice, setNotice] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);

  // Create Item Form
  const [showAddItem, setShowAddItem] = useState(false);
  const [sku, setSku] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [itemType, setItemType] = useState<"RAW_MATERIAL" | "PACKAGING">("RAW_MATERIAL");
  const [baseUnit, setBaseUnit] = useState<"GRAM" | "MILLILITER" | "PIECE">("GRAM");
  const [minStockQty, setMinStockQty] = useState("500");
  const [trackBatches, setTrackBatches] = useState(true);

  // Opening / Adjustment Modal
  const [stockModal, setStockModal] = useState<{
    mode: "opening" | "adjust";
    item: InventoryItemRow;
  } | null>(null);
  const [qtyInput, setQtyInput] = useState("");
  const [costPaiseInput, setCostPaiseInput] = useState("20");
  const [reasonInput, setReasonInput] = useState("MANUAL_CORRECTION");

  // Batch Form
  const [batchItemId, setBatchItemId] = useState("");
  const [batchNumber, setBatchNumber] = useState("");
  const [batchQty, setBatchQty] = useState("1000");
  const [batchCost, setBatchCost] = useState("25");
  const [batchExpiry, setBatchExpiry] = useState("");

  // Wastage Form
  const [wastageItemId, setWastageItemId] = useState("");
  const [wastageQty, setWastageQty] = useState("100");
  const [wastageReason, setWastageReason] = useState("SPOILED");

  // Stock Count Form
  const [countItemId, setCountItemId] = useState("");
  const [countedQty, setCountedQty] = useState("0");

  // Transfer Form
  const [toOutletId, setToOutletId] = useState("");
  const [transferItemId, setTransferItemId] = useState("");
  const [transferQty, setTransferQty] = useState("500");

  const localName = (nameI18n: Record<string, string>) =>
    nameI18n[locale] || nameI18n["en-IN"] || Object.values(nameI18n)[0] || "";

  const loadAll = useCallback(async (oid: string) => {
    setError("");
    try {
      const [itemsRes, valRes, batchRes, wastRes, cntRes, trfRes, movRes] =
        await Promise.all([
          apiRequest<{ allowNegativeStock: boolean; items: InventoryItemRow[] }>(
            `/api/v1/inventory/items?outletId=${oid}`,
          ),
          apiRequest<ValuationSummary>(`/api/v1/inventory/valuation?outletId=${oid}`),
          apiRequest<{ batches: BatchRow[] }>(`/api/v1/inventory/batches?outletId=${oid}`),
          apiRequest<{ logs: WastageRow[] }>(`/api/v1/inventory/wastage?outletId=${oid}`),
          apiRequest<{ counts: StockCountRow[] }>(`/api/v1/inventory/counts?outletId=${oid}`),
          apiRequest<{ transfers: TransferRow[] }>(`/api/v1/inventory/transfers?outletId=${oid}`),
          apiRequest<{
            movements: MovementRow[];
            pagination?: { nextCursor: string | null };
          }>(`/api/v1/inventory/movements?outletId=${oid}&limit=25`),
        ]);
      setItems(itemsRes.items);
      setValuation(valRes);
      setBatches(batchRes.batches);
      setWastageLogs(wastRes.logs);
      setCounts(cntRes.counts);
      setTransfers(trfRes.transfers);
      setMovements(movRes.movements);
      setMovementsCursor(movRes.pagination?.nextCursor ?? null);
      if (itemsRes.items[0]) {
        setBatchItemId((prev) => prev || itemsRes.items[0].id);
        setWastageItemId((prev) => prev || itemsRes.items[0].id);
        setCountItemId((prev) => prev || itemsRes.items[0].id);
        setTransferItemId((prev) => prev || itemsRes.items[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load inventory");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const oid = await ensureActiveOutletId();
        const outList = await apiRequest<OutletRow[]>("/api/v1/outlets");
        if (!mounted) return;
        setOutlets(outList);
        const other = outList.find((o) => o.id !== oid);
        if (other) setToOutletId(other.id);
        if (oid) {
          setOutletId(oid);
          await loadAll(oid);
        }
      } catch (e) {
        if (mounted) {
          setError(e instanceof Error ? e.message : "Authentication required.");
          setLoading(false);
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, [loadAll]);

  async function handleCreateItem(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId) return;
    setError("");
    try {
      await apiRequest("/api/v1/inventory/items", {
        method: "POST",
        body: {
          sku: sku.trim().toUpperCase(),
          nameI18n: { "en-IN": nameEn.trim(), "hi-IN": nameEn.trim(), "te-IN": nameEn.trim() },
          itemType,
          baseUnit,
          purchaseUnit: baseUnit === "GRAM" ? "KG" : baseUnit === "MILLILITER" ? "LITER" : "PACK",
          purchaseToBaseFactor: baseUnit === "PIECE" ? "10" : "1000",
          minStockMicro: quantityToMicroUnits(Number(minStockQty) || 0, 1).toString(),
          trackBatches,
        },
      });
      setSku("");
      setNameEn("");
      setShowAddItem(false);
      setNotice("Inventory item created.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create item");
    }
  }

  async function handleStockModalSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stockModal || !outletId) return;
    setError("");
    try {
      const micro = quantityToMicroUnits(Number(qtyInput), 1).toString();
      if (stockModal.mode === "opening") {
        await apiRequest("/api/v1/inventory/opening-stock", {
          method: "POST",
          body: {
            outletId,
            itemId: stockModal.item.id,
            quantityMicro: micro,
            unitCostPaise: String(Math.max(0, Math.round(Number(costPaiseInput) || 0))),
            idempotencyKey: generateUuidV7(),
          },
        });
      } else {
        await apiRequest("/api/v1/inventory/adjustments", {
          method: "POST",
          body: {
            outletId,
            itemId: stockModal.item.id,
            deltaMicro: micro,
            reasonCode: reasonInput || "MANUAL_CORRECTION",
            idempotencyKey: generateUuidV7(),
          },
        });
      }
      setStockModal(null);
      setQtyInput("");
      setNotice("Stock updated and recorded in immutable ledger.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Stock update failed");
    }
  }

  async function handleAddBatch(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !batchItemId) return;
    setError("");
    try {
      await apiRequest("/api/v1/inventory/batches", {
        method: "POST",
        body: {
          outletId,
          itemId: batchItemId,
          batchNumber: batchNumber.trim(),
          quantityMicro: quantityToMicroUnits(Number(batchQty), 1).toString(),
          unitCostPaise: String(Math.max(0, Math.round(Number(batchCost) || 0))),
          expiresAt: batchExpiry ? new Date(batchExpiry).toISOString() : undefined,
          idempotencyKey: generateUuidV7(),
        },
      });
      setBatchNumber("");
      setNotice("Batch added with FEFO expiry tracking.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add batch");
    }
  }

  async function handleLogWastage(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !wastageItemId) return;
    setError("");
    try {
      await apiRequest("/api/v1/inventory/wastage", {
        method: "POST",
        body: {
          outletId,
          itemId: wastageItemId,
          quantityMicro: quantityToMicroUnits(Number(wastageQty), 1).toString(),
          reason: wastageReason,
          idempotencyKey: generateUuidV7(),
        },
      });
      setNotice("Wastage logged and deducted via FEFO.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to log wastage");
    }
  }

  async function handleCreateCount(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !countItemId) return;
    setError("");
    try {
      await apiRequest("/api/v1/inventory/counts", {
        method: "POST",
        body: {
          outletId,
          items: [
            {
              itemId: countItemId,
              countedMicro: quantityToMicroUnits(Number(countedQty), 1).toString(),
            },
          ],
        },
      });
      setNotice("Physical stock count submitted for approval.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create stock count");
    }
  }

  async function handleApproveCount(countId: string) {
    if (!outletId) return;
    setError("");
    try {
      await apiRequest(`/api/v1/inventory/counts/${countId}/approve`, {
        method: "POST",
        body: { idempotencyKey: generateUuidV7() },
      });
      setNotice("Stock count approved and variance posted to ledger.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed");
    }
  }

  async function handleCreateTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !toOutletId || !transferItemId) return;
    setError("");
    try {
      await apiRequest("/api/v1/inventory/transfers", {
        method: "POST",
        body: {
          fromOutletId: outletId,
          toOutletId,
          items: [
            {
              itemId: transferItemId,
              quantityMicro: quantityToMicroUnits(Number(transferQty), 1).toString(),
            },
          ],
        },
      });
      setNotice("Transfer draft created.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create transfer");
    }
  }

  async function handleTransferAction(
    transferId: string,
    action: "dispatch" | "receive" | "cancel",
  ) {
    if (!outletId) return;
    setError("");
    try {
      await apiRequest(`/api/v1/inventory/transfers/${transferId}/${action}`, {
        method: "POST",
        body:
          action === "cancel"
            ? { idempotencyKey: generateUuidV7(), reason: "Cancelled by manager" }
            : { idempotencyKey: generateUuidV7() },
      });
      setNotice(`Transfer ${action} completed.`);
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Transfer ${action} failed`);
    }
  }

  async function handleReconcile() {
    if (!outletId) return;
    setError("");
    try {
      const rep = await apiRequest<{
        isConsistent: boolean;
        checkedItems: number;
        discrepancies: unknown[];
      }>(`/api/v1/inventory/reconcile?outletId=${outletId}`);
      if (rep.isConsistent) {
        setNotice(`${t("inventory.reconciledOk")} (${rep.checkedItems} items checked)`);
      } else {
        setError(`Reconciliation found ${rep.discrepancies.length} discrepancies!`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reconciliation failed");
    }
  }

  const visibleItems =
    typeFilter === "ALL" ? items : items.filter((i) => i.itemType === typeFilter);

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <Phase6Nav />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">{t("inventory.title")}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleReconcile}
              className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-100"
            >
              {t("inventory.reconcile")}
            </button>
            <button
              type="button"
              onClick={() => setShowAddItem((v) => !v)}
              className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
            >
              + {t("inventory.addItem")}
            </button>
          </div>
        </div>

        {notice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-700">
            {error}
          </div>
        )}

        {/* Valuation & Alert KPI Cards */}
        {valuation && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-xs text-slate-500">{t("inventory.totalValue")}</div>
              <div className="mt-1 text-lg font-bold text-slate-900">
                {formatCurrency(paiseStrToRupees(valuation.totalValuePaise), locale)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-xs text-slate-500">{t("inventory.rawMaterials")}</div>
              <div className="mt-1 text-lg font-bold text-slate-900">
                {formatCurrency(paiseStrToRupees(valuation.rawMaterialValuePaise), locale)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-xs text-slate-500">{t("inventory.packaging")}</div>
              <div className="mt-1 text-lg font-bold text-slate-900">
                {formatCurrency(paiseStrToRupees(valuation.packagingValuePaise), locale)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-xs text-slate-500">{t("inventory.inTransit")}</div>
              <div className="mt-1 text-lg font-bold text-blue-700">
                {formatCurrency(paiseStrToRupees(valuation.inTransitValuePaise), locale)}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5">
              <div className="text-xs text-amber-700">{t("inventory.lowStockAlerts")}</div>
              <div className="mt-1 text-lg font-bold text-amber-900">
                {valuation.lowStockCount}
              </div>
            </div>
            <div className="rounded-xl border border-red-200 bg-red-50 p-3.5">
              <div className="text-xs text-red-700">{t("inventory.expiringSoon")}</div>
              <div className="mt-1 text-lg font-bold text-red-900">
                {valuation.expiringBatchesCount}
              </div>
            </div>
          </div>
        )}

        {/* Add Item Drawer */}
        {showAddItem && (
          <form
            onSubmit={handleCreateItem}
            className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-3 lg:grid-cols-6"
          >
            <input
              required
              placeholder="SKU (e.g. RAW-CHK)"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              placeholder={t("inventory.itemName")}
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <select
              value={itemType}
              onChange={(e) => setItemType(e.target.value as "RAW_MATERIAL" | "PACKAGING")}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="RAW_MATERIAL">{t("inventory.rawMaterials")}</option>
              <option value="PACKAGING">{t("inventory.packaging")}</option>
            </select>
            <select
              value={baseUnit}
              onChange={(e) =>
                setBaseUnit(e.target.value as "GRAM" | "MILLILITER" | "PIECE")
              }
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="GRAM">Gram (g)</option>
              <option value="MILLILITER">Milliliter (ml)</option>
              <option value="PIECE">Piece (pcs)</option>
            </select>
            <input
              type="number"
              min="0"
              placeholder="Min stock (base units)"
              value={minStockQty}
              onChange={(e) => setMinStockQty(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={trackBatches}
                  onChange={(e) => setTrackBatches(e.target.checked)}
                />
                FEFO
              </label>
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                Save
              </button>
            </div>
          </form>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          {(
            [
              ["stock", t("inventory.tabStock")],
              ["batches", t("inventory.tabBatches")],
              ["wastage", t("inventory.tabWastage")],
              ["counts", t("inventory.tabCounts")],
              ["transfers", t("inventory.tabTransfers")],
              ["ledger", t("inventory.tabLedger")],
            ] as Array<[TabId, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
                activeTab === id
                  ? "bg-brand text-white"
                  : "bg-white text-slate-700 hover:bg-slate-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* TAB 1: STOCK & ALERTS */}
        {activeTab === "stock" && (
          <div className="space-y-3">
            <div className="flex gap-2">
              {["ALL", "RAW_MATERIAL", "PACKAGING"].map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setTypeFilter(f)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    typeFilter === f
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {f === "ALL"
                    ? "All"
                    : f === "RAW_MATERIAL"
                      ? t("inventory.rawMaterials")
                      : t("inventory.packaging")}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                  <tr>
                    <th className="px-4 py-3">{t("inventory.sku")}</th>
                    <th className="px-4 py-3">{t("inventory.itemName")}</th>
                    <th className="px-4 py-3">{t("inventory.type")}</th>
                    <th className="px-4 py-3">{t("inventory.onHand")}</th>
                    <th className="px-4 py-3">{t("inventory.wacCost")}</th>
                    <th className="px-4 py-3">{t("inventory.valuation")}</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        Loading...
                      </td>
                    </tr>
                  ) : visibleItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        {t("inventory.noItems")}
                      </td>
                    </tr>
                  ) : (
                    visibleItems.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-700">
                          {item.sku}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {localName(item.nameI18n)}
                          {item.isLowStock && (
                            <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                              {t("inventory.lowStockBadge")}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {item.itemType === "PACKAGING"
                            ? t("inventory.packaging")
                            : t("inventory.rawMaterials")}
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {microUnitsToDisplay(item.balance.onHandMicro)}{" "}
                          {unitShort(item.baseUnit)}
                          {BigInt(item.balance.inTransitOutMicro || "0") > 0n && (
                            <div className="text-xs font-normal text-blue-700">
                              {t("inventory.inTransit")}:{" "}
                              {microUnitsToDisplay(item.balance.inTransitOutMicro)}{" "}
                              {unitShort(item.baseUnit)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          {formatCurrency(
                            paiseStrToRupees(item.balance.weightedAvgCostPaise),
                            locale,
                          )}
                          /{unitShort(item.baseUnit)}
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {formatCurrency(
                            paiseStrToRupees(item.balance.totalValuePaise),
                            locale,
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setStockModal({ mode: "opening", item });
                                setQtyInput("1000");
                              }}
                              className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              {t("inventory.openingStock")}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setStockModal({ mode: "adjust", item });
                                setQtyInput("-100");
                              }}
                              className="rounded border border-orange-300 bg-orange-50 px-2.5 py-1 text-xs font-medium text-orange-800 hover:bg-orange-100"
                            >
                              {t("inventory.adjustStock")}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 2: BATCHES & EXPIRY */}
        {activeTab === "batches" && (
          <div className="space-y-4">
            <form
              onSubmit={handleAddBatch}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-6"
            >
              <select
                value={batchItemId}
                onChange={(e) => setBatchItemId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.sku} - {localName(i.nameI18n)}
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="Batch #"
                value={batchNumber}
                onChange={(e) => setBatchNumber(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="number"
                placeholder="Qty (base unit)"
                value={batchQty}
                onChange={(e) => setBatchQty(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="number"
                placeholder="Unit cost (paise)"
                value={batchCost}
                onChange={(e) => setBatchCost(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="date"
                value={batchExpiry}
                onChange={(e) => setBatchExpiry(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                + Batch
              </button>
            </form>

            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Batch #</th>
                    <th className="px-4 py-3">{t("inventory.itemName")}</th>
                    <th className="px-4 py-3">Remaining</th>
                    <th className="px-4 py-3">Expires</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batches.map((b) => (
                    <tr key={b.id}>
                      <td className="px-4 py-3 font-mono text-xs font-semibold">
                        {b.batchNumber}
                      </td>
                      <td className="px-4 py-3">{localName(b.item.nameI18n)}</td>
                      <td className="px-4 py-3 font-semibold">
                        {microUnitsToDisplay(b.remainingMicro)} {unitShort(b.item.baseUnit)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {b.expiresAt ? new Date(b.expiresAt).toLocaleDateString(locale) : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                            b.status === "EXPIRED"
                              ? "bg-red-100 text-red-800"
                              : b.status === "DEPLETED"
                                ? "bg-slate-200 text-slate-700"
                                : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {b.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: WASTAGE */}
        {activeTab === "wastage" && (
          <div className="space-y-4">
            <form
              onSubmit={handleLogWastage}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4"
            >
              <select
                value={wastageItemId}
                onChange={(e) => setWastageItemId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.sku} - {localName(i.nameI18n)}
                  </option>
                ))}
              </select>
              <input
                required
                type="number"
                placeholder="Qty (base unit)"
                value={wastageQty}
                onChange={(e) => setWastageQty(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <select
                value={wastageReason}
                onChange={(e) => setWastageReason(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="SPOILED">SPOILED</option>
                <option value="EXPIRED">EXPIRED</option>
                <option value="BURNT">BURNT</option>
                <option value="DROPPED">DROPPED</option>
                <option value="PREP_LOSS">PREP_LOSS</option>
                <option value="OTHER">OTHER</option>
              </select>
              <button
                type="submit"
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
              >
                {t("inventory.logWastage")}
              </button>
            </form>

            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Item</th>
                    <th className="px-4 py-3">Qty</th>
                    <th className="px-4 py-3">Cost Impact</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {wastageLogs.map((w) => (
                    <tr key={w.id}>
                      <td className="px-4 py-3 font-medium">{localName(w.item.nameI18n)}</td>
                      <td className="px-4 py-3 font-semibold text-red-700">
                        -{microUnitsToDisplay(w.quantityMicro)} {unitShort(w.item.baseUnit)}
                      </td>
                      <td className="px-4 py-3 font-semibold">
                        {formatCurrency(paiseStrToRupees(w.costPaise), locale)}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold">{w.reason}</td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {new Date(w.createdAt).toLocaleString(locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: PHYSICAL STOCK COUNTS */}
        {activeTab === "counts" && (
          <div className="space-y-4">
            <form
              onSubmit={handleCreateCount}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-3"
            >
              <select
                value={countItemId}
                onChange={(e) => setCountItemId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.sku} - {localName(i.nameI18n)}
                  </option>
                ))}
              </select>
              <input
                required
                type="number"
                placeholder="Counted Qty (base unit)"
                value={countedQty}
                onChange={(e) => setCountedQty(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                {t("inventory.newCount")}
              </button>
            </form>

            <div className="space-y-3">
              {counts.map((c) => (
                <div
                  key={c.id}
                  className="rounded-xl border border-slate-200 bg-white p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-sm font-bold">{c.countNumber}</span>
                      <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                        {c.status}
                      </span>
                    </div>
                    {c.status === "PENDING_APPROVAL" && (
                      <button
                        type="button"
                        onClick={() => handleApproveCount(c.id)}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        {t("inventory.approveCount")}
                      </button>
                    )}
                  </div>
                  <div className="mt-2 space-y-1 text-xs text-slate-700">
                    {c.items.map((line) => (
                      <div key={line.id} className="flex justify-between">
                        <span>{localName(line.item.nameI18n)}</span>
                        <span>
                          Expected: {microUnitsToDisplay(line.theoreticalMicro)} | Counted:{" "}
                          {microUnitsToDisplay(line.countedMicro)} | Variance:{" "}
                          <strong>{microUnitsToDisplay(line.varianceMicro)}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 5: TRANSFERS */}
        {activeTab === "transfers" && (
          <div className="space-y-4">
            {outlets.length < 2 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
                Add a second outlet to create inter-outlet stock transfers.
              </div>
            ) : (
              <form
                onSubmit={handleCreateTransfer}
                className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4"
              >
                <select
                  value={toOutletId}
                  onChange={(e) => setToOutletId(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {outlets
                    .filter((o) => o.id !== outletId)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        To: {o.name} ({o.code})
                      </option>
                    ))}
                </select>
                <select
                  value={transferItemId}
                  onChange={(e) => setTransferItemId(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.sku} - {localName(i.nameI18n)}
                    </option>
                  ))}
                </select>
                <input
                  required
                  type="number"
                  placeholder="Qty (base unit)"
                  value={transferQty}
                  onChange={(e) => setTransferQty(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
                >
                  {t("inventory.newTransfer")}
                </button>
              </form>
            )}

            <div className="space-y-3">
              {transfers.map((trf) => (
                <div
                  key={trf.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"
                >
                  <div>
                    <div className="font-mono text-sm font-bold">
                      {trf.transferNumber}{" "}
                      <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700">
                        {trf.status}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-600">
                      {trf.fromOutlet.name} → {trf.toOutlet.name}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {trf.status === "DRAFT" && (
                      <button
                        type="button"
                        onClick={() => handleTransferAction(trf.id, "dispatch")}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        {t("inventory.dispatch")}
                      </button>
                    )}
                    {trf.status === "DISPATCHED" && (
                      <button
                        type="button"
                        onClick={() => handleTransferAction(trf.id, "receive")}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        {t("inventory.receive")}
                      </button>
                    )}
                    {(trf.status === "DRAFT" || trf.status === "DISPATCHED") && (
                      <button
                        type="button"
                        onClick={() => handleTransferAction(trf.id, "cancel")}
                        className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700"
                      >
                        {t("inventory.cancel")}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 6: IMMUTABLE STOCK LEDGER */}
        {activeTab === "ledger" && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Movement</th>
                  <th className="px-4 py-3">Delta</th>
                  <th className="px-4 py-3">Balance After</th>
                  <th className="px-4 py-3">Total Cost</th>
                  <th className="px-4 py-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((m) => {
                  const isPos = !m.deltaMicro.startsWith("-");
                  return (
                    <tr key={m.id}>
                      <td className="px-4 py-2.5 text-xs text-slate-500">
                        {new Date(m.createdAt).toLocaleString(locale)}
                      </td>
                      <td className="px-4 py-2.5 font-medium">
                        {localName(m.item.nameI18n)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs">{m.movementType}</td>
                      <td
                        className={`px-4 py-2.5 font-semibold ${
                          isPos ? "text-emerald-700" : "text-red-700"
                        }`}
                      >
                        {isPos ? "+" : ""}
                        {microUnitsToDisplay(m.deltaMicro)} {unitShort(m.item.baseUnit)}
                      </td>
                      <td className="px-4 py-2.5 font-semibold">
                        {microUnitsToDisplay(m.balanceAfterMicro)}{" "}
                        {unitShort(m.item.baseUnit)}
                      </td>
                      <td className="px-4 py-2.5">
                        {formatCurrency(paiseStrToRupees(m.totalCostPaise), locale)}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">
                        {m.reasonCode || m.notes || "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {movementsCursor && (
              <div className="border-t border-slate-100 p-3 text-center">
                <button
                  type="button"
                  onClick={async () => {
                    const more = await apiRequest<{
                      movements: MovementRow[];
                      pagination?: { nextCursor: string | null };
                    }>(
                      `/api/v1/inventory/movements?outletId=${outletId}&limit=25&cursor=${encodeURIComponent(movementsCursor)}`,
                    );
                    setMovements((prev) => [...prev, ...more.movements]);
                    setMovementsCursor(more.pagination?.nextCursor ?? null);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {t("procurement.loadMore")}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Opening Stock / Adjustment Modal */}
        {stockModal && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
            <form
              onSubmit={handleStockModalSubmit}
              className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
            >
              <h2 className="text-lg font-bold text-slate-900">
                {stockModal.mode === "opening"
                  ? t("inventory.openingStock")
                  : t("inventory.adjustStock")}{" "}
                — {localName(stockModal.item.nameI18n)}
              </h2>
              <div>
                <label className="block text-xs font-semibold text-slate-600">
                  Quantity ({unitShort(stockModal.item.baseUnit)})
                  {stockModal.mode === "adjust" ? " (negative to deduct)" : ""}
                </label>
                <input
                  required
                  type="number"
                  step="any"
                  value={qtyInput}
                  onChange={(e) => setQtyInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              {stockModal.mode === "opening" ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-600">
                    Unit Cost (paise per 1 {unitShort(stockModal.item.baseUnit)})
                  </label>
                  <input
                    required
                    type="number"
                    min="0"
                    value={costPaiseInput}
                    onChange={(e) => setCostPaiseInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-600">
                    Reason Code
                  </label>
                  <input
                    required
                    value={reasonInput}
                    onChange={(e) => setReasonInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStockModal(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </AppShell>
  );
}
