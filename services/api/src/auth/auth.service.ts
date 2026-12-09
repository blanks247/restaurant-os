import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "crypto";
import * as jwt from "jsonwebtoken";
import {
  PrismaClient,
  authEmailExists,
  authResolveLoginTenant,
  authResolveRefreshTokenTenant,
  withTenantContext,
} from "@restaurant-os/database";
import {
  DEFAULT_LOCALE,
  PERMISSIONS,
  RoleCode,
  type AuthenticatedTenantUser,
  type PermissionCode,
  type SupportedLocale,
} from "@restaurant-os/types";
import { AuditLogService } from "../security/audit-log.service";
import { hashSecret, verifySecret } from "../security/password.util";
import { RateLimiterService } from "../security/rate-limiter.service";
import { StructuredLogger } from "../security/structured-logger.service";
import type { LoginDto, PinSwitchDto, RegisterTenantDto } from "./auth.dto";

export interface AuthTokenBundle {
  accessToken: string;
  refreshToken: string;
  user: AuthenticatedTenantUser;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `${base || "restaurant"}-${randomBytes(3).toString("hex")}`;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly rateLimiter: RateLimiterService,
    private readonly auditLog: AuditLogService,
    private readonly logger: StructuredLogger,
  ) {}

  private signAccessToken(payload: AuthenticatedTenantUser): string {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) {
      throw new Error("JWT_ACCESS_SECRET is not configured.");
    }
    const expiresIn = (process.env.JWT_ACCESS_TTL ?? "15m") as jwt.SignOptions["expiresIn"];
    return jwt.sign(payload, secret, { expiresIn });
  }

  private createRawRefreshToken(): string {
    return randomBytes(48).toString("base64url");
  }

  private refreshExpiryDate(): Date {
    const days = 30;
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  async register(dto: RegisterTenantDto, ipAddress?: string): Promise<AuthTokenBundle> {
    this.rateLimiter.checkLimit({
      key: `register:${ipAddress ?? "unknown"}`,
      maxAttempts: 10,
      windowMs: 15 * 60 * 1000,
    });

    const normalizedEmail = dto.email.trim().toLowerCase();
    const locale: SupportedLocale = dto.preferredLocale ?? DEFAULT_LOCALE;
    const passwordHash = await hashSecret(dto.password);

    // Narrow SECURITY DEFINER boolean check — zero user data exposed outside RLS
    const alreadyExists = await authEmailExists(this.prisma, normalizedEmail);
    if (alreadyExists) {
      throw new ConflictException({
        code: "EMAIL_ALREADY_REGISTERED",
        message: "An account with this email already exists.",
      });
    }

    const ownerRole = await this.prisma.role.findFirst({
      where: { tenantId: null, code: RoleCode.OWNER },
      include: { rolePermissions: { include: { permission: true } } },
    });
    if (!ownerRole) {
      throw new Error("System OWNER role not seeded. Run db:seed first.");
    }

    const starterPlan = await this.prisma.plan.findFirst({
      where: { isActive: true },
      orderBy: { monthlyPrice: "asc" },
    });

    const rawRefresh = this.createRawRefreshToken();
    const familyId = randomUUID();

    const created = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: dto.restaurantName.trim(),
          slug: slugify(dto.restaurantName),
          status: "TRIAL",
          defaultLocale: locale,
          onboardingStep: 1,
        },
      });

      if (starterPlan) {
        const now = new Date();
        const trialEnd = new Date(now.getTime() + starterPlan.trialDays * 86400_000);
        await tx.subscription.create({
          data: {
            tenantId: tenant.id,
            planId: starterPlan.id,
            status: "TRIALING",
            billingCycle: "MONTHLY",
            currentPeriodStart: now,
            currentPeriodEnd: trialEnd,
          },
        });
      }

      // Set transaction-local RLS tenant context for all tenant-scoped inserts
      await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenant.id}, true)`;

      const restaurant = await tx.restaurant.create({
        data: {
          tenantId: tenant.id,
          legalName: dto.restaurantName.trim(),
          brandName: dto.restaurantName.trim(),
          businessType: "CAFE",
        },
      });

      const outlet = await tx.outlet.create({
        data: {
          tenantId: tenant.id,
          restaurantId: restaurant.id,
          name: `${dto.restaurantName.trim()} - Main`,
          code: "OUT-01",
          defaultLocale: locale,
        },
      });

      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          fullName: dto.ownerName.trim(),
          email: normalizedEmail,
          phone: dto.phone?.trim() ?? null,
          passwordHash,
          preferredLocale: locale,
        },
      });

      await tx.userOutletRole.create({
        data: {
          tenantId: tenant.id,
          userId: user.id,
          outletId: null,
          isAllOutlets: true,
          roleId: ownerRole.id,
        },
      });

      await tx.refreshToken.create({
        data: {
          tenantId: tenant.id,
          userId: user.id,
          tokenHash: sha256Hex(rawRefresh),
          familyId,
          expiresAt: this.refreshExpiryDate(),
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: tenant.id,
          outletId: outlet.id,
          actorUserId: user.id,
          action: "TENANT_REGISTERED",
          entityType: "tenant",
          entityId: tenant.id,
          afterState: { slug: tenant.slug, locale },
          ipAddress: ipAddress ?? null,
        },
      });

      return { tenant, user, outlet };
    });

    const permissions = ownerRole.rolePermissions.map(
      (rp) => rp.permission.code as PermissionCode,
    );

    const authUser: AuthenticatedTenantUser = {
      userId: created.user.id,
      tenantId: created.tenant.id,
      email: created.user.email,
      fullName: created.user.fullName,
      preferredLocale: locale,
      roleCode: RoleCode.OWNER,
      isAllOutlets: true,
      allowedOutletIds: [created.outlet.id],
      permissions: permissions.length > 0 ? permissions : Object.values(PERMISSIONS),
      maxDiscountPct: ownerRole.maxDiscountPct,
    };

    this.logger.log("auth.tenant_registered", {
      tenantId: created.tenant.id,
      userId: created.user.id,
    });

    return {
      accessToken: this.signAccessToken(authUser),
      refreshToken: rawRefresh,
      user: authUser,
    };
  }

  async login(dto: LoginDto, ipAddress?: string): Promise<AuthTokenBundle> {
    const email = dto.email.trim().toLowerCase();
    const rateKey = `login:${ipAddress ?? "unknown"}:${email}`;

    // Check lock without incrementing failure count (each failure counted exactly once)
    this.rateLimiter.assertNotLocked(rateKey);

    // 1. Narrow SECURITY DEFINER routing lookup (returns ONLY tenantId, userId, tenantStatus)
    const routed = await authResolveLoginTenant(this.prisma, email, dto.tenantSlug);
    if (!routed) {
      this.rateLimiter.recordFailure({
        key: rateKey,
        maxFailures: 5,
        windowMs: 5 * 60 * 1000,
        lockoutMs: 10 * 60 * 1000,
      });
      throw new UnauthorizedException({
        code: "INVALID_CREDENTIALS",
        message: "Invalid email or password.",
      });
    }

    if (routed.tenantStatus === "SUSPENDED" || routed.tenantStatus === "DEACTIVATED") {
      throw new ForbiddenException({
        code: "TENANT_SUSPENDED",
        message: "This restaurant account is currently suspended. Contact support.",
      });
    }

    // 2. Verify password & load roles strictly inside PostgreSQL RLS tenant context
    const user = await withTenantContext(this.prisma, routed.tenantId, (tx) =>
      tx.user.findFirst({
        where: { id: routed.userId, tenantId: routed.tenantId, isActive: true, deletedAt: null },
        include: {
          outletRoles: {
            include: {
              role: { include: { rolePermissions: { include: { permission: true } } } },
            },
          },
        },
      }),
    );

    if (!user || !(await verifySecret(dto.password, user.passwordHash))) {
      this.rateLimiter.recordFailure({
        key: rateKey,
        maxFailures: 5,
        windowMs: 5 * 60 * 1000,
        lockoutMs: 10 * 60 * 1000,
      });
      throw new UnauthorizedException({
        code: "INVALID_CREDENTIALS",
        message: "Invalid email or password.",
      });
    }

    this.rateLimiter.reset(rateKey);

    const authUser = await this.buildAuthenticatedUserWithOutlets(user);
    const rawRefresh = this.createRawRefreshToken();
    const familyId = randomUUID();

    await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      await tx.refreshToken.create({
        data: {
          tenantId: user.tenantId,
          userId: user.id,
          tokenHash: sha256Hex(rawRefresh),
          familyId,
          expiresAt: this.refreshExpiryDate(),
        },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.id,
      action: "AUTH_LOGIN",
      entityType: "user",
      entityId: user.id,
      ipAddress,
    });

    return {
      accessToken: this.signAccessToken(authUser),
      refreshToken: rawRefresh,
      user: authUser,
    };
  }

  /**
   * Rotates a refresh token strictly inside RLS context.
   * Replaying an already-revoked token revokes the entire token family immediately.
   */
  async refresh(rawRefreshToken: string, ipAddress?: string): Promise<AuthTokenBundle> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException({
        code: "MISSING_REFRESH_TOKEN",
        message: "Refresh token missing.",
      });
    }

    const tokenHash = sha256Hex(rawRefreshToken);

    // 1. Narrow SECURITY DEFINER routing lookup (returns ONLY tenantId, tokenId)
    const routed = await authResolveRefreshTokenTenant(this.prisma, tokenHash);
    if (!routed) {
      throw new UnauthorizedException({
        code: "INVALID_REFRESH_TOKEN",
        message: "Session expired or invalid.",
      });
    }

    // 2. Read, verify reuse detection, and rotate strictly inside PostgreSQL RLS
    const existing = await withTenantContext(this.prisma, routed.tenantId, (tx) =>
      tx.refreshToken.findFirst({
        where: { id: routed.tokenId, tenantId: routed.tenantId },
        include: {
          user: {
            include: {
              tenant: true,
              outletRoles: {
                include: {
                  role: { include: { rolePermissions: { include: { permission: true } } } },
                },
              },
            },
          },
        },
      }),
    );

    if (!existing) {
      throw new UnauthorizedException({
        code: "INVALID_REFRESH_TOKEN",
        message: "Session expired or invalid.",
      });
    }

    // Reuse detection: token already rotated or logged out!
    if (existing.revokedAt !== null) {
      await withTenantContext(this.prisma, existing.tenantId, async (tx) => {
        await tx.refreshToken.updateMany({
          where: { familyId: existing.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      });

      await this.auditLog.record({
        tenantId: existing.tenantId,
        actorUserId: existing.userId,
        action: "AUTH_REFRESH_REUSE_DETECTED",
        entityType: "refresh_token_family",
        entityId: existing.familyId,
        ipAddress,
      });

      this.logger.warn("auth.refresh_reuse_detected", {
        tenantId: existing.tenantId,
        userId: existing.userId,
        familyId: existing.familyId,
      });

      throw new UnauthorizedException({
        code: "TOKEN_REUSE_DETECTED",
        message: "Session compromised. Please sign in again.",
      });
    }

    if (
      existing.expiresAt < new Date() ||
      !existing.user.isActive ||
      existing.user.tenant.status === "SUSPENDED" ||
      existing.user.tenant.status === "DEACTIVATED"
    ) {
      throw new UnauthorizedException({
        code: "SESSION_EXPIRED",
        message: "Session expired. Please sign in again.",
      });
    }

    const nextRawRefresh = this.createRawRefreshToken();

    await withTenantContext(this.prisma, existing.tenantId, async (tx) => {
      await tx.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });
      await tx.refreshToken.create({
        data: {
          tenantId: existing.tenantId,
          userId: existing.userId,
          tokenHash: sha256Hex(nextRawRefresh),
          familyId: existing.familyId,
          expiresAt: this.refreshExpiryDate(),
        },
      });
    });

    const authUser = await this.buildAuthenticatedUserWithOutlets(existing.user);
    return {
      accessToken: this.signAccessToken(authUser),
      refreshToken: nextRawRefresh,
      user: authUser,
    };
  }

  async logout(
    rawRefreshToken: string | undefined,
    actor?: AuthenticatedTenantUser,
    ipAddress?: string,
  ): Promise<void> {
    if (!rawRefreshToken) return;
    const tokenHash = sha256Hex(rawRefreshToken);
    const routed = await authResolveRefreshTokenTenant(this.prisma, tokenHash);
    if (!routed) return;

    let revokedUserId: string | null = null;
    await withTenantContext(this.prisma, routed.tenantId, async (tx) => {
      const existing = await tx.refreshToken.findFirst({
        where: { id: routed.tokenId, tenantId: routed.tenantId },
      });
      if (!existing) return;
      revokedUserId = existing.userId;
      await tx.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });

    if (revokedUserId) {
      await this.auditLog.record({
        tenantId: routed.tenantId,
        actorUserId: actor?.userId ?? revokedUserId,
        action: "AUTH_LOGOUT",
        entityType: "user",
        entityId: revokedUserId,
        ipAddress,
      });
    }
  }

  /**
   * Fast POS terminal staff switch via 4-6 digit PIN.
   * Requires an active authenticated session AND server-side outlet authorization
   * so staff from Outlet A cannot probe PINs for Outlet B.
   */
  async pinSwitch(
    currentUser: AuthenticatedTenantUser,
    dto: PinSwitchDto,
    ipAddress?: string,
  ): Promise<{ accessToken: string; user: AuthenticatedTenantUser }> {
    // CRITICAL SECURITY CHECK: caller must be authorized for the requested outlet
    const hasOutletAccess =
      currentUser.isAllOutlets ||
      currentUser.allowedOutletIds.includes(dto.outletId);

    if (!hasOutletAccess) {
      await this.auditLog.record({
        tenantId: currentUser.tenantId,
        outletId: dto.outletId,
        actorUserId: currentUser.userId,
        action: "AUTH_PIN_SWITCH_OUTLET_DENIED",
        entityType: "outlet",
        entityId: dto.outletId,
        ipAddress,
      });
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "You are not authorized to switch staff on the requested outlet.",
      });
    }

    const rateKey = `pin-switch:${currentUser.tenantId}:${dto.outletId}`;
    this.rateLimiter.assertNotLocked(rateKey);

    const candidates = await withTenantContext(this.prisma, currentUser.tenantId, (tx) =>
      tx.user.findMany({
        where: {
          tenantId: currentUser.tenantId,
          isActive: true,
          deletedAt: null,
          pinHash: { not: null },
          outletRoles: {
            some: {
              OR: [{ isAllOutlets: true }, { outletId: dto.outletId }],
            },
          },
        },
        include: {
          outletRoles: {
            include: {
              role: { include: { rolePermissions: { include: { permission: true } } } },
            },
          },
        },
      }),
    );

    let matchedUser: (typeof candidates)[number] | null = null;
    for (const candidate of candidates) {
      if (candidate.pinHash && (await verifySecret(dto.pin, candidate.pinHash))) {
        matchedUser = candidate;
        break;
      }
    }

    if (!matchedUser) {
      this.rateLimiter.recordFailure({
        key: rateKey,
        maxFailures: 5,
        windowMs: 5 * 60 * 1000,
        lockoutMs: 5 * 60 * 1000,
      });
      await this.auditLog.record({
        tenantId: currentUser.tenantId,
        outletId: dto.outletId,
        actorUserId: currentUser.userId,
        action: "AUTH_PIN_SWITCH_FAILED",
        entityType: "outlet",
        entityId: dto.outletId,
        ipAddress,
      });
      throw new UnauthorizedException({
        code: "INVALID_STAFF_PIN",
        message: "Invalid staff PIN for this outlet.",
      });
    }

    this.rateLimiter.reset(rateKey);
    const nextAuthUser = this.buildAuthenticatedUser(matchedUser);

    await this.auditLog.record({
      tenantId: currentUser.tenantId,
      outletId: dto.outletId,
      actorUserId: matchedUser.id,
      action: "AUTH_PIN_SWITCH",
      entityType: "user",
      entityId: matchedUser.id,
      beforeState: { previousUserId: currentUser.userId, previousRole: currentUser.roleCode },
      afterState: { newUserId: matchedUser.id, newRole: nextAuthUser.roleCode },
      ipAddress,
    });

    return {
      accessToken: this.signAccessToken(nextAuthUser),
      user: nextAuthUser,
    };
  }

  async updateLocale(
    currentUser: AuthenticatedTenantUser,
    preferredLocale: SupportedLocale,
  ): Promise<{ preferredLocale: SupportedLocale }> {
    await withTenantContext(this.prisma, currentUser.tenantId, async (tx) => {
      await tx.user.update({
        where: { id: currentUser.userId },
        data: { preferredLocale },
      });
    });
    return { preferredLocale };
  }

  private async buildAuthenticatedUserWithOutlets(user: {
    id: string;
    tenantId: string;
    email: string;
    fullName: string;
    preferredLocale: string;
    outletRoles: Array<{
      outletId: string | null;
      isAllOutlets: boolean;
      role: {
        code: string;
        maxDiscountPct: number;
        rolePermissions: Array<{ permission: { code: string } }>;
      };
    }>;
  }): Promise<AuthenticatedTenantUser> {
    const base = this.buildAuthenticatedUser(user);
    if (base.isAllOutlets && base.allowedOutletIds.length === 0) {
      const outlets = await withTenantContext(this.prisma, user.tenantId, (tx) =>
        tx.outlet.findMany({
          where: { deletedAt: null, isActive: true },
          select: { id: true },
          orderBy: { createdAt: "asc" },
        }),
      );
      base.allowedOutletIds = outlets.map((o) => o.id);
    }
    return base;
  }

  private buildAuthenticatedUser(user: {
    id: string;
    tenantId: string;
    email: string;
    fullName: string;
    preferredLocale: string;
    outletRoles: Array<{
      outletId: string | null;
      isAllOutlets: boolean;
      role: {
        code: string;
        maxDiscountPct: number;
        rolePermissions: Array<{ permission: { code: string } }>;
      };
    }>;
  }): AuthenticatedTenantUser {
    const primaryAssignment = user.outletRoles[0];
    const isAllOutlets = user.outletRoles.some((r) => r.isAllOutlets);
    const allowedOutletIds = Array.from(
      new Set(
        user.outletRoles
          .map((r) => r.outletId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const permissionSet = new Set<PermissionCode>();
    let maxDiscountPct = 0;

    for (const assignment of user.outletRoles) {
      maxDiscountPct = Math.max(maxDiscountPct, assignment.role.maxDiscountPct);
      for (const rp of assignment.role.rolePermissions) {
        permissionSet.add(rp.permission.code as PermissionCode);
      }
    }

    return {
      userId: user.id,
      tenantId: user.tenantId,
      email: user.email,
      fullName: user.fullName,
      preferredLocale: (user.preferredLocale as SupportedLocale) || DEFAULT_LOCALE,
      roleCode: (primaryAssignment?.role.code as RoleCode) ?? RoleCode.CASHIER,
      isAllOutlets,
      allowedOutletIds,
      permissions: Array.from(permissionSet),
      maxDiscountPct,
    };
  }
}
