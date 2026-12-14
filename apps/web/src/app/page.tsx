"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DexieOutboxAdapter, OfflineOutboxManager } from "@restaurant-os/offline";
import { LanguageSwitcher, useLocale } from "@/components/locale-provider";
import { setSessionToken } from "@/lib/api";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split("=")[1]) : undefined;
}

export default function HomePage() {
  const { t, locale } = useLocale();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isOnline, setIsOnline] = useState(true);
  const [queuedCount, setQueuedCount] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const csrf = readCookie("ros_csrf");
      const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Accept-Language": locale,
          ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        },
        body: JSON.stringify({ email, password }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMessage(json?.error?.message ?? t("auth.invalidCredentials"));
      } else {
        setSessionToken(
          json.data.accessToken,
          json.data.user.allowedOutletIds?.[0],
          json.data.csrfToken,
        );
        router.push("/onboarding");
      }
    } catch {
      setStatusMessage("Unable to reach API server. Check connection or local API.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-brand font-bold text-white">
            R
          </span>
          <div>
            <div className="font-semibold text-slate-900">{t("app.name")}</div>
            <div className="text-xs text-slate-500">{t("app.tagline")}</div>
          </div>
        </div>

        <div className="flex items-center gap-3">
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
          <LanguageSwitcher />
        </div>
      </header>

      <section className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <h1 className="text-2xl font-semibold text-slate-900">
            {t("auth.signIn")}
          </h1>
          <p className="mt-1 text-sm text-slate-500">{t("app.tagline")}</p>

          <form onSubmit={handleSignIn} className="mt-6 space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t("auth.emailOrPhone")}
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-brand focus:outline-none"
                placeholder="owner@chapter.in"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700">
                {t("auth.password")}
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-brand focus:outline-none"
                placeholder="••••••••"
              />
            </div>

            {statusMessage && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
                {statusMessage}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
            >
              {t("auth.signIn")}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
