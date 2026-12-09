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

export default function RecipesPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [invItems, setInvItems] = useState<InvOption[]>([]);
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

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
      const [recRes, invRes, snapRes] = await Promise.all([
        apiRequest<{ recipes: RecipeRow[] }>("/api/v1/recipes"),
        apiRequest<{ items: InvOption[] }>(`/api/v1/inventory/items?outletId=${oid}`),
        apiRequest<{ products?: ProductOption[]; snapshot?: { products?: ProductOption[] } }>(
          `/api/v1/pos/catalog-snapshot?outletId=${oid}`,
        ),
      ]);
      setRecipes(recRes.recipes);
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
