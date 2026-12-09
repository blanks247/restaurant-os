"use client";

import React, { useEffect, useState } from "react";
import { RoleCode } from "@restaurant-os/types";
import { AppShell } from "@/components/app-shell";
import { useLocale } from "@/components/locale-provider";
import { apiRequest, getActiveOutletId } from "@/lib/api";

interface StaffMember {
  id: string;
  fullName: string;
  email: string;
  preferredLocale: string;
  hasPin: boolean;
  outletRoles: Array<{ role: { code: string; name: string } }>;
}

export default function StaffPage() {
  const { t, locale } = useLocale();
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [roleCode, setRoleCode] = useState<RoleCode>(RoleCode.CASHIER);
  const [msg, setMsg] = useState<string | null>(null);

  async function loadStaff() {
    try {
      const data = await apiRequest<StaffMember[]>("/api/v1/staff", { locale });
      setStaff(data);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Unable to load staff.");
    }
  }

  useEffect(() => {
    loadStaff();
  }, []);

  async function handleAddStaff(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiRequest("/api/v1/staff", {
        method: "POST",
        locale,
        body: {
          fullName,
          email,
          password,
          ...(pin ? { pin } : {}),
          roleCode,
          outletIds: [getActiveOutletId()].filter(Boolean),
          preferredLocale: locale,
        },
      });
      setFullName("");
      setEmail("");
      setPassword("");
      setPin("");
      await loadStaff();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to create staff member.");
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <h1 className="text-2xl font-bold text-slate-900">
          {t("operations.staffTitle")}
        </h1>

        {msg && (
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
            {msg}
          </div>
        )}

        <form
          onSubmit={handleAddStaff}
          className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-3"
        >
          <input
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder={t("operations.fullName")}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t("auth.emailOrPhone")}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t("auth.password")}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={roleCode}
            onChange={(e) => setRoleCode(e.target.value as RoleCode)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            {Object.values(RoleCode).map((rc) => (
              <option key={rc} value={rc}>
                {rc}
              </option>
            ))}
          </select>
          <input
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            pattern="\d{4,6}"
            placeholder={t("operations.pinOptional")}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="min-h-[44px] rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover"
          >
            {t("operations.addStaff")}
          </button>
        </form>

        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white shadow-sm">
          {staff.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-sm"
            >
              <div>
                <div className="font-medium text-slate-900">{s.fullName}</div>
                <div className="text-xs text-slate-500">
                  {s.email} · {s.outletRoles.map((r) => r.role.code).join(", ")}
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  s.hasPin
                    ? "bg-green-50 text-green-700"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {s.hasPin ? t("operations.pinSet") : t("operations.pinNotSet")}
              </span>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
