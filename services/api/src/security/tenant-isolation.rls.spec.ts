import { UnauthorizedException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PrismaClient,
  authEmailExists,
  authResolveLoginTenant,
  authResolveRefreshTokenTenant,
  withTenantContext,
} from "@restaurant-os/database";
import { AuthService, sha256Hex } from "../auth/auth.service";
import { AuditLogService } from "./audit-log.service";
import { RateLimiterService } from "./rate-limiter.service";
import { StructuredLogger } from "./structured-logger.service";

/**
 * Live PostgreSQL 16 Row-Level Security (RLS) & Auth Integration Test Suite.
 *
 * Requires:
 *  - DATABASE_ADMIN_URL (migration/admin role for cleanup)
 *  - DATABASE_URL (non-superuser `restaurantos_app` role with NOBYPASSRLS)
 */
describe("Live PostgreSQL 16: RLS Isolation & Narrow Auth Lookup Functions", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error(
      "Both DATABASE_ADMIN_URL and DATABASE_URL must be set to run live RLS tests.",
    );
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });

  const suffix = Date.now().toString();
  const emailA = `owner.a.${suffix}@chapter.in`;
  const emailB = `owner.b.${suffix}@rival.in`;

  let tenantAId = "";
  let tenantBId = "";
  let restaurantBId = "";
  let authService: AuthService;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-rls-test-jwt-secret-minimum-64-chars-0123456789abcdef012345";

    authService = new AuthService(
      appPrisma,
      new RateLimiterService(),
      new AuditLogService(appPrisma),
      new StructuredLogger(),
    );

    // Register two separate restaurants using the runtime non-superuser `restaurantos_app` role
    const regA = await authService.register(
      {
        restaurantName: `CHAPTER ${suffix}`,
        ownerName: "Ramesh",
        email: emailA,
        password: "ChapterStrongPassword@2026",
        preferredLocale: "te-IN",
      },
      "127.0.0.1",
    );
    const regB = await authService.register(
      {
        restaurantName: `Rival Bistro ${suffix}`,
        ownerName: "Vikram",
        email: emailB,
        password: "RivalStrongPassword@2026",
        preferredLocale: "hi-IN",
      },
      "127.0.0.1",
    );

    tenantAId = regA.user.tenantId;
    tenantBId = regB.user.tenantId;

    const restB = await adminPrisma.restaurant.findFirstOrThrow({
      where: { tenantId: tenantBId },
    });
    restaurantBId = restB.id;
  });

  afterAll(async () => {
    const ids = [tenantAId, tenantBId].filter(Boolean);
    if (ids.length > 0) {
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

  it("fails closed: direct table queries return 0 rows when app.current_tenant_id is unset", async () => {
    expect(await appPrisma.restaurant.findMany()).toHaveLength(0);
    expect(await appPrisma.user.findMany()).toHaveLength(0);
    expect(await appPrisma.refreshToken.findMany()).toHaveLength(0);
  });

  it("isolates SELECT, UPDATE, DELETE, and INSERT across tenants via PostgreSQL RLS", async () => {
    const rowsA = await withTenantContext(appPrisma, tenantAId, (tx) =>
      tx.restaurant.findMany(),
    );
    expect(rowsA).toHaveLength(1);
    expect(rowsA[0].tenantId).toBe(tenantAId);
    expect(rowsA.some((r) => r.id === restaurantBId)).toBe(false);

    const updated = await withTenantContext(appPrisma, tenantAId, (tx) =>
      tx.restaurant.updateMany({
        where: { id: restaurantBId },
        data: { brandName: "HACKED" },
      }),
    );
    expect(updated.count).toBe(0);

    const deleted = await withTenantContext(appPrisma, tenantAId, (tx) =>
      tx.restaurant.deleteMany({ where: { id: restaurantBId } }),
    );
    expect(deleted.count).toBe(0);

    await expect(
      withTenantContext(appPrisma, tenantAId, (tx) =>
        tx.restaurant.create({
          data: {
            tenantId: tenantBId,
            legalName: "Injected Co",
            brandName: "Injected",
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it("narrow SECURITY DEFINER auth lookups return minimal routing fields and never password hashes", async () => {
    expect(await authEmailExists(appPrisma, emailA)).toBe(true);
    expect(await authEmailExists(appPrisma, "nobody@example.com")).toBe(false);

    const routed = await authResolveLoginTenant(appPrisma, emailA);
    expect(routed).not.toBeNull();
    expect(routed?.tenantId).toBe(tenantAId);
    expect(Object.keys(routed ?? {}).sort()).toEqual([
      "tenantId",
      "tenantStatus",
      "userId",
    ]);
  });

  it("executes full live login, refresh rotation, reuse detection, and logout under RLS", async () => {
    const loginRes = await authService.login(
      { email: emailA, password: "ChapterStrongPassword@2026" },
      "127.0.0.1",
    );
    expect(loginRes.user.tenantId).toBe(tenantAId);
    expect(loginRes.accessToken).toBeTruthy();

    const tokenRoute = await authResolveRefreshTokenTenant(
      appPrisma,
      sha256Hex(loginRes.refreshToken),
    );
    expect(tokenRoute?.tenantId).toBe(tenantAId);

    // Rotate refresh token
    const rotated = await authService.refresh(loginRes.refreshToken, "127.0.0.1");
    expect(rotated.refreshToken).not.toBe(loginRes.refreshToken);

    // Replaying the old refresh token revokes the entire family
    await expect(
      authService.refresh(loginRes.refreshToken, "127.0.0.1"),
    ).rejects.toThrow(UnauthorizedException);

    // Even the newly rotated token in the same family is now revoked!
    await expect(
      authService.refresh(rotated.refreshToken, "127.0.0.1"),
    ).rejects.toThrow(UnauthorizedException);

    // Fresh login + logout revokes session cleanly
    const login2 = await authService.login(
      { email: emailA, password: "ChapterStrongPassword@2026" },
      "127.0.0.1",
    );
    await authService.logout(login2.refreshToken, login2.user, "127.0.0.1");
    await expect(
      authService.refresh(login2.refreshToken, "127.0.0.1"),
    ).rejects.toThrow(UnauthorizedException);
  });
});
