"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React, { useEffect, useState } from "react";
import { DexieOutboxAdapter, OfflineOutboxManager } from "@restaurant-os/offline";
import { logoutSession } from "@/lib/api";
import { LanguageSwitcher, useLocale } from "./locale-provider";
import { ThemeSwitcher } from "./theme-provider";

const NAV_ITEMS = [
  { href: "/pos", key: "nav.pos" },
  { href: "/kds", key: "nav.kds" },
  { href: "/online-orders", key: "online.navOnlineOrders" },
  { href: "/integrations", key: "online.navIntegrations" },
  { href: "/shifts", key: "nav.shifts" },
  { href: "/menu", key: "nav.menu" },
  { href: "/inventory", key: "nav.inventory" },
  { href: "/recipes", key: "nav.recipes" },
  { href: "/purchase-orders", key: "nav.purchases" },
  { href: "/finance", key: "finance.navFinance" },
  { href: "/analytics", key: "finance.navAnalytics" },
  { href: "/intelligence", key: "bi.navBi" },
  { href: "/assistant", key: "bi.navAi" },
  { href: "/crm", key: "crm.navCrm" },
  { href: "/staff-ops", key: "crm.navStaffOps" },
  { href: "/tables", key: "nav.tables" },
  { href: "/staff", key: "nav.staff" },
  { href: "/onboarding", key: "nav.onboarding" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useLocale();
  const pathname = usePathname();
  const [isOnline, setIsOnline] = useState(true);
  const [queuedCount, setQueuedCount] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const outbox = new OfflineOutboxManager(new DexieOutboxAdapter());
    outbox
      .getPendingCount()
      .then(setQueuedCount)
      .catch(() => setQueuedCount(0));

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  async function handleLogout() {
    setLoggingOut(true);
    await logoutSession("You have been signed out safely.");
  }

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 shadow-sm sm:px-6">
        <div className="flex items-center gap-3">
          <Link href="/pos" className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-brand font-bold text-white shadow-sm">
              R
            </span>
            <span className="font-bold tracking-tight text-slate-900">
              {t("app.name")}
            </span>
          </Link>

          <nav className="ml-2 flex flex-wrap items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                    active
                      ? "bg-orange-50 font-semibold text-brand"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {t(item.key)}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
              isOnline
                ? "bg-green-50 text-green-700"
                : "bg-amber-50 text-amber-800"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isOnline ? "bg-green-600" : "bg-amber-500"
              }`}
            />
            {isOnline
              ? queuedCount > 0
                ? t("app.queuedBills", { count: queuedCount })
                : t("app.online")
              : t("app.offline")}
          </span>
          <ThemeSwitcher />
          <LanguageSwitcher />
          <button
            type="button"
            disabled={loggingOut}
            onClick={handleLogout}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-60"
          >
            <span>{loggingOut ? "..." : t("auth.signOut")}</span>
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {children}
      </main>
    </div>
  );
}
