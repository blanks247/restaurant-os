"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DexieOutboxAdapter, OfflineOutboxManager } from "@restaurant-os/offline";
import { LanguageSwitcher, useLocale } from "@/components/locale-provider";
import { ThemeSwitcher } from "@/components/theme-provider";
import {
  API_BASE,
  consumeSessionNotice,
  readCookie,
  setSessionToken,
} from "@/lib/api";

export default function HomePage() {
  const { t, locale } = useLocale();
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "register">("signin");
  const [restaurantName, setRestaurantName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [queuedCount, setQueuedCount] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusKind, setStatusKind] = useState<"error" | "success" | "info">("info");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const notice = consumeSessionNotice();
    if (notice) {
      setStatusKind("info");
      setStatusMessage(notice);
    }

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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const csrf = readCookie("ros_csrf");
      const endpoint =
        mode === "signin" ? "/api/v1/auth/login" : "/api/v1/auth/register";
      const payload =
        mode === "signin"
          ? { email: email.trim(), password }
          : {
              restaurantName: restaurantName.trim(),
              ownerName: ownerName.trim(),
              email: email.trim(),
              password,
              preferredLocale: locale,
            };

      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Accept-Language": locale,
          ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusKind("error");
        setStatusMessage(
          json?.error?.message ?? json?.message ?? t("auth.invalidCredentials"),
        );
      } else {
        setSessionToken(
          json.data.accessToken,
          json.data.user.allowedOutletIds?.[0],
          json.data.csrfToken,
        );
        setStatusKind("success");
        setStatusMessage(
          mode === "signin"
            ? "Signed in successfully. Opening workspace..."
            : "Restaurant account created. Opening setup...",
        );
        router.push(mode === "register" ? "/onboarding" : "/pos");
      }
    } catch {
      setStatusKind("error");
      setStatusMessage(
        "Unable to reach the RestaurantOS API. Please verify your internet connection and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col bg-canvas">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sm:px-8">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-lg font-extrabold text-white shadow-sm">
            R
          </span>
          <div>
            <div className="font-bold tracking-tight text-slate-900">
              {t("app.name")}
            </div>
            <div className="text-xs text-slate-500">{t("app.tagline")}</div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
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
        </div>
      </header>

      <div className="grid flex-1 lg:grid-cols-12">
        {/* Visual SaaS Brand Backdrop Panel */}
        <section className="relative hidden overflow-hidden bg-gradient-to-br from-slate-900 via-orange-950 to-slate-900 p-12 text-white lg:col-span-7 lg:flex lg:flex-col lg:justify-between">
          <div className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-orange-500/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-28 -left-24 h-96 w-96 rounded-full bg-amber-400/15 blur-3xl" />

          <div className="relative z-10 max-w-xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-orange-400/30 bg-orange-500/15 px-3.5 py-1 text-xs font-semibold text-orange-200">
              Complete Restaurant Operating System
            </span>
            <h1 className="mt-6 text-4xl font-extrabold leading-tight tracking-tight">
              Run your entire restaurant from one fast, reliable platform.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-slate-300">
              Built for restaurants, cafes, QSR outlets, cloud kitchens, and multi-outlet chains — with offline-ready POS billing, real-time Kitchen Display, automated recipe inventory, GST invoicing, and team operations.
            </p>
          </div>

          <div className="relative z-10 mt-10 grid max-w-2xl grid-cols-2 gap-4">
            {[
              {
                title: "Offline-First POS & GST",
                desc: "Keep billing smoothly even if internet drops, with zero duplicate invoices.",
              },
              {
                title: "Live Kitchen Display",
                desc: "Organized Dine-In, Takeaway, and Delivery queues with real-time prep timers.",
              },
              {
                title: "Recipe-Linked Inventory",
                desc: "Automatic ingredient stock tracking, wastage logs, and smart low-stock alerts.",
              },
              {
                title: "Multi-Language Ready",
                desc: "Seamless English, Hindi, and Telugu switching for owners, cashiers, and chefs.",
              },
            ].map((card) => (
              <div
                key={card.title}
                className="rounded-2xl border border-white/10 bg-white/5 p-4 backdrop-blur-sm"
              >
                <div className="text-sm font-bold text-white">{card.title}</div>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                  {card.desc}
                </p>
              </div>
            ))}
          </div>

          <div className="relative z-10 mt-8 text-xs text-slate-400">
            Role-based access for Restaurant Owners, Managers, Cashiers, Kitchen Staff & Waiters.
          </div>
        </section>

        {/* Authentication Card Panel */}
        <section className="flex items-center justify-center px-4 py-10 sm:px-8 lg:col-span-5">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
            <div className="flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode("signin");
                  setStatusMessage(null);
                }}
                className={`flex-1 rounded-lg py-2 transition-colors ${
                  mode === "signin"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t("auth.signIn")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setStatusMessage(null);
                }}
                className={`flex-1 rounded-lg py-2 transition-colors ${
                  mode === "register"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Register Restaurant
              </button>
            </div>

            <div className="mt-6">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900">
                {mode === "signin" ? "Welcome back" : "Create your restaurant account"}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                {mode === "signin"
                  ? "Sign in with your Restaurant Owner or staff credentials."
                  : "Set up your multi-outlet restaurant workspace in under a minute."}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {mode === "register" && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-slate-700">
                      Restaurant Name
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={restaurantName}
                      onChange={(e) => setRestaurantName(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                      placeholder="Spice Garden Kitchen"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700">
                      Restaurant Owner Name
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                      placeholder="Restaurant Owner"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                  placeholder="owner@yourrestaurant.com"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-sm font-medium text-slate-700">
                    {t("auth.password")}
                  </label>
                  {mode === "signin" && (
                    <button
                      type="button"
                      onClick={() => setShowForgotHelp((v) => !v)}
                      className="text-xs font-medium text-brand hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative mt-1">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={mode === "register" ? 8 : 1}
                    autoComplete={
                      mode === "signin" ? "current-password" : "new-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 py-2.5 pl-3.5 pr-16 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                    placeholder="Enter your password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              {showForgotHelp && mode === "signin" && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-800">
                  <strong>Need a password reset?</strong> Staff members can ask their Restaurant Owner or Outlet Manager to reset their password or PIN under <em>Staff Management</em>. Restaurant Owners can contact platform support for verified account recovery.
                </div>
              )}

              {statusMessage && (
                <div
                  role="alert"
                  className={`rounded-lg border px-3.5 py-2.5 text-sm ${
                    statusKind === "error"
                      ? "border-red-200 bg-red-50 text-red-700"
                      : statusKind === "success"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-slate-200 bg-slate-50 text-slate-700"
                  }`}
                >
                  {statusMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-hover disabled:opacity-60"
              >
                {submitting && (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                )}
                <span>
                  {submitting
                    ? mode === "signin"
                      ? "Signing in..."
                      : "Creating account..."
                    : mode === "signin"
                      ? t("auth.signIn")
                      : "Create Restaurant Account"}
                </span>
              </button>
            </form>
          </div>
        </section>
      </div>
    </main>
  );
}
