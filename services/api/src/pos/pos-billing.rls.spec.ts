import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { RoleCode, type AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { MenuService } from "../menu/menu.service";
import { OnboardingService } from "../onboarding/onboarding.service";
import { OperationsService } from "../operations/operations.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import { PosBillingService } from "./pos-billing.service";
import { RegisterShiftService } from "./register-shift.service";

/**
 * Live PostgreSQL 16 Milestone 5.2 Test Suite (non-superuser `restaurantos_app`):
 * - Concurrent invoice numbering from 6 simultaneous terminals
 * - GST calculation, discounts, split/partial/failed/unverified UPI & idempotency
 * - Refunds with Manager PIN override & accountability
 * - Cash shift open/movements/blind-count reconciliation
 * - Cross-tenant RLS isolation on orders, bills, payments, refunds & shifts
 */
describe("Live PostgreSQL 16: Milestone 5.2 Concurrent Billing, Payments, Shifts & RLS", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });

  const suffix = `m52-${Date.now()}`;
  let ownerA!: AuthenticatedTenantUser;
  let cashierA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let outletAId = "";
  let outletBId = "";
  let productAId = "";
  let tableAId = "";

  let authService: AuthService;
  let onboardingService: OnboardingService;
  let opsService: OperationsService;
  let menuService: MenuService;
  let shiftService: RegisterShiftService;
  let billingService: PosBillingService;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-m52-rls-jwt-secret-64-chars-minimum-0123456789abcdef0123456";

    const auditLog = new AuditLogService(appPrisma);
    const rateLimiter = new RateLimiterService();
    authService = new AuthService(
      appPrisma,
      rateLimiter,
      auditLog,
      new StructuredLogger(),
    );
    onboardingService = new OnboardingService(appPrisma, auditLog);
    opsService = new OperationsService(appPrisma, auditLog);
    menuService = new MenuService(appPrisma, auditLog);
    shiftService = new RegisterShiftService(appPrisma, auditLog);
    billingService = new PosBillingService(appPrisma, auditLog, rateLimiter);

    const regA = await authService.register({
      restaurantName: `CHAPTER ${suffix}`,
      ownerName: "Ramesh Owner",
      email: `owner.${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "te-IN",
    });
    const regB = await authService.register({
      restaurantName: `Other ${suffix}`,
      ownerName: "Other Owner",
      email: `owner.${suffix}@other.in`,
      password: "OtherPassword@2026",
      preferredLocale: "en-IN",
    });

    ownerA = regA.user;
    ownerB = regB.user;
    outletAId = ownerA.allowedOutletIds[0];
    outletBId = ownerB.allowedOutletIds[0];

    // Set Owner PIN for manager overrides
    await opsService.updateStaffPin(ownerA, ownerA.userId, "9999");

    // Create Cashier A
    await opsService.createStaff(ownerA, {
      fullName: "Suresh Cashier",
      email: `cashier.${suffix}@chapter.in`,
      password: "CashierPassword@2026",
      pin: "1234",
      roleCode: RoleCode.CASHIER,
      outletIds: [outletAId],
      preferredLocale: "hi-IN",
    });
    const loginCashier = await authService.login({
      email: `cashier.${suffix}@chapter.in`,
      password: "CashierPassword@2026",
    });
    cashierA = loginCashier.user;

    // Import sample menu & tables
    await onboardingService.importSampleData(ownerA, outletAId);
    const snap = await menuService.getCatalogSnapshot(ownerA, outletAId);
    const chickenBurger = snap.snapshot.products.find((p) => p.shortCode === "CB1");
    if (!chickenBurger) throw new Error("Sample product CB1 not found");
    productAId = chickenBurger.id; // ₹180 Chicken Burger + 5% GST
    tableAId = snap.snapshot.tables[0].id;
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
      await adminPrisma.refund.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.payment.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.bill.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.kot.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.orderItem.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.order.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.cashMovement.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.registerShift.deleteMany({ where: { tenantId: { in: ids } } });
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

  it("allocates unique sequential invoice numbers under 6 simultaneous concurrent terminal requests", async () => {
    const orderIds: string[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await billingService.createOrder(ownerA, {
        outletId: outletAId,
        idempotencyKey: `conc-ord-${suffix}-${i}`,
        orderType: "TAKEAWAY",
        items: [{ productId: productAId, quantity: 1 }],
      });
      orderIds.push(res.order.id);
    }

    // Fire all 6 finalizeBill calls simultaneously
    const finalized = await Promise.all(
      orderIds.map((id) => billingService.finalizeBill(ownerA, id, {})),
    );

    const invoiceNumbers = finalized.map((f) => f.bill.invoiceNumber);
    const uniqueInvoices = new Set(invoiceNumbers);
    expect(uniqueInvoices.size).toBe(6);

    const seqNums = invoiceNumbers
      .map((inv) => Number(inv.split("/").pop()))
      .sort((a, b) => a - b);
    expect(seqNums).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("enforces payment integrity (unverified UPI, failed retry, split payment, idempotency), refunds & shift reconciliation", async () => {
    // 1. Open Cash Shift with ₹2000 float
    const shift = await shiftService.openShift(cashierA, {
      outletId: outletAId,
      openingFloatRupees: 2000,
    });
    await shiftService.recordCashMovement(cashierA, shift.id, {
      movementType: "CASH_OUT",
      amountRupees: 300,
      reason: "Bought milk and ice",
    });

    // 2. Create Dine-In Order (2x ₹180 = ₹360 + 5% GST = ₹378.00)
    const ord = await billingService.createOrder(cashierA, {
      outletId: outletAId,
      shiftId: shift.id,
      tableId: tableAId,
      idempotencyKey: `pay-ord-${suffix}`,
      orderType: "DINE_IN",
      items: [{ productId: productAId, quantity: 2 }],
    });

    const { bill } = await billingService.finalizeBill(cashierA, ord.order.id, {});
    expect(bill.grandTotalRupees).toBe(378);

    // 3. Unverified UPI & FAILED Card MUST NOT mark bill as PAID
    const pendingUpi = await billingService.capturePayment(cashierA, bill.id, {
      idempotencyKey: `upi-pending-${suffix}`,
      method: "UPI",
      amountRupees: 378,
      verificationStatus: "PENDING_CONFIRMATION",
    });
    expect(pendingUpi.bill.status).toBe("UNPAID");

    const failedCard = await billingService.capturePayment(cashierA, bill.id, {
      idempotencyKey: `card-fail-${suffix}`,
      method: "CARD",
      amountRupees: 378,
      verificationStatus: "FAILED",
    });
    expect(failedCard.bill.status).toBe("UNPAID");

    // 4. Split Payment: ₹200 Cash (idempotent replay check) + ₹178 Confirmed UPI
    const cashKey = `cash-part-${suffix}`;
    const part1 = await billingService.capturePayment(cashierA, bill.id, {
      idempotencyKey: cashKey,
      method: "CASH",
      amountRupees: 200,
      shiftId: shift.id,
    });
    expect(part1.bill.status).toBe("PARTIAL");

    const replay = await billingService.capturePayment(cashierA, bill.id, {
      idempotencyKey: cashKey,
      method: "CASH",
      amountRupees: 200,
      shiftId: shift.id,
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.bill.status).toBe("PARTIAL");

    const part2 = await billingService.capturePayment(cashierA, bill.id, {
      idempotencyKey: `upi-confirmed-${suffix}`,
      method: "UPI",
      amountRupees: 178,
      verificationStatus: "MANUAL_CONFIRMED",
      referenceNumber: "UTR41234567890",
    });
    expect(part2.bill.status).toBe("PAID");

    // 5. Refund: Cashier without Manager PIN is rejected; with Manager PIN succeeds
    await expect(
      billingService.refundBill(cashierA, bill.id, {
        amountRupees: 50,
        method: "CASH",
        reason: "Item delayed",
      }),
    ).rejects.toThrow(ForbiddenException);

    const refund = await billingService.refundBill(cashierA, bill.id, {
      amountRupees: 50,
      method: "CASH",
      reason: "Customer complaint",
      managerOverridePin: "9999",
    });
    expect(refund.approvedBy).toBe(ownerA.userId);
    expect(refund.processedBy).toBe(cashierA.userId);

    // 6. Close Shift: Expected Cash = 2000 (float) + 200 (cash sale) - 300 (cash out) - 50 (cash refund) = 1850
    await expect(
      shiftService.closeShift(cashierA, shift.id, { actualCashRupees: 1840 }),
    ).rejects.toThrow(BadRequestException); // Missing variance note!

    const closed = await shiftService.closeShift(cashierA, shift.id, {
      actualCashRupees: 1840,
      varianceNote: "₹10 coin shortage",
    });
    expect(closed.expectedCashRupees).toBe(1850);
    expect(closed.varianceRupees).toBe(-10);

    // 7. Cross-tenant RLS isolation: Tenant B sees 0 of Tenant A's financial records
    expect(await shiftService.listShifts(ownerB, outletBId)).toHaveLength(0);
    expect(await billingService.listRecentOrders(ownerB, outletBId)).toHaveLength(0);
    const bBills = await withTenantContext(appPrisma, ownerB.tenantId, (tx) =>
      tx.bill.findMany(),
    );
    expect(bBills).toHaveLength(0);
  });
});
