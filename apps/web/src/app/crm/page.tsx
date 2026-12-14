"use client";

import React, { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { generateUuidV7 } from "@restaurant-os/offline";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

type TabId = "customers" | "loyalty" | "feedback" | "campaigns";

interface CustomerRow {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  loyaltyPointsBalance: number;
  totalSpendPaise: string;
  orderCount: number;
  membershipTier: string;
  rfmSegment: string;
  referralCode: string | null;
  marketingConsent: boolean;
}

interface LoyaltyProgram {
  pointsPer100Rupees: number;
  paisePerPointRedeem: number;
  minRedeemPoints: number;
  birthdayBonusPoints: number;
  referralBonusPoints: number;
  isActive: boolean;
}

interface FeedbackRow {
  id: string;
  rating: number;
  comment: string | null;
  channel: string;
  createdAt: string;
  customer: { name: string; phone: string };
}

interface CampaignRow {
  id: string;
  name: string;
  channel: string;
  segmentFilter: string;
  targetCount: number;
  sentCount: number;
  status: string;
  createdAt: string;
}

export default function CrmPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [tab, setTab] = useState<TabId>("customers");
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [segmentFilter, setSegmentFilter] = useState("ALL");
  const [program, setProgram] = useState<LoyaltyProgram>({
    pointsPer100Rupees: 5,
    paisePerPointRedeem: 100,
    minRedeemPoints: 50,
    birthdayBonusPoints: 100,
    referralBonusPoints: 100,
    isActive: true,
  });
  const [feedbacks, setFeedbacks] = useState<FeedbackRow[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);

  // Customer form
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [referredByCode, setReferredByCode] = useState("");
  const [marketingConsent, setMarketingConsent] = useState(true);

  // Campaign form
  const [campName, setCampName] = useState("");
  const [campSegment, setCampSegment] = useState("ALL");
  const [campMsg, setCampMsg] = useState("Thank you for dining with us! Show this message for 10% off.");

  // Feedback form
  const [fbCustomerId, setFbCustomerId] = useState("");
  const [fbRating, setFbRating] = useState("5");
  const [fbComment, setFbComment] = useState("");

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const fmt = (p: string) => formatCurrency(Number(p || "0") / 100, locale);

  const loadAll = useCallback(async (oid: string, seg: string) => {
    setError("");
    try {
      const [cRes, pRes, fRes, cmpRes] = await Promise.all([
        apiRequest<{ customers: CustomerRow[] }>(
          `/api/v1/crm/customers?segment=${seg}&limit=50`,
        ),
        apiRequest<{ program: LoyaltyProgram }>("/api/v1/crm/loyalty-program"),
        apiRequest<{ feedbacks: FeedbackRow[] }>(`/api/v1/crm/feedback?outletId=${oid}`),
        apiRequest<{ campaigns: CampaignRow[] }>("/api/v1/crm/campaigns"),
      ]);
      setCustomers(cRes.customers);
      if (cRes.customers[0]) setFbCustomerId((prev) => prev || cRes.customers[0].id);
      if (pRes.program) setProgram(pRes.program);
      setFeedbacks(fRes.feedbacks);
      setCampaigns(cmpRes.campaigns);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load CRM data");
    }
  }, []);

  useEffect(() => {
    (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) {
        setOutletId(oid);
        await loadAll(oid, segmentFilter);
      }
    })();
  }, [loadAll, segmentFilter]);

  async function handleAddCustomer(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiRequest("/api/v1/crm/customers", {
        method: "POST",
        body: {
          name,
          phone,
          marketingConsent,
          whatsappOptIn: marketingConsent,
          referredByCode: referredByCode || undefined,
        },
      });
      setName("");
      setPhone("");
      setReferredByCode("");
      setNotice("Customer saved.");
      await loadAll(outletId, segmentFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save customer");
    }
  }

  async function handleAwardSpend(customerId: string) {
    setError("");
    try {
      await apiRequest(`/api/v1/crm/customers/${customerId}/loyalty/earn`, {
        method: "POST",
        body: { netSpendPaise: "100000", idempotencyKey: generateUuidV7() }, // ₹1,000 spend
      });
      setNotice("Awarded loyalty points for ₹1,000 order.");
      await loadAll(outletId, segmentFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to award points");
    }
  }

  async function handleBirthdayBonus(customerId: string) {
    setError("");
    try {
      await apiRequest(`/api/v1/crm/customers/${customerId}/birthday-bonus`, {
        method: "POST",
        body: {},
      });
      setNotice("Birthday bonus points credited.");
      await loadAll(outletId, segmentFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to credit birthday bonus");
    }
  }

  async function handleSaveProgram(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiRequest("/api/v1/crm/loyalty-program", {
        method: "PUT",
        body: program,
      });
      setNotice("Loyalty program configuration saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save program");
    }
  }

  async function handleRecordFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !fbCustomerId) return;
    setError("");
    try {
      await apiRequest("/api/v1/crm/feedback", {
        method: "POST",
        body: {
          outletId,
          customerId: fbCustomerId,
          rating: Number(fbRating),
          comment: fbComment || undefined,
          channel: "POS",
        },
      });
      setFbComment("");
      setNotice("Customer feedback recorded.");
      await loadAll(outletId, segmentFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record feedback");
    }
  }

  async function handleLaunchCampaign(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const res = await apiRequest<{ consentedRecipients: number }>("/api/v1/crm/campaigns", {
        method: "POST",
        body: {
          name: campName,
          channel: "WHATSAPP",
          segmentFilter: campSegment,
          messageTemplate: campMsg,
        },
      });
      setCampName("");
      setNotice(`Campaign dispatched (mock) to ${res.consentedRecipients} consented customer(s).`);
      await loadAll(outletId, segmentFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Campaign failed");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <h1 className="text-2xl font-bold text-slate-900">{t("crm.title")}</h1>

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

        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          {(
            [
              ["customers", t("crm.tabCustomers")],
              ["loyalty", t("crm.tabLoyalty")],
              ["feedback", t("crm.tabFeedback")],
              ["campaigns", t("crm.tabCampaigns")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold ${
                tab === id
                  ? "bg-brand text-white"
                  : "bg-white text-slate-700 hover:bg-slate-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "customers" && (
          <div className="space-y-4">
            <form
              onSubmit={handleAddCustomer}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-5"
            >
              <input
                required
                placeholder="Customer Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                placeholder="Phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                placeholder="Referral Code (optional)"
                value={referredByCode}
                onChange={(e) => setReferredByCode(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={marketingConsent}
                  onChange={(e) => setMarketingConsent(e.target.checked)}
                />
                Marketing Consent
              </label>
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                {t("crm.addCustomer")}
              </button>
            </form>

            <div className="flex flex-wrap gap-2">
              {["ALL", "CHAMPION", "LOYAL", "NEW", "AT_RISK", "HIBERNATING"].map((seg) => (
                <button
                  key={seg}
                  type="button"
                  onClick={() => setSegmentFilter(seg)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    segmentFilter === seg
                      ? "bg-slate-900 text-white"
                      : "border border-slate-300 bg-white text-slate-700"
                  }`}
                >
                  {seg}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              {customers.map((c) => (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2 font-bold text-slate-900">
                      <span>{c.name}</span>
                      <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs text-brand">
                        {c.rfmSegment}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                        Tier: {c.membershipTier}
                      </span>
                      {c.marketingConsent && (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700">
                          Consent OK
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {c.phone} · Points: <strong>{c.loyaltyPointsBalance}</strong> · LTV:{" "}
                      <strong>{fmt(c.totalSpendPaise)}</strong> ({c.orderCount} orders)
                      {c.referralCode ? ` · Ref: ${c.referralCode}` : ""}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleAwardSpend(c.id)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700"
                    >
                      {t("crm.earnPoints")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBirthdayBonus(c.id)}
                      className="rounded-lg border border-emerald-300 px-2.5 py-1 text-xs font-semibold text-emerald-700"
                    >
                      {t("crm.birthdayBonus")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "loyalty" && (
          <form
            onSubmit={handleSaveProgram}
            className="grid max-w-2xl grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2"
          >
            <label className="text-xs font-semibold text-slate-600">
              Points per ₹100 Spent
              <input
                type="number"
                value={program.pointsPer100Rupees}
                onChange={(e) =>
                  setProgram((p) => ({ ...p, pointsPer100Rupees: Number(e.target.value) }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Redeem Value (paise / point)
              <input
                type="number"
                value={program.paisePerPointRedeem}
                onChange={(e) =>
                  setProgram((p) => ({ ...p, paisePerPointRedeem: Number(e.target.value) }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Minimum Redeem Points
              <input
                type="number"
                value={program.minRedeemPoints}
                onChange={(e) =>
                  setProgram((p) => ({ ...p, minRedeemPoints: Number(e.target.value) }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Birthday / Referral Bonus Pts
              <input
                type="number"
                value={program.birthdayBonusPoints}
                onChange={(e) =>
                  setProgram((p) => ({
                    ...p,
                    birthdayBonusPoints: Number(e.target.value),
                    referralBonusPoints: Number(e.target.value),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <button
              type="submit"
              className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white sm:col-span-2"
            >
              Save Loyalty Program
            </button>
          </form>
        )}

        {tab === "feedback" && (
          <div className="space-y-4">
            <form
              onSubmit={handleRecordFeedback}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4"
            >
              <select
                value={fbCustomerId}
                onChange={(e) => setFbCustomerId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.phone})
                  </option>
                ))}
              </select>
              <select
                value={fbRating}
                onChange={(e) => setFbRating(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {[5, 4, 3, 2, 1].map((r) => (
                  <option key={r} value={r}>
                    {r} ★
                  </option>
                ))}
              </select>
              <input
                placeholder="Feedback comment"
                value={fbComment}
                onChange={(e) => setFbComment(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                Log Feedback
              </button>
            </form>
            <div className="space-y-2">
              {feedbacks.map((f) => (
                <div
                  key={f.id}
                  className="rounded-xl border border-slate-200 bg-white p-3 text-sm"
                >
                  <span className="font-bold">{f.customer.name}</span> ·{" "}
                  <span className="font-semibold text-amber-600">{f.rating} ★</span>
                  {f.comment && <p className="mt-1 text-xs text-slate-600">{f.comment}</p>}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "campaigns" && (
          <div className="space-y-4">
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs text-blue-900">
              {t("crm.consentNote")}
            </div>
            <form
              onSubmit={handleLaunchCampaign}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4"
            >
              <input
                required
                placeholder="Campaign Name"
                value={campName}
                onChange={(e) => setCampName(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <select
                value={campSegment}
                onChange={(e) => setCampSegment(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {["ALL", "CHAMPION", "LOYAL", "NEW", "AT_RISK", "HIBERNATING"].map((s) => (
                  <option key={s} value={s}>
                    Segment: {s}
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="Message Template"
                value={campMsg}
                onChange={(e) => setCampMsg(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
              >
                {t("crm.launchCampaign")}
              </button>
            </form>
            <div className="space-y-2">
              {campaigns.map((cm) => (
                <div
                  key={cm.id}
                  className="flex flex-wrap items-center justify-between rounded-xl border border-slate-200 bg-white p-3 text-xs"
                >
                  <span className="font-bold text-slate-900">
                    {cm.name} ({cm.segmentFilter})
                  </span>
                  <span>
                    Consented Recipients: <strong>{cm.sentCount}</strong> · {cm.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
