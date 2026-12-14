import { ForbiddenException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AiAssistantService } from "../ai-assistant/ai-assistant.service";
import { AnalyticsService } from "../analytics/analytics.service";
import { AuthService } from "../auth/auth.service";
import { FinanceService } from "../finance/finance.service";
import { InventoryService } from "../inventory/inventory.service";
import { MenuService } from "../menu/menu.service";
import { OnboardingService } from "../onboarding/onboarding.service";
import { PosBillingService } from "../pos/pos-billing.service";
import { ProcurementService } from "../procurement/procurement.service";
import { RecipesService } from "../recipes/recipes.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import { BiService } from "./bi.service";

/**
 * Live PostgreSQL 16 Phase 10 Integration & Security Suite:
 * - Restaurant Health Score, Deep Insights (best/slow movers, day-of-week IST, wastage, supplier anomalies), Sales Forecast
 * - Server-side Executive Business Summary PDF (PDFKit %PDF- header)
 * - Provider-Independent AI Restaurant Assistant (EN/HI/TE, verified backend tools, conversation persistence, zero hallucination)
 * - FORCE RLS cross-tenant isolation & unauthorized outlet denial for BI & AI
 */
describe("Live PostgreSQL 16: Phase 10 Advanced BI, Forecasting & AI Restaurant Assistant", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const suffix = `p10-${Date.now()}`;

  let authService!: AuthService;
  let onboardingService!: OnboardingService;
  let menuService!: MenuService;
  let billingService!: PosBillingService;
  let financeService!: FinanceService;
  let analyticsService!: AnalyticsService;
  let biService!: BiService;
  let aiService!: AiAssistantService;

  let ownerA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let outletAId = "";

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-p10-jwt-secret-64-chars-minimum-0123456789abcdef0123456789ab";

    const logger = new StructuredLogger();
    const rateLimiter = new RateLimiterService();
    const auditLog = new AuditLogService(appPrisma);

    authService = new AuthService(appPrisma, rateLimiter, auditLog, logger);
    onboardingService = new OnboardingService(appPrisma, auditLog);
    menuService = new MenuService(appPrisma, auditLog);
    const inventoryService = new InventoryService(appPrisma, auditLog);
    const recipesService = new RecipesService(appPrisma, inventoryService, auditLog);
    billingService = new PosBillingService(
      appPrisma,
      auditLog,
      rateLimiter,
      undefined,
      recipesService,
    );
    const procurementService = new ProcurementService(
      appPrisma,
      inventoryService,
      recipesService,
      auditLog,
    );
    financeService = new FinanceService(appPrisma, auditLog);
    analyticsService = new AnalyticsService(appPrisma);
    biService = new BiService(appPrisma, financeService, analyticsService);
    aiService = new AiAssistantService(
      appPrisma,
      financeService,
      analyticsService,
      procurementService,
      biService,
      rateLimiter,
      auditLog,
    );

    const regA = await authService.register({
      restaurantName: `CHAPTER AI ${suffix}`,
      ownerName: "Ramesh",
      email: `ramesh.${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "te-IN",
    });
    const regB = await authService.register({
      restaurantName: `Rival AI ${suffix}`,
      ownerName: "Vikram",
      email: `vikram.${suffix}@rival.in`,
      password: "RivalPassword@2026",
      preferredLocale: "hi-IN",
    });

    ownerA = regA.user;
    ownerB = regB.user;
    outletAId = ownerA.allowedOutletIds[0];

    await onboardingService.importSampleData(ownerA, outletAId);
    const snap = await menuService.getCatalogSnapshot(ownerA, outletAId);
    const prod1 = snap.snapshot.products[0].id;
    const prod2 = snap.snapshot.products[1].id;

    // Create 3 finalized paid bills so Health Score is COMPUTED
    for (let i = 0; i < 3; i++) {
      const ord = await billingService.createOrder(ownerA, {
        outletId: outletAId,
        orderType: "TAKEAWAY",
        idempotencyKey: generateUuidV7(),
        items: [{ productId: i < 2 ? prod1 : prod2, quantity: 1 }],
      });
      const bill = await billingService.finalizeBill(ownerA, ord.order.id, {});
      await billingService.capturePayment(ownerA, bill.bill.id, {
        method: "UPI",
        amountRupees: bill.bill.grandTotalRupees,
        idempotencyKey: generateUuidV7(),
      });
    }
  });

  afterAll(async () => {
    const ids = [ownerA?.tenantId, ownerB?.tenantId].filter(Boolean);
    if (ids.length > 0) {
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.bills DISABLE TRIGGER trg_prevent_bills_hard_delete`,
      );
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.orders DISABLE TRIGGER trg_prevent_orders_hard_delete`,
      );

      await adminPrisma.aiMessage.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.aiConversation.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.idempotencyKey.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.payment.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.bill.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.kot.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.orderItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.order.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.outletInvoiceSequence.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.outletProductOverride.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.product.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.category.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.diningTable.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.kitchenStation.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.taxGroup.deleteMany({ where: { tenantId: { in: ids } } });

      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.bills ENABLE TRIGGER trg_prevent_bills_hard_delete`,
      );
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.orders ENABLE TRIGGER trg_prevent_orders_hard_delete`,
      );

      await adminPrisma.auditLog.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.refreshToken.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.userOutletRole.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.user.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.outlet.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.restaurant.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.subscription.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.tenant.deleteMany({ where: { id: { in: ids } } });
    }
    await adminPrisma.$disconnect();
    await appPrisma.$disconnect();
  });

  it("1. Computes Restaurant Health Score, Deep Insights, Forecast & Executive Summary PDF", async () => {
    const hs = (await biService.getHealthScore(ownerA, { outletId: outletAId })) as {
      status: string;
      overallScore: number;
      grade: string;
      recommendations: string[];
    };
    expect(hs.status).toBe("COMPUTED");
    expect(hs.overallScore).toBeGreaterThan(0);
    expect(["A", "B", "C", "D"]).toContain(hs.grade);

    const ins = (await biService.getDeepInsights(ownerA, { outletId: outletAId })) as {
      bestSelling: unknown[];
      slowMoving: unknown[];
      dayOfWeekSales: unknown[];
    };
    expect(ins.bestSelling.length).toBeGreaterThanOrEqual(1);
    expect(ins.slowMoving.length).toBeGreaterThanOrEqual(1);
    expect(ins.dayOfWeekSales.length).toBe(7);

    const fc = (await biService.getSalesForecast(ownerA, {
      outletId: outletAId,
      horizonDays: 7,
    })) as { dataSufficiency: string; disclaimer: string };
    expect(["INSUFFICIENT", "LOW", "SUFFICIENT"]).toContain(fc.dataSufficiency);
    expect(fc.disclaimer).toBeTruthy();

    const pdf = await biService.generateExecutiveSummaryPdf(ownerA, { outletId: outletAId });
    expect(Buffer.isBuffer(pdf.buffer)).toBe(true);
    expect(pdf.buffer.length).toBeGreaterThan(1000);
    expect(pdf.buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });

  it("2. AI Assistant answers EN/HI/TE queries using verified server tools and persists conversations", async () => {
    const r1 = (await aiService.ask(ownerA, {
      question: "How much revenue did my restaurant generate this month?",
      outletId: outletAId,
      locale: "en-IN",
    })) as { conversationId: string; answer: string; toolsInvoked: string[]; providerMode: string };
    expect(r1.toolsInvoked).toContain("analytics.getOverview");
    expect(r1.answer).toContain("3 finalized bill");
    expect(r1.providerMode).toBe("DETERMINISTIC_VERIFIED");

    // Follow-up in Telugu on same conversation
    const r2 = (await aiService.ask(ownerA, {
      conversationId: r1.conversationId,
      question: "నా లాభం మరియు ఖర్చు ఎంత?",
      outletId: outletAId,
      locale: "te-IN",
    })) as { answer: string; toolsInvoked: string[] };
    expect(r2.toolsInvoked).toContain("finance.getPnlEstimate");
    expect(r2.answer).toContain("అంచనా నిర్వహణ లాభం");

    // Hindi product query
    const r3 = (await aiService.ask(ownerA, {
      conversationId: r1.conversationId,
      question: "सबसे अधिक बिकने वाला उत्पाद कौन सा है?",
      outletId: outletAId,
      locale: "hi-IN",
    })) as { answer: string; toolsInvoked: string[] };
    expect(r3.toolsInvoked).toContain("bi.getDeepInsights");
    expect(r3.answer).toContain("सबसे अधिक बिकने वाला उत्पाद");

    // Saved conversation has 6 messages (3 user + 3 assistant)
    const convs = await aiService.listConversations(ownerA);
    expect(convs.conversations.length).toBeGreaterThanOrEqual(1);
    expect(convs.conversations[0].messages.length).toBe(6);
  });

  it("3. Enforces FORCE RLS cross-tenant isolation & unauthorized outlet denial in BI & AI Assistant", async () => {
    // Tenant B sees 0 of Tenant A's AI conversations
    const convsB = await aiService.listConversations(ownerB);
    expect(convsB.conversations.length).toBe(0);

    // Tenant B asking AI for revenue sees ZERO of Tenant A's bills
    const ansB = (await aiService.ask(ownerB, {
      question: "How much revenue did I generate this month?",
      locale: "en-IN",
    })) as { answer: string };
    expect(ansB.answer).toMatch(/No finalized bills/i);

    // Outlet-restricted user denied from querying unauthorized outlet via AI & BI
    const restricted: AuthenticatedTenantUser = {
      ...ownerA,
      isAllOutlets: false,
      allowedOutletIds: [],
    };
    await expect(
      aiService.ask(restricted, {
        question: "Revenue this month?",
        outletId: outletAId,
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      biService.getHealthScore(restricted, { outletId: outletAId }),
    ).rejects.toThrow(ForbiddenException);
  });
});
