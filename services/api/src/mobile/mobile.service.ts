import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuditLogService } from "../security/audit-log.service";
import type {
  CreatePrintJobDto,
  RegisterDeviceDto,
  RevokeDeviceDto,
  UpdateDevicePreferencesDto,
  UpdatePrintJobStatusDto,
} from "./mobile.dto";

@Injectable()
export class MobileService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId?: string) {
    if (outletId && !user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "You are not authorized to access this outlet.",
      });
    }
  }

  getNotificationProviderStatus() {
    const liveFcm = Boolean(process.env.FCM_SERVICE_ACCOUNT_JSON);
    return {
      provider: "FIREBASE_CLOUD_MESSAGING",
      mode: liveFcm ? "LIVE_FCM" : "SANDBOX_LOG",
      livePushConfigured: liveFcm,
      note: liveFcm
        ? "Firebase Cloud Messaging is configured for live push delivery."
        : "FCM credentials (FCM_SERVICE_ACCOUNT_JSON) not configured; device registrations & preferences are persisted in PostgreSQL while push delivery runs in SANDBOX_LOG mode.",
    };
  }

  async registerDevice(user: AuthenticatedTenantUser, dto: RegisterDeviceDto) {
    this.assertOutletAccess(user, dto.outletId);

    const topics = {
      newOrders: dto.enabledTopics?.newOrders ?? true,
      kitchenUpdates: dto.enabledTopics?.kitchenUpdates ?? true,
      lowStockAlerts: dto.enabledTopics?.lowStockAlerts ?? true,
      businessAlerts: dto.enabledTopics?.businessAlerts ?? true,
    };

    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const device = await tx.mobileDeviceToken.upsert({
        where: {
          tenantId_fcmToken: {
            tenantId: user.tenantId,
            fcmToken: dto.fcmToken,
          },
        },
        update: {
          userId: user.userId,
          outletId: dto.outletId ?? null,
          platform: dto.platform,
          deviceName: dto.deviceName,
          enabledTopics: topics,
          isActive: true,
          revokedAt: null,
          lastSeenAt: new Date(),
        },
        create: {
          tenantId: user.tenantId,
          userId: user.userId,
          outletId: dto.outletId ?? null,
          platform: dto.platform,
          deviceName: dto.deviceName,
          fcmToken: dto.fcmToken,
          enabledTopics: topics,
          isActive: true,
        },
      });

      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        outletId: dto.outletId,
        action: "MOBILE_DEVICE_REGISTERED",
        entityType: "MobileDeviceToken",
        entityId: device.id,
        afterState: { platform: dto.platform, deviceName: dto.deviceName },
      });

      return device;
    });
  }

  async updateDevicePreferences(
    user: AuthenticatedTenantUser,
    deviceId: string,
    dto: UpdateDevicePreferencesDto,
  ) {
    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.mobileDeviceToken.findFirst({
        where: { id: deviceId, tenantId: user.tenantId, userId: user.userId },
      });
      if (!existing) {
        throw new NotFoundException("Registered mobile device not found.");
      }

      const prevTopics =
        (existing.enabledTopics as Record<string, boolean> | null) ?? {};
      const merged = {
        newOrders: dto.enabledTopics.newOrders ?? prevTopics.newOrders ?? true,
        kitchenUpdates:
          dto.enabledTopics.kitchenUpdates ?? prevTopics.kitchenUpdates ?? true,
        lowStockAlerts:
          dto.enabledTopics.lowStockAlerts ?? prevTopics.lowStockAlerts ?? true,
        businessAlerts:
          dto.enabledTopics.businessAlerts ?? prevTopics.businessAlerts ?? true,
      };

      return tx.mobileDeviceToken.update({
        where: { id: existing.id },
        data: { enabledTopics: merged, lastSeenAt: new Date() },
      });
    });
  }

  async revokeDevice(user: AuthenticatedTenantUser, dto: RevokeDeviceDto) {
    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.mobileDeviceToken.findFirst({
        where: {
          tenantId: user.tenantId,
          userId: user.userId,
          fcmToken: dto.fcmToken,
        },
      });
      if (!existing) {
        return { revoked: false };
      }

      await tx.mobileDeviceToken.update({
        where: { id: existing.id },
        data: { isActive: false, revokedAt: new Date() },
      });

      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        outletId: existing.outletId ?? undefined,
        action: "MOBILE_DEVICE_REVOKED",
        entityType: "MobileDeviceToken",
        entityId: existing.id,
      });

      return { revoked: true, deviceId: existing.id };
    });
  }

  async listDevices(user: AuthenticatedTenantUser) {
    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const devices = await tx.mobileDeviceToken.findMany({
        where: {
          tenantId: user.tenantId,
          userId: user.userId,
          isActive: true,
        },
        orderBy: { lastSeenAt: "desc" },
      });
      return { devices };
    });
  }

  async createPrintJob(user: AuthenticatedTenantUser, dto: CreatePrintJobDto) {
    this.assertOutletAccess(user, dto.outletId);

    if (dto.isReprint && (!dto.reprintReason || dto.reprintReason.trim().length < 3)) {
      throw new BadRequestException({
        code: "REPRINT_REASON_REQUIRED",
        message: "A reprint reason of at least 3 characters is required for audit compliance.",
      });
    }

    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.printJob.findUnique({
        where: {
          tenantId_idempotencyKey: {
            tenantId: user.tenantId,
            idempotencyKey: dto.idempotencyKey,
          },
        },
      });
      if (existing) {
        return { job: existing, deduplicated: true };
      }

      const job = await tx.printJob.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          userId: user.userId,
          printerName: dto.printerName,
          transport: dto.transport,
          jobType: dto.jobType,
          paperWidthMm: dto.paperWidthMm,
          referenceId: dto.referenceId ?? null,
          idempotencyKey: dto.idempotencyKey,
          isReprint: Boolean(dto.isReprint),
          reprintReason: dto.reprintReason?.trim() ?? null,
          status: "QUEUED",
        },
      });

      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        outletId: dto.outletId,
        action: dto.isReprint ? "PRINT_JOB_REPRINT_QUEUED" : "PRINT_JOB_QUEUED",
        entityType: "PrintJob",
        entityId: job.id,
        afterState: {
          printerName: dto.printerName,
          transport: dto.transport,
          jobType: dto.jobType,
          paperWidthMm: dto.paperWidthMm,
          referenceId: dto.referenceId,
          isReprint: Boolean(dto.isReprint),
          reprintReason: dto.reprintReason,
        },
      });

      return { job, deduplicated: false };
    });
  }

  async updatePrintJobStatus(
    user: AuthenticatedTenantUser,
    jobId: string,
    dto: UpdatePrintJobStatusDto,
  ) {
    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.printJob.findFirst({
        where: { id: jobId, tenantId: user.tenantId },
      });
      if (!existing) {
        throw new NotFoundException("Print job not found.");
      }
      this.assertOutletAccess(user, existing.outletId);

      const updated = await tx.printJob.update({
        where: { id: existing.id },
        data: {
          status: dto.status,
          attemptCount: dto.attemptCount ?? existing.attemptCount,
          errorMessage: dto.status === "FAILED" ? dto.errorMessage ?? "Printer error" : null,
          completedAt: dto.status === "COMPLETED" ? new Date() : existing.completedAt,
        },
      });

      return { job: updated };
    });
  }

  async listPrintJobs(user: AuthenticatedTenantUser, outletId?: string) {
    this.assertOutletAccess(user, outletId);
    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const where: Record<string, unknown> = { tenantId: user.tenantId };
      if (outletId) {
        where.outletId = outletId;
      } else if (!user.isAllOutlets) {
        where.outletId = { in: user.allowedOutletIds };
      }

      const jobs = await tx.printJob.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      return { jobs };
    });
  }
}
