"use client";

import React, { useCallback, useEffect, useState } from "react";
import { microUnitsToDisplay, quantityToMicroUnits } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { Phase6Nav } from "../../components/phase6-nav";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

interface ProductOption {
  id: string;
  nameI18n: Record<string, string>;
  basePricePaise: number;
}

interface InvOption {
  id: string;
  sku: string;
  nameI18n: Record<string, string>;
  baseUnit: string;
  itemType: string;
}

interface RecipeRow {
  id: string;
  productId: string;
  nameI18n: Record<string, string>;
  yieldServings: number;
  servingSizeLabel: string;
  laborCostPaise: string;
  maxFoodCostBps: number;
  prepInstructionsI18n: Record<string, string>;
  product: { id: string; nameI18n: Record<string, string>; basePricePaise: number };
  versions: Array<{
    id: string;
    versionNumber: number;
    effectiveFrom: string;
    notes: string | null;
    ingredients: Array<{
      id: string;
      quantityMicro: string;
      wastageBufferBps: number;
      packagingScope: string;
      item: { id: string; sku: string; nameI18n: Record<string, string>; baseUnit: string };
    }>;
  }>;
}

interface ImportHistoryRow {
  id: string;
  fileName: string;
  totalRows: number;
  importedRows: number;
  failedRows: number;
  createdAt: string;
}

interface ParsedCsvRow {
  rowNum: number;
  raw: Record<string, string>;
  productId?: string;
  productLabel: string;
  itemId?: string;
  skuLabel: string;
  quantity: number;
  unit: string;
  convertedQtyMicro: bigint;
  wastagePct: number;
  packagingScope: string;
  errors: string[];
}

function parseCsvText(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { headers: [], rows: [] };
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const headers = lines[0].split(sep).map((h) => h.replace(/^"|"$/g, "").trim());
  const rows = lines.slice(1).map((line) => {
    const cols = line.split(sep).map((c) => c.replace(/^"|"$/g, "").trim());
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] ?? "";
    });
    return obj;
  });
  return { headers, rows };
}

function convertUnitFactor(fromUnit: string, baseUnit: string): number | null {
  const f = fromUnit.trim().toUpperCase();
  const b = baseUnit.trim().toUpperCase();
  if (!f || f === b) return 1;
  if (f === "KG" && (b === "GRAM" || b === "G")) return 1000;
  if ((f === "G" || f === "GRAM") && b === "KG") return 0.001;
  if ((f === "L" || f === "LITER" || f === "LITRE") && b === "ML") return 1000;
  if (f === "ML" && (b === "L" || b === "LITER" || b === "LITRE")) return 0.001;
  if ((f === "PCS" || f === "PIECE" || f === "UNIT") && (b === "PIECE" || b === "PCS" || b === "UNIT")) return 1;
  return null;
}

export default function RecipesPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [invItems, setInvItems] = useState<InvOption[]>([]);
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [importHistory, setImportHistory] = useState<ImportHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Bulk CSV Import state
  const [csvFileName, setCsvFileName] = useState("");
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRawRows, setCsvRawRows] = useState<Record<string, string>[]>([]);
  const [colMap, setColMap] = useState({
    product: "",
    sku: "",
    quantity: "",
    unit: "",
    wastagePct: "",
    packagingScope: "",
  });
  const [importing, setImporting] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  // Builder state
  const [productId, setProductId] = useState("");
  const [yieldServings, setYieldServings] = useState("1");
  const [laborCostPaise, setLaborCostPaise] = useState("1000");
  const [maxFoodCostPct, setMaxFoodCostPct] = useState("35");
  const [instructions, setInstructions] = useState("");
  const [lines, setLines] = useState<
    Array<{ itemId: string; qty: string; wastagePct: string; packagingScope: string }>
  >([{ itemId: "", qty: "150", wastagePct: "5", packagingScope: "NONE" }]);

  const localName = (m: Record<string, string> | undefined) =>
    (m && (m[locale] || m["en-IN"] || Object.values(m)[0])) || "";

  const loadData = useCallback(async (oid: string) => {
    setError("");
    try {
      const [recRes, invRes, snapRes, histRes] = await Promise.all([
        apiRequest<{ recipes: RecipeRow[] }>("/api/v1/recipes"),
        apiRequest<{ items: InvOption[] }>(`/api/v1/inventory/items?outletId=${oid}`),
        apiRequest<{ products?: ProductOption[]; snapshot?: { products?: ProductOption[] } }>(
          `/api/v1/pos/catalog-snapshot?outletId=${oid}`,
        ),
        apiRequest<{ batches: ImportHistoryRow[] }>("/api/v1/recipes/import-history").catch(() => ({
          batches: [],
        })),
      ]);
      setRecipes(recRes.recipes);
      setImportHistory(histRes.batches ?? []);
      setInvItems(invRes.items);
      const prods = snapRes.products ?? snapRes.snapshot?.products ?? [];
      setProducts(prods);
      if (prods[0]) setProductId((p) => p || prods[0].id);
      if (invRes.items[0]) {
        setLines((prev) =>
          prev.map((l) => (l.itemId ? l : { ...l, itemId: invRes.items[0].id })),
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load recipes");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) {
        setOutletId(oid);
        await loadData(oid);
      } else {
        setLoading(false);
      }
    })();
  }, [loadData]);

  async function handleSaveRecipe(e: React.FormEvent) {
    e.preventDefault();
    if (!productId || !outletId) return;
    setError("");
    const prod = products.find((p) => p.id === productId);
    try {
      await apiRequest("/api/v1/recipes", {
        method: "POST",
        body: {
          productId,
          outletId,
          nameI18n: prod?.nameI18n ?? { "en-IN": "Recipe" },
          yieldServings: Math.max(1, Number(yieldServings) || 1),
          laborCostPaise: String(Math.max(0, Math.round(Number(laborCostPaise) || 0))),
          maxFoodCostBps: Math.round((Number(maxFoodCostPct) || 35) * 100),
          prepInstructionsI18n: instructions
            ? { "en-IN": instructions, "hi-IN": instructions, "te-IN": instructions }
            : {},
          ingredients: lines
            .filter((l) => l.itemId && Number(l.qty) > 0)
            .map((l) => ({
              itemId: l.itemId,
              quantityMicro: quantityToMicroUnits(Number(l.qty), 1).toString(),
              wastageBufferBps: Math.round((Number(l.wastagePct) || 0) * 100),
              packagingScope: l.packagingScope,
            })),
        },
      });
      setNotice("Recipe version saved and cost snapshot captured.");
      await loadData(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save recipe");
    }
  }

  function loadCsvContent(fileName: string, text: string) {
    const parsed = parseCsvText(text);
    setCsvFileName(fileName);
    setCsvHeaders(parsed.headers);
    setCsvRawRows(parsed.rows);
    const findCol = (patterns: string[]) =>
      parsed.headers.find((h) => patterns.some((p) => h.toLowerCase().includes(p))) ?? "";
    setColMap({
      product: findCol(["product", "dish", "item_name", "menu"]),
      sku: findCol(["sku", "ingredient", "material"]),
      quantity: findCol(["qty", "quantity", "amount"]),
      unit: findCol(["unit", "uom"]),
      wastagePct: findCol(["wastage", "buffer", "loss"]),
      packagingScope: findCol(["packaging", "scope"]),
    });
  }

  function handleCsvFile(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      loadCsvContent(file.name, String(reader.result ?? ""));
    };
    reader.readAsText(file);
  }

  function handleLoadSampleCsv() {
    const pName = products[0] ? localName(products[0].nameI18n) : "Filter Coffee";
    const sku = invItems[0]?.sku ?? "ING-001";
    const unit = invItems[0]?.baseUnit ?? "GRAM";
    const sample = [
      "product_name,ingredient_sku,quantity,unit,wastage_pct,packaging_scope",
      `${pName},${sku},25,${unit},5,NONE`,
    ].join("\n");
    loadCsvContent("sample-recipes.csv", sample);
  }

  const previewRows: ParsedCsvRow[] = React.useMemo(() => {
    const seenPairs = new Set<string>();
    return csvRawRows.map((raw, idx) => {
      const errors: string[] = [];
      const pVal = (colMap.product ? raw[colMap.product] : "")?.trim() ?? "";
      const sVal = (colMap.sku ? raw[colMap.sku] : "")?.trim() ?? "";
      const qVal = Number((colMap.quantity ? raw[colMap.quantity] : "")?.trim() ?? "");
      const uVal = (colMap.unit ? raw[colMap.unit] : "")?.trim() ?? "";
      const wVal = Number((colMap.wastagePct ? raw[colMap.wastagePct] : "0")?.trim() || "0");
      const scopeVal = ((colMap.packagingScope ? raw[colMap.packagingScope] : "")?.trim() || "NONE").toUpperCase();

      const matchedProd = products.find(
        (p) =>
          p.id === pVal ||
          Object.values(p.nameI18n).some((n) => n.toLowerCase() === pVal.toLowerCase()),
      );
      if (!matchedProd) errors.push(`Unknown product "${pVal}"`);

      const matchedInv = invItems.find(
        (i) =>
          i.id === sVal ||
          i.sku.toLowerCase() === sVal.toLowerCase() ||
          Object.values(i.nameI18n).some((n) => n.toLowerCase() === sVal.toLowerCase()),
      );
      if (!matchedInv) errors.push(`Unknown ingredient SKU "${sVal}"`);

      if (!Number.isFinite(qVal) || qVal <= 0) errors.push("Quantity must be > 0");

      let convertedQtyMicro = 0n;
      if (matchedInv && Number.isFinite(qVal) && qVal > 0) {
        const factor = convertUnitFactor(uVal || matchedInv.baseUnit, matchedInv.baseUnit);
        if (factor === null) {
          errors.push(`Incompatible unit "${uVal}" for base unit "${matchedInv.baseUnit}"`);
        } else {
          convertedQtyMicro = quantityToMicroUnits(qVal * factor, 1);
        }
      }

      if (!["NONE", "TAKEAWAY_DELIVERY_PICKUP", "DINE_IN_ONLY", "ALL_ORDERS"].includes(scopeVal)) {
        errors.push(`Invalid packaging scope "${scopeVal}"`);
      }

      if (matchedProd && matchedInv) {
        const pairKey = `${matchedProd.id}:${matchedInv.id}:${scopeVal}`;
        if (seenPairs.has(pairKey)) {
          errors.push("Duplicate product + ingredient row in batch");
        }
        seenPairs.add(pairKey);
      }

      return {
        rowNum: idx + 2,
        raw,
        productId: matchedProd?.id,
        productLabel: matchedProd ? localName(matchedProd.nameI18n) : pVal,
        itemId: matchedInv?.id,
        skuLabel: matchedInv ? `${matchedInv.sku} (${matchedInv.baseUnit})` : sVal,
        quantity: qVal,
        unit: uVal || matchedInv?.baseUnit || "",
        convertedQtyMicro,
        wastagePct: Number.isFinite(wVal) ? wVal : 0,
        packagingScope: scopeVal,
        errors,
      };
    });
  }, [csvRawRows, colMap, products, invItems, locale]);

  async function handleConfirmBulkImport() {
    if (!outletId || previewRows.length === 0) return;
    const validRows = previewRows.filter((r) => r.errors.length === 0 && r.productId && r.itemId);
    if (validRows.length === 0) {
      setError("No valid rows to import. Fix validation errors before confirming.");
      return;
    }
    setImporting(true);
    setError("");
    try {
      const grouped = new Map<
        string,
        {
          productId: string;
          outletId: string;
          nameI18n: Record<string, string>;
          yieldServings: number;
          laborCostPaise: string;
          maxFoodCostBps: number;
          ingredients: Array<{
            itemId: string;
            quantityMicro: string;
            wastageBufferBps: number;
            packagingScope: string;
          }>;
        }
      >();
      for (const r of validRows) {
        const prod = products.find((p) => p.id === r.productId);
        if (!grouped.has(r.productId!)) {
          grouped.set(r.productId!, {
            productId: r.productId!,
            outletId,
            nameI18n: prod?.nameI18n ?? { "en-IN": r.productLabel },
            yieldServings: 1,
            laborCostPaise: "0",
            maxFoodCostBps: 3500,
            ingredients: [],
          });
        }
        grouped.get(r.productId!)!.ingredients.push({
          itemId: r.itemId!,
          quantityMicro: r.convertedQtyMicro.toString(),
          wastageBufferBps: Math.round(r.wastagePct * 100),
          packagingScope: r.packagingScope,
        });
      }

      const res = await apiRequest<{ count: number; failedCount: number }>("/api/v1/recipes/bulk", {
        method: "POST",
        body: {
          fileName: csvFileName || "bulk-import.csv",
          recipes: Array.from(grouped.values()),
        },
      });
      setNotice(
        `Bulk import completed: ${res.count} recipe(s) imported, ${res.failedCount} failed.`,
      );
      setCsvRawRows([]);
      setCsvHeaders([]);
      setCsvFileName("");
      await loadData(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk import failed");
    } finally {
      setImporting(false);
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <Phase6Nav />
        <h1 className="text-2xl font-bold text-slate-900">{t("recipes.title")}</h1>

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

        <form
          onSubmit={handleSaveRecipe}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                {t("recipes.product")}
              </label>
              <select
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {localName(p.nameI18n)} (₹{(p.basePricePaise / 100).toFixed(2)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                {t("recipes.yield")}
              </label>
              <input
                type="number"
                min="1"
                value={yieldServings}
                onChange={(e) => setYieldServings(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                {t("recipes.laborCost")}
              </label>
              <input
                type="number"
                min="0"
                value={laborCostPaise}
                onChange={(e) => setLaborCostPaise(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                {t("recipes.maxFoodCost")}
              </label>
              <input
                type="number"
                min="5"
                max="90"
                value={maxFoodCostPct}
                onChange={(e) => setMaxFoodCostPct(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-slate-600">
                {t("recipes.ingredients")}
              </span>
              <button
                type="button"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    {
                      itemId: invItems[0]?.id ?? "",
                      qty: "1",
                      wastagePct: "0",
                      packagingScope: "TAKEAWAY_DELIVERY_PICKUP",
                    },
                  ])
                }
                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {t("recipes.addIngredient")}
              </button>
            </div>
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <select
                  value={line.itemId}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, itemId: e.target.value } : l)),
                    )
                  }
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {invItems.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.sku} - {localName(it.nameI18n)} ({it.baseUnit})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="any"
                  placeholder="Qty (base unit)"
                  value={line.qty}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, qty: e.target.value } : l)),
                    )
                  }
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  step="any"
                  placeholder={t("recipes.wastageBuffer")}
                  value={line.wastagePct}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((l, i) =>
                        i === idx ? { ...l, wastagePct: e.target.value } : l,
                      ),
                    )
                  }
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <select
                  value={line.packagingScope}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((l, i) =>
                        i === idx ? { ...l, packagingScope: e.target.value } : l,
                      ),
                    )
                  }
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="NONE">Food Ingredient (All Orders)</option>
                  <option value="TAKEAWAY_DELIVERY_PICKUP">
                    Packaging (Takeaway/Delivery/Pickup)
                  </option>
                  <option value="DINE_IN_ONLY">Packaging (Dine-In Only)</option>
                  <option value="ALL_ORDERS">Packaging (All Orders)</option>
                </select>
              </div>
            ))}
          </div>

          <input
            placeholder={t("recipes.instructions")}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />

          <button
            type="submit"
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
          >
            {t("recipes.createRecipe")}
          </button>
        </form>

        {/* Bulk CSV/Excel Drag-and-Drop Recipe Import */}
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {t("online.recipeBulkImportTitle")}
              </h2>
              <p className="text-xs text-slate-500">
                {t("online.recipeBulkImportHint")}
              </p>
            </div>
            <button
              type="button"
              onClick={handleLoadSampleCsv}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Load Sample CSV
            </button>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const file = e.dataTransfer.files?.[0];
              if (file) handleCsvFile(file);
            }}
            className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-6 text-center transition ${
              dragActive ? "border-brand bg-brand/5" : "border-slate-300 bg-slate-50"
            }`}
          >
            <p className="text-sm font-medium text-slate-700">
              {csvFileName ? `Loaded: ${csvFileName} (${csvRawRows.length} rows)` : t("online.dropCsvHere")}
            </p>
            <input
              type="file"
              accept=".csv,.tsv,.txt"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleCsvFile(file);
              }}
              className="mt-2 text-xs text-slate-600"
            />
          </div>

          {csvHeaders.length > 0 && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                {(
                  [
                    ["product", "Product Column"],
                    ["sku", "Ingredient SKU"],
                    ["quantity", "Quantity"],
                    ["unit", "Unit"],
                    ["wastagePct", "Wastage %"],
                    ["packagingScope", "Packaging Scope"],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-[11px] font-semibold text-slate-600">{label}</label>
                    <select
                      value={colMap[key]}
                      onChange={(e) => setColMap((prev) => ({ ...prev, [key]: e.target.value }))}
                      className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                    >
                      <option value="">-- Unmapped --</option>
                      {csvHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-left text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Product</th>
                      <th className="px-3 py-2">Ingredient</th>
                      <th className="px-3 py-2">Qty / Unit</th>
                      <th className="px-3 py-2">Scope</th>
                      <th className="px-3 py-2">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewRows.map((row) => (
                      <tr key={row.rowNum} className={row.errors.length > 0 ? "bg-red-50/70" : ""}>
                        <td className="px-3 py-2 font-mono">{row.rowNum}</td>
                        <td className="px-3 py-2">{row.productLabel}</td>
                        <td className="px-3 py-2">{row.skuLabel}</td>
                        <td className="px-3 py-2">
                          {Number.isFinite(row.quantity) ? row.quantity : "—"} {row.unit}
                        </td>
                        <td className="px-3 py-2">{row.packagingScope}</td>
                        <td className="px-3 py-2">
                          {row.errors.length === 0 ? (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
                              Valid
                            </span>
                          ) : (
                            <span className="text-red-700">{row.errors.join("; ")}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-600">
                  Valid rows: {previewRows.filter((r) => r.errors.length === 0).length} /{" "}
                  {previewRows.length}
                </span>
                <button
                  type="button"
                  disabled={importing || previewRows.every((r) => r.errors.length > 0)}
                  onClick={handleConfirmBulkImport}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {importing ? "Importing..." : t("online.confirmBulkImport")}
                </button>
              </div>
            </div>
          )}

          {importHistory.length > 0 && (
            <div className="space-y-1.5 border-t border-slate-100 pt-3">
              <h3 className="text-xs font-semibold uppercase text-slate-500">
                {t("online.importHistory")}
              </h3>
              <div className="space-y-1 text-xs">
                {importHistory.slice(0, 5).map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-wrap items-center justify-between rounded bg-slate-50 px-3 py-1.5"
                  >
                    <span className="font-medium text-slate-800">{b.fileName}</span>
                    <span className="text-slate-600">
                      {b.importedRows}/{b.totalRows} imported ({b.failedRows} failed)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Active Recipes List */}
        <div className="space-y-3">
          {loading ? (
            <div className="text-sm text-slate-500">Loading...</div>
          ) : recipes.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
              {t("recipes.noRecipes")}
            </div>
          ) : (
            recipes.map((r) => {
              const latest = r.versions[0];
              return (
                <div
                  key={r.id}
                  className="rounded-xl border border-slate-200 bg-white p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-base font-bold text-slate-900">
                        {localName(r.nameI18n)}
                      </span>
                      <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                        {t("recipes.version")} v{latest?.versionNumber ?? 1}
                      </span>
                    </div>
                    <span className="text-xs text-slate-500">
                      Yield: {r.yieldServings} ({r.servingSizeLabel})
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-1.5 text-xs text-slate-700 sm:grid-cols-2">
                    {latest?.ingredients.map((ing) => (
                      <div
                        key={ing.id}
                        className="flex justify-between rounded bg-slate-50 px-2.5 py-1.5"
                      >
                        <span>
                          {localName(ing.item.nameI18n)}
                          {ing.packagingScope !== "NONE" && (
                            <span className="ml-1.5 rounded bg-blue-100 px-1 text-[10px] text-blue-800">
                              {ing.packagingScope}
                            </span>
                          )}
                        </span>
                        <span className="font-semibold">
                          {microUnitsToDisplay(ing.quantityMicro)} {ing.item.baseUnit}
                          {ing.wastageBufferBps > 0
                            ? ` (+${(ing.wastageBufferBps / 100).toFixed(1)}%)`
                            : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </AppShell>
  );
}
