import { describe, expect, it, vi } from "vitest";
import { assertValidTenantId, withTenantContext } from "./index";

describe("Tenant Context & RLS Guard Helper", () => {
  const validUuid = "11111111-1111-4111-8111-111111111111";

  it("rejects empty or malformed tenantId values to prevent SQL injection or unset RLS", () => {
    expect(() => assertValidTenantId("")).toThrow();
    expect(() => assertValidTenantId("not-a-uuid")).toThrow();
    expect(() => assertValidTenantId("' OR 1=1 --")).toThrow();
    expect(() => assertValidTenantId(validUuid)).not.toThrow();
  });

  it("sets transaction-local app.current_tenant_id before running callback", async () => {
    const calls: string[] = [];
    const fakeTx = {
      $executeRaw: vi.fn(async () => {
        calls.push("set_config");
        return 1;
      }),
    };
    const fakePrisma = {
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(fakeTx)),
    };

    const result = await withTenantContext(fakePrisma as never, validUuid, async () => {
      calls.push("query");
      return "ok";
    });

    expect(result).toBe("ok");
    expect(calls).toEqual(["set_config", "query"]);
    expect(fakeTx.$executeRaw).toHaveBeenCalledTimes(1);
  });
});
