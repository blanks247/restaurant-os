import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { RoleCode, type AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { MenuService } from "../menu/menu.service";
import { OnboardingService } from "../onboarding/onboarding.service";
import { OperationsService } from "../operations/operations.service";
import { AuditLogService } from "./audit-log.service";
import { RateLimiterService } from "./rate-limiter.service";
import { StructuredLogger } from "./structured-logger.service";

/**
 * Live PostgreSQL 16 RLS, Composite Foreign Key & Financial Immutability Tests
 * for all Phase 5 Milestone 5.1 tables under non-superuser `restaurantos_app`.
 */
describe("Live PostgreSQL 16: Phase 5 RLS, Composite FKs, Catalog ETag & Immutability", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });

  const suffix = `p5-${Date.now()}`;
  let ownerA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let outletAId = "";
  let outletBId = "";
  let categoryAId = "";
  let productAId = "";

  let authService: AuthService;
  let onboardingService: OnboardingService;
  let opsService: OperationsService;
  let menuService: MenuService;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-phase5-rls-jwt-secret-64-chars-minimum-0123456789abcdef01234";

    const auditLog = new AuditLogService(appPrisma);
    authService = new AuthService(
      appPrisma,
      new RateLimiterService(),
      auditLog,
      new StructuredLogger(),
    );
    onboardingService = new OnboardingService(appPrisma, auditLog);
    opsService = new OperationsService(appPrisma, auditLog);
    menuService = new MenuService(appPrisma, auditLog);

    const regA = await authService.register({
      restaurantName: `CHAPTER ${suffix}`,
      ownerName: "Ramesh",
      email: `ramesh.${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "te-IN",
    });
    const regB = await authService.register({
      restaurantName: `Bistro ${suffix}`,
      ownerName: "Vikram",
      email: `vikram.${suffix}@bistro.in`,
      password: "BistroPassword@2026",
      preferredLocale: "hi-IN",
    });

    ownerA = regA.user;
    ownerB = regB.user;
    outletAId = ownerA.allowedOutletIds[0];
    outletBId = ownerB.allowedOutletIds[0];

    await onboardingService.importSampleData(ownerA, outletAId, "127.0.0.1");
    const catsA = await menuService.listCategories(ownerA);
    const prodsA = await menuService.listProducts(ownerA, outletAId);
    categoryAId = catsA[0].id;
    productAId = prodsA[0].id;
  });

  afterAll(async () => {
    const ids = [ownerA?.tenantId, ownerB?.tenantId].filter(Boolean);
    if (ids.length > 0) {
      // Allow admin cleanup of test rows (only demo rows deleted normally; drop non-demo test orders via disable trigger if any)
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.orders DISABLE TRIGGER trg_prevent_orders_hard_delete`,
      );
      await adminPrisma.order.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.orders ENABLE TRIGGER trg_prevent_orders_hard_delete`,
      );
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
    }
    await adminPrisma.$disconnect();
    await appPrisma.$disconnect();
  });

  it("enforces fail-closed FORCE RLS across all new Phase 5 tables", async () => {
    // Unset tenant context -> 0 rows across all new tables
    expect(await appPrisma.category.findMany()).toHaveLength(0);
    expect(await appPrisma.product.findMany()).toHaveLength(0);
    expect(await appPrisma.taxGroup.findMany()).toHaveLength(0);
    expect(await appPrisma.diningTable.findMany()).toHaveLength(0);
    expect(await appPrisma.kitchenStation.findMany()).toHaveLength(0);

    // Tenant B sees 0 of Tenant A's categories, products, tables, or stations
    expect(await menuService.listCategories(ownerB)).toHaveLength(0);
    expect(await menuService.listProducts(ownerB, outletBId)).toHaveLength(0);
    expect(await opsService.listTables(ownerB, outletBId)).toHaveLength(0);
    expect(await opsService.listKitchenStations(ownerB, outletBId)).toHaveLength(0);
  });

  it("blocks cross-tenant foreign-key references via composite (tenant_id, id) FKs", async () => {
    // Tenant B tries to create a Product pointing to Tenant A's categoryId -> DB rejects!
    await expect(
      menuService.createProduct(ownerB, {
        categoryId: categoryAId,
        nameI18n: { "en-IN": "Cross Tenant Injection" },
        basePriceRupees: 100,
      }),
    ).rejects.toThrow();
  });

  it("produces deterministic catalog ETag that changes on 86'd availability toggle", async () => {
    const snap1 = await menuService.getCatalogSnapshot(ownerA, outletAId);
    const snap2 = await menuService.getCatalogSnapshot(ownerA, outletAId);
    expect(snap1.etag).toBe(snap2.etag);
    expect(snap1.snapshot.products.length).toBeGreaterThanOrEqual(5);

    await menuService.toggleOutletAvailability(ownerA, outletAId, productAId, {
      isAvailable: false,
    });

    const snap3 = await menuService.getCatalogSnapshot(ownerA, outletAId);
    expect(snap3.etag).not.toBe(snap1.etag);
    const toggled = snap3.snapshot.products.find((p) => p.id === productAId);
    expect(toggled?.isAvailable).toBe(false);
  });

  it("creates staff with hashed PIN (never leaked) and allows authorized PIN switching", async () => {
    const staff = await opsService.createStaff(ownerA, {
      fullName: "Suresh Cashier",
      email: `suresh.${suffix}@chapter.in`,
      password: "CashierPassword@2026",
      pin: "4829",
      roleCode: RoleCode.CASHIER,
      outletIds: [outletAId],
      preferredLocale: "hi-IN",
    });

    expect(staff.hasPin).toBe(true);
    expect("pinHash" in staff).toBe(false);
    expect("passwordHash" in staff).toBe(false);

    const switched = await authService.pinSwitch(
      ownerA,
      { pin: "4829", outletId: outletAId },
      "127.0.0.1",
    );
    expect(switched.user.roleCode).toBe(RoleCode.CASHIER);
    expect(switched.user.preferredLocale).toBe("hi-IN");
  });

  it("forbids hard-deleting non-demo financial orders via PostgreSQL trigger", async () => {
    const realOrder = await withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
      tx.order.create({
        data: {
          tenantId: ownerA.tenantId,
          outletId: outletAId,
          orderNumber: "ORD-0001",
          idempotencyKey: `idem-${suffix}`,
          orderType: "DINE_IN",
          isDemo: false,
          createdBy: ownerA.userId,
        },
      }),
    );

    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
        tx.order.delete({ where: { id: realOrder.id } }),
      ),
    ).rejects.toThrow(/Hard deletion of non-demo financial records is forbidden/);
  });
});
