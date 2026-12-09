"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { useLocale } from "@/components/locale-provider";
import { apiRequest, getActiveOutletId } from "@/lib/api";

interface OnboardingStatus {
  tenant: {
    name: string;
    onboardingStep: number;
    onboardingCompletedAt: string | null;
    isDemoTenant: boolean;
  };
  counts: {
    outlets: number;
    categories: number;
    products: number;
    tables: number;
    staff: number;
    hasDemoData: boolean;
  };
}

export default function OnboardingPage() {
  const { t, locale } = useLocale();
  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadStatus() {
    try {
      const data = await apiRequest<OnboardingStatus>("/api/v1/onboarding/status", {
        locale,
      });
      setStatus(data);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Sign in to load onboarding status.");
    }
  }

  useEffect(() => {
    loadStatus();
  }, []);

  async function handleImportSample() {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest("/api/v1/onboarding/import-sample", {
        method: "POST",
        locale,
        body: { outletId: getActiveOutletId() },
      });
      await loadStatus();
      setFeedback("Sample cafe data imported (tagged as DEMO DATA).");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to import sample data.");
    } finally {
      setBusy(false);
    }
  }

  async function handleResetDemo(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest("/api/v1/onboarding/demo-data", {
        method: "DELETE",
        locale,
        body: { confirmReset: confirmText },
      });
      setConfirmText("");
      await loadStatus();
      setFeedback("Demo records removed safely. Real transactions were untouched.");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Demo reset failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAdvanceStep() {
    if (!status) return;
    setBusy(true);
    try {
      const nextStep = Math.min(7, status.tenant.onboardingStep + 1);
      await apiRequest("/api/v1/onboarding/step", {
        method: "PATCH",
        locale,
        body: { step: nextStep, completed: nextStep === 7 },
      });
      await loadStatus();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to save progress.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t("onboarding.title")}</h1>
            <p className="mt-1 text-sm text-slate-600">{t("onboarding.subtitle")}</p>
          </div>
          {status && (
            <span className="rounded-full bg-orange-50 px-3 py-1 text-sm font-semibold text-brand">
              {t("onboarding.stepProgress", {
                current: status.tenant.onboardingStep,
                total: 7,
              })}
            </span>
          )}
        </div>

        {status?.counts.hasDemoData && (
          <div className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <span className="rounded bg-amber-200 px-2 py-0.5 text-xs font-bold">
              {t("app.demoBadge")}
            </span>
            <span>{t("onboarding.demoActiveWarning")}</span>
          </div>
        )}

        {feedback && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
            {feedback}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { label: t("nav.settings"), value: status?.counts.outlets ?? 0 },
            { label: t("menu.addCategory"), value: status?.counts.categories ?? 0 },
            { label: t("nav.menu"), value: status?.counts.products ?? 0 },
            { label: t("nav.tables"), value: status?.counts.tables ?? 0 },
            { label: t("nav.staff"), value: status?.counts.staff ?? 0 },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="text-xs font-medium text-slate-500">{stat.label}</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">{stat.value}</div>
            </div>
          ))}
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-900">
              {t("onboarding.importSample")}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Populates localized English, Hindi, and Telugu cafe categories, GST 5%, tables,
              and kitchen stations tagged as demo data.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={handleImportSample}
                className="min-h-[44px] rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
              >
                {t("onboarding.importSample")}
              </button>
              <button
                type="button"
                disabled={busy || !status}
                onClick={handleAdvanceStep}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                {t("onboarding.saveAndContinue")}
              </button>
            </div>
          </div>

          <form
            onSubmit={handleResetDemo}
            className="rounded-xl border border-red-200 bg-white p-6 shadow-sm"
          >
            <h2 className="text-lg font-semibold text-red-700">
              {t("onboarding.resetDemo")}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {t("onboarding.resetDemoConfirm")}
            </p>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row">
              <input
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="DELETE_DEMO_DATA"
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={busy || confirmText !== "DELETE_DEMO_DATA"}
                className="min-h-[44px] rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {t("onboarding.resetDemo")}
              </button>
            </div>
          </form>
        </div>
      </div>
    </AppShell>
  );
}
