"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React from "react";
import { useLocale } from "./locale-provider";

const PHASE6_LINKS = [
  { href: "/inventory", key: "inventory.title" },
  { href: "/recipes", key: "recipes.title" },
  { href: "/food-costing", key: "recipes.foodCostingTitle" },
  { href: "/suppliers", key: "procurement.suppliersTitle" },
  { href: "/purchase-orders", key: "procurement.poTitle" },
  { href: "/grn", key: "procurement.grnTitle" },
  { href: "/supplier-invoices", key: "procurement.invoicesTitle" },
  { href: "/supplier-payments", key: "procurement.paymentsTitle" },
  { href: "/purchase-returns", key: "procurement.returnsTitle" },
  { href: "/reorder-suggestions", key: "procurement.reorderTitle" },
];

export function Phase6Nav() {
  const pathname = usePathname();
  const { t } = useLocale();

  return (
    <div className="mb-4 flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-2">
      {PHASE6_LINKS.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              active
                ? "bg-brand text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {t(item.key)}
          </Link>
        );
      })}
    </div>
  );
}
