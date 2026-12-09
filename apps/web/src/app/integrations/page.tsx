"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { apiRequest } from "../../lib/api";

interface RequirementRow {
  channel: string;
  mode: "LIVE" | "SANDBOX_MOCK" | "AWAITING_APPROVAL";
  requiredEnvVars: string[];
  approvalRequirements: string;
}

interface NotificationRow {
  id: string;
  templateName: string;
  locale: string;
  recipientPhone: string;
  status: string;
  createdAt: string;
}

export default function IntegrationsPage() {
  const { locale, t } = useLocale();
  const [requirements, setRequirements] = useState<RequirementRow[]>([]);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const [cfgRes, notifRes] = await Promise.all([
          apiRequest<{ requirements: RequirementRow[] }>("/api/v1/integrations/configs"),
          apiRequest<{ notifications: NotificationRow[] }>(
            "/api/v1/integrations/notifications?limit=25",
          ),
        ]);
        setRequirements(cfgRes.requirements);
        setNotifications(notifRes.notifications);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load integrations");
      }
    })();
  }, []);

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <h1 className="text-2xl font-bold text-slate-900">
          {t("online.integrationsTitle")}
        </h1>
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {requirements.map((r) => (
            <div
              key={r.channel}
              className="space-y-2 rounded-xl border border-slate-200 bg-white p-4"
            >
              <div className="flex items-center justify-between">
                <span className="text-base font-bold text-slate-900">{r.channel}</span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                    r.mode === "LIVE"
                      ? "bg-emerald-100 text-emerald-800"
                      : r.mode === "SANDBOX_MOCK"
                        ? "bg-blue-100 text-blue-800"
                        : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {r.mode}
                </span>
              </div>
              <p className="text-xs text-slate-600">{r.approvalRequirements}</p>
              <div className="rounded bg-slate-50 p-2 font-mono text-[11px] text-slate-700">
                Env: {r.requiredEnvVars.join(", ")}
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-3 text-base font-bold text-slate-900">
            WhatsApp Business Notification Log
          </h2>
          {notifications.length === 0 ? (
            <div className="text-sm text-slate-500">{t("procurement.emptyState")}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2">Time</th>
                    <th className="py-2">Template</th>
                    <th className="py-2">Locale</th>
                    <th className="py-2">Phone</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {notifications.map((n) => (
                    <tr key={n.id}>
                      <td className="py-2">{new Date(n.createdAt).toLocaleString(locale)}</td>
                      <td className="py-2 font-mono">{n.templateName}</td>
                      <td className="py-2">{n.locale}</td>
                      <td className="py-2">{n.recipientPhone}</td>
                      <td className="py-2 font-semibold">{n.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
