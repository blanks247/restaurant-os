import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { HealthController } from "../health.controller";
import { InventoryService } from "../inventory/inventory.service";
import { MenuService } from "../menu/menu.service";
import { OnboardingService } from "../onboarding/onboarding.service";
import { PosBillingService } from "../pos/pos-billing.service";
import { RecipesService } from "../recipes/recipes.service";
import { RedisService } from "../redis/redis.service";
import { AuditLogService } from "./audit-log.service";
import { RateLimiterService } from "./rate-limiter.service";
import { StructuredLogger } from "./structured-logger.service";

/**
 * Phase 12 Concurrent POS Load Test & Production Readiness Health Check:
 * - Fires 25 concurrent POS order -> finalize-bill -> payment workflows against live PostgreSQL 16
 * - Verifies 25 unique invoice numbers, zero duplicates, zero lost transactions, and p50/p95 latencies
 * - Verifies /api/v1/health/ready reports live DB status without leaking secrets
 */
describe("Live PostgreSQL 16: Phase 12 Concurrent Load & Production Readiness", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const redisService = new RedisService();
  const suffix = `p12-${Date.now()}`;

  let authService!: AuthService;
  let onboardingService!: OnboardingService;
  let menuService!: MenuService;
  let billingService!: PosBillingService;
  let healthController!: HealthController;

  let owner!: AuthenticatedTenantUser;
  let outletId = "";
  let productId = "";

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-p12-jwt-secret-64-chars-minimum-0123456789abcdef0123456789ab";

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
    healthController = new HealthController(appPrisma, redisService);

    const reg = await authService.register({
      restaurantName: `CHAPTER LoadTest ${suffix}`,
      ownerName: "Pilot Owner",
      email: `load-${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "en-IN",
    });

    owner = reg.user;
    outletId = owner.allowedOutletIds[0];

    await onboardingService.importSampleData(owner, outletId);
    const snap = await menuService.getCatalogSnapshot(owner, outletId);
    productId = snap.snapshot.products[0].id;
  });

  afterAll(async () => {
    await redisService.onModuleDestroy();
    await appPrisma.$disconnect();
  });

  it("1. Health readiness probe confirms live PostgreSQL with zero secret exposure", async () => {
    const ready = await healthController.ready();
    expect(ready.checks.database.status).toBe("UP");
    expect(ready.checks.database.latencyMs).toBeGreaterThanOrEqual(0);
    const serialized = JSON.stringify(ready);
    expect(serialized).not.toContain("password");
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("postgresql://");
  });

  it("2. Handles 25 concurrent POS order->bill->payment transactions with unique invoices & zero loss", async () => {
    const concurrency = 25;
    const latenciesMs: number[] = [];

    const results = await Promise.all(
      Array.from({ length: concurrency }, async () => {
        const start = Date.now();
        const ord = await billingService.createOrder(owner, {
          outletId,
          orderType: "TAKEAWAY",
          idempotencyKey: generateUuidV7(),
          items: [{ productId, quantity: 1 }],
        });
        const bill = await billingService.finalizeBill(owner, ord.order.id, {});
        await billingService.capturePayment(owner, bill.bill.id, {
          method: "CASH",
          amountRupees: bill.bill.grandTotalRupees,
          idempotencyKey: generateUuidV7(),
        });
        latenciesMs.push(Date.now() - start);
        return bill.bill.invoiceNumber;
      }),
    );

    const uniqueInvoices = new Set(results);
    expect(results.length).toBe(concurrency);
    expect(uniqueInvoices.size).toBe(concurrency);

    latenciesMs.sort((a, b) => a - b);
    const p50 = latenciesMs[Math.floor(latenciesMs.length * 0.5)];
    const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)];
    const max = latenciesMs[latenciesMs.length - 1];

    console.log(
      `[Phase 12 Load Test] ${concurrency} concurrent POS order->bill->pay txns: p50=${p50}ms, p95=${p95}ms, max=${max}ms`,
    );
    expect(p95).toBeLessThan(10000);
  });

  it("3. Enforces least-privilege grants for restaurantos_app on _prisma_migrations, permissions & role_permissions", async () => {
    // Runtime role must have zero access to _prisma_migrations
    await expect(
      appPrisma.$queryRawUnsafe(`SELECT count(*) FROM public."_prisma_migrations"`),
    ).rejects.toThrow(/permission denied/i);

    // Runtime role can SELECT permissions & role_permissions
    const perms = await appPrisma.$queryRawUnsafe<Array<{ count: bigint }>>(
      `SELECT count(*) FROM public."permissions"`,
    );
    expect(Number(perms[0].count)).toBeGreaterThan(0);

    // Runtime role must be blocked from mutating global RBAC metadata
    await expect(
      appPrisma.$executeRawUnsafe(
        `INSERT INTO public."permissions" (id, code, description) VALUES (gen_random_uuid(), 'hack.perm', 'blocked')`,
      ),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      appPrisma.$executeRawUnsafe(
        `DELETE FROM public."role_permissions" WHERE false`,
      ),
    ).rejects.toThrow(/permission denied/i);
  });
});
