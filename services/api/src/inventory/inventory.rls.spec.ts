import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { OperationsService } from "../operations/operations.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import {
  BaseUnitDto,
  InventoryItemTypeDto,
  WastageReasonDto,
} from "./inventory.dto";
import { InventoryService } from "./inventory.service";

/**
 * Live PostgreSQL 16 Milestone 6.1 Inventory Integration & Security Suite:
 * - FORCE RLS cross-tenant & cross-outlet isolation
 * - DB-level append-only trigger blocking UPDATE & DELETE on stock_movements
 * - WAC accuracy, unit conversions, FEFO batch consumption & wastage
 * - 6-way concurrent stock deduction race test + negative-stock prevention
 * - Physical stock count approval, inter-outlet transfer in-transit accounting, idempotency & cancel reversal
 * - Full balance-vs-ledger reconciliation (0 drift)
 */
describe("Live PostgreSQL 16: Milestone 6.1 Inventory, WAC, FEFO, Transfers, Triggers & RLS", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const suffix = `m61-${Date.now()}`;

  let authService!: AuthService;
  let operationsService!: OperationsService;
  let inventoryService!: InventoryService;

  let ownerA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let outletA1Id = "";
  let outletA2Id = "";
  let outletB1Id = "";

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-m61-inv-jwt-secret-64-chars-minimum-0123456789abcdef012345";

    const logger = new StructuredLogger();
    const rateLimiter = new RateLimiterService();
    const auditLog = new AuditLogService(appPrisma);

    authService = new AuthService(appPrisma, rateLimiter, auditLog, logger);
    operationsService = new OperationsService(appPrisma, auditLog);
    inventoryService = new InventoryService(appPrisma, auditLog);

    const regA = await authService.register({
      restaurantName: `CHAPTER Inv ${suffix}`,
      ownerName: "Ramesh",
      email: `ramesh.${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "te-IN",
    });
    const regB = await authService.register({
      restaurantName: `Rival Inv ${suffix}`,
      ownerName: "Vikram",
      email: `vikram.${suffix}@rival.in`,
      password: "RivalPassword@2026",
      preferredLocale: "hi-IN",
    });

    ownerA = regA.user;
    ownerB = regB.user;
    outletA1Id = ownerA.allowedOutletIds[0];
    outletB1Id = ownerB.allowedOutletIds[0];

    const out2 = await operationsService.createOutlet(ownerA, {
      name: "CHAPTER Kitchen 2",
      code: "OUT-02",
    });
    outletA2Id = out2.id;
  });

  afterAll(async () => {
    const ids = [ownerA?.tenantId, ownerB?.tenantId].filter(Boolean);
    if (ids.length > 0) {
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.stock_movements DISABLE TRIGGER trg_prevent_stock_movements_mutation`,
      );
      await adminPrisma.stockTransferItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.stockTransfer.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.stockCountItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.stockCount.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.wastageLog.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.stockMovement.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.inventoryBatch.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.outletStockBalance.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.inventoryUnitConversion.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.inventoryItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.stock_movements ENABLE TRIGGER trg_prevent_stock_movements_mutation`,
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

  it("enforces WAC accuracy, unit conversions, FEFO batch consumption, wastage, and DB-level ledger immutability (UPDATE & DELETE blocked)", async () => {
    const chicken = (await inventoryService.createItem(ownerA, {
      sku: "RAW-CHICKEN",
      nameI18n: { "en-IN": "Chicken Breast", "hi-IN": "चिकन ब्रेस्ट", "te-IN": "చికెన్ బ్రెస్ట్" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.GRAM,
      purchaseUnit: "KG",
      purchaseToBaseFactor: "1000",
      minStockMicro: "2000000", // 2 kg
      trackBatches: true,
    })) as { id: string };

    const box = (await inventoryService.createItem(ownerA, {
      sku: "PKG-BURGER-BOX",
      nameI18n: { "en-IN": "Burger Box", "hi-IN": "बर्गर बॉक्स", "te-IN": "బర్గర్ బాక్స్" },
      itemType: InventoryItemTypeDto.PACKAGING,
      baseUnit: BaseUnitDto.PIECE,
      purchaseUnit: "PACK",
      purchaseToBaseFactor: "50",
      minStockMicro: "100000", // 100 pcs
      trackBatches: false,
    })) as { id: string };

    const conv = (await inventoryService.addUnitConversion(ownerA, box.id, {
      unitName: "CARTON",
      toBaseFactor: "500",
    })) as { unitName: string; toBaseFactor: string };
    expect(conv.unitName).toBe("CARTON");
    expect(conv.toBaseFactor).toBe("500");

    // Regression: newly created zero-movement items with minStockMicro > 0 MUST be counted
    // consistently in both the Low-Stock KPI and the inventory table (and isolated per tenant/outlet)
    const zeroMoveList = (await inventoryService.listItemsWithBalances(
      ownerA,
      outletA1Id,
    )) as { items: Array<{ id: string; isLowStock: boolean }> };
    const zeroMoveValuation = (await inventoryService.getValuationSummary(
      ownerA,
      outletA1Id,
    )) as { lowStockCount: number; totalItemsTracked: number };
    const tableLowCount = zeroMoveList.items.filter((i) => i.isLowStock).length;
    expect(tableLowCount).toBe(2); // Both RAW-CHICKEN (min 2kg) and PKG-BURGER-BOX (min 100pcs) are at 0
    expect(zeroMoveValuation.lowStockCount).toBe(tableLowCount);
    expect(zeroMoveValuation.totalItemsTracked).toBe(2);

    // Tenant B must see 0 low-stock alerts (strict tenant isolation)
    const tenantBVal = (await inventoryService.getValuationSummary(
      ownerB,
      outletB1Id,
    )) as { lowStockCount: number };
    expect(tenantBVal.lowStockCount).toBe(0);

    // Batch 1 (expires earlier: +2 days): 10 kg (10,000,000 micro-g) @ 20 paise/g (₹200/kg)
    const expSoon = new Date(Date.now() + 2 * 86400_000).toISOString();
    const expLater = new Date(Date.now() + 14 * 86400_000).toISOString();

    const b1 = (await inventoryService.addBatch(ownerA, {
      outletId: outletA1Id,
      itemId: chicken.id,
      batchNumber: "CHK-B1-SOON",
      quantityMicro: "10000000",
      unitCostPaise: "20",
      expiresAt: expSoon,
      idempotencyKey: generateUuidV7(),
    })) as { batch: { id: string }; movementId: string };

    // Batch 2 (expires later: +14 days): 5 kg (5,000,000 micro-g) @ 26 paise/g (₹260/kg)
    // Expected WAC = (10000*20 + 5000*26) / 15000 = 22 paise/g (₹220/kg)
    await inventoryService.addBatch(ownerA, {
      outletId: outletA1Id,
      itemId: chicken.id,
      batchNumber: "CHK-B2-LATER",
      quantityMicro: "5000000",
      unitCostPaise: "26",
      expiresAt: expLater,
      idempotencyKey: generateUuidV7(),
    });

    const list1 = (await inventoryService.listItemsWithBalances(ownerA, outletA1Id)) as {
      items: Array<{
        id: string;
        balance: { onHandMicro: string; weightedAvgCostPaise: string; totalValuePaise: string };
      }>;
    };
    const chkRow = list1.items.find((i) => i.id === chicken.id)!;
    expect(chkRow.balance.onHandMicro).toBe("15000000");
    expect(chkRow.balance.weightedAvgCostPaise).toBe("22");
    expect(chkRow.balance.totalValuePaise).toBe("330000"); // ₹3,300.00

    // Log 10 kg wastage -> FEFO must consume Batch 1 (earlier expiry) completely and mark it DEPLETED!
    await inventoryService.logWastage(ownerA, {
      outletId: outletA1Id,
      itemId: chicken.id,
      quantityMicro: "10000000",
      reason: WastageReasonDto.SPOILED,
      idempotencyKey: generateUuidV7(),
    });

    const batchList = (await inventoryService.listBatches(ownerA, outletA1Id)) as {
      batches: Array<{ batchNumber: string; remainingMicro: string; status: string }>;
    };
    const b1After = batchList.batches.find((b) => b.batchNumber === "CHK-B1-SOON")!;
    const b2After = batchList.batches.find((b) => b.batchNumber === "CHK-B2-LATER")!;
    expect(b1After.remainingMicro).toBe("0");
    expect(b1After.status).toBe("DEPLETED");
    expect(b2After.remainingMicro).toBe("5000000");
    expect(b2After.status).toBe("ACTIVE");

    // DB-Level Ledger Immutability: BOTH UPDATE and DELETE on stock_movements MUST throw PostgreSQL trigger error
    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, async (tx) => {
        await tx.$executeRaw`
          UPDATE public.stock_movements SET delta_micro = 999 WHERE id = ${b1.movementId}::uuid
        `;
      }),
    ).rejects.toThrow(/stock_movements is append-only: UPDATE is forbidden/);

    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, async (tx) => {
        await tx.$executeRaw`
          DELETE FROM public.stock_movements WHERE id = ${b1.movementId}::uuid
        `;
      }),
    ).rejects.toThrow(/stock_movements is append-only: DELETE is forbidden/);

    // Cross-tenant FORCE RLS & cross-outlet isolation
    const bItems = (await inventoryService.listItemsWithBalances(ownerB, outletB1Id)) as {
      items: unknown[];
    };
    expect(bItems.items).toHaveLength(0);

    await expect(
      inventoryService.listItemsWithBalances(
        { ...ownerA, isAllOutlets: false, allowedOutletIds: [outletA2Id] },
        outletA1Id,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it("prevents negative stock under 6-way concurrent deductions and allows negative stock only when explicitly enabled", async () => {
    const coffee = (await inventoryService.createItem(ownerA, {
      sku: "RAW-COFFEE",
      nameI18n: { "en-IN": "Coffee Beans", "hi-IN": "कॉफी बीन्स", "te-IN": "కాఫీ గింజలు" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.GRAM,
      minStockMicro: "1000000",
    })) as { id: string };

    // Opening stock: 5,000 g (5,000,000 micro-g) @ 80 paise/g
    await inventoryService.recordOpeningStock(ownerA, {
      outletId: outletA1Id,
      itemId: coffee.id,
      quantityMicro: "5000000",
      unitCostPaise: "80",
      idempotencyKey: generateUuidV7(),
    });

    // Fire 6 simultaneous concurrent -1,000 g deductions against 5,000 g on hand
    const results = await Promise.allSettled(
      [1, 2, 3, 4, 5, 6].map(() =>
        inventoryService.recordAdjustment(ownerA, {
          outletId: outletA1Id,
          itemId: coffee.id,
          deltaMicro: "-1000000",
          reasonCode: "CONCURRENT_TEST",
          idempotencyKey: generateUuidV7(),
        }),
      ),
    );

    const succeeded = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected");
    expect(succeeded).toHaveLength(5);
    expect(failed).toHaveLength(1);
    expect((failed[0] as PromiseRejectedResult).reason).toBeInstanceOf(BadRequestException);

    // Enable allowNegativeStock explicitly -> negative deduction now succeeds
    await inventoryService.updateNegativeStockSetting(ownerA, { allowNegativeStock: true });
    const negRes = (await inventoryService.recordAdjustment(ownerA, {
      outletId: outletA1Id,
      itemId: coffee.id,
      deltaMicro: "-500000",
      reasonCode: "ALLOWED_NEGATIVE_TEST",
      idempotencyKey: generateUuidV7(),
    })) as { balanceAfterMicro: string };
    expect(negRes.balanceAfterMicro).toBe("-500000");

    // Restore setting to default false
    await inventoryService.updateNegativeStockSetting(ownerA, { allowNegativeStock: false });
  });

  it("verifies physical count approval, inter-outlet in-transit transfer accounting, idempotency, cancellation reversal & ledger reconciliation", async () => {
    const milk = (await inventoryService.createItem(ownerA, {
      sku: "RAW-MILK",
      nameI18n: { "en-IN": "Full Cream Milk", "hi-IN": "फुल क्रीम दूध", "te-IN": "ఫుల్ క్రీమ్ పాలు" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.MILLILITER,
      purchaseUnit: "LITER",
      purchaseToBaseFactor: "1000",
    })) as { id: string };

    // Opening stock at OUT-01: 20 L (20,000,000 micro-ml) @ 6 paise/ml (₹60/L)
    await inventoryService.recordOpeningStock(ownerA, {
      outletId: outletA1Id,
      itemId: milk.id,
      quantityMicro: "20000000",
      unitCostPaise: "6",
      idempotencyKey: generateUuidV7(),
    });

    // Physical stock count reports 18 L (2 L shrinkage) -> approve -> balance becomes 18 L
    const cnt = (await inventoryService.createStockCount(ownerA, {
      outletId: outletA1Id,
      items: [{ itemId: milk.id, countedMicro: "18000000" }],
    })) as { id: string };

    await inventoryService.approveStockCount(ownerA, cnt.id, {
      idempotencyKey: generateUuidV7(),
    });

    // Transfer 1: 5 L from OUT-01 -> OUT-02 (dispatch + idempotent replay + receive + idempotent replay)
    const trf1 = (await inventoryService.createTransfer(ownerA, {
      fromOutletId: outletA1Id,
      toOutletId: outletA2Id,
      items: [{ itemId: milk.id, quantityMicro: "5000000" }],
    })) as { id: string };

    const dispKey1 = generateUuidV7();
    const d1 = (await inventoryService.dispatchTransfer(ownerA, trf1.id, {
      idempotencyKey: dispKey1,
    })) as { idempotentReplay: boolean };
    expect(d1.idempotentReplay).toBe(false);

    const d1Replay = (await inventoryService.dispatchTransfer(ownerA, trf1.id, {
      idempotencyKey: dispKey1,
    })) as { idempotentReplay: boolean };
    expect(d1Replay.idempotentReplay).toBe(true);

    // While in transit: OUT-01 has 13 L on-hand and 5 L in-transit-out!
    const midOut1 = (await inventoryService.listItemsWithBalances(ownerA, outletA1Id)) as {
      items: Array<{ id: string; balance: { onHandMicro: string; inTransitOutMicro: string } }>;
    };
    const milkMid = midOut1.items.find((i) => i.id === milk.id)!;
    expect(milkMid.balance.onHandMicro).toBe("13000000");
    expect(milkMid.balance.inTransitOutMicro).toBe("5000000");

    // Receive Transfer 1 at OUT-02
    const recvKey1 = generateUuidV7();
    const r1 = (await inventoryService.receiveTransfer(ownerA, trf1.id, {
      idempotencyKey: recvKey1,
    })) as { idempotentReplay: boolean };
    expect(r1.idempotentReplay).toBe(false);

    const r1Replay = (await inventoryService.receiveTransfer(ownerA, trf1.id, {
      idempotencyKey: recvKey1,
    })) as { idempotentReplay: boolean };
    expect(r1Replay.idempotentReplay).toBe(true);

    // Cancelling a RECEIVED transfer must fail
    await expect(
      inventoryService.cancelTransfer(ownerA, trf1.id, {
        idempotencyKey: generateUuidV7(),
        reason: "Too late",
      }),
    ).rejects.toThrow(ConflictException);

    // Transfer 2: 3 L dispatched, then CANCELLED in transit -> must restore 3 L to OUT-01 & clear in-transit!
    const trf2 = (await inventoryService.createTransfer(ownerA, {
      fromOutletId: outletA1Id,
      toOutletId: outletA2Id,
      items: [{ itemId: milk.id, quantityMicro: "3000000" }],
    })) as { id: string };

    await inventoryService.dispatchTransfer(ownerA, trf2.id, {
      idempotencyKey: generateUuidV7(),
    });
    await inventoryService.cancelTransfer(ownerA, trf2.id, {
      idempotencyKey: generateUuidV7(),
      reason: "Van breakdown",
    });

    const finalOut1 = (await inventoryService.listItemsWithBalances(ownerA, outletA1Id)) as {
      items: Array<{ id: string; balance: { onHandMicro: string; inTransitOutMicro: string } }>;
    };
    const finalOut2 = (await inventoryService.listItemsWithBalances(ownerA, outletA2Id)) as {
      items: Array<{
        id: string;
        balance: { onHandMicro: string; weightedAvgCostPaise: string };
      }>;
    };
    expect(finalOut1.items.find((i) => i.id === milk.id)!.balance.onHandMicro).toBe("13000000");
    expect(finalOut1.items.find((i) => i.id === milk.id)!.balance.inTransitOutMicro).toBe("0");
    expect(finalOut2.items.find((i) => i.id === milk.id)!.balance.onHandMicro).toBe("5000000");
    expect(finalOut2.items.find((i) => i.id === milk.id)!.balance.weightedAvgCostPaise).toBe("6");

    // Full Ledger Reconciliation on BOTH outlets must report 0 drift!
    const rec1 = (await inventoryService.reconcileOutletBalances(ownerA, outletA1Id)) as {
      isConsistent: boolean;
      discrepancies: unknown[];
    };
    const rec2 = (await inventoryService.reconcileOutletBalances(ownerA, outletA2Id)) as {
      isConsistent: boolean;
      discrepancies: unknown[];
    };
    expect(rec1.isConsistent).toBe(true);
    expect(rec1.discrepancies).toHaveLength(0);
    expect(rec2.isConsistent).toBe(true);
    expect(rec2.discrepancies).toHaveLength(0);
  });
});
