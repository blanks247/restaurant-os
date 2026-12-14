import "reflect-metadata";
import { createRequire } from "module";
import path from "path";
import { ForbiddenException, NotFoundException, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import { generateUuidV7 } from "@restaurant-os/offline";
import {
  PERMISSIONS,
  RoleCode,
  type AuthenticatedTenantUser,
} from "@restaurant-os/types";
import { AuthService } from "../auth/auth.service";
import { BaseUnitDto, InventoryItemTypeDto } from "../inventory/inventory.dto";
import { InventoryService } from "../inventory/inventory.service";
import { MenuService } from "../menu/menu.service";
import { OperationsService } from "../operations/operations.service";
import { PosBillingService } from "../pos/pos-billing.service";
import { ProcurementService } from "../procurement/procurement.service";
import { RecipesService } from "../recipes/recipes.service";
import { AuditLogService } from "./audit-log.service";
import { RateLimiterService } from "./rate-limiter.service";
import { StructuredLogger } from "./structured-logger.service";

/**
 * Comprehensive Multi-Tenant Isolation Acceptance Suite (Isolated Local / CI PostgreSQL 16):
 * - Tenant A: "CHAPTER Test Restaurant"
 * - Tenant B: "Demo Restaurant B"
 * Covers all 9 acceptance domains:
 *   1. Tenant Creation (independent admins, staff, outlets)
 *   2. Menu Isolation (categories & products CRUD + cross-tenant denial)
 *   3. Table Management Isolation
 *   4. Inventory & Stock Movements Isolation
 *   5. Suppliers & Procurement Isolation
 *   6. POS Orders & GST Bills Isolation
 *   7. Staff, RBAC & Outlet-Level Restrictions
 *   8. Live HTTP API Security (cross-tenant IDs, spoofed X-Tenant-Id, manipulated payload tenantId)
 *   9. Direct PostgreSQL FORCE RLS Verification as runtime role `restaurantos_app`
 *      (SELECT, INSERT, UPDATE, DELETE, missing/invalid tenant context)
 */
describe("Live PostgreSQL 16: Comprehensive Multi-Tenant Isolation Acceptance Suite", () => {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  const appUrl = process.env.DATABASE_URL;

  if (!adminUrl || !appUrl) {
    throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set.");
  }

  const appPrisma = new PrismaClient({ datasources: { db: { url: appUrl } } });
  const suffix = `mta-${Date.now()}`;

  let authService!: AuthService;
  let operationsService!: OperationsService;
  let menuService!: MenuService;
  let inventoryService!: InventoryService;
  let procurementService!: ProcurementService;
  let billingService!: PosBillingService;

  let ownerA!: AuthenticatedTenantUser;
  let ownerB!: AuthenticatedTenantUser;
  let tokenA = "";
  let tokenB = "";
  let outletA1Id = "";
  let outletA2Id = "";
  let outletB1Id = "";

  // Tracked cross-tenant resource IDs
  let catAId = "";
  let catBId = "";
  let prodAId = "";
  let prodBId = "";
  let tableAId = "";
  let tableBId = "";
  let invItemAId = "";
  let invItemBId = "";
  let supplierAId = "";
  let supplierBId = "";
  let orderAId = "";
  let orderBId = "";
  let billAId = "";
  let billBId = "";

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ??
      "live-mta-jwt-secret-64-chars-minimum-0123456789abcdef0123456789ab";

    const logger = new StructuredLogger();
    const rateLimiter = new RateLimiterService();
    const auditLog = new AuditLogService(appPrisma);

    authService = new AuthService(appPrisma, rateLimiter, auditLog, logger);
    operationsService = new OperationsService(appPrisma, auditLog);
    menuService = new MenuService(appPrisma, auditLog);
    inventoryService = new InventoryService(appPrisma, auditLog);
    const recipesService = new RecipesService(appPrisma, inventoryService, auditLog);
    procurementService = new ProcurementService(
      appPrisma,
      inventoryService,
      recipesService,
      auditLog,
    );
    billingService = new PosBillingService(
      appPrisma,
      auditLog,
      rateLimiter,
      undefined,
      recipesService,
    );

    // 1. Create Two Independent Tenants
    const regA = await authService.register({
      restaurantName: `CHAPTER Test Restaurant ${suffix}`,
      ownerName: "CHAPTER Admin",
      email: `chapter.admin.${suffix}@chapter.test`,
      password: "ChapterPassword@2026!",
      preferredLocale: "en-IN",
    });
    const regB = await authService.register({
      restaurantName: `Demo Restaurant B ${suffix}`,
      ownerName: "Demo B Admin",
      email: `demob.admin.${suffix}@demob.test`,
      password: "DemoBPassword@2026!",
      preferredLocale: "hi-IN",
    });

    ownerA = regA.user;
    ownerB = regB.user;
    tokenA = regA.accessToken;
    tokenB = regB.accessToken;
    outletA1Id = ownerA.allowedOutletIds[0];
    outletB1Id = ownerB.allowedOutletIds[0];

    // Create a second outlet for Tenant A to test outlet-level staff scoping
    const outA2 = await operationsService.createOutlet(ownerA, {
      name: "CHAPTER Vijayawada Branch",
      code: "VJA-02",
    });
    outletA2Id = outA2.id;
  });

  afterAll(async () => {
    await appPrisma.$disconnect();
  });

  it("1. Tenant Creation: isolates outlets & users between CHAPTER Test Restaurant and Demo Restaurant B", async () => {
    expect(ownerA.tenantId).not.toBe(ownerB.tenantId);

    const outletsA = await operationsService.listOutlets(ownerA);
    const outletsB = await operationsService.listOutlets(ownerB);

    expect(outletsA.map((o) => o.id)).toContain(outletA1Id);
    expect(outletsA.map((o) => o.id)).toContain(outletA2Id);
    expect(outletsA.map((o) => o.id)).not.toContain(outletB1Id);

    expect(outletsB.map((o) => o.id)).toContain(outletB1Id);
    expect(outletsB.map((o) => o.id)).not.toContain(outletA1Id);
  });

  it("2. Menu Isolation: isolates categories & products and blocks cross-tenant view, update & delete", async () => {
    const catA = await menuService.createCategory(ownerA, {
      nameI18n: { "en-IN": "CHAPTER Specials", "te-IN": "చాప్టర్ స్పెషల్స్" },
      sortOrder: 1,
    });
    const catB = await menuService.createCategory(ownerB, {
      nameI18n: { "en-IN": "Demo B Combos", "hi-IN": "डेमो बी कॉम्बो" },
      sortOrder: 1,
    });
    catAId = catA.id;
    catBId = catB.id;

    const prodA = await menuService.createProduct(ownerA, {
      categoryId: catAId,
      nameI18n: { "en-IN": "CHAPTER Cold Brew" },
      basePriceRupees: 150,
    });
    const prodB = await menuService.createProduct(ownerB, {
      categoryId: catBId,
      nameI18n: { "en-IN": "Demo B Biryani" },
      basePriceRupees: 280,
    });
    prodAId = prodA.id;
    prodBId = prodB.id;

    // Independent listing must never leak the other tenant's categories or products
    const listA = await menuService.listCategories(ownerA);
    const listB = await menuService.listCategories(ownerB);
    expect(listA.map((c) => c.id)).toContain(catAId);
    expect(listA.map((c) => c.id)).not.toContain(catBId);
    expect(listB.map((c) => c.id)).toContain(catBId);
    expect(listB.map((c) => c.id)).not.toContain(catAId);

    const prodsA = await menuService.listProducts(ownerA);
    expect(prodsA.map((p) => p.id)).toContain(prodAId);
    expect(prodsA.map((p) => p.id)).not.toContain(prodBId);

    // Tenant A cannot delete Tenant B's category or toggle Tenant B's product availability
    await expect(menuService.softDeleteCategory(ownerA, catBId)).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      menuService.toggleOutletAvailability(ownerA, outletA1Id, prodBId, {
        isAvailable: false,
      }),
    ).rejects.toThrow();

    // Tenant A cannot create a product inside Tenant B's category (composite FK + RLS)
    await expect(
      menuService.createProduct(ownerA, {
        categoryId: catBId,
        nameI18n: { "en-IN": "Cross Tenant Injection" },
        basePriceRupees: 99,
      }),
    ).rejects.toThrow();
  });

  it("3. Table Management Isolation: isolates tables and denies cross-tenant outlet access", async () => {
    const tA = await operationsService.createTable(ownerA, {
      outletId: outletA1Id,
      sectionName: "CHAPTER Patio",
      tableNumber: "CH-01",
      capacity: 4,
    });
    const tB = await operationsService.createTable(ownerB, {
      outletId: outletB1Id,
      sectionName: "Demo B Hall",
      tableNumber: "DB-01",
      capacity: 6,
    });
    tableAId = tA.id;
    tableBId = tB.id;

    const tablesA = await operationsService.listTables(ownerA, outletA1Id);
    const tablesB = await operationsService.listTables(ownerB, outletB1Id);
    expect(tablesA.map((t) => t.id)).toContain(tableAId);
    expect(tablesA.map((t) => t.id)).not.toContain(tableBId);
    expect(tablesB.map((t) => t.id)).toContain(tableBId);
    expect(tablesB.map((t) => t.id)).not.toContain(tableAId);

    // Tenant A querying Tenant B's outlet returns 0 tables under FORCE RLS
    const crossTables = await operationsService.listTables(ownerA, outletB1Id);
    expect(crossTables.length).toBe(0);

    // Tenant A creating a table in Tenant B's outlet fails composite FK / RLS
    await expect(
      operationsService.createTable(ownerA, {
        outletId: outletB1Id,
        tableNumber: "HACK-99",
        capacity: 2,
      }),
    ).rejects.toThrow();
  });

  it("4. Inventory Management Isolation: isolates ingredients, stock balances & movements", async () => {
    const itemA = (await inventoryService.createItem(ownerA, {
      sku: `CH-BEANS-${suffix}`,
      nameI18n: { "en-IN": "CHAPTER Arabica Beans" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.GRAM,
      minStockMicro: "500000",
    })) as { id: string };
    const itemB = (await inventoryService.createItem(ownerB, {
      sku: `DB-RICE-${suffix}`,
      nameI18n: { "en-IN": "Demo B Basmati Rice" },
      itemType: InventoryItemTypeDto.RAW_MATERIAL,
      baseUnit: BaseUnitDto.GRAM,
      minStockMicro: "1000000",
    })) as { id: string };
    invItemAId = itemA.id;
    invItemBId = itemB.id;

    await inventoryService.recordOpeningStock(ownerA, {
      outletId: outletA1Id,
      itemId: invItemAId,
      quantityMicro: "2000000",
      unitCostPaise: "100",
      idempotencyKey: generateUuidV7(),
    });
    await inventoryService.recordOpeningStock(ownerB, {
      outletId: outletB1Id,
      itemId: invItemBId,
      quantityMicro: "5000000",
      unitCostPaise: "50",
      idempotencyKey: generateUuidV7(),
    });

    const itemsA = (await inventoryService.listItemsWithBalances(
      ownerA,
      outletA1Id,
    )) as {
      items: Array<{ id: string }>;
    };
    expect(itemsA.items.map((i) => i.id)).toContain(invItemAId);
    expect(itemsA.items.map((i) => i.id)).not.toContain(invItemBId);

    // Tenant A cannot adjust Tenant B's inventory item
    await expect(
      inventoryService.recordAdjustment(ownerA, {
        outletId: outletA1Id,
        itemId: invItemBId,
        deltaMicro: "-100000",
        reasonCode: "CROSS_TENANT_TEST",
        notes: "Cross-tenant tamper attempt",
        idempotencyKey: generateUuidV7(),
      }),
    ).rejects.toThrow();
  });

  it("5. Suppliers & Procurement Isolation: isolates suppliers & blocks cross-tenant PO creation", async () => {
    const supA = (await procurementService.createSupplier(ownerA, {
      code: `SUP-A-${suffix.slice(-5)}`,
      name: "CHAPTER Coffee Roasters",
      phone: "9848011111",
    })) as { id: string };
    const supB = (await procurementService.createSupplier(ownerB, {
      code: `SUP-B-${suffix.slice(-5)}`,
      name: "Demo B Spice Traders",
      phone: "9848022222",
    })) as { id: string };
    supplierAId = supA.id;
    supplierBId = supB.id;

    const supsARes = (await procurementService.listSuppliers(ownerA)) as {
      suppliers: Array<{ id: string }>;
    };
    const supsBRes = (await procurementService.listSuppliers(ownerB)) as {
      suppliers: Array<{ id: string }>;
    };
    expect(supsARes.suppliers.map((s) => s.id)).toContain(supplierAId);
    expect(supsARes.suppliers.map((s) => s.id)).not.toContain(supplierBId);
    expect(supsBRes.suppliers.map((s) => s.id)).toContain(supplierBId);
    expect(supsBRes.suppliers.map((s) => s.id)).not.toContain(supplierAId);

    // Tenant A cannot create a Purchase Order against Tenant B's supplier
    await expect(
      procurementService.createPurchaseOrder(ownerA, {
        outletId: outletA1Id,
        supplierId: supplierBId,
        items: [
          {
            itemId: invItemAId,
            orderedMicro: "1000000",
            unitCostPaise: "100",
          },
        ],
      }),
    ).rejects.toThrow();
  });

  it("6. Orders & POS Isolation: isolates orders & bills and blocks cross-tenant finalize/payment", async () => {
    const ordA = await billingService.createOrder(ownerA, {
      outletId: outletA1Id,
      orderType: "TAKEAWAY",
      idempotencyKey: generateUuidV7(),
      items: [{ productId: prodAId, quantity: 1 }],
    });
    const ordB = await billingService.createOrder(ownerB, {
      outletId: outletB1Id,
      orderType: "TAKEAWAY",
      idempotencyKey: generateUuidV7(),
      items: [{ productId: prodBId, quantity: 1 }],
    });
    orderAId = ordA.order.id;
    orderBId = ordB.order.id;

    const billA = await billingService.finalizeBill(ownerA, orderAId, {});
    const billB = await billingService.finalizeBill(ownerB, orderBId, {});
    billAId = billA.bill.id;
    billBId = billB.bill.id;

    // Tenant A cannot finalize Tenant B's order or capture payment on Tenant B's bill
    await expect(billingService.finalizeBill(ownerA, orderBId, {})).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      billingService.capturePayment(ownerA, billBId, {
        method: "CASH",
        amountRupees: 100,
        idempotencyKey: generateUuidV7(),
      }),
    ).rejects.toThrow(NotFoundException);

    // Listing orders returns only own tenant's orders
    const ordersA = await withTenantContext(appPrisma, ownerA.tenantId, (tx) =>
      tx.order.findMany({ where: { outletId: outletA1Id } }),
    );
    expect(ordersA.map((o) => o.id)).toContain(orderAId);
    expect(ordersA.map((o) => o.id)).not.toContain(orderBId);
  });

  it("7. Staff, Roles & Outlet-Level Restrictions: enforces RBAC and single-outlet scoping", async () => {
    const cashierA = await operationsService.createStaff(ownerA, {
      fullName: "CHAPTER Outlet-1 Cashier",
      email: `cashier.a.${suffix}@chapter.test`,
      password: "CashierPassword@2026!",
      roleCode: RoleCode.CASHIER,
      pin: "4821",
      outletIds: [outletA1Id],
    });
    expect(cashierA.id).toBeTruthy();

    const cashierLogin = await authService.login({
      email: `cashier.a.${suffix}@chapter.test`,
      password: "CashierPassword@2026!",
    });
    const cashierUser = cashierLogin.user;
    expect(cashierUser.isAllOutlets).toBe(false);
    expect(cashierUser.allowedOutletIds).toEqual([outletA1Id]);
    expect(cashierUser.permissions).not.toContain(PERMISSIONS.FINANCE_REPORTS_READ);

    // Single-outlet cashier is denied access to Tenant A's 2nd outlet AND Tenant B's outlet
    await expect(operationsService.listTables(cashierUser, outletA2Id)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(operationsService.listTables(cashierUser, outletB1Id)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("8. Live HTTP API Security: blocks cross-tenant resource access, spoofed X-Tenant-Id & payload tenantId injection", async () => {
    // Load the tsc-compiled AppModule (preserves emitDecoratorMetadata for ValidationPipe + DI)
    const req = createRequire(path.join(process.cwd(), "package.json"));
    const { AppModule: CompiledAppModule } = req("./dist/app.module.js") as {
      AppModule: Parameters<typeof NestFactory.create>[0];
    };
    const app = await NestFactory.create(CompiledAppModule, { logger: false });
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0);
    const address = app.getHttpServer().address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // 8a. Spoofed X-Tenant-Id header must be rejected with HTTP 403
      const spoofHeader = await fetch(`${baseUrl}/api/v1/outlets`, {
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "X-Tenant-Id": ownerB.tenantId,
        },
      });
      expect(spoofHeader.status).toBe(403);

      // 8b. Manipulated tenantId in POST payload must be rejected with HTTP 400 (forbidNonWhitelisted)
      const spoofBody = await fetch(`${baseUrl}/api/v1/categories`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          tenantId: ownerB.tenantId,
          nameI18n: { "en-IN": "Injected" },
        }),
      });
      expect(spoofBody.status).toBe(400);

      // 8c. Tenant A JWT requesting Tenant B's category delete must return 404 (invisible under RLS)
      const crossDelete = await fetch(`${baseUrl}/api/v1/categories/${catBId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      expect(crossDelete.status).toBe(404);

      // 8d. Tenant A JWT requesting Tenant B's bill payment must return 404
      const crossPay = await fetch(`${baseUrl}/api/v1/bills/${billBId}/payments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          method: "CASH",
          amountRupees: 100,
          idempotencyKey: generateUuidV7(),
        }),
      });
      expect(crossPay.status).toBe(404);

      // 8e. Tenant B JWT sees only Tenant B's suppliers, never Tenant A's
      const supRes = await fetch(`${baseUrl}/api/v1/suppliers`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      expect(supRes.status).toBe(200);
      const supJson = (await supRes.json()) as {
        data: { suppliers: Array<{ id: string }> };
      };
      expect(supJson.data.suppliers.map((s) => s.id)).toContain(supplierBId);
      expect(supJson.data.suppliers.map((s) => s.id)).not.toContain(supplierAId);
    } finally {
      await app.close();
    }
  });

  it("9. Direct PostgreSQL FORCE RLS Verification (runtime role restaurantos_app): SELECT, INSERT, UPDATE, DELETE & missing/invalid context", async () => {
    // 9a. Verify runtime role is non-superuser NOBYPASSRLS
    const roleInfo = await appPrisma.$queryRawUnsafe<
      Array<{ current_user: string; rolsuper: boolean; rolbypassrls: boolean }>
    >(
      `SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
    );
    expect(roleInfo[0].current_user).toBe("restaurantos_app");
    expect(roleInfo[0].rolsuper).toBe(false);
    expect(roleInfo[0].rolbypassrls).toBe(false);

    // 9b. Missing tenant context exposes ZERO tenant rows on SELECT
    const noCtxProducts = await appPrisma.$queryRawUnsafe<Array<{ count: bigint }>>(
      `SELECT count(*) FROM public.products`,
    );
    expect(Number(noCtxProducts[0].count)).toBe(0);

    // 9c. Invalid/non-existent tenant context exposes ZERO rows
    const invalidTenantRows = await withTenantContext(
      appPrisma,
      "00000000-0000-4000-8000-000000000999",
      async (tx) => tx.product.findMany(),
    );
    expect(invalidTenantRows.length).toBe(0);

    // 9d. Cross-tenant INSERT blocked by RLS WITH CHECK policy
    await expect(
      withTenantContext(appPrisma, ownerA.tenantId, async (tx) => {
        await tx.$executeRawUnsafe(
          `INSERT INTO public.categories (id, tenant_id, name_i18n, sort_order, created_at, updated_at)
           VALUES (gen_random_uuid(), '${ownerB.tenantId}'::uuid, '{"en-IN":"RLS Blocked"}'::jsonb, 1, NOW(), NOW())`,
        );
      }),
    ).rejects.toThrow(/row-level security policy/i);

    // 9e. Cross-tenant UPDATE affects 0 rows under FORCE RLS
    const updatedCount = await withTenantContext(appPrisma, ownerA.tenantId, async (tx) =>
      tx.$executeRawUnsafe(
        `UPDATE public.products SET base_price_paise = 1 WHERE id = '${prodBId}'::uuid`,
      ),
    );
    expect(updatedCount).toBe(0);

    // 9f. Cross-tenant DELETE affects 0 rows under FORCE RLS
    const deletedCount = await withTenantContext(appPrisma, ownerA.tenantId, async (tx) =>
      tx.$executeRawUnsafe(
        `DELETE FROM public.dining_tables WHERE id = '${tableBId}'::uuid`,
      ),
    );
    expect(deletedCount).toBe(0);

    // Confirm Tenant B's table & product are completely untouched
    const verifyB = await withTenantContext(appPrisma, ownerB.tenantId, async (tx) => ({
      table: await tx.diningTable.findUnique({ where: { id: tableBId } }),
      product: await tx.product.findUnique({ where: { id: prodBId } }),
    }));
    expect(verifyB.table?.id).toBe(tableBId);
    expect(verifyB.product?.basePricePaise).toBe(28000);
  });
});
