import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { MenuService } from "../menu/menu.service";
import { OnboardingService } from "../onboarding/onboarding.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import { SyncService } from "./sync.service";

/**
 * Live PostgreSQL 16 Milestone 5.3 Offline Sync Engine Tests (non-superuser `restaurantos_app`):
 * - 54 offline bills pushed simultaneously from 3 terminals (T1, T2, T3)
 * - Exact duplicate batch replay -> 54/54 DUPLICATE_IGNORED, zero duplicate bills/payments
 * - Offline UPI payment safety (OFFLINE_RECORDED never auto-marked PAID)
 * - Conflict detection (86'd product preserves revenue + flags CONFLICT_FLAGGED + audit log)
 * - GET /sync/pull ETag optimization & Cross-tenant RLS isolation
 */
describe("Live PostgreSQL 16: Milestone 5.3 Multi-Terminal Offline Sync, Idempotency & RLS", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });

  const suffix = `m53-${Date.now()}`;
  let ownerA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let outletAId = "";
  let outletBId = "";
  let burgerId = "";
  let coffeeId = "";

  let authService: AuthService;
  let onboardingService: OnboardingService;
  let menuService: MenuService;
  let syncService: SyncService;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-m53-sync-jwt-secret-64-chars-minimum-0123456789abcdef012345";

    const auditLog = new AuditLogService(appPrisma);
    authService = new AuthService(
      appPrisma,
      new RateLimiterService(),
      auditLog,
      new StructuredLogger(),
    );
    onboardingService = new OnboardingService(appPrisma, auditLog);
    menuService = new MenuService(appPrisma, auditLog);
    syncService = new SyncService(appPrisma, menuService, auditLog);

    const regA = await authService.register({
      restaurantName: `CHAPTER Sync ${suffix}`,
      ownerName: "Ramesh",
      email: `ramesh.${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "te-IN",
    });
    const regB = await authService.register({
      restaurantName: `Other Sync ${suffix}`,
      ownerName: "Vikram",
      email: `vikram.${suffix}@other.in`,
      password: "OtherPassword@2026",
      preferredLocale: "en-IN",
    });

    ownerA = regA.user;
    ownerB = regB.user;
    outletAId = ownerA.allowedOutletIds[0];
    outletBId = ownerB.allowedOutletIds[0];

    await onboardingService.importSampleData(ownerA, outletAId);
    const snap = await menuService.getCatalogSnapshot(ownerA, outletAId);
    burgerId = snap.snapshot.products.find((p) => p.shortCode === "CB1")!.id;
    coffeeId = snap.snapshot.products.find((p) => p.shortCode === "CC1")!.id;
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
      await adminPrisma.idempotencyKey.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.payment.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.bill.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.kot.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.orderItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.order.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.terminal.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.outletInvoiceSequence.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.bills ENABLE TRIGGER trg_prevent_bills_hard_delete`,
      );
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

  it("syncs 54 offline bills simultaneously from 3 terminals (T1, T2, T3) with zero duplicates on replay", async () => {
    const terminals = ["T1", "T2", "T3"];
    const batches = terminals.map((tCode, tIdx) => ({
      terminalCode: tCode,
      outletId: outletAId,
      events: Array.from({ length: 18 }, (_, i) => ({
        idempotencyKey: generateUuidV7(1_700_000_000_000 + tIdx * 100_000 + i * 1000),
        terminalCode: tCode,
        outletId: outletAId,
        eventType: "OFFLINE_BILL_COMPLETED" as const,
        clientTimestamp: new Date(1_700_000_000_000 + i * 1000).toISOString(),
        payload: {
          offlineRef: `${tCode}-OFF-${String(i + 1).padStart(4, "0")}`,
          orderType: "TAKEAWAY",
          items: [{ productId: burgerId, quantity: 1, unitPricePaise: 18000 }],
          payments: [
            {
              idempotencyKey: generateUuidV7(1_700_001_000_000 + tIdx * 100_000 + i * 1000),
              method: "CASH",
              amountRupees: 189,
              verificationStatus: "MANUAL_CONFIRMED",
            },
          ],
        },
      })),
    }));

    // 1. Push all 3 terminal batches simultaneously (54 total bills)
    const pushResponses = await Promise.all(
      batches.map((b) => syncService.pushEvents(ownerA, b, "127.0.0.1")),
    );

    const allResults = pushResponses.flatMap((r) => r.results);
    expect(allResults).toHaveLength(54);
    expect(allResults.every((r) => r.status === "APPLIED")).toBe(true);

    const uniqueInvoices = new Set(allResults.map((r) => r.serverInvoiceNumber));
    expect(uniqueInvoices.size).toBe(54);

    // 2. Duplicate replay of all 54 exact same events -> 54/54 DUPLICATE_IGNORED
    const replayResponses = await Promise.all(
      batches.map((b) => syncService.pushEvents(ownerA, b, "127.0.0.1")),
    );
    const replayResults = replayResponses.flatMap((r) => r.results);
    expect(replayResults.every((r) => r.status === "DUPLICATE_IGNORED")).toBe(true);

    // Verify DB has EXACTLY 54 bills (zero duplicate financial transactions)
    const billCount = await withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
      tx.bill.count(),
    );
    expect(billCount).toBe(54);
  });

  it("enforces offline UPI payment safety (never auto-settled), flags 86'd conflicts, and isolates tenants via RLS", async () => {
    // Mark Cold Coffee Out of Stock (86'd) on server
    await menuService.toggleOutletAvailability(ownerA, outletAId, coffeeId, {
      isAvailable: false,
    });

    const res = await syncService.pushEvents(
      ownerA,
      {
        terminalCode: "T4",
        outletId: outletAId,
        events: [
          {
            idempotencyKey: generateUuidV7(),
            terminalCode: "T4",
            outletId: outletAId,
            eventType: "OFFLINE_BILL_COMPLETED",
            clientTimestamp: new Date().toISOString(),
            payload: {
              offlineRef: "T4-OFF-0001",
              orderType: "TAKEAWAY",
              items: [{ productId: coffeeId, quantity: 1, unitPricePaise: 12000 }],
              payments: [
                {
                  idempotencyKey: generateUuidV7(),
                  method: "UPI",
                  amountRupees: 126,
                  // Unverified offline UPI -> MUST remain OFFLINE_RECORDED / bill UNPAID
                  verificationStatus: "OFFLINE_RECORDED",
                },
              ],
            },
          },
        ],
      },
      "127.0.0.1",
    );

    const evRes = res.results[0];
    expect(evRes.status).toBe("CONFLICT_FLAGGED");
    expect(evRes.serverInvoiceNumber).toBeTruthy();
    expect(evRes.error).toContain("Out-of-Stock");

    // Verify bill exists (revenue preserved!) AND status is UNPAID because UPI was unverified
    const syncedBill = await withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
      tx.bill.findFirstOrThrow({
        where: { invoiceNumber: evRes.serverInvoiceNumber! },
        include: { payments: true },
      }),
    );
    expect(syncedBill.status).toBe("UNPAID");
    expect(syncedBill.payments[0].verificationStatus).toBe("OFFLINE_RECORDED");

    // Verify GET /sync/pull ETag optimization
    const pull1 = await syncService.pullUpdates(ownerA, outletAId);
    expect(pull1.catalogChanged).toBe(true);
    expect(pull1.catalog).not.toBeNull();

    const pull2 = await syncService.pullUpdates(ownerA, outletAId, undefined, pull1.etag);
    expect(pull2.catalogChanged).toBe(false);
    expect(pull2.catalog).toBeNull();

    // Cross-tenant RLS isolation: Tenant B sees 0 of Tenant A's synced bills or terminals
    const bBills = await withTenantContext(appPrisma, ownerB.tenantId, (tx) =>
      tx.bill.findMany(),
    );
    const bTerminals = await withTenantContext(appPrisma, ownerB.tenantId, (tx) =>
      tx.terminal.findMany(),
    );
    expect(bBills).toHaveLength(0);
    expect(bTerminals).toHaveLength(0);
  });
});
