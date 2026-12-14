import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import * as jwt from "jsonwebtoken";
import { PrismaClient } from "@restaurant-os/database";
import {
  calculateSaasMrrAndChurn,
  parseBigIntStrict,
  rupeesToPaise,
  serializeBigInts,
} from "@restaurant-os/utils";
import { AuthService } from "../auth/auth.service";
import { buildCursorPage, normalizePageLimit } from "../common/pagination.util";
import { verifySecret } from "../security/password.util";
import { RateLimiterService } from "../security/rate-limiter.service";
import type {
  CreateAnnouncementDto,
  CreatePlanDto,
  ProvisionTenantDto,
  SuperAdminLoginDto,
  UpdatePlanDto,
  UpdateTenantStatusDto,
  UpdateTenantSubscriptionDto,
} from "./super-admin.dto";
import {
  type AuthenticatedSuperAdmin,
  getSuperAdminJwtSecret,
} from "./super-admin.guard";

@Injectable()
export class SuperAdminService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly rateLimiter: RateLimiterService,
    private readonly authService: AuthService,
  ) {}

  private async logPlatformAction(params: {
    superAdminId: string;
    action: string;
    targetTenantId?: string;
    metadata?: Record<string, unknown>;
    ipAddress?: string;
  }) {
    await this.prisma.platformAuditLog.create({
      data: {
        superAdminId: params.superAdminId,
        action: params.action,
        targetTenantId: params.targetTenantId ?? null,
        metadata: (params.metadata ?? {}) as never,
        ipAddress: params.ipAddress ?? null,
      },
    });
  }

  async login(dto: SuperAdminLoginDto, ipAddress?: string) {
    const email = dto.email.trim().toLowerCase();
    const rateKey = `superadmin:login:${email}`;
    this.rateLimiter.assertNotLocked(rateKey);

    const admin = await this.prisma.superAdmin.findUnique({ where: { email } });
    if (!admin || !admin.isActive) {
      this.rateLimiter.recordFailure({
        key: rateKey,
        maxFailures: 5,
        windowMs: 15 * 60_000,
        lockoutMs: 15 * 60_000,
      });
      throw new UnauthorizedException({
        code: "INVALID_SUPER_ADMIN_CREDENTIALS",
        message: "Invalid super admin credentials.",
      });
    }

    const ok = await verifySecret(dto.password, admin.passwordHash);
    if (!ok) {
      this.rateLimiter.recordFailure({
        key: rateKey,
        maxFailures: 5,
        windowMs: 15 * 60_000,
        lockoutMs: 15 * 60_000,
      });
      throw new UnauthorizedException({
        code: "INVALID_SUPER_ADMIN_CREDENTIALS",
        message: "Invalid super admin credentials.",
      });
    }

    this.rateLimiter.reset(rateKey);
    const accessToken = jwt.sign(
      {
        superAdminId: admin.id,
        email: admin.email,
        fullName: admin.fullName,
        scope: "SUPER_ADMIN",
      },
      getSuperAdminJwtSecret(),
      {
        expiresIn: "4h",
        audience: "restaurantos-super-admin",
      },
    );

    await this.logPlatformAction({
      superAdminId: admin.id,
      action: "SUPER_ADMIN_LOGIN",
      ipAddress,
    });

    return {
      accessToken,
      admin: {
        id: admin.id,
        email: admin.email,
        fullName: admin.fullName,
      },
    };
  }

  async getOverview() {
    const dbStart = Date.now();
    await this.prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - dbStart;

    const [tenants, subscriptions, payments, activeAnnouncements] = await Promise.all([
      this.prisma.tenant.findMany({
        select: { id: true, status: true, isDemoTenant: true },
      }),
      this.prisma.subscription.findMany({
        include: {
          plan: { select: { monthlyPrice: true, annualPrice: true, name: true } },
        },
      }),
      this.prisma.subscriptionPayment.findMany({
        where: { status: "CAPTURED" },
        select: { amountPaise: true },
      }),
      this.prisma.systemAnnouncement.count({ where: { isActive: true } }),
    ]);

    const tenantStatusCounts = {
      TOTAL: tenants.length,
      TRIAL: tenants.filter((t) => t.status === "TRIAL").length,
      ACTIVE: tenants.filter((t) => t.status === "ACTIVE").length,
      SUSPENDED: tenants.filter((t) => t.status === "SUSPENDED").length,
      DEACTIVATED: tenants.filter((t) => t.status === "DEACTIVATED").length,
    };

    const saasMetrics = calculateSaasMrrAndChurn(
      subscriptions.map((s) => ({
        status: s.status,
        billingCycle: s.billingCycle,
        monthlyPricePaise: BigInt(rupeesToPaise(Number(s.plan.monthlyPrice))),
        annualPricePaise: BigInt(rupeesToPaise(Number(s.plan.annualPrice))),
      })),
    );

    let totalCollectedPaise = 0n;
    for (const p of payments) {
      totalCollectedPaise += p.amountPaise;
    }

    const mem = process.memoryUsage();

    return serializeBigInts({
      tenantStatusCounts,
      saasMetrics: {
        ...saasMetrics,
        totalCollectedPaise,
      },
      activeAnnouncements,
      platformHealth: {
        database: "HEALTHY",
        dbLatencyMs,
        uptimeSeconds: Math.round(process.uptime()),
        memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
        nodeVersion: process.version,
      },
    });
  }

  /**
   * Lists tenants and subscription metadata ONLY.
   * Never queries restaurant orders, bills, menus, or customer PII.
   */
  async listTenants(query: { status?: string; search?: string; limit?: number }) {
    const limit = normalizePageLimit(query.limit ?? 50);
    const rows = await this.prisma.tenant.findMany({
      where: {
        ...(query.status ? { status: query.status as never } : {}),
        ...(query.search
          ? {
              OR: [
                { name: { contains: query.search, mode: "insensitive" } },
                { slug: { contains: query.search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        isDemoTenant: true,
        defaultLocale: true,
        onboardingStep: true,
        createdAt: true,
        subscriptions: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            plan: {
              select: {
                id: true,
                code: true,
                name: true,
                monthlyPrice: true,
                maxOutlets: true,
                maxEmployees: true,
              },
            },
          },
        },
      },
    });

    return serializeBigInts({ tenants: rows });
  }

  async provisionTenant(
    admin: AuthenticatedSuperAdmin,
    dto: ProvisionTenantDto,
    ipAddress?: string,
  ) {
    const registered = await this.authService.register({
      restaurantName: dto.restaurantName,
      ownerName: dto.ownerName,
      email: dto.ownerEmail,
      password: dto.ownerPassword,
      preferredLocale: "en-IN",
    });

    const tenantId = registered.user.tenantId;
    if (dto.planCode || dto.initialStatus === "ACTIVE") {
      const plan = dto.planCode
        ? await this.prisma.plan.findUnique({ where: { code: dto.planCode } })
        : null;
      if (dto.initialStatus === "ACTIVE") {
        await this.prisma.tenant.update({
          where: { id: tenantId },
          data: { status: "ACTIVE" },
        });
      }
      if (plan) {
        const sub = await this.prisma.subscription.findFirst({
          where: { tenantId },
          orderBy: { createdAt: "desc" },
        });
        if (sub) {
          await this.prisma.subscription.update({
            where: { id: sub.id },
            data: {
              planId: plan.id,
              status: dto.initialStatus === "ACTIVE" ? "ACTIVE" : "TRIALING",
            },
          });
        }
      }
    }

    await this.logPlatformAction({
      superAdminId: admin.superAdminId,
      action: "TENANT_PROVISIONED",
      targetTenantId: tenantId,
      metadata: {
        restaurantName: dto.restaurantName,
        planCode: dto.planCode ?? "starter",
        initialStatus: dto.initialStatus ?? "TRIAL",
      },
      ipAddress,
    });

    return { tenantId, ownerEmail: dto.ownerEmail };
  }

  async updateTenantStatus(
    admin: AuthenticatedSuperAdmin,
    tenantId: string,
    dto: UpdateTenantStatusDto,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!existing) {
      throw new NotFoundException("Tenant not found.");
    }

    const updated = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: { status: dto.status },
      select: { id: true, name: true, slug: true, status: true },
    });

    await this.logPlatformAction({
      superAdminId: admin.superAdminId,
      action: "TENANT_STATUS_UPDATED",
      targetTenantId: tenantId,
      metadata: {
        previousStatus: existing.status,
        newStatus: dto.status,
        reason: dto.reason.trim(),
      },
      ipAddress,
    });

    return updated;
  }

  async updateTenantSubscription(
    admin: AuthenticatedSuperAdmin,
    tenantId: string,
    dto: UpdateTenantSubscriptionDto,
    ipAddress?: string,
  ) {
    const [tenant, plan] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId } }),
      this.prisma.plan.findUnique({ where: { id: dto.planId } }),
    ]);
    if (!tenant) throw new NotFoundException("Tenant not found.");
    if (!plan) throw new NotFoundException("Plan not found.");

    const existingSub = await this.prisma.subscription.findFirst({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
    });

    const now = new Date();
    const days = dto.extendDays ?? (dto.billingCycle === "ANNUAL" ? 365 : 30);
    const periodEnd = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

    const subscription = existingSub
      ? await this.prisma.subscription.update({
          where: { id: existingSub.id },
          data: {
            planId: plan.id,
            status: dto.status,
            billingCycle: dto.billingCycle ?? existingSub.billingCycle,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
          },
          include: { plan: true },
        })
      : await this.prisma.subscription.create({
          data: {
            tenantId,
            planId: plan.id,
            status: dto.status,
            billingCycle: dto.billingCycle ?? "MONTHLY",
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
          },
          include: { plan: true },
        });

    // Keep tenant status aligned when activating subscription
    if (dto.status === "ACTIVE" && tenant.status === "TRIAL") {
      await this.prisma.tenant.update({
        where: { id: tenantId },
        data: { status: "ACTIVE" },
      });
    }

    let paymentRecord = null;
    if (dto.paymentAmountPaise) {
      const amt = parseBigIntStrict(dto.paymentAmountPaise, "paymentAmountPaise");
      if (amt <= 0n) {
        throw new BadRequestException("paymentAmountPaise must be > 0");
      }
      paymentRecord = await this.prisma.subscriptionPayment.create({
        data: {
          tenantId,
          subscriptionId: subscription.id,
          amountPaise: amt,
          paymentMethod: dto.paymentMethod ?? "UPI",
          referenceNumber: dto.paymentReference?.trim() || null,
          recordedBy: admin.superAdminId,
          notes: dto.notes?.trim() || null,
        },
      });
    }

    await this.logPlatformAction({
      superAdminId: admin.superAdminId,
      action: "SUBSCRIPTION_UPDATED",
      targetTenantId: tenantId,
      metadata: {
        planCode: plan.code,
        status: dto.status,
        billingCycle: subscription.billingCycle,
        paymentRecordedPaise: dto.paymentAmountPaise ?? null,
      },
      ipAddress,
    });

    return serializeBigInts({ subscription, payment: paymentRecord });
  }

  async listPlans() {
    const plans = await this.prisma.plan.findMany({
      orderBy: { monthlyPrice: "asc" },
    });
    return { plans };
  }

  async createPlan(
    admin: AuthenticatedSuperAdmin,
    dto: CreatePlanDto,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.plan.findUnique({ where: { code: dto.code } });
    if (existing) {
      throw new ConflictException(`Plan code '${dto.code}' already exists.`);
    }

    const plan = await this.prisma.plan.create({
      data: {
        code: dto.code,
        name: dto.name.trim(),
        monthlyPrice: dto.monthlyPrice,
        annualPrice: dto.annualPrice,
        maxOutlets: dto.maxOutlets,
        maxEmployees: dto.maxEmployees,
        trialDays: dto.trialDays ?? 14,
        featureFlags: (dto.featureFlags ?? {}) as never,
      },
    });

    await this.logPlatformAction({
      superAdminId: admin.superAdminId,
      action: "PLAN_CREATED",
      metadata: { code: plan.code, monthlyPrice: dto.monthlyPrice },
      ipAddress,
    });

    return { plan };
  }

  async updatePlan(
    admin: AuthenticatedSuperAdmin,
    planId: string,
    dto: UpdatePlanDto,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.plan.findUnique({ where: { id: planId } });
    if (!existing) throw new NotFoundException("Plan not found.");

    const plan = await this.prisma.plan.update({
      where: { id: planId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.monthlyPrice !== undefined ? { monthlyPrice: dto.monthlyPrice } : {}),
        ...(dto.annualPrice !== undefined ? { annualPrice: dto.annualPrice } : {}),
        ...(dto.maxOutlets !== undefined ? { maxOutlets: dto.maxOutlets } : {}),
        ...(dto.maxEmployees !== undefined ? { maxEmployees: dto.maxEmployees } : {}),
        ...(dto.trialDays !== undefined ? { trialDays: dto.trialDays } : {}),
        ...(dto.featureFlags !== undefined
          ? { featureFlags: dto.featureFlags as never }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });

    await this.logPlatformAction({
      superAdminId: admin.superAdminId,
      action: "PLAN_UPDATED",
      metadata: { planId, code: plan.code, changes: dto },
      ipAddress,
    });

    return { plan };
  }

  async listAnnouncements() {
    const announcements = await this.prisma.systemAnnouncement.findMany({
      orderBy: { createdAt: "desc" },
    });
    return { announcements };
  }

  async listActiveAnnouncements() {
    const now = new Date();
    const announcements = await this.prisma.systemAnnouncement.findMany({
      where: {
        isActive: true,
        startsAt: { lte: now },
        OR: [{ endsAt: null }, { endsAt: { gte: now } }],
      },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, title: true, message: true, severity: true, createdAt: true },
    });
    return { announcements };
  }

  async createAnnouncement(
    admin: AuthenticatedSuperAdmin,
    dto: CreateAnnouncementDto,
    ipAddress?: string,
  ) {
    const announcement = await this.prisma.systemAnnouncement.create({
      data: {
        title: dto.title.trim(),
        message: dto.message.trim(),
        severity: dto.severity ?? "INFO",
        createdBy: admin.superAdminId,
      },
    });

    await this.logPlatformAction({
      superAdminId: admin.superAdminId,
      action: "ANNOUNCEMENT_CREATED",
      metadata: { announcementId: announcement.id, severity: announcement.severity },
      ipAddress,
    });

    return { announcement };
  }

  async toggleAnnouncement(
    admin: AuthenticatedSuperAdmin,
    id: string,
    isActive: boolean,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.systemAnnouncement.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Announcement not found.");

    const updated = await this.prisma.systemAnnouncement.update({
      where: { id },
      data: { isActive },
    });

    await this.logPlatformAction({
      superAdminId: admin.superAdminId,
      action: "ANNOUNCEMENT_UPDATED",
      metadata: { announcementId: id, isActive },
      ipAddress,
    });

    return { announcement: updated };
  }

  async listPlatformAuditLogs(query: { cursor?: string; limit?: number }) {
    const limit = normalizePageLimit(query.limit ?? 30);
    const rows = await this.prisma.platformAuditLog.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        superAdmin: { select: { email: true, fullName: true } },
      },
    });
    const page = buildCursorPage(rows, limit);
    return {
      logs: page.items,
      pagination: page.pagination,
    };
  }
}
