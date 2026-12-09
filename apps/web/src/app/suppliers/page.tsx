"use client";

import React, { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { Phase6Nav } from "../../components/phase6-nav";
import { apiRequest } from "../../lib/api";

interface SupplierRow {
  id: string;
  code: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  gstin: string | null;
  paymentTermsDays: number;
  leadTimeDays: number;
  outstandingPaise: string;
  _count: { purchaseOrders: number; grns: number };
}

export default function SuppliersPage() {
  const { locale, t } = useLocale();
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [gstin, setGstin] = useState("");
  const [leadTimeDays, setLeadTimeDays] = useState("2");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ suppliers: SupplierRow[] }>("/api/v1/suppliers");
      setSuppliers(res.suppliers);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load suppliers");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiRequest("/api/v1/suppliers", {
        method: "POST",
        body: {
          code: code.trim().toUpperCase(),
          name: name.trim(),
          phone: phone.trim() || undefined,
          gstin: gstin.trim() || undefined,
          leadTimeDays: Number(leadTimeDays) || 2,
        },
      });
      setCode("");
      setName("");
      setPhone("");
      setGstin("");
      setNotice("Supplier created.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create supplier");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <Phase6Nav />
        <h1 className="text-2xl font-bold text-slate-900">
          {t("procurement.suppliersTitle")}
        </h1>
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

        <form
          onSubmit={handleCreate}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-6"
        >
          <input
            required
            placeholder="Code (e.g. SUP-01)"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            required
            placeholder="Supplier Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm sm:col-span-2"
          />
          <input
            placeholder="Phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            placeholder="GSTIN"
            value={gstin}
            onChange={(e) => setGstin(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <input
              type="number"
              min="1"
              placeholder="Lead days"
              value={leadTimeDays}
              onChange={(e) => setLeadTimeDays(e.target.value)}
              className="w-20 rounded-lg border border-slate-300 px-2 py-2 text-sm"
            />
            <button
              type="submit"
              className="flex-1 rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-white"
            >
              + {t("procurement.addSupplier")}
            </button>
          </div>
        </form>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Phone / GSTIN</th>
                <th className="px-4 py-3">Lead / Terms</th>
                <th className="px-4 py-3">POs / GRNs</th>
                <th className="px-4 py-3">{t("procurement.outstanding")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {suppliers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    {t("procurement.emptyState")}
                  </td>
                </tr>
              ) : (
                suppliers.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 font-mono text-xs font-bold">{s.code}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{s.name}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {s.phone || "—"} {s.gstin ? `· ${s.gstin}` : ""}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {s.leadTimeDays}d lead · Net {s.paymentTermsDays}d
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {s._count.purchaseOrders} PO · {s._count.grns} GRN
                    </td>
                    <td className="px-4 py-3 font-bold text-amber-800">
                      {formatCurrency(Number(s.outstandingPaise || "0") / 100, locale)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
