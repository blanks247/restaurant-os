import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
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
import { SyncService } from "../sync/sync.service";
import { SupplierPaymentMethodDto } from "./procurement.dto";
import { ProcurementService } from "./procurement.service";

/**
 * Live PostgreSQL 16 Combined Milestone 6.2 + 6.3 Integration & Security Suite:
 * - Recipes, versioning, wastage buffers, dine-in vs takeaway packaging, substitutions
 * - Automatic POS bill FEFO deduction, concurrent bills, offline sync negative-stock exception, void reversal & prepared-food wastage
 * - Suppliers, PO approval workflow, partial/full GRN with rejected qty, WAC recalculation, price history & automatic recipe cost cascade
 * - Duplicate invoice prevention, purchase return debit adjustment, partial/full payments, supplier ledger reconciliation, smart reorder
 * - FORCE RLS cross-tenant/cross-outlet isolation & DB-level immutability triggers
 */
describe("Live PostgreSQL 16: Combined Milestone 6.2+6.3 Recipes, POS Deduction, Costing & Procurement", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const suffix = `m623-${Date.now()}`;

  let authService!: AuthService;
  let onboardingService!: OnboardingService;
  let menuService!: MenuService;
  let inventoryService!: InventoryService;
  let recipesService!: RecipesService;
  let billingService!: PosBillingService;
  let syncService!: SyncService;
  let procurementService!: ProcurementService;

  let ownerA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let outletAId = "";
  let outletBId = "";
  let burgerProductId = "";
  let friesProductId = "";

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-m623-jwt-secret-64-chars-minimum-0123456789abcdef012345678";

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
    syncService = new SyncService(appPrisma, menuService, auditLog, recipesService);
    procurementService = new ProcurementService(
      appPrisma,
      inventoryService,
      recipesService,
      auditLog,
    );

    const regA = await authService.register({
      restaurantName: `CHAPTER Full ${suffix}`,
      ownerName: "Ramesh",
      email: `ramesh.${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "te-IN",
    });
    const regB = await authService.register({
      restaurantName: `Rival Full ${suffix}`,
      ownerName: "Vikram",
      email: `vikram.${suffix}@rival.in`,
      password: "RivalPassword@2026",
      preferredLocale: "hi-IN",
    });

    ownerA = regA.user;
    ownerB = regB.user;
    outletAId = ownerA.allowedOutletIds[0];
    outletBId = ownerB.allowedOutletIds[0];

    await onboardingService.importSampleData(ownerA, outletAId);
    const snap = await menuService.getCatalogSnapshot(ownerA, outletAId);
    burgerProductId = snap.snapshot.products.find((p) => p.shortCode === "CB1")!.id;
    friesProductId = snap.snapshot.products.find((p) => p.shortCode === "FF1")!.id;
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
      ];
      for (const sql of disableTriggers) {
        await adminPrisma.$executeRawUnsafe(sql);
      }

      await adminPrisma.purchaseReturnItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.purchaseReturn.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.supplierPayment.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.supplierInvoice.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.grnItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.goodsReceivedNote.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.purchaseOrderItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.purchaseOrder.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.supplierPriceHistory.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.supplierItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.supplier.deleteMany({ where: { tenantId: { in: ids } } });

      await adminPrisma.recipeCostSnapshot.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.recipeSubstitution.deleteMany({ where: { tenantId: { in: ids } } });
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

      await adminPrisma.wastageLog.deleteMany({ where: { tenantId: { in: ids } } });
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

      const enableTriggers = disableTriggers.map((s) => s.replace("DISABLE TRIGGER", "ENABLE TRIGGER"));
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

  it("integrates recipes with POS billing (FEFO, dine-in vs takeaway packaging, concurrent bills, void reversal, prepared wastage & offline sync)", async () => {
    const patty = (await inventoryService.createItem(ownerA, {
      sku: "RAW-PATTY",
      nameI18n: { "en-IN": "Chicken Patty", "hi-IN": "चिकन पैटी", "te-IN": "చికెన్ ప్యాటీ" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.GRAM,
      minStockMicro: "2000000",
      trackBatches: true,
    })) as { id: string };

    const wrap = (await inventoryService.createItem(ownerA, {
      sku: "PKG-WRAP",
      nameI18n: { "en-IN": "Burger Wrap", "hi-IN": "बर्गर रैप", "te-IN": "బర్గర్ ర్యాప్" },
      itemType: InventoryItemTypeDto.PACKAGING,
      baseUnit: BaseUnitDto.PIECE,
      minStockMicro: "100000",
    })) as { id: string };

    // Add 2 FEFO batches of patty: Batch 1 (500g, earlier expiry) + Batch 2 (1000g, later expiry) @ 20 paise/g
    await inventoryService.addBatch(ownerA, {
      outletId: outletAId,
      itemId: patty.id,
      batchNumber: "PAT-B1-EARLY",
      quantityMicro: "500000", // 500g
      unitCostPaise: "20",
      expiresAt: new Date(Date.now() + 2 * 86400_000).toISOString(),
      idempotencyKey: generateUuidV7(),
    });
    await inventoryService.addBatch(ownerA, {
      outletId: outletAId,
      itemId: patty.id,
      batchNumber: "PAT-B2-LATE",
      quantityMicro: "1000000", // 1000g
      unitCostPaise: "20",
      expiresAt: new Date(Date.now() + 10 * 86400_000).toISOString(),
      idempotencyKey: generateUuidV7(),
    });
    await inventoryService.recordOpeningStock(ownerA, {
      outletId: outletAId,
      itemId: wrap.id,
      quantityMicro: "10000", // 10 pcs
      unitCostPaise: "500", // ₹5/pc
      idempotencyKey: generateUuidV7(),
    });

    // Save Recipe for Chicken Burger: 150g patty + 10% wastage buffer (= 165g) + 1 wrap (TAKEAWAY_DELIVERY_PICKUP only)
    const saved = (await recipesService.upsertRecipe(ownerA, {
      productId: burgerProductId,
      outletId: outletAId,
      nameI18n: { "en-IN": "Crispy Chicken Burger", "hi-IN": "क्रिस्पी चिकन बर्गर", "te-IN": "క్రిస్పీ చికెన్ బర్గర్" },
      yieldServings: 1,
      laborCostPaise: "1200",
      maxFoodCostBps: 3500,
      ingredients: [
        {
          itemId: patty.id,
          quantityMicro: "150000", // 150g -> +10% = 165g
          wastageBufferBps: 1000,
          packagingScope: PackagingScopeDto.NONE,
        },
        {
          itemId: wrap.id,
          quantityMicro: "1000", // 1 pc
          wastageBufferBps: 0,
          packagingScope: PackagingScopeDto.TAKEAWAY_DELIVERY_PICKUP,
        },
      ],
    })) as { recipe: { id: string } };

    // Duplicate recipe to fries & approve substitution
    await recipesService.duplicateRecipe(ownerA, saved.recipe.id, {
      targetProductId: friesProductId,
      outletId: outletAId,
    });
    await recipesService.approveSubstitution(ownerA, saved.recipe.id, {
      originalItemId: patty.id,
      substituteItemId: wrap.id,
      reason: "Emergency audit test",
    });

    // 1. DINE-IN Bill (1 burger) -> deducts 165g patty from B1-EARLY, ZERO wrap!
    const dineOrd = await billingService.createOrder(ownerA, {
      outletId: outletAId,
      idempotencyKey: `rec-dine-${suffix}`,
      orderType: "DINE_IN",
      items: [{ productId: burgerProductId, quantity: 1 }],
    });
    const dineFinal = await billingService.finalizeBill(ownerA, dineOrd.order.id, {});

    // 2. TAKEAWAY Bill (2 burgers) -> deducts 330g patty + 2 wraps! Replay finalizeBill -> zero duplicate deduction!
    const takeOrd = await billingService.createOrder(ownerA, {
      outletId: outletAId,
      idempotencyKey: `rec-take-${suffix}`,
      orderType: "TAKEAWAY",
      items: [{ productId: burgerProductId, quantity: 2 }],
    });
    const takeBill = await billingService.finalizeBill(ownerA, takeOrd.order.id, {});
    await billingService.finalizeBill(ownerA, takeOrd.order.id, {}); // Idempotent replay

    const afterSales = (await inventoryService.listItemsWithBalances(ownerA, outletAId)) as {
      items: Array<{ id: string; balance: { onHandMicro: string } }>;
    };
    // Patty: 1500g - 165g - 330g = 1005g (1,005,000 micro-g)
    expect(afterSales.items.find((i) => i.id === patty.id)!.balance.onHandMicro).toBe("1005000");
    // Wrap: 10 - 0 (dine-in) - 2 (takeaway) = 8 pcs (8,000 micro-pcs)
    expect(afterSales.items.find((i) => i.id === wrap.id)!.balance.onHandMicro).toBe("8000");

    // Verify FEFO: PAT-B1-EARLY (500g) consumed 495g -> 5g left, PAT-B2-LATE untouched at 1000g!
    const batches = (await inventoryService.listBatches(ownerA, outletAId)) as {
      batches: Array<{ batchNumber: string; remainingMicro: string }>;
    };
    expect(batches.batches.find((b) => b.batchNumber === "PAT-B1-EARLY")!.remainingMicro).toBe("5000");
    expect(batches.batches.find((b) => b.batchNumber === "PAT-B2-LATE")!.remainingMicro).toBe("1000000");

    // 3. Void Takeaway Bill (foodAlreadyPrepared: false) -> restores 330g patty + 2 wraps via RECIPE_VOID_REVERSAL!
    await billingService.voidBill(ownerA, takeBill.bill.id, {
      reason: "Customer cancelled before cooking",
      foodAlreadyPrepared: false,
    });
    const afterVoid = (await inventoryService.listItemsWithBalances(ownerA, outletAId)) as {
      items: Array<{ id: string; balance: { onHandMicro: string } }>;
    };
    expect(afterVoid.items.find((i) => i.id === patty.id)!.balance.onHandMicro).toBe("1335000");
    expect(afterVoid.items.find((i) => i.id === wrap.id)!.balance.onHandMicro).toBe("10000");

    // 4. Void Dine-In Bill (foodAlreadyPrepared: true) -> logs wastage, does NOT return prepared patty to usable stock!
    await billingService.voidBill(ownerA, dineFinal.bill.id, {
      reason: "Dropped after cooking",
      foodAlreadyPrepared: true,
    });
    const afterPrepVoid = (await inventoryService.listItemsWithBalances(ownerA, outletAId)) as {
      items: Array<{ id: string; balance: { onHandMicro: string } }>;
    };
    expect(afterPrepVoid.items.find((i) => i.id === patty.id)!.balance.onHandMicro).toBe("1335000");

    // 5. Concurrent 4 simultaneous POS bills -> all 4 deduct atomically (4 * 165g = 660g -> 675g left)
    const concOrds = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        billingService.createOrder(ownerA, {
          outletId: outletAId,
          idempotencyKey: `rec-conc-${suffix}-${n}`,
          orderType: "DINE_IN",
          items: [{ productId: burgerProductId, quantity: 1 }],
        }),
      ),
    );
    await Promise.all(
      concOrds.map((o) => billingService.finalizeBill(ownerA, o.order.id, {})),
    );
    const afterConc = (await inventoryService.listItemsWithBalances(ownerA, outletAId)) as {
      items: Array<{ id: string; balance: { onHandMicro: string } }>;
    };
    expect(afterConc.items.find((i) => i.id === patty.id)!.balance.onHandMicro).toBe("675000");

    // 6. Offline bill sync for 10 burgers (1650g > 675g on hand) -> paid bill preserved, negative-stock exception logged!
    const offlineKey = generateUuidV7();
    const syncRes = await syncService.pushEvents(ownerA, {
      outletId: outletAId,
      terminalCode: "T-REC1",
      events: [
        {
          idempotencyKey: offlineKey,
          terminalCode: "T-REC1",
          outletId: outletAId,
          eventType: "OFFLINE_BILL_COMPLETED",
          clientTimestamp: new Date().toISOString(),
          payload: {
            offlineRef: `T-REC1-OFF-0001`,
            orderType: "DELIVERY",
            items: [{ productId: burgerProductId, quantity: 10 }],
            payments: [
              { idempotencyKey: generateUuidV7(), method: "CASH", amountRupees: 1890 },
            ],
          },
        },
      ],
    });
    expect(syncRes.results[0].status).toBe("CONFLICT_FLAGGED");

    const rec = (await inventoryService.reconcileOutletBalances(ownerA, outletAId)) as {
      isConsistent: boolean;
      discrepancies: unknown[];
    };
    expect(rec.isConsistent).toBe(true);
    expect(rec.discrepancies).toHaveLength(0);
  });

  it("verifies full procurement workflow (Supplier, PO, Partial/Full GRN, WAC + Recipe Cost Cascade, Invoices, Returns, Payments, Reorder, Triggers & RLS)", async () => {
    const cheese = (await inventoryService.createItem(ownerA, {
      sku: "RAW-CHEESE",
      nameI18n: { "en-IN": "Cheddar Cheese", "hi-IN": "चीज़", "te-IN": "చీజ్" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.GRAM,
      minStockMicro: "5000000", // 5kg min -> triggers smart reorder when low
      maxStockMicro: "20000000",
    })) as { id: string };

    // Opening stock: 2kg @ 40 paise/g (₹400/kg)
    await inventoryService.recordOpeningStock(ownerA, {
      outletId: outletAId,
      itemId: cheese.id,
      quantityMicro: "2000000",
      unitCostPaise: "40",
      idempotencyKey: generateUuidV7(),
    });

    // Recipe using 50g cheese (friesProductId)
    const recSave = (await recipesService.upsertRecipe(ownerA, {
      productId: friesProductId,
      outletId: outletAId,
      nameI18n: { "en-IN": "Cheesy Fries" },
      laborCostPaise: "500",
      ingredients: [{ itemId: cheese.id, quantityMicro: "50000" }],
    })) as { recipe: { id: string } };

    // 1. Supplier + Mapping + Smart Reorder Check
    const sup = (await procurementService.createSupplier(ownerA, {
      code: "SUP-DAIRY",
      name: "Andhra Dairy Co",
      gstin: "37ABCDE1234F1Z5",
      leadTimeDays: 2,
      paymentTermsDays: 15,
    })) as { id: string };

    await procurementService.mapSupplierItem(ownerA, sup.id, {
      itemId: cheese.id,
      unitCostPaise: "40",
      isPreferred: true,
    });

    const reorderBefore = (await procurementService.getReorderSuggestions(
      ownerA,
      outletAId,
    )) as { suggestions: Array<{ itemId: string; recommendedMicro: string }> };
    expect(reorderBefore.suggestions.some((s) => s.itemId === cheese.id)).toBe(true);

    // 2. PO Lifecycle: DRAFT -> PENDING_APPROVAL -> APPROVED (10kg @ 50 paise/g, 5% GST)
    const po = (await procurementService.createPurchaseOrder(ownerA, {
      outletId: outletAId,
      supplierId: sup.id,
      items: [
        {
          itemId: cheese.id,
          orderedMicro: "10000000",
          unitCostPaise: "50",
          taxRateBps: 500,
        },
      ],
    })) as { id: string; status: string };
    expect(po.status).toBe("DRAFT");
    await procurementService.submitPurchaseOrder(ownerA, po.id);
    await procurementService.approvePurchaseOrder(ownerA, po.id);

    // 3. Partial GRN: Receive 4kg (reject 0.5kg) @ higher price 52 paise/g -> WAC updates & Recipe Cost cascades!
    const grn1Key = generateUuidV7();
    const grn1 = (await procurementService.createGrn(ownerA, {
      outletId: outletAId,
      supplierId: sup.id,
      purchaseOrderId: po.id,
      idempotencyKey: grn1Key,
      items: [
        {
          itemId: cheese.id,
          receivedMicro: "4000000", // 4kg
          rejectedMicro: "500000", // 0.5kg rejected
          unitCostPaise: "52", // Price increased from 40 -> 52!
          taxRateBps: 500,
          batchNumber: "CHZ-B1",
        },
      ],
    })) as { idempotentReplay: boolean; grn: { id: string }; recalculatedRecipes: number };
    expect(grn1.idempotentReplay).toBe(false);
    expect(grn1.recalculatedRecipes).toBeGreaterThanOrEqual(1);

    // Replay GRN with same idempotencyKey -> idempotentReplay: true
    const grn1Replay = (await procurementService.createGrn(ownerA, {
      outletId: outletAId,
      supplierId: sup.id,
      purchaseOrderId: po.id,
      idempotencyKey: grn1Key,
      items: [
        { itemId: cheese.id, receivedMicro: "4000000", unitCostPaise: "52" },
      ],
    })) as { idempotentReplay: boolean };
    expect(grn1Replay.idempotentReplay).toBe(true);

    // Verify WAC: (2kg*40 + 4kg*52) / 6kg = 288 / 6 = 48 paise/g!
    const balAfterGrn1 = (await inventoryService.listItemsWithBalances(ownerA, outletAId)) as {
      items: Array<{ id: string; balance: { onHandMicro: string; weightedAvgCostPaise: string } }>;
    };
    const chzBal = balAfterGrn1.items.find((i) => i.id === cheese.id)!;
    expect(chzBal.balance.onHandMicro).toBe("6000000");
    expect(chzBal.balance.weightedAvgCostPaise).toBe("48");

    // Verify Recipe Cost Snapshot cascaded automatically on GRN price change!
    const costing = (await recipesService.getFoodCostingReport(ownerA, outletAId)) as {
      items: Array<{ recipeId: string; ingredientCostPaise: string; recentSnapshots: Array<{ triggerReason: string }> }>;
    };
    const friesCost = costing.items.find((i) => i.recipeId === recSave.recipe.id)!;
    expect(friesCost.ingredientCostPaise).toBe("2400"); // 50g * 48 paise/g = ₹24.00
    expect(friesCost.recentSnapshots.some((s) => s.triggerReason === "GRN_PRICE_CHANGE")).toBe(true);

    // Verify Supplier Price History recorded 40 -> 52!
    const cmp = (await procurementService.compareSupplierPrices(ownerA, cheese.id)) as {
      priceHistory: Array<{ previousUnitCostPaise: string; newUnitCostPaise: string }>;
    };
    expect(
      cmp.priceHistory.some(
        (h) => h.previousUnitCostPaise === "40" && h.newUnitCostPaise === "52",
      ),
    ).toBe(true);

    // 4. Second (Full) GRN for remaining 6kg -> PO advances to RECEIVED
    await procurementService.createGrn(ownerA, {
      outletId: outletAId,
      supplierId: sup.id,
      purchaseOrderId: po.id,
      idempotencyKey: generateUuidV7(),
      items: [{ itemId: cheese.id, receivedMicro: "6000000", unitCostPaise: "50" }],
    });
    const poList = (await procurementService.listPurchaseOrders(ownerA, outletAId)) as {
      purchaseOrders: Array<{ id: string; status: string }>;
    };
    expect(poList.purchaseOrders.find((p) => p.id === po.id)!.status).toBe("RECEIVED");

    // 5. Supplier Invoice + Duplicate Rejection + Purchase Return Debit + Partial & Full Payments + Ledger Reconciliation
    const inv = (await procurementService.createSupplierInvoice(ownerA, {
      outletId: outletAId,
      supplierId: sup.id,
      grnId: grn1.grn.id,
      invoiceNumber: "SUP-INV-9001",
      subtotalPaise: "208000", // ₹2,080.00
      taxTotalPaise: "10400", // ₹104.00 -> Total ₹2,184.00
    })) as { id: string };

    await expect(
      procurementService.createSupplierInvoice(ownerA, {
        outletId: outletAId,
        supplierId: sup.id,
        invoiceNumber: "SUP-INV-9001",
        subtotalPaise: "1000",
        taxTotalPaise: "0",
      }),
    ).rejects.toThrow(ConflictException);

    // Purchase Return: return 1kg @ 52 paise/g = 52,000 paise (₹520.00) debit -> net payable = 166,400 paise
    const ret = (await procurementService.createPurchaseReturn(ownerA, {
      outletId: outletAId,
      supplierId: sup.id,
      invoiceId: inv.id,
      idempotencyKey: generateUuidV7(),
      reason: "Damaged vacuum pack",
      items: [{ itemId: cheese.id, quantityMicro: "1000000", unitCostPaise: "52" }],
    })) as { purchaseReturn: { id: string } };

    // Partial payment (100,000 paise) + Final payment (66,400 paise) + Overpayment rejection
    const pay1 = (await procurementService.recordSupplierPayment(ownerA, {
      invoiceId: inv.id,
      amountPaise: "100000",
      method: SupplierPaymentMethodDto.UPI,
      referenceNumber: "UTR-001",
      idempotencyKey: generateUuidV7(),
    })) as { payment: { id: string }; invoice: { status: string } };
    expect(pay1.invoice.status).toBe("PARTIAL");

    await expect(
      procurementService.recordSupplierPayment(ownerA, {
        invoiceId: inv.id,
        amountPaise: "99999",
        method: SupplierPaymentMethodDto.CASH,
        idempotencyKey: generateUuidV7(),
      }),
    ).rejects.toThrow(BadRequestException);

    const pay2 = (await procurementService.recordSupplierPayment(ownerA, {
      invoiceId: inv.id,
      amountPaise: "66400",
      method: SupplierPaymentMethodDto.BANK_TRANSFER,
      referenceNumber: "NEFT-002",
      idempotencyKey: generateUuidV7(),
    })) as { invoice: { status: string } };
    expect(pay2.invoice.status).toBe("PAID");

    const ledger = (await procurementService.getSupplierLedger(ownerA, sup.id)) as {
      summary: { netOutstandingPaise: string };
    };
    expect(ledger.summary.netOutstandingPaise).toBe("0");

    // 6. DB-Level Immutability Triggers (GRN, SupplierPayment, SupplierInvoice, PurchaseReturn)
    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, async (tx) => {
        await tx.$executeRaw`DELETE FROM public.goods_received_notes WHERE id = ${grn1.grn.id}::uuid`;
      }),
    ).rejects.toThrow(/append-only: DELETE is forbidden/);

    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, async (tx) => {
        await tx.$executeRaw`UPDATE public.supplier_payments SET amount_paise = 1 WHERE id = ${pay1.payment.id}::uuid`;
      }),
    ).rejects.toThrow(/append-only: UPDATE is forbidden/);

    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, async (tx) => {
        await tx.$executeRaw`DELETE FROM public.supplier_invoices WHERE id = ${inv.id}::uuid`;
      }),
    ).rejects.toThrow(/Hard deletion on supplier_invoices is forbidden/);

    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, async (tx) => {
        await tx.$executeRaw`DELETE FROM public.purchase_returns WHERE id = ${ret.purchaseReturn.id}::uuid`;
      }),
    ).rejects.toThrow(/Hard deletion on purchase_returns is forbidden/);

    // 7. FORCE RLS Cross-Tenant & Cross-Outlet Isolation
    expect(((await recipesService.listRecipes(ownerB)) as { recipes: unknown[] }).recipes).toHaveLength(0);
    expect(((await procurementService.listSuppliers(ownerB)) as { suppliers: unknown[] }).suppliers).toHaveLength(0);
    await expect(
      procurementService.listPurchaseOrders(
        { ...ownerA, isAllOutlets: false, allowedOutletIds: [outletBId] },
        outletAId,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it("enforces cursor-based pagination boundaries, zero duplicates/gaps, filtering, supplier ledger pagination & cross-tenant cursor isolation", async () => {
    const sugar = (await inventoryService.createItem(ownerA, {
      sku: "RAW-SUGAR-PG",
      nameI18n: { "en-IN": "Sugar" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.GRAM,
    })) as { id: string };

    const sup = (await procurementService.createSupplier(ownerA, {
      code: "SUP-PAG",
      name: "Pagination Wholesale",
    })) as { id: string };

    // Create 5 Purchase Orders (approve 2 of them, keep 3 DRAFT)
    const createdPoIds: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const po = (await procurementService.createPurchaseOrder(ownerA, {
        outletId: outletAId,
        supplierId: sup.id,
        items: [{ itemId: sugar.id, orderedMicro: "1000000", unitCostPaise: "5" }],
      })) as { id: string };
      createdPoIds.push(po.id);
      if (i <= 2) {
        await procurementService.approvePurchaseOrder(ownerA, po.id);
      }
    }

    // Traverse POs for this supplier with limit=2 -> Page 1 (2), Page 2 (2), Page 3 (1, hasMore=false)
    const p1 = (await procurementService.listPurchaseOrders(ownerA, outletAId, {
      supplierId: sup.id,
      limit: 2,
    })) as {
      purchaseOrders: Array<{ id: string }>;
      pagination: { limit: number; hasMore: boolean; nextCursor: string | null };
    };
    expect(p1.purchaseOrders).toHaveLength(2);
    expect(p1.pagination.hasMore).toBe(true);
    expect(p1.pagination.nextCursor).toBeTruthy();

    const p2 = (await procurementService.listPurchaseOrders(ownerA, outletAId, {
      supplierId: sup.id,
      limit: 2,
      cursor: p1.pagination.nextCursor!,
    })) as typeof p1;
    expect(p2.purchaseOrders).toHaveLength(2);
    expect(p2.pagination.hasMore).toBe(true);

    const p3 = (await procurementService.listPurchaseOrders(ownerA, outletAId, {
      supplierId: sup.id,
      limit: 2,
      cursor: p2.pagination.nextCursor!,
    })) as typeof p1;
    expect(p3.purchaseOrders).toHaveLength(1);
    expect(p3.pagination.hasMore).toBe(false);
    expect(p3.pagination.nextCursor).toBeNull();

    // Zero duplicate IDs & zero missing records across all pages
    const collectedPoIds = [
      ...p1.purchaseOrders,
      ...p2.purchaseOrders,
      ...p3.purchaseOrders,
    ].map((x) => x.id);
    expect(new Set(collectedPoIds).size).toBe(5);
    expect(new Set(collectedPoIds)).toEqual(new Set(createdPoIds));

    // Filtering combined with cursor pagination: status=APPROVED returns exactly 2
    const approvedOnly = (await procurementService.listPurchaseOrders(ownerA, outletAId, {
      supplierId: sup.id,
      status: "APPROVED",
      limit: 10,
    })) as typeof p1;
    expect(approvedOnly.purchaseOrders).toHaveLength(2);
    expect(approvedOnly.pagination.hasMore).toBe(false);

    // Supplier Ledger cursor pagination across 2 invoices + 2 payments = 4 unified entries
    const inv1 = (await procurementService.createSupplierInvoice(ownerA, {
      outletId: outletAId,
      supplierId: sup.id,
      invoiceNumber: "PAG-INV-1",
      subtotalPaise: "50000",
      taxTotalPaise: "0",
    })) as { id: string };
    const inv2 = (await procurementService.createSupplierInvoice(ownerA, {
      outletId: outletAId,
      supplierId: sup.id,
      invoiceNumber: "PAG-INV-2",
      subtotalPaise: "50000",
      taxTotalPaise: "0",
    })) as { id: string };
    await procurementService.recordSupplierPayment(ownerA, {
      invoiceId: inv1.id,
      amountPaise: "50000",
      method: SupplierPaymentMethodDto.UPI,
      idempotencyKey: generateUuidV7(),
    });
    await procurementService.recordSupplierPayment(ownerA, {
      invoiceId: inv2.id,
      amountPaise: "50000",
      method: SupplierPaymentMethodDto.CASH,
      idempotencyKey: generateUuidV7(),
    });

    const led1 = (await procurementService.getSupplierLedger(ownerA, sup.id, {
      limit: 2,
    })) as {
      summary: { netOutstandingPaise: string };
      entries: Array<{ id: string; entryType: string }>;
      pagination: { hasMore: boolean; nextCursor: string | null };
    };
    expect(led1.summary.netOutstandingPaise).toBe("0");
    expect(led1.entries).toHaveLength(2);
    expect(led1.pagination.hasMore).toBe(true);

    const led2 = (await procurementService.getSupplierLedger(ownerA, sup.id, {
      limit: 2,
      cursor: led1.pagination.nextCursor!,
    })) as typeof led1;
    expect(led2.entries).toHaveLength(2);
    expect(led2.pagination.hasMore).toBe(false);
    const ledgerIds = [...led1.entries, ...led2.entries].map((e) => e.id);
    expect(new Set(ledgerIds).size).toBe(4);

    // Stock movements cursor pagination (zero duplicates across pages)
    const m1 = (await inventoryService.listMovements(ownerA, outletAId, {
      limit: 2,
    })) as {
      movements: Array<{ id: string }>;
      pagination: { hasMore: boolean; nextCursor: string | null };
    };
    expect(m1.movements).toHaveLength(2);
    expect(m1.pagination.hasMore).toBe(true);
    const m2 = (await inventoryService.listMovements(ownerA, outletAId, {
      limit: 2,
      cursor: m1.pagination.nextCursor!,
    })) as typeof m1;
    expect(m2.movements.length).toBeGreaterThan(0);
    expect(
      new Set([...m1.movements.map((m) => m.id), ...m2.movements.map((m) => m.id)]).size,
    ).toBe(m1.movements.length + m2.movements.length);

    // Cross-tenant cursor isolation: Tenant B passing Tenant A's valid cursor MUST get 0 rows!
    const crossTenantPo = (await procurementService.listPurchaseOrders(ownerB, outletBId, {
      cursor: p1.pagination.nextCursor!,
      limit: 10,
    })) as typeof p1;
    expect(crossTenantPo.purchaseOrders).toHaveLength(0);
    expect(crossTenantPo.pagination.hasMore).toBe(false);

    const crossTenantMov = (await inventoryService.listMovements(ownerB, outletBId, {
      cursor: m1.pagination.nextCursor!,
      limit: 10,
    })) as typeof m1;
    expect(crossTenantMov.movements).toHaveLength(0);
    expect(crossTenantMov.pagination.hasMore).toBe(false);

    await expect(
      procurementService.getSupplierLedger(ownerB, sup.id, { limit: 10 }),
    ).rejects.toThrow(NotFoundException);
  });
});
