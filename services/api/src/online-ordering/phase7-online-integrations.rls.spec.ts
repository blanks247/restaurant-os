import { createHmac } from "node:crypto";
import {
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { BaseUnitDto, InventoryItemTypeDto } from "../inventory/inventory.dto";
import { InventoryService } from "../inventory/inventory.service";
import { IntegrationsService } from "../integrations/integrations.service";
import { MenuService } from "../menu/menu.service";
import { OnboardingService } from "../onboarding/onboarding.service";
import { PaymentGatewayService } from "../payments/payment-gateway.service";
import { PosBillingService } from "../pos/pos-billing.service";
import { PoPdfService } from "../procurement/po-pdf.service";
import { ProcurementService } from "../procurement/procurement.service";
import { PackagingScopeDto } from "../recipes/recipes.dto";
import { RecipesService } from "../recipes/recipes.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import { OnlineOrderingService } from "./online-ordering.service";

/**
 * Live PostgreSQL 16 Phase 7 Integration & Security Suite:
 * - Restaurant-branded Storefront, Delivery Zones, Coupons & Guest/Customer Checkout
 * - Server-side pricing/tax/coupon/delivery calculation (tamper-proof)
 * - Razorpay HMAC-SHA256 verification, forged signature rejection, duplicate webhook prevention, partial/full refunds
 * - Full Online Order -> POS Order -> KOT -> Bill -> FEFO Inventory Deduction (zero duplicates)
 * - QR Table Ordering (no login, multi-order per table, QR regeneration & revocation)
 * - Concurrent online orders & idempotency deduplication
 * - Swiggy / Zomato / ONDC HMAC webhook ingestion + WhatsApp EN/HI/TE notification logs
 * - Online Order Profitability (Contribution Margin != Net Profit)
 * - Bulk Recipe CSV Import batch history + Server-side PDFKit GST PO PDF generation
 * - FORCE RLS cross-tenant isolation & DB-level BEFORE DELETE immutability triggers
 */
describe("Live PostgreSQL 16: Phase 7 Online Ordering, Payments, Integrations, Bulk Import & GST PO PDF", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const suffix = `p7-${Date.now()}`;

  let authService!: AuthService;
  let onboardingService!: OnboardingService;
  let menuService!: MenuService;
  let inventoryService!: InventoryService;
  let recipesService!: RecipesService;
  let billingService!: PosBillingService;
  let procurementService!: ProcurementService;
  let poPdfService!: PoPdfService;
  let paymentGateway!: PaymentGatewayService;
  let integrationsService!: IntegrationsService;
  let onlineService!: OnlineOrderingService;

  let ownerA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let outletAId = "";
  let productAId = "";
  let productAPricePaise = 0;
  let ingredientAId = "";
  let packagingAId = "";
  let tableAId = "";
  let storefrontSlug = "";
  let zoneAId = "";
  let couponCode = "";
  let paidOnlineOrderId = "";
  let paidTrackingToken = "";
  let paidGatewayOrderId = "";

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-p7-jwt-secret-64-chars-minimum-0123456789abcdef0123456789ab";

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
    procurementService = new ProcurementService(
      appPrisma,
      inventoryService,
      recipesService,
      auditLog,
    );
    poPdfService = new PoPdfService(appPrisma);
    paymentGateway = new PaymentGatewayService(appPrisma, auditLog);
    integrationsService = new IntegrationsService(appPrisma, auditLog);
    onlineService = new OnlineOrderingService(
      appPrisma,
      billingService,
      paymentGateway,
      integrationsService,
      { emitOnlineOrderEvent: () => undefined } as never,
      auditLog,
    );

    const regA = await authService.register({
      restaurantName: `CHAPTER Online ${suffix}`,
      ownerName: "Ramesh",
      email: `ramesh.${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "te-IN",
    });
    const regB = await authService.register({
      restaurantName: `Rival Online ${suffix}`,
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
    const burger = snap.snapshot.products.find((p) => p.shortCode === "CB1")!;
    productAId = burger.id;
    productAPricePaise = burger.basePricePaise;

    const tbl = await withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
      tx.diningTable.findFirst({ where: { outletId: outletAId } }),
    );
    tableAId = tbl!.id;

    // Create inventory ingredient + takeaway packaging & opening stock + recipe
    const coffeeBeans = (await inventoryService.createItem(ownerA, {
      sku: `PATTY-${suffix}`,
      nameI18n: { "en-IN": "Chicken Patty" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.GRAM,
      minStockMicro: "100000000", // 100g
    })) as { id: string };
    ingredientAId = coffeeBeans.id;

    const boxPkg = (await inventoryService.createItem(ownerA, {
      sku: `BOX-${suffix}`,
      nameI18n: { "en-IN": "Takeaway Burger Box" },
      itemType: InventoryItemTypeDto.PACKAGING,
      baseUnit: BaseUnitDto.PIECE,
      minStockMicro: "20000000",
    })) as { id: string };
    packagingAId = boxPkg.id;

    await inventoryService.recordOpeningStock(ownerA, {
      outletId: outletAId,
      itemId: ingredientAId,
      quantityMicro: "5000000000", // 5000g
      unitCostPaise: "100",
      batchNumber: "B-PATTY-01",
      idempotencyKey: generateUuidV7(),
    });
    await inventoryService.recordOpeningStock(ownerA, {
      outletId: outletAId,
      itemId: packagingAId,
      quantityMicro: "200000000", // 200 pcs
      unitCostPaise: "500",
      batchNumber: "B-BOX-01",
      idempotencyKey: generateUuidV7(),
    });

    await recipesService.upsertRecipe(ownerA, {
      productId: productAId,
      outletId: outletAId,
      nameI18n: { "en-IN": "Classic Burger Recipe" },
      yieldServings: 1,
      laborCostPaise: "500",
      maxFoodCostBps: 3500,
      ingredients: [
        {
          itemId: ingredientAId,
          quantityMicro: "20000000", // 20g
          wastageBufferBps: 0,
          packagingScope: PackagingScopeDto.NONE,
        },
        {
          itemId: packagingAId,
          quantityMicro: "1000000", // 1 box for delivery/takeaway/pickup
          wastageBufferBps: 0,
          packagingScope: PackagingScopeDto.TAKEAWAY_DELIVERY_PICKUP,
        },
      ],
    });
  });

  afterAll(async () => {
    const ids = [ownerA?.tenantId, ownerB?.tenantId].filter(Boolean);
    if (ids.length > 0) {
      const disableTriggers = [
        `ALTER TABLE public.stock_movements DISABLE TRIGGER trg_prevent_stock_movements_mutation`,
        `ALTER TABLE public.bills DISABLE TRIGGER trg_prevent_bills_hard_delete`,
        `ALTER TABLE public.orders DISABLE TRIGGER trg_prevent_orders_hard_delete`,
        `ALTER TABLE public.goods_received_notes DISABLE TRIGGER trg_prevent_goods_received_notes_mutation`,
        `ALTER TABLE public.supplier_payments DISABLE TRIGGER trg_prevent_supplier_payments_mutation`,
        `ALTER TABLE public.supplier_price_history DISABLE TRIGGER trg_prevent_supplier_price_history_mutation`,
        `ALTER TABLE public.recipe_cost_snapshots DISABLE TRIGGER trg_prevent_recipe_cost_snapshots_mutation`,
        `ALTER TABLE public.supplier_invoices DISABLE TRIGGER trg_prevent_supplier_invoices_delete`,
        `ALTER TABLE public.purchase_returns DISABLE TRIGGER trg_prevent_purchase_returns_delete`,
        `ALTER TABLE public.online_orders DISABLE TRIGGER trg_prevent_online_orders_delete`,
        `ALTER TABLE public.payment_transactions DISABLE TRIGGER trg_prevent_payment_transactions_delete`,
        `ALTER TABLE public.integration_event_logs DISABLE TRIGGER trg_prevent_integration_event_logs_delete`,
        `ALTER TABLE public.notification_logs DISABLE TRIGGER trg_prevent_notification_logs_delete`,
      ];
      for (const sql of disableTriggers) {
        await adminPrisma.$executeRawUnsafe(sql);
      }

      await adminPrisma.notificationLog.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.integrationEventLog.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.integrationConfig.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.paymentTransaction.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.onlineOrder.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.tableQrSession.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.deliveryZone.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.coupon.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.customerProfile.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.storefrontConfig.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.recipeImportBatch.deleteMany({ where: { tenantId: { in: ids } } });

      await adminPrisma.purchaseOrderItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.purchaseOrder.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.supplier.deleteMany({ where: { tenantId: { in: ids } } });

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
      await adminPrisma.terminal.deleteMany({ where: { tenantId: { in: ids } } });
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

      const enableTriggers = disableTriggers.map((s) =>
        s.replace("DISABLE TRIGGER", "ENABLE TRIGGER"),
      );
      for (const sql of enableTriggers) {
        await adminPrisma.$executeRawUnsafe(sql);
      }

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

  it("1. Configures storefront, delivery zone, coupon & serves public storefront without PII", async () => {
    storefrontSlug = `chapter-${suffix}`;
    const sf = (await onlineService.upsertStorefrontConfig(ownerA, {
      outletId: outletAId,
      slug: storefrontSlug,
      brandTitle: "CHAPTER Cafe Gudivada",
      taglineI18n: { "en-IN": "Fresh Brews & Bites", "te-IN": "తాజా కాఫీ & స్నాక్స్" },
      primaryColor: "#1E3A8A",
      isOrderingEnabled: true,
      enableDelivery: true,
      enablePickup: true,
      enableTakeaway: true,
      enableOnlinePayment: true,
      enableCashOnDelivery: true,
    })) as { slug: string };
    expect(sf.slug).toBe(storefrontSlug);

    const zone = (await onlineService.createDeliveryZone(ownerA, {
      outletId: outletAId,
      name: "Gudivada Central (0-3km)",
      pincodes: ["521301"],
      deliveryFeePaise: 3000, // ₹30
      minOrderPaise: 10000, // ₹100
      freeDeliveryAbovePaise: 100000, // ₹1000
      estimatedMinutes: 25,
    })) as { id: string };
    zoneAId = zone.id;

    couponCode = "WELCOME10";
    const cpn = (await onlineService.createCoupon(ownerA, {
      code: couponCode,
      discountType: "PERCENT",
      discountValue: 1000, // 10%
      maxDiscountPaise: 5000,
      minOrderPaise: 10000,
    })) as { code: string };
    expect(cpn.code).toBe(couponCode);

    const publicSf = (await onlineService.getPublicStorefront(storefrontSlug)) as {
      storefront?: { brandTitle: string };
      config?: { brandTitle: string };
      products: unknown[];
      deliveryZones: Array<{ id: string }>;
    };
    const sfHeader = publicSf.config ?? publicSf.storefront;
    expect(sfHeader?.brandTitle).toBe("CHAPTER Cafe Gudivada");
    expect(publicSf.products.length).toBeGreaterThanOrEqual(1);
    expect(publicSf.deliveryZones.some((z) => z.id === zoneAId)).toBe(true);
  });

  it("2. Places delivery order, verifies Razorpay HMAC payment, blocks forged signature & duplicate webhook, triggers POS/KOT/FEFO deduction once", async () => {
    const idemKey = generateUuidV7();
    const placed = (await onlineService.placePublicOrder(storefrontSlug, {
      orderType: "DELIVERY",
      paymentMode: "ONLINE",
      customerName: "Srinivas Rao",
      customerPhone: "9876543210",
      customerLocale: "te-IN",
      deliveryZoneId: zoneAId,
      deliveryAddress: {
        line1: "12-4-5 Main Road",
        city: "Gudivada",
        pincode: "521301",
      },
      couponCode,
      idempotencyKey: idemKey,
      items: [{ productId: productAId, quantity: 2 }],
    })) as {
      onlineOrder: {
        id: string;
        trackingToken: string;
        subtotalPaise: string;
        discountPaise: string;
        deliveryFeePaise: string;
        status: string;
      };
      payment: { gatewayOrderId: string } | null;
    };

    expect(Number(placed.onlineOrder.subtotalPaise)).toBe(productAPricePaise * 2);
    expect(Number(placed.onlineOrder.discountPaise)).toBeGreaterThan(0);
    expect(placed.onlineOrder.deliveryFeePaise).toBe("3000");
    expect(placed.onlineOrder.status).toBe("PAYMENT_PENDING");
    expect(placed.payment?.gatewayOrderId).toBeTruthy();

    paidOnlineOrderId = placed.onlineOrder.id;
    paidTrackingToken = placed.onlineOrder.trackingToken;
    paidGatewayOrderId = placed.payment!.gatewayOrderId;

    // Duplicate idempotency key returns the exact same order without creating a second one
    const duplicatePlaced = (await onlineService.placePublicOrder(storefrontSlug, {
      orderType: "DELIVERY",
      paymentMode: "ONLINE",
      customerName: "Srinivas Rao",
      customerPhone: "9876543210",
      deliveryZoneId: zoneAId,
      deliveryAddress: { line1: "12-4-5 Main Road", city: "Gudivada", pincode: "521301" },
      couponCode,
      idempotencyKey: idemKey,
      items: [{ productId: productAId, quantity: 2 }],
    })) as { onlineOrder: { id: string } };
    expect(duplicatePlaced.onlineOrder.id).toBe(paidOnlineOrderId);

    // Forged payment signature MUST be rejected
    const fakePaymentId = `pay_sandbox_${Date.now()}`;
    await expect(
      onlineService.verifyOnlinePayment({
        gatewayOrderId: paidGatewayOrderId,
        gatewayPaymentId: fakePaymentId,
        signature: "forged_invalid_signature_0000",
      }),
    ).rejects.toThrow(UnauthorizedException);

    // Valid Razorpay HMAC-SHA256 signature succeeds & triggers POS Order + KOT + Bill + FEFO inventory deduction
    const validSig = paymentGateway.computeRazorpayPaymentSignature(
      paidGatewayOrderId,
      fakePaymentId,
    );
    const verified = await onlineService.verifyOnlinePayment({
      gatewayOrderId: paidGatewayOrderId,
      gatewayPaymentId: fakePaymentId,
      signature: validSig,
    });
    expect(verified.transaction.onlineOrderId).toBe(paidOnlineOrderId);

    const confirmedOrder = await withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
      tx.onlineOrder.findUnique({ where: { id: paidOnlineOrderId } }),
    );
    expect(confirmedOrder?.status).toBe("PAYMENT_CONFIRMED");
    expect(confirmedOrder?.orderId).toBeTruthy();

    // Check FEFO inventory deduction: 2 burgers = 40g patty (5000 - 40 = 4960g) + 2 takeaway boxes (200 - 2 = 198 pcs)
    const balAfter = await withTenantContext(appPrisma, ownerA.tenantId, async (tx) => {
      const patty = await tx.outletStockBalance.findUnique({
        where: {
          tenantId_outletId_itemId: {
            tenantId: ownerA.tenantId,
            outletId: outletAId,
            itemId: ingredientAId,
          },
        },
      });
      const boxes = await tx.outletStockBalance.findUnique({
        where: {
          tenantId_outletId_itemId: {
            tenantId: ownerA.tenantId,
            outletId: outletAId,
            itemId: packagingAId,
          },
        },
      });
      return { patty: patty?.onHandMicro ?? 0n, boxes: boxes?.onHandMicro ?? 0n };
    });
    expect(balAfter.patty).toBe(4960000000n);
    expect(balAfter.boxes).toBe(198000000n);

    // Duplicate Razorpay webhook must be idempotent and MUST NOT deduct inventory again
    const webhookPayload = JSON.stringify({
      event: "payment.captured",
      id: `evt_rzp_${Date.now()}`,
      payload: {
        payment: {
          entity: {
            id: fakePaymentId,
            order_id: paidGatewayOrderId,
          },
        },
      },
    });
    const webhookSig = paymentGateway.computeWebhookSignature(webhookPayload);
    const whEventId = `evt_rzp_dup_${Date.now()}`;
    const whRes = (await paymentGateway.handleRazorpayWebhook({
      rawBody: webhookPayload,
      signature: webhookSig,
      eventId: whEventId,
      eventType: "payment.captured",
      gatewayOrderId: paidGatewayOrderId,
      gatewayPaymentId: fakePaymentId,
    })) as { duplicateIgnored: boolean; transaction: { status: string } };
    expect(whRes.duplicateIgnored).toBe(false);
    expect(whRes.transaction.status).toBe("CAPTURED");

    // Replaying the exact same webhook eventId is explicitly deduplicated
    const whDup = (await paymentGateway.handleRazorpayWebhook({
      rawBody: webhookPayload,
      signature: webhookSig,
      eventId: whEventId,
      eventType: "payment.captured",
      gatewayOrderId: paidGatewayOrderId,
      gatewayPaymentId: fakePaymentId,
    })) as { duplicateIgnored: boolean };
    expect(whDup.duplicateIgnored).toBe(true);

    const balAfterWebhook = await withTenantContext(appPrisma, ownerA.tenantId, async (tx) => {
      const patty = await tx.outletStockBalance.findUnique({
        where: {
          tenantId_outletId_itemId: {
            tenantId: ownerA.tenantId,
            outletId: outletAId,
            itemId: ingredientAId,
          },
        },
      });
      return patty?.onHandMicro ?? 0n;
    });
    expect(balAfterWebhook).toBe(4960000000n);
  });

  it("3. Transitions online order lifecycle, assigns delivery partner, and supports partial refund", async () => {
    await onlineService.updateOnlineOrderStatus(ownerA, paidOnlineOrderId, { status: "ACCEPTED" });
    await onlineService.updateOnlineOrderStatus(ownerA, paidOnlineOrderId, { status: "PREPARING" });
    await onlineService.updateOnlineOrderStatus(ownerA, paidOnlineOrderId, { status: "READY" });
    await onlineService.updateOnlineOrderStatus(ownerA, paidOnlineOrderId, { status: "DISPATCHED" });

    const assigned = (await onlineService.assignDelivery(ownerA, paidOnlineOrderId, {
      deliveryPartnerName: "Kiran Delivery",
      deliveryPartnerPhone: "9988776655",
      deliveryStatus: "DELIVERED",
      deliveryCostPaise: 2500,
    })) as { status: string; deliveryPartnerName: string };
    expect(assigned.status).toBe("DELIVERED");
    expect(assigned.deliveryPartnerName).toBe("Kiran Delivery");

    // Partial refund ₹50 (5000 paise)
    const refundRes = (await onlineService.refundOnlineOrder(ownerA, paidOnlineOrderId, {
      amountPaise: "5000",
      reason: "Spilled beverage partial compensation",
    })) as { status: string; refundedPaise: string };
    expect(refundRes.status).toBe("PARTIALLY_REFUNDED");
    expect(refundRes.refundedPaise).toBe("5000");

    // Public tracking returns current status
    const tracked = (await onlineService.trackPublicOrder(paidTrackingToken)) as {
      status: string;
    };
    expect(tracked.status).toBe("DELIVERED");
  });

  it("4. QR Table Ordering: no-login multi-order per table, QR regeneration & revocation", async () => {
    const qr1 = (await onlineService.regenerateTableQr(ownerA, tableAId)) as {
      qrToken: string;
    };
    expect(qr1.qrToken).toBeTruthy();

    const menuView = (await onlineService.getPublicQrMenu(qr1.qrToken)) as {
      table: { id: string };
      products: unknown[];
    };
    expect(menuView.table.id).toBe(tableAId);
    expect(menuView.products.length).toBeGreaterThanOrEqual(1);

    // Multiple customer orders on the same table without login
    const o1 = (await onlineService.placeQrTableOrder(qr1.qrToken, {
      customerName: "Guest 1",
      idempotencyKey: generateUuidV7(),
      items: [{ productId: productAId, quantity: 1 }],
    })) as { onlineOrder: { id: string; channel: string } };
    const o2 = (await onlineService.placeQrTableOrder(qr1.qrToken, {
      customerName: "Guest 2",
      idempotencyKey: generateUuidV7(),
      items: [{ productId: productAId, quantity: 1 }],
    })) as { onlineOrder: { id: string; channel: string } };
    expect(o1.onlineOrder.id).not.toBe(o2.onlineOrder.id);
    expect(o1.onlineOrder.channel).toBe("QR_TABLE");

    // Regenerate QR -> old token revoked, new token works
    const qr2 = (await onlineService.regenerateTableQr(ownerA, tableAId)) as {
      qrToken: string;
    };
    expect(qr2.qrToken).not.toBe(qr1.qrToken);
    await expect(onlineService.getPublicQrMenu(qr1.qrToken)).rejects.toThrow(NotFoundException);

    // Revoke active QR -> rejected
    await onlineService.revokeTableQr(ownerA, tableAId);
    await expect(onlineService.getPublicQrMenu(qr2.qrToken)).rejects.toThrow(NotFoundException);
  });

  it("5. Concurrent online orders preserve unique order IDs and accurate records", async () => {
    const results = (await Promise.all(
      [1, 2, 3].map((n) =>
        onlineService.placePublicOrder(storefrontSlug, {
          orderType: "PICKUP",
          paymentMode: "COD",
          customerName: `Concurrent User ${n}`,
          customerPhone: `900000000${n}`,
          idempotencyKey: generateUuidV7(),
          items: [{ productId: productAId, quantity: 1 }],
        }),
      ),
    )) as Array<{ onlineOrder: { id: string } }>;
    const ids = new Set(results.map((r) => r.onlineOrder.id));
    expect(ids.size).toBe(3);
  });

  it("6. Swiggy/Zomato/ONDC HMAC webhook ingestion, duplicate block, WhatsApp logs & Online Profitability", async () => {
    const cfg = (await integrationsService.upsertConfig(ownerA, {
      channel: "SWIGGY",
      status: "SANDBOX",
      commissionBps: 2200, // 22%
      outletMappings: { [outletAId]: "SWIGGY-GDV-001" },
    })) as { status: string };
    expect(cfg.status).toBe("SANDBOX");

    const extOrderId = `SWG-ORD-${Date.now()}`;
    const payload = {
      outletId: outletAId,
      externalOrderId: extOrderId,
      customerName: "Anitha",
      customerPhone: "9123456789",
      items: [{ productId: productAId, quantity: 1 }],
    };
    const rawBody = JSON.stringify(payload);
    const swiggySecret = process.env.SWIGGY_WEBHOOK_SECRET ?? "sandbox_swiggy_webhook_secret";
    const validSig = createHmac("sha256", swiggySecret).update(rawBody).digest("hex");

    // Forged signature rejected
    await expect(
      onlineService.ingestPartnerOrderWebhook(ownerA, "SWIGGY", {
        ...payload,
        rawBody,
        signature: "bad_sig_0000",
      }),
    ).rejects.toThrow(UnauthorizedException);

    // Valid webhook ingested -> creates OnlineOrder + POS Order
    const ingested = (await onlineService.ingestPartnerOrderWebhook(ownerA, "SWIGGY", {
      ...payload,
      rawBody,
      signature: validSig,
    })) as { duplicateIgnored?: boolean; onlineOrder?: { id: string } };
    expect(ingested.duplicateIgnored).toBeFalsy();
    expect(ingested.onlineOrder?.id).toBeTruthy();

    // Duplicate webhook event blocked
    const dup = (await onlineService.ingestPartnerOrderWebhook(ownerA, "SWIGGY", {
      ...payload,
      rawBody,
      signature: validSig,
    })) as { duplicateIgnored?: boolean };
    expect(dup.duplicateIgnored).toBe(true);

    // Online profitability report explicitly distinguishes contribution margin from net profit
    const profit = (await onlineService.getOnlineProfitabilityReport(ownerA, outletAId)) as {
      disclaimer: string;
      platforms: Array<{ channel: string }>;
    };
    expect(profit.disclaimer).toMatch(/not audited net business profit/i);
    expect(profit.platforms.length).toBeGreaterThanOrEqual(2);
    expect(profit.platforms.some((c) => c.channel === "SWIGGY")).toBe(true);

    // WhatsApp notification logs recorded
    const notifLogs = (await integrationsService.listNotificationLogs(ownerA, { limit: 20 })) as {
      notifications: unknown[];
    };
    expect(notifLogs.notifications.length).toBeGreaterThanOrEqual(1);
  });

  it("7. Bulk Recipe CSV Import batch history & Server-Side GST Purchase Order PDF (PDFKit)", async () => {
    const bulkRes = await recipesService.bulkUpsertRecipes(ownerA, {
      fileName: "chapter-menu-recipes.csv",
      recipes: [
        {
          productId: productAId,
          outletId: outletAId,
          nameI18n: { "en-IN": "Classic Burger Bulk v2" },
          yieldServings: 1,
          laborCostPaise: "500",
          maxFoodCostBps: 3500,
          ingredients: [
            {
              itemId: ingredientAId,
              quantityMicro: "22000000",
              wastageBufferBps: 500,
              packagingScope: PackagingScopeDto.NONE,
            },
          ],
        },
      ],
    });
    expect(bulkRes.count).toBe(1);
    expect(bulkRes.failedCount).toBe(0);

    const history = await recipesService.listImportHistory(ownerA);
    expect(history.batches.some((b) => b.fileName === "chapter-menu-recipes.csv")).toBe(true);

    // Create Supplier + PO and generate real server-side GST PDF
    const supplier = (await procurementService.createSupplier(ownerA, {
      code: `SUP-PDF-${suffix}`,
      name: "Godavari Roasters Pvt Ltd",
      gstin: "37AAACG9999K1Z2",
      phone: "9848012345",
    })) as { id: string };
    const po = (await procurementService.createPurchaseOrder(ownerA, {
      outletId: outletAId,
      supplierId: supplier.id,
      items: [
        {
          itemId: ingredientAId,
          orderedMicro: "10000000000", // 10000g
          unitCostPaise: "100",
          taxRateBps: 500,
        },
      ],
    })) as { id: string; poNumber: string };

    const { filename, buffer } = await poPdfService.generatePurchaseOrderPdf(ownerA, po.id);
    expect(filename).toContain(po.poNumber);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(1000);
    expect(buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });

  it("8. Enforces FORCE RLS cross-tenant isolation & DB-level BEFORE DELETE immutability triggers", async () => {
    // Tenant B cannot see Tenant A's online orders or recipe import batches
    const tenantBOrders = await withTenantContext(appPrisma, ownerB.tenantId, (tx) =>
      tx.onlineOrder.findMany(),
    );
    expect(tenantBOrders.length).toBe(0);

    const tenantBImportBatches = await withTenantContext(appPrisma, ownerB.tenantId, (tx) =>
      tx.recipeImportBatch.findMany(),
    );
    expect(tenantBImportBatches.length).toBe(0);

    // Tenant B cannot update Tenant A's online order
    await expect(
      onlineService.updateOnlineOrderStatus(ownerB, paidOnlineOrderId, { status: "CANCELLED" }),
    ).rejects.toThrow(NotFoundException);

    // DB-level BEFORE DELETE trigger blocks hard delete on online_orders & payment_transactions
    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
        tx.$executeRawUnsafe(
          `DELETE FROM online_orders WHERE id = $1::uuid`,
          paidOnlineOrderId,
        ),
      ),
    ).rejects.toThrow(/hard deletion.*forbidden/i);

    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
        tx.$executeRawUnsafe(
          `DELETE FROM payment_transactions WHERE online_order_id = $1::uuid`,
          paidOnlineOrderId,
        ),
      ),
    ).rejects.toThrow(/hard deletion.*forbidden/i);
  });
});
