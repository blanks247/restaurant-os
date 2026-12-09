"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import { apiRequest, ensureActiveOutletId } from "../../lib/api";

interface AiMessageRow {
  id: string;
  role: string;
  content: string;
  toolsInvoked?: string[];
  providerMode?: string;
  createdAt?: string;
}

interface ConversationRow {
  id: string;
  title: string;
  messages: AiMessageRow[];
}

const SAMPLE_QUESTIONS = [
  "How much revenue did my restaurant generate this month?",
  "Why did my profit change and what is my estimated operating profit?",
  "Which products are best-selling and which are selling slowly?",
  "What should I reorder and which ingredients are wasted most?",
  "What is my 7-day sales forecast?",
  "What is my Restaurant Health Score?",
];

export default function AiAssistantPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [providerMode, setProviderMode] = useState("DETERMINISTIC_VERIFIED");
  const [question, setQuestion] = useState("");
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<AiMessageRow[]>([]);
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");

  const loadHistory = useCallback(async () => {
    try {
      const [st, hist] = await Promise.all([
        apiRequest<{ mode: string }>("/api/v1/ai-assistant/status"),
        apiRequest<{ conversations: ConversationRow[] }>(
          "/api/v1/ai-assistant/conversations",
        ),
      ]);
      setProviderMode(st.mode);
      setConversations(hist.conversations);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load AI assistant");
    }
  }, []);

  useEffect(() => {
    (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) setOutletId(oid);
      await loadHistory();
    })();
  }, [loadHistory]);

  async function submitQuestion(qText: string) {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setAsking(true);
    setError("");
    try {
      const res = await apiRequest<{
        conversationId: string;
        answer: string;
        toolsInvoked: string[];
        providerMode: string;
      }>("/api/v1/ai-assistant/ask", {
        method: "POST",
        body: {
          question: trimmed,
          conversationId,
          outletId: outletId || undefined,
          locale,
        },
      });
      setConversationId(res.conversationId);
      setMessages((prev) => [
        ...prev,
        { id: `u-${Date.now()}`, role: "USER", content: trimmed },
        {
          id: `a-${Date.now()}`,
          role: "ASSISTANT",
          content: res.answer,
          toolsInvoked: res.toolsInvoked,
          providerMode: res.providerMode,
        },
      ]);
      setQuestion("");
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI query failed");
    } finally {
      setAsking(false);
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold text-slate-900">{t("ai.title")}</h1>
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
            {t("ai.verifiedBadge")} ({providerMode})
          </span>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {SAMPLE_QUESTIONS.map((sq) => (
            <button
              key={sq}
              type="button"
              onClick={() => void submitQuestion(sq)}
              disabled={asking}
              className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-brand hover:text-brand"
            >
              {sq}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="flex flex-col space-y-3 rounded-xl border border-slate-200 bg-white p-4 lg:col-span-2">
            <div className="min-h-[260px] space-y-3">
              {messages.length === 0 ? (
                <p className="text-sm text-slate-500">
                  Ask any question about your restaurant&apos;s real sales, P&amp;L estimate,
                  wastage, reorder needs, outlets, or 7-day forecast.
                </p>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl p-3 text-sm ${
                      m.role === "USER"
                        ? "ml-8 bg-orange-50 text-slate-900"
                        : "mr-8 border border-slate-200 bg-slate-50 text-slate-900"
                    }`}
                  >
                    <div className="text-[11px] font-bold uppercase text-slate-500">
                      {m.role}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap">{m.content}</p>
                    {m.toolsInvoked && m.toolsInvoked.length > 0 && (
                      <div className="mt-2 font-mono text-[10px] text-slate-500">
                        Tools: {m.toolsInvoked.join(", ")}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitQuestion(question);
              }}
              className="flex gap-2 border-t border-slate-200 pt-3"
            >
              <input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={t("ai.placeholder")}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={asking || !question.trim()}
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {asking ? "..." : t("ai.askButton")}
              </button>
            </form>
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-xs font-bold uppercase text-slate-500">
              {t("ai.recentConversations")}
            </h2>
            {conversations.length === 0 ? (
              <p className="text-xs text-slate-400">No saved conversations yet.</p>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setConversationId(c.id);
                    setMessages(c.messages);
                  }}
                  className="block w-full rounded-lg bg-slate-50 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-orange-50"
                >
                  {c.title}
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
