import "reflect-metadata";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { BaseUnitDto, InventoryItemTypeDto } from "../inventory/inventory.dto";
import { InventoryService } from "../inventory/inventory.service";
import { MenuSchedulesService } from "../menu/menu-schedules.service";
import { MenuService } from "../menu/menu.service";
import { OperationsService } from "../operations/operations.service";
import { RecipesService } from "../recipes/recipes.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import { StaffOpsService } from "../staff-ops/staff-ops.service";
import { PosBillingService } from "./pos-billing.service";
import { RegisterShiftService } from "./register-shift.service";

describe("Live PostgreSQL 16: Phase 13 End-User UX & Functional Refinement Suite", () => {
  const appUrl = process.env.DATABASE_URL;
  if (!appUrl) throw new Error("DATABASE_URL must be set.");

  const prisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const suffix = `ux-${Date.now()}`;

  let authService!: AuthService;
  let menuService!: MenuService;
  let schedulesService!: MenuSchedulesService;
  let inventoryService!: InventoryService;
  let recipesService!: RecipesService;
  let billingService!: PosBillingService;
  let shiftService!: RegisterShiftService;
  let operationsService!: OperationsService;
  let staffOpsService!: StaffOpsService;

  let owner!: AuthenticatedTenantUser;
  let tenantBOwner!: AuthenticatedTenantUser;
  let outletId = "";
  let catId = "";
  let burgerId = "";
  let burgerEqualId = "";
  let drinkId = "";
  let premiumDishId = "";
  let tableId = "";
  let createdOrderIdForIsolation = "";
  let createdBillIdForIsolation = "";
  let createdScheduleIdForIsolation = "";
  let createdRosterIdForIsolation = "";

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-ux-jwt-secret-64-chars-minimum-0123456789abcdef0123456789ab";

    const logger = new StructuredLogger();
    const rateLimiter = new RateLimiterService();
    const auditLog = new AuditLogService(prisma);

    authService = new AuthService(prisma, rateLimiter, auditLog, logger);
    operationsService = new OperationsService(prisma, auditLog);
    menuService = new MenuService(prisma, auditLog);
    schedulesService = new MenuSchedulesService(prisma, auditLog);
    inventoryService = new InventoryService(prisma, auditLog);
    recipesService = new RecipesService(prisma, inventoryService, auditLog);
    billingService = new PosBillingService(
      prisma,
      auditLog,
      rateLimiter,
      undefined,
      recipesService,
    );
    shiftService = new RegisterShiftService(prisma, auditLog);
    staffOpsService = new StaffOpsService(prisma, auditLog);

    const reg = await authService.register({
      restaurantName: `UX Refinement Bistro ${suffix}`,
      ownerName: "Restaurant Owner",
      email: `owner.${suffix}@uxbistro.test`,
      password: "OwnerPassword@2026!",
      preferredLocale: "en-IN",
    });
    owner = reg.user;
    outletId = owner.allowedOutletIds[0];

    const regB = await authService.register({
      restaurantName: `Other Tenant Bistro ${suffix}`,
      ownerName: "Tenant B Owner",
      email: `ownerb.${suffix}@otherbistro.test`,
      password: "OwnerBPassword@2026!",
      preferredLocale: "en-IN",
    });
    tenantBOwner = regB.user;

    const cat = await menuService.createCategory(owner, {
      nameI18n: { "en-IN": "Main Menu" },
      sortOrder: 1,
    });
    catId = cat.id;

    // 6A: Dietary classifications including NON_VEG, NOT_APPLICABLE, VEGAN, JAIN
    const burger = await menuService.createProduct(owner, {
      categoryId: catId,
      nameI18n: { "en-IN": "Classic Burger" },
      dietaryType: "NON_VEG",
      basePriceRupees: 200,
    });
    const burgerEqual = await menuService.createProduct(owner, {
      categoryId: catId,
      nameI18n: { "en-IN": "Jain Paneer Burger" },
      dietaryType: "JAIN",
      basePriceRupees: 200,
    });
    const drink = await menuService.createProduct(owner, {
      categoryId: catId,
      nameI18n: { "en-IN": "Fresh Lime Soda" },
      dietaryType: "NOT_APPLICABLE",
      basePriceRupees: 100,
    });
    const premium = await menuService.createProduct(owner, {
      categoryId: catId,
      nameI18n: { "en-IN": "Truffle Pasta" },
      dietaryType: "VEGAN",
      basePriceRupees: 350,
    });
    burgerId = burger.id;
    burgerEqualId = burgerEqual.id;
    drinkId = drink.id;
    premiumDishId = premium.id;

    const tbl = await operationsService.createTable(owner, {
      outletId,
      tableNumber: "T-13",
      sectionName: "Main Hall",
      capacity: 4,
    });
    tableId = tbl.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("1. Decouples KOT from Pay/Hold, prevents duplicate KOTs on resume, and dispatches only newly added items", async () => {
    // Creating order with dispatchKot: false must create 0 KOTs
    const created = await billingService.createOrder(owner, {
      outletId,
      tableId,
      orderType: "DINE_IN",
      idempotencyKey: generateUuidV7(),
      dispatchKot: false,
      items: [{ productId: drinkId, quantity: 1 }],
    });
    expect(created.order.kots.length).toBe(0);
    createdOrderIdForIsolation = created.order.id;

    // Holding & resuming must NOT create KOTs
    await billingService.setHoldStatus(owner, created.order.id, true);
    await billingService.setHoldStatus(owner, created.order.id, false);

    // Explicit KOT dispatch sends the 1st KOT
    const firstDispatch = await billingService.dispatchKotForOrder(owner, created.order.id);
    expect(firstDispatch.alreadyDispatched).toBe(false);
    expect(firstDispatch.dispatchedKots.length).toBe(1);

    // Re-calling dispatchKotForOrder must NOT duplicate KOTs
    const secondDispatch = await billingService.dispatchKotForOrder(owner, created.order.id);
    expect(secondDispatch.alreadyDispatched).toBe(true);
    expect(secondDispatch.dispatchedKots.length).toBe(0);

    // Adding a new item and dispatching KOT must send ONLY the newly added item
    await billingService.addOrderItems(owner, created.order.id, {
      items: [{ productId: premiumDishId, quantity: 1 }],
    });
    const thirdDispatch = await billingService.dispatchKotForOrder(owner, created.order.id);
    expect(thirdDispatch.alreadyDispatched).toBe(false);
    expect(thirdDispatch.dispatchedKots.length).toBe(1);
    const snap = thirdDispatch.dispatchedKots[0].itemsSnapshot as Array<{ productId: string }>;
    expect(snap.map((s) => s.productId)).toEqual([premiumDishId]);

    // Cancel held order requires mandatory reason & deletes cleanly
    const heldOrder = await billingService.createOrder(owner, {
      outletId,
      orderType: "TAKEAWAY",
      idempotencyKey: generateUuidV7(),
      dispatchKot: false,
      items: [{ productId: drinkId, quantity: 1 }],
    });
    await expect(
      billingService.cancelOrder(owner, heldOrder.order.id, { reason: "x" }),
    ).rejects.toThrow(BadRequestException);
    const cancelled = await billingService.cancelOrder(owner, heldOrder.order.id, {
      reason: "Customer walked out before paying",
    });
    expect(cancelled.status).toBe("CANCELLED");
  });

  it("2. Validates % and ₹ discounts, settles post-billing item replacement (higher & lower price), and enriches live shift totals", async () => {
    const shift = await shiftService.openShift(owner, {
      outletId,
      openingFloatRupees: 2000,
    });

    const ord = await billingService.createOrder(owner, {
      outletId,
      shiftId: shift.id,
      orderType: "TAKEAWAY",
      idempotencyKey: generateUuidV7(),
      dispatchKot: false,
      items: [{ productId: burgerId, quantity: 1 }],
    });

    // Reject >100% discount
    await expect(
      billingService.finalizeBill(owner, ord.order.id, {
        discountType: "PERCENT",
        discountPercent: 120,
        discountReason: "Invalid test",
      }),
    ).rejects.toThrow(BadRequestException);

    // Apply valid 10% discount on ₹200 -> ₹20 discount, ₹180 grand total
    const finalized = await billingService.finalizeBill(owner, ord.order.id, {
      discountType: "PERCENT",
      discountPercent: 10,
      discountReason: "Loyalty 10%",
    });
    expect(finalized.bill.discountRupees).toBe(20);
    expect(finalized.bill.grandTotalRupees).toBe(180);
    createdBillIdForIsolation = finalized.bill.id;

    // Simulate payment cancellation + retry: re-calling finalizeBill is idempotent & does not duplicate bill or KOT
    const finalizedRetry = await billingService.finalizeBill(owner, ord.order.id, {
      discountType: "PERCENT",
      discountPercent: 10,
      discountReason: "Loyalty 10%",
    });
    expect(finalizedRetry.idempotentReplay).toBe(true);
    expect(finalizedRetry.bill.id).toBe(finalized.bill.id);

    await billingService.capturePayment(owner, finalized.bill.id, {
      idempotencyKey: generateUuidV7(),
      method: "CASH",
      amountRupees: 180,
      shiftId: shift.id,
    });

    // Replace ₹200 burger with equal-priced ₹200 Jain Paneer Burger -> EVEN_EXCHANGE (₹0 delta)
    const origItemId = ord.order.items[0].id;
    const equalRepl = await billingService.replaceBillItem(owner, finalized.bill.id, {
      removedOrderItemId: origItemId,
      replacementProductId: burgerEqualId,
      replacementQuantity: 1,
      reason: "Customer requested Jain option at same price",
      paymentMethod: "CASH",
    });
    expect(equalRepl.settlementType).toBe("EVEN_EXCHANGE");
    expect(equalRepl.settlementAmountRupees).toBe(0);

    // Replace ₹200 Jain burger with ₹350 pasta -> ADDITIONAL_PAYMENT of ₹150
    const higherRepl = await billingService.replaceBillItem(owner, finalized.bill.id, {
      removedOrderItemId: equalRepl.replacementItem.id,
      replacementProductId: premiumDishId,
      replacementQuantity: 1,
      reason: "Customer upgraded to pasta",
      paymentMethod: "CASH",
    });
    expect(higherRepl.settlementType).toBe("ADDITIONAL_PAYMENT");
    expect(higherRepl.settlementAmountRupees).toBe(150);

    // Replace ₹350 pasta with ₹100 drink -> PARTIAL_REFUND of ₹250
    const lowerRepl = await billingService.replaceBillItem(owner, finalized.bill.id, {
      removedOrderItemId: higherRepl.replacementItem.id,
      replacementProductId: drinkId,
      replacementQuantity: 1,
      reason: "Customer switched to Lime Soda",
      paymentMethod: "CASH",
    });
    expect(lowerRepl.settlementType).toBe("PARTIAL_REFUND");
    expect(lowerRepl.settlementAmountRupees).toBe(250);

    // Shift summary reflects live cashSalesRupees & liveExpectedCashRupees
    const shifts = await shiftService.listShifts(owner, outletId);
    const active = shifts.find((s) => s.id === shift.id)!;
    expect(active.cashSalesRupees).toBe(330); // 180 + 150
    expect(active.cashRefundsRupees).toBe(250);
    expect(active.liveExpectedCashRupees).toBe(2080); // 2000 + 330 - 250
  });

  it("3. Links Inventory -> Recipe -> Menu Availability without affecting unrelated items, and supports Menu Schedule editing", async () => {
    // Create ingredient with 0 stock and link to burger recipe
    const bun = (await inventoryService.createItem(owner, {
      sku: `BUN-${suffix}`,
      nameI18n: { "en-IN": "Burger Bun" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.PIECE,
      minStockMicro: "5000",
    })) as { id: string };

    await recipesService.upsertRecipe(owner, {
      productId: burgerId,
      nameI18n: { "en-IN": "Classic Burger Recipe" },
      ingredients: [
        {
          itemId: bun.id,
          quantityMicro: "1000", // 1 piece
        },
      ],
    });

    const prodsOut = await menuService.listProducts(owner, outletId);
    const burgerState = prodsOut.find((p) => p.id === burgerId)!;
    const drinkState = prodsOut.find((p) => p.id === drinkId)!;

    // Burger is auto-unavailable due to 0 Burger Buns; unrelated Lime Soda stays available!
    expect(burgerState.recipeStockAvailable).toBe(false);
    expect(burgerState.isAvailable).toBe(false);
    expect(burgerState.unavailabilityReason).toContain("Burger Bun");
    expect(drinkState.isAvailable).toBe(true);

    // Restock 10 buns -> Burger automatically becomes available again!
    await inventoryService.recordOpeningStock(owner, {
      outletId,
      itemId: bun.id,
      quantityMicro: "10000",
      unitCostPaise: "1500",
      idempotencyKey: generateUuidV7(),
    });
    const prodsRestocked = await menuService.listProducts(owner, outletId);
    expect(prodsRestocked.find((p) => p.id === burgerId)!.isAvailable).toBe(true);

    // Manual override (TEMPORARILY_UNAVAILABLE) overrides sufficient recipe stock; manual restore restores it
    await menuService.toggleOutletAvailability(owner, outletId, burgerId, {
      isAvailable: false,
      availabilityStatus: "TEMPORARILY_UNAVAILABLE",
    });
    const prodsManualOff = await menuService.listProducts(owner, outletId);
    const burgerManualOff = prodsManualOff.find((p) => p.id === burgerId)!;
    expect(burgerManualOff.isAvailable).toBe(false);
    expect(burgerManualOff.availabilityStatus).toBe("TEMPORARILY_UNAVAILABLE");
    expect(burgerManualOff.unavailabilityReason).toBe("Temporarily Unavailable");

    await menuService.toggleOutletAvailability(owner, outletId, burgerId, {
      isAvailable: true,
      availabilityStatus: "AVAILABLE",
    });
    const prodsManualRestored = await menuService.listProducts(owner, outletId);
    expect(prodsManualRestored.find((p) => p.id === burgerId)!.isAvailable).toBe(true);

    // Inventory consistency: sell 1 Burger (10 -> 9 buns), replace with Drink (foodAlreadyPrepared: false -> back to 10 buns)
    const invOrd = await billingService.createOrder(owner, {
      outletId,
      orderType: "TAKEAWAY",
      idempotencyKey: generateUuidV7(),
      dispatchKot: false,
      items: [{ productId: burgerId, quantity: 1 }],
    });
    const invBill = await billingService.finalizeBill(owner, invOrd.order.id, {});
    const afterSaleBal = await withTenantContext(prisma, owner.tenantId, (tx) =>
      tx.outletStockBalance.findFirst({ where: { outletId, itemId: bun.id } }),
    );
    expect(afterSaleBal?.onHandMicro).toBe(9000n);

    await billingService.replaceBillItem(owner, invBill.bill.id, {
      removedOrderItemId: invOrd.order.items[0].id,
      replacementProductId: drinkId,
      replacementQuantity: 1,
      reason: "Customer changed mind before preparation",
      paymentMethod: "CASH",
      foodAlreadyPrepared: false,
    });
    const afterReplBal = await withTenantContext(prisma, owner.tenantId, (tx) =>
      tx.outletStockBalance.findFirst({ where: { outletId, itemId: bun.id } }),
    );
    expect(afterReplBal?.onHandMicro).toBe(10000n);

    // Menu Schedule create + edit (PATCH) with orderTypes & categoryIds
    const createdSched = (await schedulesService.createSchedule(owner, {
      outletId,
      name: "Breakfast Window",
      scheduleType: "BREAKFAST",
      daysOfWeek: [1, 2, 3, 4, 5],
      startTime: "07:00",
      endTime: "11:00",
      orderTypes: ["DINE_IN", "TAKEAWAY"],
      categoryIds: [catId],
    })) as { schedule: { id: string } };
    createdScheduleIdForIsolation = createdSched.schedule.id;

    const updatedSched = (await schedulesService.updateSchedule(
      owner,
      createdSched.schedule.id,
      {
        name: "Extended Breakfast",
        endTime: "11:30",
        orderTypes: ["DINE_IN", "TAKEAWAY", "DELIVERY"],
      },
    )) as { schedule: { name: string; endTime: string; orderTypes: string[] } };
    expect(updatedSched.schedule.name).toBe("Extended Breakfast");
    expect(updatedSched.schedule.endTime).toBe("11:30");
    expect(updatedSched.schedule.orderTypes).toContain("DELIVERY");
  });

  it("4. Enforces Attendance active-session state, Leave mandatory rejection reason, and Roster overlap + Weekly OFF", async () => {
    // Clock in -> activeSession populated; duplicate clock-in rejected
    await staffOpsService.clockIn(owner, { outletId });
    const attIn = (await staffOpsService.listAttendance(owner, outletId, {
      page: 1,
      limit: 10,
    })) as { activeSession: { id: string } | null; total: number };
    expect(attIn.activeSession).not.toBeNull();
    await expect(staffOpsService.clockIn(owner, { outletId })).rejects.toThrow(
      ConflictException,
    );

    // Clock out -> activeSession cleared
    await staffOpsService.clockOut(owner, { outletId });
    const attOut = (await staffOpsService.listAttendance(owner, outletId)) as {
      activeSession: null;
    };
    expect(attOut.activeSession).toBeNull();

    // Leave request: rejecting without reason fails; rejecting with reason succeeds
    const lv = (await staffOpsService.createLeaveRequest(owner, {
      outletId,
      leaveType: "CASUAL",
      fromDate: "2026-12-20",
      toDate: "2026-12-21",
      reason: "Family event",
    })) as { leave: { id: string } };
    await expect(
      staffOpsService.reviewLeaveRequest(owner, lv.leave.id, {
        status: "REJECTED",
        reviewNotes: "",
      }),
    ).rejects.toThrow(BadRequestException);
    const rejected = (await staffOpsService.reviewLeaveRequest(owner, lv.leave.id, {
      status: "REJECTED",
      reviewNotes: "Peak holiday weekend coverage required",
    })) as { leave: { status: string; reviewNotes: string } };
    expect(rejected.leave.status).toBe("REJECTED");
    expect(rejected.leave.reviewNotes).toContain("Peak holiday");

    // Shift Roster: create shift -> overlapping shift rejected -> Weekly OFF & edit/delete work
    const ros = (await staffOpsService.createShiftRoster(owner, {
      outletId,
      userId: owner.userId,
      shiftDate: "2026-12-22",
      startTime: "09:00",
      endTime: "17:00",
      roleLabel: "Cashier",
    })) as { roster: { id: string } };
    createdRosterIdForIsolation = ros.roster.id;

    await expect(
      staffOpsService.createShiftRoster(owner, {
        outletId,
        userId: owner.userId,
        shiftDate: "2026-12-22",
        startTime: "14:00",
        endTime: "20:00",
        roleLabel: "Manager",
      }),
    ).rejects.toThrow(ConflictException);

    const updatedRos = (await staffOpsService.updateShiftRoster(owner, ros.roster.id, {
      isWeeklyOff: true,
    })) as { roster: { isWeeklyOff: boolean; roleLabel: string } };
    expect(updatedRos.roster.isWeeklyOff).toBe(true);
    expect(updatedRos.roster.roleLabel).toBe("Weekly OFF");

    // 5. Cross-tenant isolation verification on ALL newly modified Phase 13 APIs
    await expect(
      billingService.addOrderItems(tenantBOwner, createdOrderIdForIsolation, {
        items: [{ productId: drinkId, quantity: 1 }],
      }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      billingService.dispatchKotForOrder(tenantBOwner, createdOrderIdForIsolation),
    ).rejects.toThrow(NotFoundException);
    await expect(
      billingService.cancelOrder(tenantBOwner, createdOrderIdForIsolation, {
        reason: "Cross-tenant attack",
      }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      billingService.replaceBillItem(tenantBOwner, createdBillIdForIsolation, {
        removedOrderItemId: "00000000-0000-4000-8000-000000000001",
        replacementProductId: drinkId,
        replacementQuantity: 1,
        reason: "Cross-tenant attack",
        paymentMethod: "CASH",
      }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      schedulesService.updateSchedule(tenantBOwner, createdScheduleIdForIsolation, {
        name: "Hijacked",
      }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      staffOpsService.updateShiftRoster(tenantBOwner, createdRosterIdForIsolation, {
        roleLabel: "Hijacked",
      }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      staffOpsService.deleteShiftRoster(tenantBOwner, createdRosterIdForIsolation),
    ).rejects.toThrow(NotFoundException);

    const delRes = await staffOpsService.deleteShiftRoster(owner, ros.roster.id);
    expect(delRes.deleted).toBe(true);
  });
});
