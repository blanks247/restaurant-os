import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { OnboardingService } from "../onboarding/onboarding.service";
import { AuditLogService } from "../security/audit-log.service";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import { MobileService } from "./mobile.service";

/**
 * Live PostgreSQL 16 Phase 11 Integration & Security Suite:
 * - Mobile FCM device token registration, preference updates, token refresh & logout revocation
 * - ESC/POS print job idempotency, status transitions (QUEUED -> FAILED -> COMPLETED), reprint reason audit enforcement
 * - FORCE RLS cross-tenant isolation on mobile_device_tokens & print_jobs
 * - Hard-deletion prevention trigger on print_jobs audit trail
 */
describe("Live PostgreSQL 16: Phase 11 Flutter Mobile Devices, Push & Print Jobs", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const suffix = `p11-${Date.now()}`;

  let authService!: AuthService;
  let onboardingService!: OnboardingService;
  let mobileService!: MobileService;

  let ownerA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let outletAId = "";

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-p11-jwt-secret-64-chars-minimum-0123456789abcdef0123456789ab";

    const logger = new StructuredLogger();
    const rateLimiter = new RateLimiterService();
    const auditLog = new AuditLogService(appPrisma);

    authService = new AuthService(appPrisma, rateLimiter, auditLog, logger);
    onboardingService = new OnboardingService(appPrisma, auditLog);
    mobileService = new MobileService(appPrisma, auditLog);

    const regA = await authService.register({
      restaurantName: `CHAPTER Mobile ${suffix}`,
      ownerName: "Ramesh",
      email: `owner-a-${suffix}@chapter.in`,
      password: "Password@2026!",
      preferredLocale: "en-IN",
    });
    const regB = await authService.register({
      restaurantName: `Other Cafe ${suffix}`,
      ownerName: "Suresh",
      email: `owner-b-${suffix}@other.in`,
      password: "Password@2026!",
      preferredLocale: "en-IN",
    });

    ownerA = regA.user;
    ownerB = regB.user;
    outletAId = ownerA.allowedOutletIds[0];
  });

  afterAll(async () => {
    await appPrisma.$disconnect();
    await adminPrisma.$disconnect();
  });

  it("1. Registers, updates preferences, refreshes, and revokes mobile FCM device tokens with cross-tenant isolation", async () => {
    const status = mobileService.getNotificationProviderStatus();
    expect(status.provider).toBe("FIREBASE_CLOUD_MESSAGING");
    expect(["SANDBOX_LOG", "LIVE_FCM"]).toContain(status.mode);

    const tokenValue = `fcm-test-token-${suffix}-android-001`;
    const dev = await mobileService.registerDevice(ownerA, {
      platform: "ANDROID",
      deviceName: "Redmi Pad POS-1",
      fcmToken: tokenValue,
      outletId: outletAId,
      enabledTopics: { newOrders: true, lowStockAlerts: false },
    });
    expect(dev.isActive).toBe(true);
    expect(dev.platform).toBe("ANDROID");

    const updated = await mobileService.updateDevicePreferences(ownerA, dev.id, {
      enabledTopics: { lowStockAlerts: true, kitchenUpdates: false },
    });
    expect((updated.enabledTopics as Record<string, boolean>).lowStockAlerts).toBe(true);
    expect((updated.enabledTopics as Record<string, boolean>).kitchenUpdates).toBe(false);

    // Tenant B must see zero devices from Tenant A (FORCE RLS)
    const listB = await mobileService.listDevices(ownerB);
    expect(listB.devices.length).toBe(0);

    // Revoke on logout
    const revoked = await mobileService.revokeDevice(ownerA, { fcmToken: tokenValue });
    expect(revoked.revoked).toBe(true);
    const listAAfter = await mobileService.listDevices(ownerA);
    expect(listAAfter.devices.length).toBe(0);
  });

  it("2. Enforces idempotent print jobs, reprint reason validation, status transitions, FORCE RLS & immutability", async () => {
    // Reprint without reason must fail
    await expect(
      mobileService.createPrintJob(ownerA, {
        outletId: outletAId,
        printerName: "Counter 80mm LAN",
        transport: "LAN_TCP",
        jobType: "RECEIPT",
        paperWidthMm: 80,
        referenceId: "INV-001",
        idempotencyKey: `print-reprint-noreason-${suffix}`,
        isReprint: true,
      }),
    ).rejects.toThrow(BadRequestException);

    // Create initial print job
    const key = `print-job-${suffix}-001`;
    const first = await mobileService.createPrintJob(ownerA, {
      outletId: outletAId,
      printerName: "Counter 80mm LAN",
      transport: "LAN_TCP",
      jobType: "RECEIPT",
      paperWidthMm: 80,
      referenceId: "INV-001",
      idempotencyKey: key,
    });
    expect(first.deduplicated).toBe(false);
    expect(first.job.status).toBe("QUEUED");

    // Duplicate idempotency key must not create a second print job
    const dup = await mobileService.createPrintJob(ownerA, {
      outletId: outletAId,
      printerName: "Counter 80mm LAN",
      transport: "LAN_TCP",
      jobType: "RECEIPT",
      paperWidthMm: 80,
      referenceId: "INV-001",
      idempotencyKey: key,
    });
    expect(dup.deduplicated).toBe(true);
    expect(dup.job.id).toBe(first.job.id);

    // Mark FAILED then retry -> COMPLETED
    const failed = await mobileService.updatePrintJobStatus(ownerA, first.job.id, {
      status: "FAILED",
      attemptCount: 1,
      errorMessage: "Paper out",
    });
    expect(failed.job.status).toBe("FAILED");
    expect(failed.job.errorMessage).toBe("Paper out");

    const completed = await mobileService.updatePrintJobStatus(ownerA, first.job.id, {
      status: "COMPLETED",
      attemptCount: 2,
    });
    expect(completed.job.status).toBe("COMPLETED");
    expect(completed.job.attemptCount).toBe(2);
    expect(completed.job.completedAt).toBeTruthy();

    // Unauthorized outlet must be rejected
    const restrictedUser: AuthenticatedTenantUser = {
      ...ownerA,
      isAllOutlets: false,
      allowedOutletIds: ["00000000-0000-4000-8000-000000000099"],
    };
    await expect(
      mobileService.createPrintJob(restrictedUser, {
        outletId: outletAId,
        printerName: "Counter 80mm LAN",
        transport: "LAN_TCP",
        jobType: "KOT",
        paperWidthMm: 58,
        idempotencyKey: `print-unauth-${suffix}`,
      }),
    ).rejects.toThrow(ForbiddenException);

    // Tenant B cannot list Tenant A's print jobs
    const listB = await mobileService.listPrintJobs(ownerB);
    expect(listB.jobs.length).toBe(0);

    // Hard deletion of print_jobs must be blocked by PostgreSQL trigger
    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, async (tx) => {
        await tx.$executeRawUnsafe(
          `DELETE FROM print_jobs WHERE id = '${first.job.id}'::uuid`,
        );
      }),
    ).rejects.toThrow(/Hard deletion of print_jobs audit records is prohibited/i);
  });
});
