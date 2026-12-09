import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser, SupportedLocale } from "@restaurant-os/types";
import { formatCurrency, serializeBigInts } from "@restaurant-os/utils";
import { AnalyticsService } from "../analytics/analytics.service";
import { BiService } from "../bi/bi.service";
import { FinanceService } from "../finance/finance.service";
import { ProcurementService } from "../procurement/procurement.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import type { AskAiAssistantDto } from "./ai-assistant.dto";

type AiIntent =
  | "SALES"
  | "PROFIT_PNL"
  | "PRODUCTS_MARGINS"
  | "INVENTORY_WASTAGE_REORDER"
  | "OUTLETS"
  | "FORECAST"
  | "HEALTH"
  | "SUMMARY";

function detectIntent(question: string): AiIntent {
  const q = question.toLowerCase();
  if (/forecast|predict|next week|tomorrow|अनुमान|पूर्वानुमान|భవిష్యత్|అంచనా/.test(q)) {
    return "FORECAST";
  }
  if (/health|score|स्वास्थ्य|हेल्थ|स्कोर|ఆరోగ్య|హెల్త్|స్కోర్/.test(q)) {
    return "HEALTH";
  }
  if (
    /reorder|low stock|wastage|waste|purchase|ingredient|रीऑर्डर|स्टॉक|बर्बादी|రీఆర్డర్|స్టాక్|వృథా/.test(
      q,
    )
  ) {
    return "INVENTORY_WASTAGE_REORDER";
  }
  if (/outlet|branch|शाखा|आउटलेट|బ్రాంచ్|అవుట్/.test(q)) return "OUTLETS";
  if (/profit|margin|expense|food cost|loss|p&l|लाभ|खर्च|లాభం|ఖర్చు/.test(q)) {
    return "PROFIT_PNL";
  }
  if (/slow|best|top|product|item|menu|उत्पाद|धीमे|వస్తువు|నెమ్మదిగా|మెనూ/.test(q)) {
    return "PRODUCTS_MARGINS";
  }
  if (/revenue|sales|sell|sold|yesterday|week|month|बिक्री|అమ్మకాలు/.test(q)) {
    return "SALES";
  }
  return "SUMMARY";
}

function resolveQuestionDateRange(
  question: string,
  from?: string,
  to?: string,
): { from: string; to: string } {
  if (from && to) return { from, to };
  const now = new Date();
  const q = question.toLowerCase();
  if (/yesterday|कल|నిన్న/.test(q)) {
    const y = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const d = y.toISOString().slice(0, 10);
    return { from: d, to: d };
  }
  if (/week|7 day|सप्ताह|వారం/.test(q)) {
    const s = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    return { from: s.toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) };
  }
  const s = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  return { from: s.toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) };
}

@Injectable()
export class AiAssistantService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly financeService: FinanceService,
    private readonly analyticsService: AnalyticsService,
    private readonly procurementService: ProcurementService,
    private readonly biService: BiService,
    private readonly rateLimiter: RateLimiterService,
    private readonly auditLog: AuditLogService,
  ) {}

  getProviderStatus() {
    const provider = (process.env.AI_PROVIDER ?? "DETERMINISTIC_VERIFIED").toUpperCase();
    const hasKey = Boolean(process.env.AI_API_KEY);
    return {
      configuredProvider: provider,
      mode:
        hasKey && (provider === "GEMINI" || provider === "OPENAI")
          ? `LIVE_${provider}`
          : "DETERMINISTIC_VERIFIED",
      liveLlmConfigured: hasKey && (provider === "GEMINI" || provider === "OPENAI"),
      note:
        "All numerical answers are retrieved strictly from server-side RBAC & RLS verified backend tools. Set AI_PROVIDER (GEMINI/OPENAI) and AI_API_KEY to enable optional LLM narrative formatting.",
    };
  }

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId?: string) {
    if (outletId && !user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "AI Assistant cannot access data for an unauthorized outlet.",
      });
    }
  }

  async ask(user: AuthenticatedTenantUser, dto: AskAiAssistantDto) {
    this.assertOutletAccess(user, dto.outletId);
    const rateKey = `ai:ask:${user.tenantId}:${user.userId}`;
    this.rateLimiter.assertNotLocked(rateKey);

    const locale: SupportedLocale = dto.locale ?? user.preferredLocale ?? "en-IN";
    const intent = detectIntent(dto.question);
    const range = resolveQuestionDateRange(dto.question, dto.from, dto.to);
    const filter = { outletId: dto.outletId, from: range.from, to: range.to };
    const fmt = (paise: string | number | bigint | undefined) =>
      formatCurrency(Number(paise || 0) / 100, locale);

    const toolsInvoked: string[] = [];
    const citations: Record<string, unknown> = {
      dateRange: range,
      outletScope: dto.outletId ?? "ALL_AUTHORIZED",
    };

    let answer = "";

    if (intent === "SALES" || intent === "SUMMARY") {
      toolsInvoked.push("analytics.getOverview");
      const ov = (await this.analyticsService.getOverview(user, filter)) as {
        kpis: {
          billCount: number;
          grandTotalPaise: string;
          avgOrderValuePaise: string;
          discountsPaise: string;
        };
        channelSplit: { onlineSalesPaise: string; offlinePosSalesPaise: string };
      };
      citations.sales = ov.kpis;
      if (ov.kpis.billCount === 0) {
        answer =
          locale === "hi-IN"
            ? `${range.from} से ${range.to} के बीच कोई बिक्री बिल दर्ज नहीं है।`
            : locale === "te-IN"
              ? `${range.from} నుండి ${range.to} మధ్య ఎటువంటి అమ్మకాల బిల్లులు నమోదు కాలేదు.`
              : `No finalized bills were recorded between ${range.from} and ${range.to}.`;
      } else {
        answer =
          locale === "hi-IN"
            ? `अवधि ${range.from} से ${range.to} (वास्तविक डेटा): कुल ${ov.kpis.billCount} बिलों से कुल बिक्री ${fmt(ov.kpis.grandTotalPaise)} रही (औसत ऑर्डर मूल्य ${fmt(ov.kpis.avgOrderValuePaise)})। POS बिक्री ${fmt(ov.channelSplit.offlinePosSalesPaise)} और ऑनलाइन बिक्री ${fmt(ov.channelSplit.onlineSalesPaise)} रही।`
            : locale === "te-IN"
              ? `${range.from} నుండి ${range.to} వరకు (వాస్తవ డేటా): మొత్తం ${ov.kpis.billCount} బిల్లుల ద్వారా ${fmt(ov.kpis.grandTotalPaise)} అమ్మకాలు జరిగాయి (సగటు ఆర్డర్ విలువ ${fmt(ov.kpis.avgOrderValuePaise)}). POS అమ్మకాలు ${fmt(ov.channelSplit.offlinePosSalesPaise)}, ఆన్‌లైన్ అమ్మకాలు ${fmt(ov.channelSplit.onlineSalesPaise)}.`
              : `Period ${range.from} to ${range.to} (Actual DB Data): Total revenue was ${fmt(ov.kpis.grandTotalPaise)} across ${ov.kpis.billCount} finalized bill(s) (AOV: ${fmt(ov.kpis.avgOrderValuePaise)}, Discounts: ${fmt(ov.kpis.discountsPaise)}). POS contributed ${fmt(ov.channelSplit.offlinePosSalesPaise)} and Online channels contributed ${fmt(ov.channelSplit.onlineSalesPaise)}.`;
      }
    } else if (intent === "PROFIT_PNL") {
      toolsInvoked.push("finance.getPnlEstimate");
      const pnl = (await this.financeService.getPnlEstimate(user, filter)) as {
        billCount: number;
        netSalesPaise: string;
        cogsPaise: string;
        operatingExpensesPaise: string;
        estimatedOperatingProfitPaise: string;
        operatingMarginBps: number;
      };
      citations.pnlEstimate = pnl;
      answer =
        locale === "hi-IN"
          ? `अवधि ${range.from} से ${range.to}: शुद्ध बिक्री ${fmt(pnl.netSalesPaise)}, COGS ${fmt(pnl.cogsPaise)}, परिचालन खर्च ${fmt(pnl.operatingExpensesPaise)}, और अनुमानित परिचालन लाभ ${fmt(pnl.estimatedOperatingProfitPaise)} (${(pnl.operatingMarginBps / 100).toFixed(1)}%)। नोट: यह अनुमानित परिचालन लाभ है, ऑडिटेड अकाउंटिंग लाभ नहीं।`
          : locale === "te-IN"
            ? `${range.from} నుండి ${range.to} వరకు: నికర అమ్మకాలు ${fmt(pnl.netSalesPaise)}, COGS ${fmt(pnl.cogsPaise)}, నిర్వహణ ఖర్చులు ${fmt(pnl.operatingExpensesPaise)}, అంచనా నిర్వహణ లాభం ${fmt(pnl.estimatedOperatingProfitPaise)} (${(pnl.operatingMarginBps / 100).toFixed(1)}%). గమనిక: ఇది అంచనా లాభం మాత్రమే, ఆడిట్ చేసిన అకౌంటింగ్ లాభం కాదు.`
            : `Period ${range.from} to ${range.to}: Net Sales ${fmt(pnl.netSalesPaise)}, Recipe COGS ${fmt(pnl.cogsPaise)}, Operating Expenses ${fmt(pnl.operatingExpensesPaise)}, giving an Estimated Operating Profit of ${fmt(pnl.estimatedOperatingProfitPaise)} (${(pnl.operatingMarginBps / 100).toFixed(1)}% margin). Note: This is an operational estimate, NOT audited actual accounting profit.`;
    } else if (intent === "PRODUCTS_MARGINS") {
      toolsInvoked.push("bi.getDeepInsights");
      const ins = (await this.biService.getDeepInsights(user, filter)) as {
        bestSelling: Array<{ nameI18n: Record<string, string>; quantitySold: number; revenuePaise: string }>;
        slowMoving: Array<{ nameI18n: Record<string, string>; quantitySold: number; revenuePaise: string }>;
      };
      citations.products = { bestCount: ins.bestSelling.length, slowCount: ins.slowMoving.length };
      if (ins.bestSelling.length === 0) {
        answer = `No product sales found between ${range.from} and ${range.to}.`;
      } else {
        const top = ins.bestSelling[0];
        const slow = ins.slowMoving[0];
        const topName = top.nameI18n?.[locale] ?? top.nameI18n?.["en-IN"] ?? "Top Item";
        const slowName = slow.nameI18n?.[locale] ?? slow.nameI18n?.["en-IN"] ?? "Slow Item";
        answer =
          locale === "hi-IN"
            ? `${range.from} से ${range.to}: सबसे अधिक बिकने वाला उत्पाद "${topName}" (${top.quantitySold} यूनिट, ${fmt(top.revenuePaise)}) है। सबसे धीमी बिक्री वाला उत्पाद "${slowName}" (${slow.quantitySold} यूनिट) है।`
            : locale === "te-IN"
              ? `${range.from} నుండి ${range.to}: అత్యధికంగా అమ్ముడైన వస్తువు "${topName}" (${top.quantitySold} యూనిట్లు, ${fmt(top.revenuePaise)}). తక్కువగా అమ్ముడైన వస్తువు "${slowName}" (${slow.quantitySold} యూనిట్లు).`
              : `Period ${range.from} to ${range.to}: Best-selling item is "${topName}" (${top.quantitySold} sold, ${fmt(top.revenuePaise)} revenue). Slowest-moving active item is "${slowName}" (${slow.quantitySold} sold, ${fmt(slow.revenuePaise)}).`;
      }
    } else if (intent === "INVENTORY_WASTAGE_REORDER") {
      toolsInvoked.push("bi.getDeepInsights");
      const ins = (await this.biService.getDeepInsights(user, filter)) as {
        topWastedIngredients: Array<{ nameI18n: Record<string, string>; totalCostPaise: string }>;
        supplierPriceAnomalies: Array<{ itemName: string; changeBps: number }>;
      };
      let reorderCount = 0;
      const targetOutlet = dto.outletId ?? user.allowedOutletIds[0];
      if (targetOutlet) {
        toolsInvoked.push("procurement.getReorderSuggestions");
        const reo = (await this.procurementService.getReorderSuggestions(
          user,
          targetOutlet,
        )) as { suggestions?: unknown[] };
        reorderCount = reo.suggestions?.length ?? 0;
      }
      citations.inventory = {
        wastedItemsCount: ins.topWastedIngredients.length,
        reorderSuggestionsCount: reorderCount,
        priceAnomaliesCount: ins.supplierPriceAnomalies.length,
      };
      const topWaste = ins.topWastedIngredients[0];
      const wasteSummary = topWaste
        ? `Top wasted ingredient: "${topWaste.nameI18n?.[locale] ?? topWaste.nameI18n?.["en-IN"]}" (${fmt(topWaste.totalCostPaise)}).`
        : "No wastage recorded in this period.";
      answer = `Period ${range.from} to ${range.to}: ${reorderCount} item(s) have active Smart Reorder recommendations. ${wasteSummary} Supplier price anomalies detected: ${ins.supplierPriceAnomalies.length}.`;
    } else if (intent === "OUTLETS") {
      toolsInvoked.push("analytics.getOutletComparison");
      const ot = (await this.analyticsService.getOutletComparison(user, {
        from: range.from,
        to: range.to,
      })) as {
        outlets: Array<{ outletName: string; grandTotalPaise: string; billCount: number }>;
      };
      citations.outlets = ot.outlets;
      const sorted = [...ot.outlets].sort((a, b) =>
        BigInt(b.grandTotalPaise) > BigInt(a.grandTotalPaise) ? 1 : -1,
      );
      const best = sorted[0];
      answer = best
        ? `Period ${range.from} to ${range.to}: Top-performing authorized outlet is "${best.outletName}" with ${fmt(best.grandTotalPaise)} across ${best.billCount} bill(s) (comparing ${sorted.length} outlet(s)).`
        : "No authorized outlets with sales found for this period.";
    } else if (intent === "FORECAST") {
      toolsInvoked.push("bi.getSalesForecast");
      const fc = (await this.biService.getSalesForecast(user, {
        ...filter,
        horizonDays: 7,
      })) as {
        dataSufficiency: string;
        projectedTotalSalesPaise: string;
        basisExplanation: string;
        disclaimer: string;
      };
      citations.forecast = fc;
      answer =
        fc.dataSufficiency === "INSUFFICIENT"
          ? `Insufficient historical data for a reliable forecast: ${fc.basisExplanation}`
          : `7-Day Sales Forecast (Estimate — ${fc.dataSufficiency} data): Projected ${fmt(fc.projectedTotalSalesPaise)}. Basis: ${fc.basisExplanation} ${fc.disclaimer}`;
    } else {
      toolsInvoked.push("bi.getHealthScore");
      const hs = (await this.biService.getHealthScore(user, filter)) as {
        status: string;
        overallScore: number;
        grade: string;
        recommendations: string[];
      };
      citations.healthScore = hs;
      answer =
        hs.status === "INSUFFICIENT_DATA"
          ? `Restaurant Health Score (${range.from} to ${range.to}): Insufficient data. ${hs.recommendations[0]}`
          : `Restaurant Health Score (${range.from} to ${range.to}): ${hs.overallScore}/100 (Grade ${hs.grade}). Top recommendation: ${hs.recommendations[0]}`;
    }

    const providerStatus = this.getProviderStatus();

    const persisted = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      let convId = dto.conversationId;
      if (convId) {
        const existing = await tx.aiConversation.findFirst({
          where: { id: convId, tenantId: user.tenantId, userId: user.userId },
        });
        if (!existing) throw new NotFoundException("AI conversation not found.");
      } else {
        const conv = await tx.aiConversation.create({
          data: {
            tenantId: user.tenantId,
            userId: user.userId,
            outletId: dto.outletId ?? null,
            locale,
            title: dto.question.trim().slice(0, 80),
          },
        });
        convId = conv.id;
      }

      await tx.aiMessage.create({
        data: {
          tenantId: user.tenantId,
          conversationId: convId,
          role: "USER",
          content: dto.question.trim(),
          locale,
          providerMode: providerStatus.mode,
        },
      });

      const assistantMsg = await tx.aiMessage.create({
        data: {
          tenantId: user.tenantId,
          conversationId: convId,
          role: "ASSISTANT",
          content: answer,
          locale,
          providerMode: providerStatus.mode,
          toolsInvoked: toolsInvoked as never,
          citations: citations as never,
        },
      });

      await tx.aiConversation.update({
        where: { id: convId },
        data: { updatedAt: new Date() },
      });

      return { conversationId: convId, message: assistantMsg };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "AI_ASSISTANT_QUERY",
      entityType: "ai_conversation",
      entityId: persisted.conversationId,
      afterState: { intent, toolsInvoked, providerMode: providerStatus.mode },
    });

    return serializeBigInts({
      conversationId: persisted.conversationId,
      answer,
      intent,
      locale,
      dateRange: range,
      providerMode: providerStatus.mode,
      toolsInvoked,
      citations,
    });
  }

  async listConversations(user: AuthenticatedTenantUser) {
    const conversations = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.aiConversation.findMany({
        where: { tenantId: user.tenantId, userId: user.userId },
        orderBy: { updatedAt: "desc" },
        take: 25,
        include: {
          messages: {
            orderBy: { createdAt: "asc" },
            take: 20,
          },
        },
      }),
    );
    return { conversations };
  }
}
