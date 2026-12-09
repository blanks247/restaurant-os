"use client";

import React, { useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "@/components/app-shell";
import { useLocale } from "@/components/locale-provider";
import { MenuSchedulesSection } from "@/components/menu-schedules-section";
import { apiRequest, ensureActiveOutletId, getActiveOutletId } from "@/lib/api";

interface Category {
  id: string;
  nameI18n: Record<string, string>;
  isDemo: boolean;
}

interface Product {
  id: string;
  nameI18n: Record<string, string>;
  dietaryType: "VEG" | "NON_VEG" | "EGG";
  effectivePriceRupees: number;
  isAvailable: boolean;
  isDemo: boolean;
  category?: { nameI18n: Record<string, string> };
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
  const [dietaryType, setDietaryType] = useState<"VEG" | "NON_VEG" | "EGG">("VEG");
  const [message, setMessage] = useState<string | null>(null);
  const [activeOutletId, setActiveOutletId] = useState("");

  async function loadMenu() {
    try {
      const outletId = getActiveOutletId();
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
      await loadMenu();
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
      await loadMenu();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to create product.");
    }
  }

  async function handleToggleAvailability(product: Product) {
    const outletId = getActiveOutletId();
    if (!outletId) return;
    try {
      await apiRequest(
        `/api/v1/outlets/${outletId}/products/${product.id}/availability`,
        {
          method: "PATCH",
          locale,
          body: { isAvailable: !product.isAvailable },
        },
      );
      await loadMenu();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Availability toggle failed.");
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <h1 className="text-2xl font-bold text-slate-900">{t("menu.title")}</h1>

        {message && (
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
            {message}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleAddCategory}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="font-semibold text-slate-900">{t("menu.addCategory")}</h2>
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
              className="min-h-[44px] rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover"
            >
              {t("menu.addCategory")}
            </button>
          </form>

          <form
            onSubmit={handleAddProduct}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="font-semibold text-slate-900">{t("menu.addProduct")}</h2>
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
                onChange={(e) =>
                  setDietaryType(e.target.value as "VEG" | "NON_VEG" | "EGG")
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="VEG">VEG</option>
                <option value="NON_VEG">NON-VEG</option>
                <option value="EGG">EGG</option>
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
            <button
              type="submit"
              disabled={!categoryId}
              className="min-h-[44px] rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {t("menu.addProduct")}
            </button>
          </form>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          {products.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">{t("menu.noProducts")}</p>
          ) : (
            <div className="divide-y divide-slate-200">
              {products.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          p.dietaryType === "VEG"
                            ? "bg-green-600"
                            : p.dietaryType === "EGG"
                              ? "bg-amber-500"
                              : "bg-red-600"
                        }`}
                      />
                      <span className="font-medium text-slate-900">
                        {p.nameI18n[locale] ?? p.nameI18n["en-IN"]}
                      </span>
                      {p.isDemo && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                          {t("app.demoBadge")}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">
                      {p.category?.nameI18n[locale] ?? p.category?.nameI18n["en-IN"]} ·{" "}
                      {formatCurrency(p.effectivePriceRupees, locale)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleAvailability(p)}
                    className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      p.isAvailable
                        ? "bg-green-50 text-green-700 hover:bg-green-100"
                        : "bg-red-50 text-red-700 hover:bg-red-100"
                    }`}
                  >
                    {p.isAvailable ? t("menu.available") : t("menu.unavailable")}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <MenuSchedulesSection outletId={activeOutletId} onImported={() => void loadMenu()} />
      </div>
    </AppShell>
  );
}
