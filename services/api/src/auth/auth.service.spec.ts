import {
  ExecutionContext,
  ForbiddenException,
  HttpException,
  UnauthorizedException,
} from "@nestjs/common";
import * as jwt from "jsonwebtoken";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PERMISSIONS,
  RoleCode,
  type AuthenticatedTenantUser,
} from "@restaurant-os/types";
import { AuditLogService } from "../security/audit-log.service";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  CsrfGuard,
  generateCsrfToken,
} from "../security/csrf.guard";
import { hashSecret } from "../security/password.util";
import { RateLimiterService } from "../security/rate-limiter.service";
import { redactSensitive, StructuredLogger } from "../security/structured-logger.service";
import { AuthService, sha256Hex } from "./auth.service";

const TEST_SECRET = "milestone-2-test-jwt-secret-64-chars-minimum-0123456789abcdef";

describe("Auth Security, Refresh Rotation, CSRF, Rate Limiting & PIN Outlet Authorization", () => {
  const tenantId = "11111111-1111-4111-8111-111111111111";
  const outletA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const outletB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  let rateLimiter: RateLimiterService;
  let logger: StructuredLogger;

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
    rateLimiter = new RateLimiterService();
    logger = new StructuredLogger();
  });

  it("redacts passwords, PINs, tokens, phone numbers, and card details from logs", () => {
    const clean = redactSensitive({
      email: "owner@chapter.in",
      password: "SuperSecretPassword",
      pin: "4829",
      refreshToken: "tok_123",
      cardNumber: "4111-1111-1111-1111",
      nested: { cvv: "999", phone: "+919876543210", safeField: "ok" },
    }) as Record<string, unknown>;

    expect(clean.email).toBe("owner@chapter.in");
    expect(clean.password).toBe("[REDACTED]");
    expect(clean.pin).toBe("[REDACTED]");
    expect(clean.refreshToken).toBe("[REDACTED]");
    expect(clean.cardNumber).toBe("[REDACTED]");
    expect((clean.nested as Record<string, unknown>).cvv).toBe("[REDACTED]");
    expect((clean.nested as Record<string, unknown>).phone).toBe("[REDACTED]");
    expect((clean.nested as Record<string, unknown>).safeField).toBe("ok");
  });

  it("enforces Double-Submit Cookie CSRF protection", () => {
    const guard = new CsrfGuard();
    const token = generateCsrfToken();

    const okCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          cookies: { [CSRF_COOKIE_NAME]: token },
          headers: { [CSRF_HEADER_NAME]: token },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(guard.canActivate(okCtx)).toBe(true);

    const badCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          cookies: { [CSRF_COOKIE_NAME]: token },
          headers: { [CSRF_HEADER_NAME]: "forged-token" },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(badCtx)).toThrow(ForbiddenException);
  });

  it("counts each failed attempt exactly once, locks on 5th failure, and recovers after lockout", () => {
    const key = "login:127.0.0.1:owner@chapter.in";
    const t0 = 10_000;

    // 4 failed attempts must NOT lock out yet
    for (let i = 0; i < 4; i++) {
      expect(() => rateLimiter.assertNotLocked(key, t0 + i * 100)).not.toThrow();
      const res = rateLimiter.recordFailure({
        key,
        maxFailures: 5,
        windowMs: 300_000,
        lockoutMs: 600_000,
        now: t0 + i * 100,
      });
      expect(res.failureCount).toBe(i + 1);
      expect(res.locked).toBe(false);
    }

    // 5th failed attempt locks out
    expect(() => rateLimiter.assertNotLocked(key, t0 + 500)).not.toThrow();
    const fifth = rateLimiter.recordFailure({
      key,
      maxFailures: 5,
      windowMs: 300_000,
      lockoutMs: 600_000,
      now: t0 + 500,
    });
    expect(fifth.failureCount).toBe(5);
    expect(fifth.locked).toBe(true);

    // Locked during cooldown
    expect(() => rateLimiter.assertNotLocked(key, t0 + 60_000)).toThrow(HttpException);

    // Recovers cleanly after 600s lockout expires
    expect(() => rateLimiter.assertNotLocked(key, t0 + 601_000)).not.toThrow();
  });

  it("rotates refresh tokens inside RLS context and revokes family on reuse detection", async () => {
    const familyId = "33333333-3333-4333-8333-333333333333";
    const revokedToken = "already-rotated-refresh-token";
    const activeToken = "fresh-active-refresh-token";

    const updateManyMock = vi.fn(async () => ({ count: 2 }));
    const updateMock = vi.fn(async () => ({}));
    const createMock = vi.fn(async () => ({}));
    const auditMock = { record: vi.fn(async () => undefined) } as unknown as AuditLogService;

    const fakeUser = {
      id: "user-1",
      tenantId,
      email: "owner@chapter.in",
      fullName: "Ramesh",
      preferredLocale: "te-IN",
      isActive: true,
      tenant: { status: "ACTIVE" },
      outletRoles: [
        {
          outletId: null,
          isAllOutlets: true,
          role: {
            code: RoleCode.OWNER,
            maxDiscountPct: 100,
            rolePermissions: [{ permission: { code: PERMISSIONS.MENU_READ } }],
          },
        },
      ],
    };

    const fakePrisma = {
      $queryRaw: vi.fn(async (_strings: TemplateStringsArray, hash: string) => {
        if (hash === sha256Hex(activeToken)) {
          return [{ tenant_id: tenantId, token_id: "rt-1" }];
        }
        if (hash === sha256Hex(revokedToken)) {
          return [{ tenant_id: tenantId, token_id: "rt-old" }];
        }
        return [];
      }),
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          $executeRaw: vi.fn(async () => 1),
          outlet: {
            findMany: vi.fn(async () => [{ id: outletA }]),
          },
          refreshToken: {
            findFirst: vi.fn(async ({ where }: { where: { id: string } }) => {
              if (where.id === "rt-1") {
                return {
                  id: "rt-1",
                  tenantId,
                  userId: "user-1",
                  familyId,
                  revokedAt: null,
                  expiresAt: new Date(Date.now() + 86400_000),
                  user: fakeUser,
                };
              }
              if (where.id === "rt-old") {
                return {
                  id: "rt-old",
                  tenantId,
                  userId: "user-1",
                  familyId,
                  revokedAt: new Date(Date.now() - 5000),
                  expiresAt: new Date(Date.now() + 86400_000),
                  user: fakeUser,
                };
              }
              return null;
            }),
            update: updateMock,
            updateMany: updateManyMock,
            create: createMock,
          },
        }),
      ),
    };

    const authService = new AuthService(
      fakePrisma as never,
      rateLimiter,
      auditMock,
      logger,
    );

    const rotated = await authService.refresh(activeToken, "127.0.0.1");
    expect(rotated.accessToken).toBeTruthy();
    expect(rotated.refreshToken).not.toBe(activeToken);
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(createMock).toHaveBeenCalledTimes(1);

    await expect(authService.refresh(revokedToken, "127.0.0.1")).rejects.toThrow(
      UnauthorizedException,
    );
    expect(updateManyMock).toHaveBeenCalledWith({
      where: { familyId, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(auditMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "AUTH_REFRESH_REUSE_DETECTED",
        entityId: familyId,
      }),
    );
  });

  it("blocks cross-outlet PIN probing by a cashier restricted to Outlet A (negative test)", async () => {
    const auditMock = { record: vi.fn(async () => undefined) } as unknown as AuditLogService;
    const findManyMock = vi.fn();

    const cashierOutletA: AuthenticatedTenantUser = {
      userId: "user-cashier-a",
      tenantId,
      email: "cashier.a@chapter.in",
      fullName: "Suresh",
      preferredLocale: "te-IN",
      roleCode: RoleCode.CASHIER,
      isAllOutlets: false,
      allowedOutletIds: [outletA],
      permissions: [PERMISSIONS.POS_ORDER_CREATE],
      maxDiscountPct: 10,
    };

    const fakePrisma = {
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({ $executeRaw: vi.fn(), user: { findMany: findManyMock } }),
      ),
    };

    const authService = new AuthService(
      fakePrisma as never,
      rateLimiter,
      auditMock,
      logger,
    );

    // Attempting to probe Outlet B must be rejected BEFORE querying users
    await expect(
      authService.pinSwitch(cashierOutletA, { pin: "4829", outletId: outletB }, "127.0.0.1"),
    ).rejects.toThrow(ForbiddenException);

    expect(findManyMock).not.toHaveBeenCalled();
    expect(auditMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "AUTH_PIN_SWITCH_OUTLET_DENIED",
        outletId: outletB,
        actorUserId: "user-cashier-a",
      }),
    );
  });

  it("permits authorized all-outlet owner to switch to cashier via PIN without privilege leakage", async () => {
    const cashierPinHash = await hashSecret("4829");
    const auditMock = { record: vi.fn(async () => undefined) } as unknown as AuditLogService;

    const ownerUser: AuthenticatedTenantUser = {
      userId: "user-owner",
      tenantId,
      email: "owner@chapter.in",
      fullName: "Ramesh",
      preferredLocale: "te-IN",
      roleCode: RoleCode.OWNER,
      isAllOutlets: true,
      allowedOutletIds: [outletA],
      permissions: Object.values(PERMISSIONS),
      maxDiscountPct: 100,
    };

    const fakePrisma = {
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          $executeRaw: vi.fn(async () => 1),
          user: {
            findMany: vi.fn(async () => [
              {
                id: "user-cashier",
                tenantId,
                email: "cashier@chapter.in",
                fullName: "Suresh",
                preferredLocale: "hi-IN",
                pinHash: cashierPinHash,
                outletRoles: [
                  {
                    outletId: outletA,
                    isAllOutlets: false,
                    role: {
                      code: RoleCode.CASHIER,
                      maxDiscountPct: 10,
                      rolePermissions: [
                        { permission: { code: PERMISSIONS.POS_ORDER_CREATE } },
                      ],
                    },
                  },
                ],
              },
            ]),
          },
        }),
      ),
    };

    const authService = new AuthService(
      fakePrisma as never,
      rateLimiter,
      auditMock,
      logger,
    );

    const switched = await authService.pinSwitch(
      ownerUser,
      { pin: "4829", outletId: outletA },
      "127.0.0.1",
    );

    const decoded = jwt.verify(switched.accessToken, TEST_SECRET) as AuthenticatedTenantUser;
    expect(decoded.userId).toBe("user-cashier");
    expect(decoded.roleCode).toBe(RoleCode.CASHIER);
    expect(decoded.preferredLocale).toBe("hi-IN");
    expect(decoded.maxDiscountPct).toBe(10);
    expect(decoded.permissions).not.toContain(PERMISSIONS.FINANCE_REPORTS_READ);

    expect(auditMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "AUTH_PIN_SWITCH",
        actorUserId: "user-cashier",
      }),
    );
  });
});
