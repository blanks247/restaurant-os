"use client";

import React, { useCallback, useEffect, useState } from "react";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const TOKEN_KEY = "ros_super_admin_token";

type TabId = "overview" | "tenants" | "plans" | "announcements" | "audit";

interface OverviewData {
  tenantStatusCounts: {
    TOTAL: number;
    TRIAL: number;
    ACTIVE: number;
    SUSPENDED: number;
    DEACTIVATED: number;
  };
  saasMetrics: {
    activeSubscriptions: number;
    trialingSubscriptions: number;
    cancelledSubscriptions: number;
    mrrPaise: string;
    arrPaise: string;
    churnRateBps: number;
    totalCollectedPaise: string;
  };
  activeAnnouncements: number;
  platformHealth: {
    database: string;
    dbLatencyMs: number;
    uptimeSeconds: number;
    memoryRssMb: number;
    nodeVersion: string;
  };
}

interface TenantRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  defaultLocale: string;
  createdAt: string;
  subscriptions: Array<{
    id: string;
    status: string;
    billingCycle: string;
    plan: { id: string; code: string; name: string; monthlyPrice: string };
  }>;
}

interface PlanRow {
  id: string;
  code: string;
  name: string;
  monthlyPrice: string;
  annualPrice: string;
  maxOutlets: number;
  maxEmployees: number;
  trialDays: number;
  isActive: boolean;
}

interface AnnouncementRow {
  id: string;
  title: string;
  message: string;
  severity: string;
  isActive: boolean;
  createdAt: string;
}

interface AuditRow {
  id: string;
  action: string;
  targetTenantId: string | null;
  createdAt: string;
  superAdmin: { email: string; fullName: string };
}

function fmtInrPaise(paise: string | undefined): string {
  const rs = Number(paise || "0") / 100;
  return `₹${rs.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function adminFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  const token =
    options.token ??
    (typeof window !== "undefined" ? window.sessionStorage.getItem(TOKEN_KEY) : null);
  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message ?? json?.message ?? `Request failed (${res.status})`);
  }
  return json.data as T;
}

export default function AdminHomePage() {
  const [token, setToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState("superadmin@restaurantos.in");
  const [password, setPassword] = useState("");
  const [tab, setTab] = useState<TabId>("overview");
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Create Plan form
  const [planCode, setPlanCode] = useState("");
  const [planName, setPlanName] = useState("");
  const [planMonthly, setPlanMonthly] = useState("2999");
  const [planOutlets, setPlanOutlets] = useState("5");
  const [planStaff, setPlanStaff] = useState("100");

  // Announcement form
  const [annTitle, setAnnTitle] = useState("");
  const [annMsg, setAnnMsg] = useState("");
  const [annSeverity, setAnnSeverity] = useState("INFO");

  const loadAll = useCallback(async (tok: string) => {
    setError("");
    try {
      const [ov, tn, pl, an, au] = await Promise.all([
        adminFetch<OverviewData>("/api/v1/admin/overview", { token: tok }),
        adminFetch<{ tenants: TenantRow[] }>("/api/v1/admin/tenants", { token: tok }),
        adminFetch<{ plans: PlanRow[] }>("/api/v1/admin/plans", { token: tok }),
        adminFetch<{ announcements: AnnouncementRow[] }>("/api/v1/admin/announcements", {
          token: tok,
        }),
        adminFetch<{ logs: AuditRow[] }>("/api/v1/admin/audit-logs?limit=30", { token: tok }),
      ]);
      setOverview(ov);
      setTenants(tn.tenants);
      setPlans(pl.plans);
      setAnnouncements(an.announcements);
      setAuditLogs(au.logs);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load admin console");
    }
  }, []);

  useEffect(() => {
    const saved =
      typeof window !== "undefined" ? window.sessionStorage.getItem(TOKEN_KEY) : null;
    if (saved) {
      setToken(saved);
      void loadAll(saved);
    }
  }, [loadAll]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const res = await adminFetch<{ accessToken: string }>("/api/v1/admin/auth/login", {
        method: "POST",
        body: { email: adminEmail, password },
        token: null,
      });
      window.sessionStorage.setItem(TOKEN_KEY, res.accessToken);
      setToken(res.accessToken);
      setPassword("");
      await loadAll(res.accessToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    }
  }

  async function handleTenantStatus(tenantId: string, status: string) {
    if (!token) return;
    setError("");
    try {
      await adminFetch(`/api/v1/admin/tenants/${tenantId}/status`, {
        method: "PATCH",
        body: { status, reason: `Admin status update to ${status}` },
      });
      setNotice(`Tenant status updated to ${status}.`);
      await loadAll(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Status update failed");
    }
  }

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setError("");
    try {
      await adminFetch("/api/v1/admin/plans", {
        method: "POST",
        body: {
          code: planCode.trim().toLowerCase(),
          name: planName.trim(),
          monthlyPrice: Number(planMonthly),
          annualPrice: Number(planMonthly) * 10,
          maxOutlets: Number(planOutlets),
          maxEmployees: Number(planStaff),
        },
      });
      setPlanCode("");
      setPlanName("");
      setNotice("Pricing plan created.");
      await loadAll(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Plan creation failed");
    }
  }

  async function handleCreateAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setError("");
    try {
      await adminFetch("/api/v1/admin/announcements", {
        method: "POST",
        body: { title: annTitle, message: annMsg, severity: annSeverity },
      });
      setAnnTitle("");
      setAnnMsg("");
      setNotice("System announcement published.");
      await loadAll(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish announcement");
    }
  }

  if (!token) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
        <form
          onSubmit={handleLogin}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm"
        >
          <div className="inline-flex rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
            ISOLATED SUPER ADMIN CONSOLE
          </div>
          <h1 className="text-2xl font-bold text-slate-900">
            RestaurantOS SaaS Admin
          </h1>
          <p className="text-xs text-slate-500">
            Platform operations plane strictly isolated from restaurant tenant business data.
          </p>
          {error && (
            <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}
          <input
            required
            type="email"
            value={adminEmail}
            onChange={(e) => setAdminEmail(e.target.value)}
            placeholder="Super Admin Email"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            required
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Sign In to Platform Console
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="mx-auto max-w-7xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4">
          <div>
            <span className="rounded bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-white">
              SUPER ADMIN
            </span>
            <h1 className="mt-1 text-xl font-bold text-slate-900">
              RestaurantOS Platform Operations
            </h1>
          </div>
          <button
            type="button"
            onClick={() => {
              window.sessionStorage.removeItem(TOKEN_KEY);
              setToken(null);
            }}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
          >
            Sign Out
          </button>
        </header>

        {notice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {(
            [
              ["overview", "Overview & MRR"],
              ["tenants", "Tenants & Subscriptions"],
              ["plans", "Pricing Plans"],
              ["announcements", "Announcements"],
              ["audit", "Platform Audit Logs"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold ${
                tab === id
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "overview" && overview && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Monthly Recurring Revenue (MRR)</div>
              <div className="mt-1 text-xl font-bold text-emerald-700">
                {fmtInrPaise(overview.saasMetrics.mrrPaise)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                ARR: {fmtInrPaise(overview.saasMetrics.arrPaise)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Restaurants (Tenants)</div>
              <div className="mt-1 text-xl font-bold text-slate-900">
                {overview.tenantStatusCounts.TOTAL}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Active: {overview.tenantStatusCounts.ACTIVE} · Trial:{" "}
                {overview.tenantStatusCounts.TRIAL} · Suspended:{" "}
                {overview.tenantStatusCounts.SUSPENDED}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Churn & Collections</div>
              <div className="mt-1 text-xl font-bold text-slate-900">
                {(overview.saasMetrics.churnRateBps / 100).toFixed(2)}% Churn
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Collected: {fmtInrPaise(overview.saasMetrics.totalCollectedPaise)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Platform Health</div>
              <div className="mt-1 text-xl font-bold text-emerald-700">
                {overview.platformHealth.database} ({overview.platformHealth.dbLatencyMs}ms)
              </div>
              <div className="mt-1 text-xs text-slate-500">
                RAM: {overview.platformHealth.memoryRssMb} MB · Up:{" "}
                {overview.platformHealth.uptimeSeconds}s
              </div>
            </div>
          </div>
        )}

        {tab === "tenants" && (
          <div className="space-y-2">
            {tenants.map((t) => (
              <div
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"
              >
                <div>
                  <div className="font-bold text-slate-900">
                    {t.name}{" "}
                    <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                      {t.status}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Slug: {t.slug} · Plan: {t.subscriptions[0]?.plan.name ?? "None"} (
                    {t.subscriptions[0]?.status ?? "—"})
                  </div>
                </div>
                <div className="flex gap-2">
                  {t.status !== "ACTIVE" && (
                    <button
                      type="button"
                      onClick={() => handleTenantStatus(t.id, "ACTIVE")}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Activate
                    </button>
                  )}
                  {t.status !== "SUSPENDED" && (
                    <button
                      type="button"
                      onClick={() => handleTenantStatus(t.id, "SUSPENDED")}
                      className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700"
                    >
                      Suspend
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "plans" && (
          <div className="space-y-4">
            <form
              onSubmit={handleCreatePlan}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-6"
            >
              <input
                required
                placeholder="Code (e.g. growth)"
                value={planCode}
                onChange={(e) => setPlanCode(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                placeholder="Plan Name"
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="number"
                placeholder="Monthly ₹"
                value={planMonthly}
                onChange={(e) => setPlanMonthly(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="number"
                placeholder="Max Outlets"
                value={planOutlets}
                onChange={(e) => setPlanOutlets(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="number"
                placeholder="Max Staff"
                value={planStaff}
                onChange={(e) => setPlanStaff(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
              >
                + Add Plan
              </button>
            </form>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {plans.map((p) => (
                <div key={p.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="font-bold text-slate-900">{p.name}</div>
                  <div className="font-mono text-xs text-slate-500">{p.code}</div>
                  <div className="mt-2 text-lg font-bold text-slate-900">
                    ₹{p.monthlyPrice}/mo
                  </div>
                  <div className="mt-1 text-xs text-slate-600">
                    Outlets: {p.maxOutlets} · Staff: {p.maxEmployees} · Trial: {p.trialDays}d
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "announcements" && (
          <div className="space-y-4">
            <form
              onSubmit={handleCreateAnnouncement}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4"
            >
              <input
                required
                placeholder="Announcement Title"
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                placeholder="Message"
                value={annMsg}
                onChange={(e) => setAnnMsg(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <select
                value={annSeverity}
                onChange={(e) => setAnnSeverity(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="INFO">INFO</option>
                <option value="WARNING">WARNING</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
              >
                Publish
              </button>
            </form>
            <div className="space-y-2">
              {announcements.map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 text-sm"
                >
                  <div className="font-bold text-slate-900">
                    [{a.severity}] {a.title}
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{a.message}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "audit" && (
          <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-4 text-xs">
            {auditLogs.map((l) => (
              <div
                key={l.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-3 py-2"
              >
                <span className="font-mono font-bold text-slate-800">{l.action}</span>
                <span className="text-slate-600">{l.superAdmin.email}</span>
                <span className="text-slate-500">{l.createdAt.slice(0, 19)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
