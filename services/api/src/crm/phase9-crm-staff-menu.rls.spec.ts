import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { MenuSchedulesService } from "../menu/menu-schedules.service";
import { OnboardingService } from "../onboarding/onboarding.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import { StaffOpsService } from "../staff-ops/staff-ops.service";
import { CrmService } from "./crm.service";

/**
 * Live PostgreSQL 16 Phase 9 Integration & Security Suite:
 * - CRM & Loyalty: customer profiles, referrals, earn/redeem idempotency, birthday bonus, feedback, consent-only campaigns
 * - Staff Ops: attendance clock-in/out + double clock-in guard, leave approval, rosters, tasks, compensation & payroll CSV
 * - Menu Enhancements: time-based schedules, bulk menu import/export CSV, outlet menu duplication
 * - FORCE RLS cross-tenant isolation, outlet denial & append-only loyalty_transactions DB trigger
 */
describe("Live PostgreSQL 16: Phase 9 CRM, Loyalty, Extended Staff Ops & Menu Schedules", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const suffix = `p9-${Date.now()}`;

  let authService!: AuthService;
  let onboardingService!: OnboardingService;
  let crmService!: CrmService;
  let staffOpsService!: StaffOpsService;
  let menuSchedulesService!: MenuSchedulesService;

  let ownerA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let outletAId = "";
  let cust1Id = "";
  let cust1TxnId = "";

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-p9-jwt-secret-64-chars-minimum-0123456789abcdef0123456789ab";

    const logger = new StructuredLogger();
    const rateLimiter = new RateLimiterService();
    const auditLog = new AuditLogService(appPrisma);

    authService = new AuthService(appPrisma, rateLimiter, auditLog, logger);
    onboardingService = new OnboardingService(appPrisma, auditLog);
    crmService = new CrmService(appPrisma, auditLog);
    staffOpsService = new StaffOpsService(appPrisma, auditLog);
    menuSchedulesService = new MenuSchedulesService(appPrisma, auditLog);

    const regA = await authService.register({
      restaurantName: `CHAPTER CRM ${suffix}`,
      ownerName: "Ramesh",
      email: `ramesh.${suffix}@chapter.in`,
      password: "ChapterPassword@2026",
      preferredLocale: "te-IN",
    });
    const regB = await authService.register({
      restaurantName: `Rival CRM ${suffix}`,
      ownerName: "Vikram",
      email: `vikram.${suffix}@rival.in`,
      password: "RivalPassword@2026",
      preferredLocale: "hi-IN",
    });

    ownerA = regA.user;
    ownerB = regB.user;
    outletAId = ownerA.allowedOutletIds[0];
    await onboardingService.importSampleData(ownerA, outletAId);
  });

  afterAll(async () => {
    const ids = [ownerA?.tenantId, ownerB?.tenantId].filter(Boolean);
    if (ids.length > 0) {
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.loyalty_transactions DISABLE TRIGGER trg_prevent_loyalty_transactions_mutation`,
      );
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.notification_logs DISABLE TRIGGER trg_prevent_notification_logs_delete`,
      );

      await adminPrisma.notificationLog.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.crmCampaign.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.customerFeedback.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.loyaltyTransaction.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.loyaltyProgram.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.customerProfile.deleteMany({ where: { tenantId: { in: ids } } });

      await adminPrisma.staffTask.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.staffShiftRoster.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.staffLeaveRequest.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.staffAttendance.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.menuSchedule.deleteMany({ where: { tenantId: { in: ids } } });

      await adminPrisma.outletProductOverride.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.product.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.category.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.diningTable.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.kitchenStation.deleteMany({ where: { tenantId: { in: ids } } });
      await adminPrisma.taxGroup.deleteMany({ where: { tenantId: { in: ids } } });

      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.loyalty_transactions ENABLE TRIGGER trg_prevent_loyalty_transactions_mutation`,
      );
      await adminPrisma.$executeRawUnsafe(
        `ALTER TABLE public.notification_logs ENABLE TRIGGER trg_prevent_notification_logs_delete`,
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

  it("1. CRM & Loyalty: referrals, earn/redeem idempotency, birthday bonus, feedback & consent-only campaigns", async () => {
    await crmService.upsertLoyaltyProgram(ownerA, {
      pointsPer100Rupees: 10,
      paisePerPointRedeem: 100, // ₹1 per point
      minRedeemPoints: 50,
      birthdayBonusPoints: 100,
      referralBonusPoints: 100,
    });

    // Customer 1 with marketingConsent = true
    const c1 = (await crmService.upsertCustomer(ownerA, {
      name: "Lakshmi Narayana",
      phone: "9848000001",
      marketingConsent: true,
      whatsappOptIn: true,
    })) as { customer: { id: string; referralCode: string } };
    cust1Id = c1.customer.id;
    expect(c1.customer.referralCode).toMatch(/^REF-/);

    // Customer 2 with marketingConsent = false, referred by Customer 1 -> awards 100 referral pts to Customer 1
    const c2 = (await crmService.upsertCustomer(ownerA, {
      name: "Suresh Babu",
      phone: "9848000002",
      marketingConsent: false,
      referredByCode: c1.customer.referralCode,
    })) as { referralAwarded: boolean };
    expect(c2.referralAwarded).toBe(true);

    // Earn points on ₹2,000 spend (200000 paise -> 200 pts -> total 300 pts, tier SILVER)
    const earnKey = generateUuidV7();
    const earn = (await crmService.earnLoyaltyPoints(ownerA, cust1Id, {
      netSpendPaise: "200000",
      idempotencyKey: earnKey,
    })) as {
      transaction: { id: string; pointsDelta: number };
      balanceAfter: number;
      membershipTier: string;
      idempotentReplay: boolean;
    };
    expect(earn.idempotentReplay).toBe(false);
    expect(earn.transaction.pointsDelta).toBe(200);
    expect(earn.balanceAfter).toBe(300);
    expect(earn.membershipTier).toBe("SILVER");
    cust1TxnId = earn.transaction.id;

    // Duplicate earn idempotency replay does not double-award
    const earnReplay = (await crmService.earnLoyaltyPoints(ownerA, cust1Id, {
      netSpendPaise: "200000",
      idempotencyKey: earnKey,
    })) as { idempotentReplay: boolean };
    expect(earnReplay.idempotentReplay).toBe(true);

    // Reject redemption below minimum (50 pts)
    await expect(
      crmService.redeemLoyaltyPoints(ownerA, cust1Id, {
        pointsToRedeem: 10,
        idempotencyKey: generateUuidV7(),
      }),
    ).rejects.toThrow(BadRequestException);

    // Valid redemption (60 pts -> ₹60 discount, balance = 240)
    const red = (await crmService.redeemLoyaltyPoints(ownerA, cust1Id, {
      pointsToRedeem: 60,
      idempotencyKey: generateUuidV7(),
    })) as { discountPaise: string; balanceAfter: number };
    expect(red.discountPaise).toBe("6000");
    expect(red.balanceAfter).toBe(240);

    // Birthday bonus is idempotent per year
    const bd1 = (await crmService.awardBirthdayBonus(ownerA, cust1Id)) as {
      alreadyAwardedThisYear: boolean;
    };
    const bd2 = (await crmService.awardBirthdayBonus(ownerA, cust1Id)) as {
      alreadyAwardedThisYear: boolean;
    };
    expect(bd1.alreadyAwardedThisYear).toBe(false);
    expect(bd2.alreadyAwardedThisYear).toBe(true);

    // Feedback
    await crmService.recordFeedback(ownerA, {
      outletId: outletAId,
      customerId: cust1Id,
      rating: 5,
      comment: "Best filter coffee in Gudivada!",
    });

    // Consent campaign MUST only target Customer 1 (marketingConsent=true), NOT Customer 2
    const camp = (await crmService.launchCampaign(ownerA, {
      name: "Weekend Coffee Offer",
      channel: "WHATSAPP",
      segmentFilter: "ALL",
      messageTemplate: "Enjoy 15% off this weekend!",
    })) as { consentedRecipients: number };
    expect(camp.consentedRecipients).toBe(1);
  });

  it("2. Staff Ops: attendance clock-in/out, leave approval, rosters, tasks, compensation & payroll CSV", async () => {
    const ci = (await staffOpsService.clockIn(ownerA, { outletId: outletAId })) as {
      attendance: { id: string; status: string };
    };
    expect(ci.attendance.status).toBe("CLOCKED_IN");

    // Duplicate clock-in blocked
    await expect(
      staffOpsService.clockIn(ownerA, { outletId: outletAId }),
    ).rejects.toThrow(ConflictException);

    const co = (await staffOpsService.clockOut(ownerA, { outletId: outletAId })) as {
      attendance: { status: string; workedMinutes: number };
    };
    expect(co.attendance.status).toBe("CLOCKED_OUT");
    expect(co.attendance.workedMinutes).toBeGreaterThanOrEqual(1);

    // Leave request + approval
    const lv = (await staffOpsService.createLeaveRequest(ownerA, {
      outletId: outletAId,
      leaveType: "CASUAL",
      fromDate: "2026-12-15",
      toDate: "2026-12-16",
      reason: "Family function",
    })) as { leave: { id: string } };
    const rev = (await staffOpsService.reviewLeaveRequest(ownerA, lv.leave.id, {
      status: "APPROVED",
      reviewNotes: "Approved by owner",
    })) as { leave: { status: string } };
    expect(rev.leave.status).toBe("APPROVED");

    // Shift roster & staff task
    await staffOpsService.createShiftRoster(ownerA, {
      outletId: outletAId,
      userId: ownerA.userId,
      shiftDate: "2026-12-10",
      startTime: "09:00",
      endTime: "18:00",
      roleLabel: "Store Manager",
    });

    const tk = (await staffOpsService.createTask(ownerA, {
      outletId: outletAId,
      assignedToUserId: ownerA.userId,
      title: "Verify opening cash float",
    })) as { task: { id: string } };
    const tkDone = (await staffOpsService.updateTaskStatus(ownerA, tk.task.id, {
      status: "DONE",
    })) as { task: { status: string } };
    expect(tkDone.task.status).toBe("DONE");

    // Set hourly compensation -> payroll summary & CSV
    await staffOpsService.updateCompensation(ownerA, ownerA.userId, {
      hourlyRatePaise: "20000", // ₹200/hr
    });
    const pay = (await staffOpsService.getPayrollSummary(ownerA, outletAId)) as {
      payroll: Array<{ userId: string; daysPresent: number; estimatedPayPaise: string }>;
    };
    const ownerRow = pay.payroll.find((r) => r.userId === ownerA.userId);
    expect(ownerRow?.daysPresent).toBeGreaterThanOrEqual(1);
    expect(Number(ownerRow?.estimatedPayPaise)).toBeGreaterThan(0);

    const csv = await staffOpsService.exportPayrollCsv(ownerA, outletAId);
    expect(csv.csv).toContain("EstimatedPayINR");
    expect(csv.csv).toContain("Ramesh");
  });

  it("3. Menu Schedules, Bulk Menu CSV Import/Export", async () => {
    const sch = (await menuSchedulesService.createSchedule(ownerA, {
      outletId: outletAId,
      name: "Happy Hour Coffee",
      scheduleType: "HAPPY_HOUR",
      startTime: "16:00",
      endTime: "19:00",
      discountBps: 1500,
    })) as { schedule: { id: string; name: string } };
    expect(sch.schedule.name).toBe("Happy Hour Coffee");

    const imp = await menuSchedulesService.bulkImportMenu(ownerA, {
      rows: [
        {
          categoryName: "Seasonal Specials",
          nameEn: "Mango Lassi",
          nameHi: "मैंगो लस्सी",
          nameTe: "మామిడి లస్సీ",
          shortCode: "ML1",
          basePricePaise: 14000,
          foodType: "VEG",
        },
      ],
    });
    expect(imp.imported).toBe(1);
    expect(imp.failed).toBe(0);

    const exported = await menuSchedulesService.exportMenuCsv(ownerA);
    expect(exported.csv).toContain("Mango Lassi");
    expect(exported.csv).toContain("మామిడి లస్సీ");
  });

  it("4. Enforces FORCE RLS cross-tenant isolation, outlet denial & append-only loyalty_transactions trigger", async () => {
    // Tenant B sees 0 customers from Tenant A
    const tenantBCustomers = (await crmService.listCustomers(ownerB, {})) as {
      customers: unknown[];
    };
    expect(tenantBCustomers.customers.length).toBe(0);

    // Outlet-restricted user rejected from unauthorized outlet
    const restricted: AuthenticatedTenantUser = {
      ...ownerA,
      isAllOutlets: false,
      allowedOutletIds: [],
    };
    await expect(
      staffOpsService.listAttendance(restricted, outletAId),
    ).rejects.toThrow(ForbiddenException);

    // DB-level BEFORE UPDATE OR DELETE trigger blocks tampering with loyalty_transactions
    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
        tx.$executeRawUnsafe(
          `DELETE FROM loyalty_transactions WHERE id = $1::uuid`,
          cust1TxnId,
        ),
      ),
    ).rejects.toThrow(/append-only/i);

    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
        tx.$executeRawUnsafe(
          `UPDATE loyalty_transactions SET points_delta = 9999 WHERE id = $1::uuid`,
          cust1TxnId,
        ),
      ),
    ).rejects.toThrow(/append-only/i);
  });
});
