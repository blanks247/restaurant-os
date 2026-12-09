import { ForbiddenException } from "@nestjs/common";
import { createServer } from "http";
import { Server as IoServer } from "socket.io";
import { io as ioClient, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { MenuService } from "../menu/menu.service";
import { OnboardingService } from "../onboarding/onboarding.service";
import { PosBillingService } from "../pos/pos-billing.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import { KitchenGateway } from "./kitchen.gateway";
import { KitchenService } from "./kitchen.service";

/**
 * Live PostgreSQL 16 + Live Socket.IO WebSocket Milestone 5.4 Test Suite:
 * - Multi-station KOT routing (Main Kitchen + Beverages Bar) across concurrent POS orders
 * - Full KOT lifecycle (NEW -> ACCEPTED -> PREPARING -> READY -> SERVED), priority, partial item completion & idempotency
 * - HTTP polling fallback (`updatedAfter`) & cross-tenant / cross-outlet isolation
 * - Live WebSocket handshake isolation, kot.created & 86'd broadcasts, disconnect & zero-loss reconnect recovery
 */
describe("Live PostgreSQL 16 + WebSockets: Milestone 5.4 Real-Time KDS & Station Routing", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const suffix = `m54-${Date.now()}`;

  let baseUrl = "";
  let closeWsServer: (() => Promise<void>) | null = null;

  let authService!: AuthService;
  let onboardingService!: OnboardingService;
  let menuService!: MenuService;
  let billingService!: PosBillingService;
  let kitchenService!: KitchenService;
  let kitchenGateway!: KitchenGateway;

  let ownerA!: AuthenticatedTenantUser;
  let tokenA = "";
  let ownerB!: AuthenticatedTenantUser;
  let tokenB = "";
  let outletAId = "";
  let outletBId = "";
  let burgerId = ""; // Main Kitchen
  let friesId = ""; // Main Kitchen
  let coffeeId = ""; // Beverages Bar

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-m54-kds-jwt-secret-64-chars-minimum-0123456789abcdef012345";

    const logger = new StructuredLogger();
    const rateLimiter = new RateLimiterService();
    const auditLog = new AuditLogService(appPrisma);
    kitchenGateway = new KitchenGateway(appPrisma, logger);

    // Boot a real TCP HTTP + Socket.IO server bound to KitchenGateway on an ephemeral port
    const httpServer = createServer();
    const io = new IoServer(httpServer, { cors: { origin: true, credentials: true } });
    const kdsNamespace = io.of("/ws/kds");
    kitchenGateway.server = kdsNamespace as unknown as IoServer;
    kdsNamespace.on("connection", (socket) => kitchenGateway.handleConnection(socket));

    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const addr = httpServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 4099;
    baseUrl = `http://127.0.0.1:${port}`;
    closeWsServer = async () => {
      await new Promise<void>((resolve) => io.close(() => resolve()));
      httpServer.close();
    };

    authService = new AuthService(appPrisma, rateLimiter, auditLog, logger);
    onboardingService = new OnboardingService(appPrisma, auditLog);
    menuService = new MenuService(appPrisma, auditLog, kitchenGateway);
    billingService = new PosBillingService(
      appPrisma,
      auditLog,
      rateLimiter,
      kitchenGateway,
    );
    kitchenService = new KitchenService(appPrisma, auditLog, kitchenGateway);

    const regA = await authService.register({
      restaurantName: `CHAPTER KDS ${suffix}`,
      ownerName: "Ramesh",
      email: `ramesh.${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "te-IN",
    });
    const regB = await authService.register({
      restaurantName: `Rival KDS ${suffix}`,
      ownerName: "Vikram",
      email: `vikram.${suffix}@rival.in`,
      password: "RivalPassword@2026",
      preferredLocale: "hi-IN",
    });

    ownerA = regA.user;
    tokenA = regA.accessToken;
    ownerB = regB.user;
    tokenB = regB.accessToken;
    outletAId = ownerA.allowedOutletIds[0];
    outletBId = ownerB.allowedOutletIds[0];

    await onboardingService.importSampleData(ownerA, outletAId);
    const snap = await menuService.getCatalogSnapshot(ownerA, outletAId);
    burgerId = snap.snapshot.products.find((p) => p.shortCode === "CB1")!.id;
    friesId = snap.snapshot.products.find((p) => p.shortCode === "FF1")!.id;
    coffeeId = snap.snapshot.products.find((p) => p.shortCode === "CC1")!.id;
  });

  afterAll(async () => {
    if (closeWsServer) await closeWsServer();
    const ids = [ownerA?.tenantId, ownerB?.tenantId].filter(Boolean);
    if (ids.length > 0) {
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.bills DISABLE TRIGGER trg_prevent_bills_hard_delete`,
      );
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.orders DISABLE TRIGGER trg_prevent_orders_hard_delete`,
      );
      await adminPrisma.idempotencyKey.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.kot.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.orderItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.order.deleteMany({ where: { tenantId: { in: ids } } });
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

  it("routes multi-station POS orders into separate station KOTs across concurrent terminals", async () => {
    const orders = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        billingService.createOrder(ownerA, {
          outletId: outletAId,
          idempotencyKey: `kds-multi-${suffix}-${i}`,
          orderType: "DINE_IN",
          items: [
            { productId: burgerId, quantity: 1 }, // Main Kitchen
            { productId: coffeeId, quantity: 1 }, // Beverages Bar
          ],
        }),
      ),
    );

    for (const o of orders) {
      expect(o.order.kots).toHaveLength(2);
      const stationCodes = o.order.kots.map((k) => k.station?.code).sort();
      expect(stationCodes).toEqual(["DEMO-BEV", "DEMO-MAIN"]);
    }

    const { kots } = await kitchenService.listKots(ownerA, outletAId);
    expect(kots.length).toBeGreaterThanOrEqual(8);

    // Cross-tenant & cross-outlet isolation
    expect((await kitchenService.listKots(ownerB, outletBId)).kots).toHaveLength(0);
    await expect(
      kitchenService.listKots(
        { ...ownerA, isAllOutlets: false, allowedOutletIds: [outletBId] },
        outletAId,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it("supports NEW->ACCEPTED->PREPARING->READY->SERVED, partial item completion, priority, idempotency & HTTP polling fallback", async () => {
    const beforeIso = new Date(Date.now() - 500).toISOString();

    const ord = await billingService.createOrder(ownerA, {
      outletId: outletAId,
      idempotencyKey: `kds-life-${suffix}`,
      orderType: "TAKEAWAY",
      items: [
        { productId: burgerId, quantity: 1 }, // Main Kitchen item 1
        { productId: friesId, quantity: 1 }, // Main Kitchen item 2
      ],
    });
    const kot = ord.order.kots[0];
    expect(kot.status).toBe("NEW");

    // Priority Rush (2) puts KOT at top of KDS list
    const rushed = await kitchenService.updateKotPriority(ownerA, kot.id, {
      priority: 2,
    });
    expect(rushed.priority).toBe(2);
    const orderedList = await kitchenService.listKots(ownerA, outletAId);
    expect(orderedList.kots[0].id).toBe(kot.id);

    // Idempotent NEW -> ACCEPTED
    const acceptKey = generateUuidV7();
    const acc1 = await kitchenService.updateKotStatus(ownerA, kot.id, {
      status: "ACCEPTED",
      idempotencyKey: acceptKey,
    });
    expect(acc1.idempotentReplay).toBe(false);
    expect(acc1.kot.status).toBe("ACCEPTED");

    const accReplay = await kitchenService.updateKotStatus(ownerA, kot.id, {
      status: "ACCEPTED",
      idempotencyKey: acceptKey,
    });
    expect(accReplay.idempotentReplay).toBe(true);

    // Partial item completion: mark item 1 READY -> KOT moves to PREPARING (not READY yet)
    const items = kot.itemsSnapshot as Array<{ orderItemId: string }>;
    const partial = await kitchenService.updateKotItemStatus(
      ownerA,
      kot.id,
      items[0].orderItemId,
      { status: "READY" },
    );
    expect(partial.status).toBe("PREPARING");

    // Mark item 2 READY -> all active items READY -> KOT auto-advances to READY!
    const completed = await kitchenService.updateKotItemStatus(
      ownerA,
      kot.id,
      items[1].orderItemId,
      { status: "READY" },
    );
    expect(completed.status).toBe("READY");

    // Mark SERVED
    const served = await kitchenService.updateKotStatus(ownerA, kot.id, {
      status: "SERVED",
      idempotencyKey: generateUuidV7(),
    });
    expect(served.kot.status).toBe("SERVED");

    // HTTP Polling Fallback (`updatedAfter`) returns the updated KOT cleanly
    const delta = await kitchenService.listKots(ownerA, outletAId, {
      updatedAfter: beforeIso,
    });
    expect(delta.kots.some((k) => k.id === kot.id && k.status === "SERVED")).toBe(true);
  });

  it("enforces WebSocket tenant/outlet isolation, broadcasts live KOT & 86'd events, and recovers missed orders on reconnect", async () => {
    // 1. Cross-tenant WebSocket connection attempt (Tenant B token + Tenant A outletId) MUST be rejected
    const crossTenantRejected = await new Promise<string>((resolve) => {
      const badSocket: Socket = ioClient(`${baseUrl}/ws/kds`, {
        auth: { token: tokenB, outletId: outletAId },
        reconnection: false,
      });
      badSocket.on("auth.error", (err: { code: string }) => {
        badSocket.disconnect();
        resolve(err.code);
      });
    });
    expect(crossTenantRejected).toBe("OUTLET_OR_PERMISSION_DENIED");

    // 2. Client-supplied tenantId override on WebSocket MUST be rejected
    const overrideRejected = await new Promise<string>((resolve) => {
      const badSocket: Socket = ioClient(`${baseUrl}/ws/kds`, {
        auth: { token: tokenA, outletId: outletAId, tenantId: ownerB.tenantId },
        reconnection: false,
      });
      badSocket.on("auth.error", (err: { code: string }) => {
        badSocket.disconnect();
        resolve(err.code);
      });
    });
    expect(overrideRejected).toBe("CLIENT_TENANT_OVERRIDE_FORBIDDEN");

    // 3. Authorized Outlet A client receives live kot.created & menu.availability_changed
    const clientA: Socket = ioClient(`${baseUrl}/ws/kds`, {
      auth: { token: tokenA, outletId: outletAId },
      reconnection: false,
    });
    await new Promise<void>((resolve) => clientA.on("kds.connected", () => resolve()));

    const kotPromise = new Promise<{ kot: { id: string } }>((resolve) =>
      clientA.once("kot.created", (env) => resolve(env)),
    );
    const availPromise = new Promise<{ productId: string; isAvailable: boolean }>(
      (resolve) => clientA.once("menu.availability_changed", (env) => resolve(env)),
    );

    const liveOrder = await billingService.createOrder(ownerA, {
      outletId: outletAId,
      idempotencyKey: `kds-ws-live-${suffix}`,
      orderType: "TAKEAWAY",
      items: [{ productId: burgerId, quantity: 1 }],
    });
    await menuService.toggleOutletAvailability(ownerA, outletAId, coffeeId, {
      isAvailable: false,
    });

    const receivedKot = await kotPromise;
    const receivedAvail = await availPromise;
    expect(receivedKot.kot.id).toBe(liveOrder.order.kots[0].id);
    expect(receivedAvail.productId).toBe(coffeeId);
    expect(receivedAvail.isAvailable).toBe(false);

    // 4. Disconnect -> order placed while offline -> reconnect -> recover via PostgreSQL HTTP query (zero lost orders!)
    clientA.disconnect();
    const missedOrder = await billingService.createOrder(ownerA, {
      outletId: outletAId,
      idempotencyKey: `kds-ws-missed-${suffix}`,
      orderType: "DELIVERY",
      items: [{ productId: friesId, quantity: 2 }],
    });

    const recovered = await kitchenService.listKots(ownerA, outletAId);
    expect(
      recovered.kots.some((k) => k.id === missedOrder.order.kots[0].id),
    ).toBe(true);
  });
});
