"use client";

import React, { useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "@/components/app-shell";
import { useLocale } from "@/components/locale-provider";
import { MenuSchedulesSection } from "@/components/menu-schedules-section";
import { apiRequest, ensureActiveOutletId, getActiveOutletId } from "@/lib/api";

type DietaryType = "VEG" | "NON_VEG" | "EGG" | "VEGAN" | "JAIN" | "NOT_APPLICABLE";
type AvailabilityStatus =
  | "AVAILABLE"
  | "OUT_OF_STOCK"
  | "TEMPORARILY_UNAVAILABLE"
  | "PERMANENTLY_DISABLED";

const DIETARY_META: Record<DietaryType, { label: string; badge: string }> = {
  VEG: { label: "Vegetarian", badge: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  NON_VEG: { label: "Non-Vegetarian", badge: "bg-red-50 text-red-700 border-red-200" },
  EGG: { label: "Egg", badge: "bg-amber-50 text-amber-800 border-amber-200" },
  VEGAN: { label: "Vegan", badge: "bg-teal-50 text-teal-700 border-teal-200" },
  JAIN: { label: "Jain", badge: "bg-lime-50 text-lime-700 border-lime-200" },
  NOT_APPLICABLE: { label: "Not Applicable", badge: "bg-slate-100 text-slate-600 border-slate-200" },
};

const AVAILABILITY_META: Record<AvailabilityStatus, { label: string; badge: string }> = {
  AVAILABLE: { label: "Available", badge: "bg-emerald-50 text-emerald-700" },
  OUT_OF_STOCK: { label: "Out of Stock", badge: "bg-red-50 text-red-700" },
  TEMPORARILY_UNAVAILABLE: {
    label: "Temporarily Unavailable",
    badge: "bg-amber-50 text-amber-800",
  },
  PERMANENTLY_DISABLED: {
    label: "Permanently Disabled",
    badge: "bg-slate-200 text-slate-700",
  },
};

interface Category {
  id: string;
  nameI18n: Record<string, string>;
  isDemo: boolean;
}

interface Product {
  id: string;
  nameI18n: Record<string, string>;
  dietaryType: DietaryType;
  effectivePriceRupees: number;
  isAvailable: boolean;
  manualAvailable?: boolean;
  availabilityStatus?: AvailabilityStatus;
  hasRecipe?: boolean;
  recipeStockAvailable?: boolean;
  unavailabilityReason?: string | null;
  isDemo: boolean;
  category?: { id: string; nameI18n: Record<string, string> };
}

export default function MenuPage() {
  const { t, locale } = useLocale();
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [catEn, setCatEn] = useState("");
  const [catHi, setCatHi] = useState("");
  const [catTe, setCatTe] = useState("");
  const [prodEn, setProdEn] = useState("");
  const [prodHi, setProdHi] = useState("");
  const [prodTe, setProdTe] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [priceRupees, setPriceRupees] = useState("120");
  const [dietaryType, setDietaryType] = useState<DietaryType>("VEG");
  const [searchQuery, setSearchQuery] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [activeOutletId, setActiveOutletId] = useState("");

  async function loadMenu(overrideOutletId?: string) {
    try {
      const outletId = overrideOutletId ?? getActiveOutletId();
      const [cats, prods] = await Promise.all([
        apiRequest<Category[]>("/api/v1/categories", { locale }),
        apiRequest<Product[]>(
          `/api/v1/products${outletId ? `?outletId=${outletId}` : ""}`,
          { locale },
        ),
      ]);
      setCategories(cats);
      setProducts(prods);
      if (cats.length > 0 && !categoryId) {
        setCategoryId(cats[0].id);
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Unable to load menu.");
    }
  }

  useEffect(() => {
    void (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) setActiveOutletId(oid);
      await loadMenu(oid);
    })();
  }, []);

  async function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await apiRequest("/api/v1/categories", {
        method: "POST",
        locale,
        body: {
          nameI18n: {
            "en-IN": catEn.trim(),
            "hi-IN": catHi.trim() || catEn.trim(),
            "te-IN": catTe.trim() || catEn.trim(),
          },
        },
      });
      setCatEn("");
      setCatHi("");
      setCatTe("");
      setMessage("Category added successfully.");
      await loadMenu();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to create category.");
    }
  }

  async function handleAddProduct(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await apiRequest("/api/v1/products", {
        method: "POST",
        locale,
        body: {
          categoryId,
          dietaryType,
          basePriceRupees: Number(priceRupees),
          nameI18n: {
            "en-IN": prodEn.trim(),
            "hi-IN": prodHi.trim() || prodEn.trim(),
            "te-IN": prodTe.trim() || prodEn.trim(),
          },
        },
      });
      setProdEn("");
      setProdHi("");
      setProdTe("");
      setMessage("Product added to menu.");
      await loadMenu();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to create product.");
    }
  }

  async function handleAvailabilityChange(
    product: Product,
    nextStatus: AvailabilityStatus,
  ) {
    const outletId = activeOutletId || getActiveOutletId();
    if (!outletId) return;
    try {
      await apiRequest(
        `/api/v1/outlets/${outletId}/products/${product.id}/availability`,
        {
          method: "PATCH",
          locale,
          body: {
            isAvailable: nextStatus === "AVAILABLE",
            availabilityStatus: nextStatus,
          },
        },
      );
      setMessage(
        `${product.nameI18n[locale] ?? product.nameI18n["en-IN"]} marked as ${AVAILABILITY_META[nextStatus].label}.`,
      );
      await loadMenu(outletId);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Availability update failed.");
    }
  }

  const filteredProducts = products.filter((p) => {
    if (!searchQuery.trim()) return true;
    const name = (p.nameI18n[locale] ?? p.nameI18n["en-IN"] ?? "").toLowerCase();
    return name.includes(searchQuery.trim().toLowerCase());
  });

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t("menu.title")}</h1>
          <p className="text-sm text-slate-500">
            Manage menu categories, items, dietary classifications, live stock-linked availability, and time-based schedules.
          </p>
        </div>

        {message && (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 shadow-sm">
            {message}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleAddCategory}
            className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="font-bold text-slate-900">{t("menu.addCategory")}</h2>
            <input
              required
              value={catEn}
              onChange={(e) => setCatEn(e.target.value)}
              placeholder={t("menu.categoryNameEn")}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                value={catHi}
                onChange={(e) => setCatHi(e.target.value)}
                placeholder={t("menu.categoryNameHi")}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={catTe}
                onChange={(e) => setCatTe(e.target.value)}
                placeholder={t("menu.categoryNameTe")}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover"
            >
              {t("menu.addCategory")}
            </button>
          </form>

          <form
            onSubmit={handleAddProduct}
            className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="font-bold text-slate-900">{t("menu.addProduct")}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <select
                required
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameI18n[locale] ?? c.nameI18n["en-IN"]}
                  </option>
                ))}
              </select>
              <select
                value={dietaryType}
                onChange={(e) => setDietaryType(e.target.value as DietaryType)}
                aria-label="Dietary Classification"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="VEG">Vegetarian</option>
                <option value="NON_VEG">Non-Vegetarian</option>
                <option value="EGG">Egg</option>
                <option value="VEGAN">Vegan</option>
                <option value="JAIN">Jain</option>
                <option value="NOT_APPLICABLE">Not Applicable (Drinks / Desserts)</option>
              </select>
            </div>
            <input
              required
              value={prodEn}
              onChange={(e) => setProdEn(e.target.value)}
              placeholder={t("menu.productNameEn")}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                value={prodHi}
                onChange={(e) => setProdHi(e.target.value)}
                placeholder={t("menu.productNameHi")}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={prodTe}
                onChange={(e) => setProdTe(e.target.value)}
                placeholder={t("menu.productNameTe")}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="number"
                min="0"
                step="0.5"
                required
                value={priceRupees}
                onChange={(e) => setPriceRupees(e.target.value)}
                placeholder={t("menu.priceRupees")}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            {Number(priceRupees) > 0 && (
              <div className="text-xs text-slate-500">
                Formatted price preview:{" "}
                <strong className="text-slate-900">
                  {formatCurrency(Number(priceRupees), "en-IN")}
                </strong>
              </div>
            )}
            <button
              type="submit"
              disabled={!categoryId}
              className="min-h-[44px] rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {t("menu.addProduct")}
            </button>
          </form>
        </div>

        {/* Product List with Recipe Stock Availability & Clear Status Selector */}
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Menu Items ({filteredProducts.length})
              </h2>
              <p className="text-xs text-slate-500">
                Items linked to recipes automatically flag when required ingredients are low in stock.
              </p>
            </div>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search menu items..."
              className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          {filteredProducts.length === 0 ? (
            <p className="p-6 text-center text-sm text-slate-500">{t("menu.noProducts")}</p>
          ) : (
            <div className="divide-y divide-slate-200">
              {filteredProducts.map((p) => {
                const diet = DIETARY_META[p.dietaryType] ?? DIETARY_META.NOT_APPLICABLE;
                const statusKey: AvailabilityStatus =
                  p.availabilityStatus ?? (p.isAvailable ? "AVAILABLE" : "OUT_OF_STOCK");
                const statusMeta = AVAILABILITY_META[statusKey] ?? AVAILABILITY_META.AVAILABLE;
                return (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {p.nameI18n[locale] ?? p.nameI18n["en-IN"]}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${diet.badge}`}
                        >
                          {diet.label}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusMeta.badge}`}
                        >
                          {statusMeta.label}
                        </span>
                        {p.hasRecipe && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              p.recipeStockAvailable
                                ? "bg-blue-50 text-blue-700"
                                : "bg-red-50 text-red-700"
                            }`}
                          >
                            {p.recipeStockAvailable ? "Recipe Stock OK" : "Low Ingredient Stock"}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {p.category?.nameI18n[locale] ?? p.category?.nameI18n["en-IN"] ?? ""} ·{" "}
                        <strong className="text-slate-800">
                          {formatCurrency(p.effectivePriceRupees, "en-IN")}
                        </strong>
                      </div>
                      {p.unavailabilityReason && (
                        <div className="text-xs font-medium text-amber-700">
                          Reason: {p.unavailabilityReason}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={statusKey}
                        onChange={(e) =>
                          handleAvailabilityChange(p, e.target.value as AvailabilityStatus)
                        }
                        aria-label={`Availability status for ${p.nameI18n["en-IN"]}`}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
                      >
                        <option value="AVAILABLE">Available</option>
                        <option value="OUT_OF_STOCK">Out of Stock</option>
                        <option value="TEMPORARILY_UNAVAILABLE">
                          Temporarily Unavailable
                        </option>
                        <option value="PERMANENTLY_DISABLED">Permanently Disabled</option>
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Time-Based Menu Management */}
        {activeOutletId && (
          <MenuSchedulesSection
            outletId={activeOutletId}
            categories={categories}
            onImported={() => loadMenu(activeOutletId)}
          />
        )}
      </div>
    </AppShell>
  );
}
