import { ExecutionContext, ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import * as jwt from "jsonwebtoken";
import { beforeAll, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  RoleCode,
  type AuthenticatedTenantUser,
  type PermissionCode,
} from "@restaurant-os/types";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, CsrfGuard, generateCsrfToken } from "./csrf.guard";
import { hashSecret, verifySecret } from "./password.util";
import {
  PermissionsGuard,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "./tenant-auth.guard";

const TEST_SECRET = "test-jwt-secret-minimum-64-chars-for-unit-testing-only-0123456789";

function createMockContext(req: TenantAuthenticatedRequest): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
    }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

describe("Security: Password Hashing, Tenant Auth Guard & RBAC", () => {
  beforeAll(() => {
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
  });

  const tenantA = "11111111-1111-4111-8111-111111111111";
  const outletA1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const outletB1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  const cashierPayload: AuthenticatedTenantUser = {
    userId: "user-cashier-1",
    tenantId: tenantA,
    email: "cashier@chapter.in",
    fullName: "Suresh",
    preferredLocale: "te-IN",
    roleCode: RoleCode.CASHIER,
    isAllOutlets: false,
    allowedOutletIds: [outletA1],
    permissions: [
      PERMISSIONS.MENU_READ,
      PERMISSIONS.POS_ORDER_CREATE,
      PERMISSIONS.POS_BILL_FINALIZE,
    ],
    maxDiscountPct: 10,
  };

  it("hashes and verifies passwords/PINs using salted scrypt", async () => {
    const hash = await hashSecret("Chapter@2026!");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifySecret("Chapter@2026!", hash)).toBe(true);
    expect(await verifySecret("WrongPassword", hash)).toBe(false);
  });

  it("rejects any request containing client-supplied x-tenant-id header", () => {
    const guard = new TenantAuthGuard();
    const token = jwt.sign(cashierPayload, TEST_SECRET);
    const req: TenantAuthenticatedRequest = {
      headers: {
        authorization: `Bearer ${token}`,
        "x-tenant-id": "22222222-2222-4222-8222-222222222222",
      },
    };
    expect(() => guard.canActivate(createMockContext(req))).toThrow(ForbiddenException);
  });

  it("derives tenantId strictly from verified JWT and enforces authorized outlet scope", () => {
    const guard = new TenantAuthGuard();
    const token = jwt.sign(cashierPayload, TEST_SECRET);

    // Allowed outlet succeeds
    const okReq: TenantAuthenticatedRequest = {
      headers: {
        authorization: `Bearer ${token}`,
        "x-outlet-id": outletA1,
      },
    };
    expect(guard.canActivate(createMockContext(okReq))).toBe(true);
    expect(okReq.user?.tenantId).toBe(tenantA);
    expect(okReq.activeOutletId).toBe(outletA1);

    // Unauthorized outlet (different branch or different tenant) is rejected
    const spoofedOutletReq: TenantAuthenticatedRequest = {
      headers: {
        authorization: `Bearer ${token}`,
        "x-outlet-id": outletB1,
      },
    };
    expect(() => guard.canActivate(createMockContext(spoofedOutletReq))).toThrow(
      ForbiddenException,
    );
  });

  it("rejects missing or tampered JWT tokens", () => {
    const guard = new TenantAuthGuard();
    const noTokenReq: TenantAuthenticatedRequest = { headers: {} };
    expect(() => guard.canActivate(createMockContext(noTokenReq))).toThrow(
      UnauthorizedException,
    );

    const forgedToken = jwt.sign(cashierPayload, "wrong-secret");
    const forgedReq: TenantAuthenticatedRequest = {
      headers: { authorization: `Bearer ${forgedToken}` },
    };
    expect(() => guard.canActivate(createMockContext(forgedReq))).toThrow(
      UnauthorizedException,
    );
  });

  it("enforces deny-by-default RBAC permissions", () => {
    const makePermissionsGuard = (required: PermissionCode[]) =>
      new PermissionsGuard({
        getAllAndOverride: () => required,
      } as unknown as Reflector);

    const req: TenantAuthenticatedRequest = {
      headers: {},
      user: cashierPayload,
    };

    // Cashier allowed to create orders
    expect(
      makePermissionsGuard([PERMISSIONS.POS_ORDER_CREATE]).canActivate(
        createMockContext(req),
      ),
    ).toBe(true);

    // Cashier blocked from reading financial reports or issuing refunds
    expect(() =>
      makePermissionsGuard([PERMISSIONS.FINANCE_REPORTS_READ]).canActivate(
        createMockContext(req),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      makePermissionsGuard([PERMISSIONS.POS_BILL_REFUND]).canActivate(
        createMockContext(req),
      ),
    ).toThrow(ForbiddenException);
  });

  it("enforces strict Double-Submit CsrfGuard (rejects missing cookie, missing header, or mismatch)", () => {
    const guard = new CsrfGuard();
    const token = generateCsrfToken();

    // Valid matching pair succeeds
    const validCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          cookies: { [CSRF_COOKIE_NAME]: token },
          headers: { [CSRF_HEADER_NAME]: token },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(guard.canActivate(validCtx)).toBe(true);

    // Missing header rejected
    const noHeaderCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          cookies: { [CSRF_COOKIE_NAME]: token },
          headers: {},
        }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(noHeaderCtx)).toThrow(ForbiddenException);

    // Missing cookie rejected
    const noCookieCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          cookies: {},
          headers: { [CSRF_HEADER_NAME]: token },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(noCookieCtx)).toThrow(ForbiddenException);

    // Mismatched token rejected
    const mismatchCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          cookies: { [CSRF_COOKIE_NAME]: token },
          headers: { [CSRF_HEADER_NAME]: generateCsrfToken() },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(mismatchCtx)).toThrow(ForbiddenException);
  });
});
