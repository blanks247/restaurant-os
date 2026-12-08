import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";

/**
 * Live PostgreSQL Row-Level Security (RLS) Integration Test Suite.
 *
 * Requires:
 *  - DATABASE_ADMIN_URL (superuser / migration role for seeding two isolated tenants)
 *  - DATABASE_URL (non-superuser `restaurantos_app` role with NOBYPASSRLS)
 *
 * Runs automatically in GitHub Actions CI and locally when Docker PostgreSQL is up.
 */
describe("PostgreSQL Row-Level Security (RLS) Cross-Tenant Isolation", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error(
      "Both DATABASE_ADMIN_URL and DATABASE_URL must be set to run live RLS tests.",
    );
  }

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });

  let tenantAId: string;
  let tenantBId: string;
  let restaurantBId: string;

  beforeAll(async () => {
    const suffix = Date.now().toString();
    const tenantA = await adminPrisma.tenant.create({
      data: { name: "CHAPTER Cafe", slug: `chapter-rls-${suffix}` },
    });
    const tenantB = await adminPrisma.tenant.create({
      data: { name: "Rival Bistro", slug: `rival-rls-${suffix}` },
    });
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;

    await adminPrisma.restaurant.create({
      data: {
        tenantId: tenantAId,
        legalName: "CHAPTER Hospitality Pvt Ltd",
        brandName: "CHAPTER",
      },
    });
    const restB = await adminPrisma.restaurant.create({
      data: {
        tenantId: tenantBId,
        legalName: "Rival Foods LLP",
        brandName: "Rival Bistro",
      },
    });
    restaurantBId = restB.id;
  });

  afterAll(async () => {
    await adminPrisma.restaurant.deleteMany({
      where: { tenantId: { in: [tenantAId, tenantBId] } },
    });
    await adminPrisma.tenant.deleteMany({
      where: { id: { in: [tenantAId, tenantBId] } },
    });
    await adminPrisma.$disconnect();
    await appPrisma.$disconnect();
  });

  it("fails closed: returns 0 restaurants when app.current_tenant_id is unset", async () => {
    const rows = await appPrisma.restaurant.findMany();
    expect(rows).toHaveLength(0);
  });

  it("isolates SELECT: Tenant A can only see Tenant A restaurants and never Tenant B", async () => {
    const rowsA = await withTenantContext(appPrisma, tenantAId, (tx) =>
      tx.restaurant.findMany(),
    );
    expect(rowsA).toHaveLength(1);
    expect(rowsA[0].tenantId).toBe(tenantAId);
    expect(rowsA.some((r) => r.id === restaurantBId)).toBe(false);
  });

  it("blocks cross-tenant UPDATE and DELETE by ID", async () => {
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
  });

  it("blocks cross-tenant INSERT when tenant_id does not match active RLS context", async () => {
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
});
