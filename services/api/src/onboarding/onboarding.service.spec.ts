import { BadRequestException, ConflictException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { PERMISSIONS, RoleCode, type AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuditLogService } from "../security/audit-log.service";
import { OnboardingService } from "./onboarding.service";

describe("Onboarding Demo Data Safety Guardrails", () => {
  const owner: AuthenticatedTenantUser = {
    userId: "user-owner",
    tenantId: "11111111-1111-4111-8111-111111111111",
    email: "owner@chapter.in",
    fullName: "Ramesh",
    preferredLocale: "te-IN",
    roleCode: RoleCode.OWNER,
    isAllOutlets: true,
    allowedOutletIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
    permissions: Object.values(PERMISSIONS),
    maxDiscountPct: 100,
  };

  it("rejects demo reset without explicit DELETE_DEMO_DATA confirmation string", async () => {
    const svc = new OnboardingService(
      {} as never,
      { record: vi.fn() } as unknown as AuditLogService,
    );

    await expect(svc.resetDemoData(owner, "yes")).rejects.toThrow(BadRequestException);
    await expect(svc.resetDemoData(owner, "")).rejects.toThrow(BadRequestException);
  });

  it("blocks demo reset when real (non-demo) transactions exist on a live restaurant tenant", async () => {
    const deleteManyMock = vi.fn();
    const fakePrisma = {
      tenant: {
        findUniqueOrThrow: vi.fn(async () => ({ isDemoTenant: false, status: "ACTIVE" })),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          $executeRaw: vi.fn(async () => 1),
          order: { count: vi.fn(async () => 3), deleteMany: deleteManyMock },
          bill: { count: vi.fn(async () => 2), deleteMany: deleteManyMock },
        }),
      ),
    };

    const svc = new OnboardingService(
      fakePrisma as never,
      { record: vi.fn() } as unknown as AuditLogService,
    );

    await expect(svc.resetDemoData(owner, "DELETE_DEMO_DATA")).rejects.toThrow(
      ConflictException,
    );
    expect(deleteManyMock).not.toHaveBeenCalled();
  });

  it("deletes ONLY isDemo=true records and writes DEMO_DATA_RESET audit log when safe", async () => {
    const deleteCalls: Array<{ model: string; where: unknown }> = [];
    const makeDel = (model: string) =>
      vi.fn(async (args: { where: unknown }) => {
        deleteCalls.push({ model, where: args.where });
        return { count: 1 };
      });

    const fakePrisma = {
      tenant: {
        findUniqueOrThrow: vi.fn(async () => ({ isDemoTenant: false, status: "TRIAL" })),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          $executeRaw: vi.fn(async () => 1),
          order: { count: vi.fn(async () => 0), deleteMany: makeDel("order") },
          bill: { count: vi.fn(async () => 0), deleteMany: makeDel("bill") },
          product: { deleteMany: makeDel("product") },
          category: { deleteMany: makeDel("category") },
          diningTable: { deleteMany: makeDel("diningTable") },
          kitchenStation: { deleteMany: makeDel("kitchenStation") },
          taxGroup: { deleteMany: makeDel("taxGroup") },
        }),
      ),
    };

    const auditMock = { record: vi.fn(async () => undefined) } as unknown as AuditLogService;
    const svc = new OnboardingService(fakePrisma as never, auditMock);

    const summary = await svc.resetDemoData(owner, "DELETE_DEMO_DATA", "127.0.0.1");
    expect(summary.productsDeleted).toBe(1);
    expect(deleteCalls.every((c) => JSON.stringify(c.where) === '{"isDemo":true}')).toBe(
      true,
    );
    expect(auditMock.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "DEMO_DATA_RESET" }),
    );
  });
});
