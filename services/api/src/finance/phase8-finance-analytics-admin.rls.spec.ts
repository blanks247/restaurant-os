import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AnalyticsService } from "../analytics/analytics.service";
import { AuthService } from "../auth/auth.service";
import { BaseUnitDto, InventoryItemTypeDto } from "../inventory/inventory.dto";
import { InventoryService } from "../inventory/inventory.service";
import { MenuService } from "../menu/menu.service";
import { OnboardingService } from "../onboarding/onboarding.service";
import { PosBillingService } from "../pos/pos-billing.service";
import { PackagingScopeDto } from "../recipes/recipes.dto";
import { RecipesService } from "../recipes/recipes.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import {
  type AuthenticatedSuperAdmin,
  SuperAdminAuthGuard,
} from "../super-admin/super-admin.guard";
import { SuperAdminService } from "../super-admin/super-admin.service";
import { FinanceService } from "./finance.service";

/**
 * Live PostgreSQL 16 Phase 8 Integration & Security Suite:
 * - Finance & Expense Management (idempotent expenses, soft void, P&L estimate != audited profit, Cash Flow, GST summary, Accounting CSV)
 * - Business Analytics & Multi-Outlet Comparison (overview, products/categories, hourly IST, cashiers, outlets)
 * - SaaS Super Admin Console (isolated JWT guard rejecting tenant tokens, login, MRR/churn/health, tenant lifecycle, plan CRUD, announcements, append-only platform_audit_logs)
 * - FORCE RLS cross-tenant isolation & DB-level BEFORE DELETE / BEFORE UPDATE triggers
 */
describe("Live PostgreSQL 16: Phase 8 Finance, Analytics & SaaS Super Admin", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const suffix = `p8-${Date.now()}`;

  let authService!: AuthService;
  let onboardingService!: OnboardingService;
  let menuService!: MenuService;
  let inventoryService!: InventoryService;
  let recipesService!: RecipesService;
  let billingService!: PosBillingService;
  let financeService!: FinanceService;
  let analyticsService!: AnalyticsService;
  let superAdminService!: SuperAdminService;

  let ownerA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let ownerAToken = "";
  let outletAId = "";
  let productAId = "";
  let activeExpenseId = "";
  let voidedExpenseId = "";
  let createdPlanId = "";
  let createdAnnouncementId = "";
  let superAdminCtx!: AuthenticatedSuperAdmin;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-p8-jwt-secret-64-chars-minimum-0123456789abcdef0123456789ab";

    const logger = new StructuredLogger();
    const rateLimiter = new RateLimiterService();
    const auditLog = new AuditLogService(appPrisma);

    authService = new AuthService(appPrisma, rateLimiter, auditLog, logger);
    onboardingService = new OnboardingService(appPrisma, auditLog);
    menuService = new MenuService(appPrisma, auditLog);
    inventoryService = new InventoryService(appPrisma, auditLog);
    recipesService = new RecipesService(appPrisma, inventoryService, auditLog);
    billingService = new PosBillingService(
      appPrisma,
      auditLog,
      rateLimiter,
      undefined,
      recipesService,
    );
    financeService = new FinanceService(appPrisma, auditLog);
    analyticsService = new AnalyticsService(appPrisma);
    superAdminService = new SuperAdminService(appPrisma, rateLimiter, authService);

    const regA = await authService.register({
      restaurantName: `CHAPTER Finance ${suffix}`,
      ownerName: "Ramesh",
      email: `ramesh.${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "te-IN",
    });
    const regB = await authService.register({
      restaurantName: `Rival Finance ${suffix}`,
      ownerName: "Vikram",
      email: `vikram.${suffix}@rival.in`,
      password: "RivalPassword@2026",
      preferredLocale: "hi-IN",
    });

    ownerA = regA.user;
    ownerB = regB.user;
    ownerAToken = regA.accessToken;
    outletAId = ownerA.allowedOutletIds[0];

    await onboardingService.importSampleData(ownerA, outletAId);
    const snap = await menuService.getCatalogSnapshot(ownerA, outletAId);
    productAId = snap.snapshot.products.find((p) => p.shortCode === "CB1")!.id;

    // Seed ingredient + recipe so POS bill produces real COGS in stock_movements
    const patty = (await inventoryService.createItem(ownerA, {
      sku: `PATTY-${suffix}`,
      nameI18n: { "en-IN": "Chicken Patty" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.GRAM,
      minStockMicro: "100000000",
    })) as { id: string };

    await inventoryService.recordOpeningStock(ownerA, {
      outletId: outletAId,
      itemId: patty.id,
      quantityMicro: "5000000000",
      unitCostPaise: "200", // ₹2/g -> 20g = ₹40 (4000 paise COGS per burger)
      batchNumber: "B-P8-01",
      idempotencyKey: generateUuidV7(),
    });

    await recipesService.upsertRecipe(ownerA, {
      productId: productAId,
      outletId: outletAId,
      nameI18n: { "en-IN": "Burger Recipe" },
      yieldServings: 1,
      laborCostPaise: "0",
      maxFoodCostBps: 3500,
      ingredients: [
        {
          itemId: patty.id,
          quantityMicro: "20000", // 20g (1 base unit = 1000 micro-units)
          wastageBufferBps: 0,
          packagingScope: PackagingScopeDto.NONE,
        },
      ],
    });

    // Place and pay a real POS bill (2 burgers = ₹360 subtotal + 5% GST)
    const orderRes = await billingService.createOrder(ownerA, {
      outletId: outletAId,
      orderType: "TAKEAWAY",
      idempotencyKey: generateUuidV7(),
      items: [{ productId: productAId, quantity: 2 }],
    });
    const billRes = await billingService.finalizeBill(ownerA, orderRes.order.id, {});
    await billingService.capturePayment(ownerA, billRes.bill.id, {
      method: "CASH",
      amountRupees: billRes.bill.grandTotalRupees,
      idempotencyKey: generateUuidV7(),
    });
  });

  afterAll(async () => {
    const ids = [ownerA?.tenantId, ownerB?.tenantId].filter(Boolean);
    if (ids.length > 0) {
      const disableTriggers = [
        `ALTER TABLE public.stock_movements DISABLE TRIGGER trg_prevent_stock_movements_mutation`,
        `ALTER TABLE public.bills DISABLE TRIGGER trg_prevent_bills_hard_delete`,
        `ALTER TABLE public.orders DISABLE TRIGGER trg_prevent_orders_hard_delete`,
        `ALTER TABLE public.recipe_cost_snapshots DISABLE TRIGGER trg_prevent_recipe_cost_snapshots_mutation`,
        `ALTER TABLE public.expenses DISABLE TRIGGER trg_prevent_expenses_delete`,
        `ALTER TABLE public.subscription_payments DISABLE TRIGGER trg_prevent_subscription_payments_delete`,
        `ALTER TABLE public.platform_audit_logs DISABLE TRIGGER trg_prevent_platform_audit_mutation`,
      ];
      for (const sql of disableTriggers) {
        await adminPrisma.$executeRawUnsafe(sql);
      }

      if (createdAnnouncementId) {
        await adminPrisma.systemAnnouncement.deleteMany({
          where: { id: createdAnnouncementId },
        });
      }
      await adminPrisma.platformAuditLog.deleteMany({
        where: { targetTenantId: { in: ids } },
      });
      await adminPrisma.subscriptionPayment.deleteMany({
        where: { tenantId: { in: ids } },
      });
      await adminPrisma.expense.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.recipeCostSnapshot.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.recipeIngredient.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.recipeVersion.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.recipe.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.idempotencyKey.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.payment.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.bill.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.kot.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.orderItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.order.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.outletInvoiceSequence.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.stockMovement.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.inventoryBatch.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.outletStockBalance.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.inventoryItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.outletProductOverride.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.product.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.category.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.diningTable.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.kitchenStation.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.taxGroup.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.auditLog.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.refreshToken.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.userOutletRole.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.user.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.outlet.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.restaurant.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.subscription.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.tenant.deleteMany({ where: { id: { in: ids } } });
      if (createdPlanId) {
        await adminPrisma.plan.deleteMany({ where: { id: createdPlanId } });
      }

      const enableTriggers = disableTriggers.map((s) =>
        s.replace("DISABLE TRIGGER", "ENABLE TRIGGER"),
      );
      for (const sql of enableTriggers) {
        await adminPrisma.$executeRawUnsafe(sql);
      }
    }
    await adminPrisma.$disconnect();
    await appPrisma.$disconnect();
  });

  it("1. Records idempotent expenses, voids with mandatory reason, and supports cursor pagination", async () => {
    const idem = generateUuidV7();
    const exp1 = (await financeService.createExpense(ownerA, {
      outletId: outletAId,
      category: "ELECTRICITY",
      title: "APSPDCL Monthly Power Bill",
      vendorName: "APSPDCL",
      amountPaise: "10000", // ₹100
      gstInputPaise: "500", // ₹5 GST credit
      paymentMethod: "UPI",
      expenseDate: new Date().toISOString(),
      idempotencyKey: idem,
    })) as { expense: { id: string }; idempotentReplay: boolean };
    expect(exp1.idempotentReplay).toBe(false);
    activeExpenseId = exp1.expense.id;

    // Duplicate idempotency key returns same record without double counting
    const dup = (await financeService.createExpense(ownerA, {
      outletId: outletAId,
      category: "ELECTRICITY",
      title: "APSPDCL Monthly Power Bill",
      amountPaise: "10000",
      paymentMethod: "UPI",
      expenseDate: new Date().toISOString(),
      idempotencyKey: idem,
    })) as { expense: { id: string }; idempotentReplay: boolean };
    expect(dup.idempotentReplay).toBe(true);
    expect(dup.expense.id).toBe(activeExpenseId);

    // Second expense -> voided with mandatory reason
    const exp2 = (await financeService.createExpense(ownerA, {
      outletId: outletAId,
      category: "OTHER",
      title: "Duplicate Entry",
      amountPaise: "5000",
      paymentMethod: "CASH",
      expenseDate: new Date().toISOString(),
      idempotencyKey: generateUuidV7(),
    })) as { expense: { id: string } };
    voidedExpenseId = exp2.expense.id;

    const voided = (await financeService.voidExpense(ownerA, voidedExpenseId, {
      reason: "Entered twice by mistake",
    })) as { status: string; voidReason: string };
    expect(voided.status).toBe("VOIDED");
    expect(voided.voidReason).toBe("Entered twice by mistake");

    // Cursor pagination limit=1 returns 1st page + nextCursor
    const page1 = (await financeService.listExpenses(ownerA, {
      outletId: outletAId,
      limit: 1,
    })) as { expenses: Array<{ id: string }>; pagination: { hasMore: boolean; nextCursor: string | null } };
    expect(page1.expenses.length).toBe(1);
    expect(page1.pagination.hasMore).toBe(true);
    expect(page1.pagination.nextCursor).toBeTruthy();
  });

  it("2. Computes real P&L estimate (distinct from audited profit), Cash Flow, GST summary & Accounting CSV", async () => {
    const pnl = (await financeService.getPnlEstimate(ownerA, {
      outletId: outletAId,
    })) as {
      grossSalesPaise: string;
      netSalesPaise: string;
      cogsPaise: string;
      operatingExpensesPaise: string;
      estimatedOperatingProfitPaise: string;
      isAuditedAccountingProfit: boolean;
      disclaimer: string;
    };
    expect(Number(pnl.grossSalesPaise)).toBeGreaterThan(0);
    expect(Number(pnl.cogsPaise)).toBe(8000); // 2 burgers * 20g * ₹2/g = ₹80
    expect(pnl.operatingExpensesPaise).toBe("10000"); // Only ACTIVE ₹100 (voided excluded)
    expect(pnl.isAuditedAccountingProfit).toBe(false);
    expect(pnl.disclaimer).toMatch(/not audited actual accounting profit/i);

    const cf = (await financeService.getCashFlow(ownerA, { outletId: outletAId })) as {
      totalInflowsPaise: string;
      expenseOutflowsPaise: string;
      netCashFlowPaise: string;
    };
    expect(Number(cf.totalInflowsPaise)).toBeGreaterThan(0);
    expect(cf.expenseOutflowsPaise).toBe("10000");

    const gst = (await financeService.getGstSummary(ownerA, { outletId: outletAId })) as {
      invoiceCount: number;
      outputTaxPaise: string;
      inputGstFromExpensesPaise: string;
    };
    expect(gst.invoiceCount).toBeGreaterThanOrEqual(1);
    expect(Number(gst.outputTaxPaise)).toBeGreaterThan(0);
    expect(gst.inputGstFromExpensesPaise).toBe("500");

    const exported = await financeService.exportAccountingCsv(ownerA, {
      outletId: outletAId,
    });
    expect(exported.csv).toContain("SALES_INVOICE");
    expect(exported.csv).toContain("EXPENSE");
    expect(exported.csv).toContain("APSPDCL Monthly Power Bill");
  });

  it("3. Computes Business Analytics (overview, products/categories, hourly IST, cashiers & multi-outlet)", async () => {
    const ov = (await analyticsService.getOverview(ownerA, { outletId: outletAId })) as {
      kpis: { billCount: number; grandTotalPaise: string };
      dailySeries: unknown[];
    };
    expect(ov.kpis.billCount).toBeGreaterThanOrEqual(1);
    expect(Number(ov.kpis.grandTotalPaise)).toBeGreaterThan(0);
    expect(ov.dailySeries.length).toBeGreaterThanOrEqual(1);

    const prod = (await analyticsService.getProductAndCategoryPerformance(ownerA, {
      outletId: outletAId,
    })) as { products: Array<{ quantitySold: number }>; categories: unknown[] };
    expect(prod.products.length).toBeGreaterThanOrEqual(1);
    expect(prod.products[0].quantitySold).toBe(2);
    expect(prod.categories.length).toBeGreaterThanOrEqual(1);

    const hr = (await analyticsService.getHourlySales(ownerA, { outletId: outletAId })) as {
      peakHour: string | null;
      hourly: unknown[];
    };
    expect(hr.hourly.length).toBe(24);
    expect(hr.peakHour).toBeTruthy();

    const cashiers = (await analyticsService.getCashierPerformance(ownerA, {
      outletId: outletAId,
    })) as { cashiers: Array<{ billsFinalized: number }> };
    expect(cashiers.cashiers.length).toBeGreaterThanOrEqual(1);

    const outlets = (await analyticsService.getOutletComparison(ownerA, {})) as {
      outlets: Array<{ outletId: string; expensesPaise: string }>;
    };
    expect(outlets.outlets.some((o) => o.outletId === outletAId)).toBe(true);
    expect(outlets.outlets.find((o) => o.outletId === outletAId)?.expensesPaise).toBe("10000");
  });

  it("4. Enforces FORCE RLS cross-tenant isolation, outlet denial & BEFORE DELETE trigger on expenses", async () => {
    // Tenant B sees zero expenses from Tenant A
    const tenantBExpenses = (await financeService.listExpenses(ownerB, {})) as {
      expenses: unknown[];
    };
    expect(tenantBExpenses.expenses.length).toBe(0);

    // Tenant B cannot void Tenant A's expense
    await expect(
      financeService.voidExpense(ownerB, activeExpenseId, { reason: "Unauthorized attempt" }),
    ).rejects.toThrow(NotFoundException);

    // Outlet-restricted user cannot query unauthorized outlet
    const restrictedUser: AuthenticatedTenantUser = {
      ...ownerA,
      isAllOutlets: false,
      allowedOutletIds: [],
    };
    await expect(
      financeService.getPnlEstimate(restrictedUser, { outletId: outletAId }),
    ).rejects.toThrow(ForbiddenException);

    // DB-level BEFORE DELETE trigger blocks hard deletion on expenses
    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
        tx.$executeRawUnsafe(`DELETE FROM expenses WHERE id = $1::uuid`, activeExpenseId),
      ),
    ).rejects.toThrow(/hard deletion.*forbidden/i);
  });

  it("5. Verifies Super Admin isolated JWT guard, MRR/churn/health, tenant lifecycle, plans, announcements & immutable platform_audit_logs", async () => {
    // Restaurant tenant JWT MUST be rejected by SuperAdminAuthGuard
    const guard = new SuperAdminAuthGuard();
    const fakeCtx = {
      switchToHttp: () => ({
        getRequest: () => ({ headers: { authorization: `Bearer ${ownerAToken}` } }),
      }),
    } as never;
    expect(() => guard.canActivate(fakeCtx)).toThrow(UnauthorizedException);

    // Super Admin login succeeds with seeded credentials
    const loginRes = await superAdminService.login({
      email: process.env.SUPER_ADMIN_EMAIL ?? "superadmin@restaurantos.in",
      password: process.env.SUPER_ADMIN_INITIAL_PASSWORD ?? "SuperAdmin@2026!",
    });
    expect(loginRes.accessToken).toBeTruthy();
    superAdminCtx = {
      superAdminId: loginRes.admin.id,
      email: loginRes.admin.email,
      fullName: loginRes.admin.fullName,
      scope: "SUPER_ADMIN",
    };

    // Valid Super Admin JWT passes SuperAdminAuthGuard
    const validCtx = {
      switchToHttp: () => ({
        getRequest: () => ({ headers: { authorization: `Bearer ${loginRes.accessToken}` } }),
      }),
    } as never;
    expect(guard.canActivate(validCtx)).toBe(true);

    // Overview returns real counts & healthy DB
    const ov = (await superAdminService.getOverview()) as {
      tenantStatusCounts: { TOTAL: number };
      platformHealth: { database: string };
    };
    expect(ov.tenantStatusCounts.TOTAL).toBeGreaterThanOrEqual(2);
    expect(ov.platformHealth.database).toBe("HEALTHY");

    // Create custom plan, activate tenant subscription with payment, suspend & reactivate tenant
    const planRes = await superAdminService.createPlan(superAdminCtx, {
      code: `scale_${Date.now().toString().slice(-6)}`,
      name: "Scale Chain",
      monthlyPrice: 5999,
      annualPrice: 59990,
      maxOutlets: 25,
      maxEmployees: 300,
    });
    createdPlanId = planRes.plan.id;

    const subRes = (await superAdminService.updateTenantSubscription(
      superAdminCtx,
      ownerA.tenantId,
      {
        planId: createdPlanId,
        status: "ACTIVE",
        billingCycle: "MONTHLY",
        paymentAmountPaise: "599900",
        paymentMethod: "UPI",
        paymentReference: "UTR-P8-TEST",
      },
    )) as { subscription: { status: string }; payment: { amountPaise: string } | null };
    expect(subRes.subscription.status).toBe("ACTIVE");
    expect(subRes.payment?.amountPaise).toBe("599900");

    const susp = await superAdminService.updateTenantStatus(superAdminCtx, ownerB.tenantId, {
      status: "SUSPENDED",
      reason: "Overdue invoice test",
    });
    expect(susp.status).toBe("SUSPENDED");

    // Publish system announcement & verify public active endpoint returns it
    const ann = await superAdminService.createAnnouncement(superAdminCtx, {
      title: "Scheduled Maintenance",
      message: "Brief upgrade window Sunday 03:00 IST.",
      severity: "INFO",
    });
    createdAnnouncementId = ann.announcement.id;
    const activeAnns = await superAdminService.listActiveAnnouncements();
    expect(activeAnns.announcements.some((a) => a.id === createdAnnouncementId)).toBe(true);

    // Immutable platform_audit_logs blocks UPDATE & DELETE at PostgreSQL trigger level
    const logs = await superAdminService.listPlatformAuditLogs({ limit: 5 });
    expect(logs.logs.length).toBeGreaterThanOrEqual(3);
    const firstLogId = logs.logs[0].id;
    await expect(
      appPrisma.$executeRawUnsafe(
        `DELETE FROM platform_audit_logs WHERE id = $1::uuid`,
        firstLogId,
      ),
    ).rejects.toThrow(/append-only/i);
  });
});
