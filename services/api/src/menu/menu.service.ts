import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { createHash } from "crypto";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { paiseToRupees, rupeesToPaise } from "@restaurant-os/utils";
import { KitchenGateway } from "../kitchen/kitchen.gateway";
import { AuditLogService } from "../security/audit-log.service";
import type {
  CreateCategoryDto,
  CreateProductDto,
  CreateTaxGroupDto,
  ToggleAvailabilityDto,
} from "./menu.dto";

@Injectable()
export class MenuService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
    @Optional() private readonly kitchenGateway?: KitchenGateway,
  ) {}

  private assertOutletAuthorized(user: AuthenticatedTenantUser, outletId: string): void {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "Not authorized to access the requested outlet.",
      });
    }
  }

  // --- TAX GROUPS ---

  async listTaxGroups(user: AuthenticatedTenantUser) {
    return withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.taxGroup.findMany({
        where: { deletedAt: null },
        orderBy: { name: "asc" },
      }),
    );
  }

  async createTaxGroup(
    user: AuthenticatedTenantUser,
    dto: CreateTaxGroupDto,
    ipAddress?: string,
  ) {
    const group = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.taxGroup.create({
        data: {
          tenantId: user.tenantId,
          name: dto.name.trim(),
          isInclusive: dto.isInclusive ?? false,
          components: dto.components,
        },
      }),
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "TAX_GROUP_CREATED",
      entityType: "tax_group",
      entityId: group.id,
      afterState: { name: group.name, isInclusive: group.isInclusive },
      ipAddress,
    });

    return group;
  }

  // --- CATEGORIES ---

  async listCategories(user: AuthenticatedTenantUser) {
    return withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.category.findMany({
        where: { deletedAt: null },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      }),
    );
  }

  async createCategory(
    user: AuthenticatedTenantUser,
    dto: CreateCategoryDto,
    ipAddress?: string,
  ) {
    const cat = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.category.create({
        data: {
          tenantId: user.tenantId,
          nameI18n: dto.nameI18n,
          sortOrder: dto.sortOrder ?? 0,
        },
      }),
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "CATEGORY_CREATED",
      entityType: "category",
      entityId: cat.id,
      afterState: { nameI18n: dto.nameI18n },
      ipAddress,
    });

    return cat;
  }

  async softDeleteCategory(
    user: AuthenticatedTenantUser,
    categoryId: string,
    ipAddress?: string,
  ) {
    await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.category.findFirst({
        where: { id: categoryId, deletedAt: null },
      });
      if (!existing) throw new NotFoundException("Category not found.");
      await tx.category.update({
        where: { id: categoryId },
        data: { deletedAt: new Date(), isActive: false },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "CATEGORY_DELETED",
      entityType: "category",
      entityId: categoryId,
      ipAddress,
    });

    return { deleted: true };
  }

  // --- PRODUCTS ---

  async listProducts(user: AuthenticatedTenantUser, outletId?: string) {
    if (outletId) {
      this.assertOutletAuthorized(user, outletId);
    }

    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const products = await tx.product.findMany({
        where: { deletedAt: null },
        include: {
          category: { select: { id: true, nameI18n: true } },
          taxGroup: { select: { id: true, name: true, isInclusive: true, components: true } },
          variants: { where: { deletedAt: null }, orderBy: { sortOrder: "asc" } },
          ...(outletId
            ? { outletOverrides: { where: { outletId } } }
            : {}),
        },
        orderBy: { createdAt: "asc" },
      });

      return products.map((p) => {
        const override =
          "outletOverrides" in p && Array.isArray(p.outletOverrides)
            ? p.outletOverrides[0]
            : undefined;
        return {
          ...p,
          effectivePricePaise: override?.priceOverridePaise ?? p.basePricePaise,
          effectivePriceRupees: paiseToRupees(
            override?.priceOverridePaise ?? p.basePricePaise,
          ),
          isAvailable: override ? override.isAvailable : p.isActive,
        };
      });
    });
  }

  async createProduct(
    user: AuthenticatedTenantUser,
    dto: CreateProductDto,
    ipAddress?: string,
  ) {
    const basePricePaise = rupeesToPaise(dto.basePriceRupees);

    const product = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.product.create({
        data: {
          tenantId: user.tenantId,
          categoryId: dto.categoryId,
          taxGroupId: dto.taxGroupId ?? null,
          kitchenStationId: dto.kitchenStationId ?? null,
          shortCode: dto.shortCode?.trim().toUpperCase() ?? null,
          barcode: dto.barcode?.trim() ?? null,
          nameI18n: dto.nameI18n,
          descriptionI18n: dto.descriptionI18n ?? {},
          dietaryType: dto.dietaryType ?? "VEG",
          basePricePaise,
          basePrice: paiseToRupees(basePricePaise),
        },
      }),
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "PRODUCT_CREATED",
      entityType: "product",
      entityId: product.id,
      afterState: { nameI18n: dto.nameI18n, basePricePaise },
      ipAddress,
    });

    return product;
  }

  async toggleOutletAvailability(
    user: AuthenticatedTenantUser,
    outletId: string,
    productId: string,
    dto: ToggleAvailabilityDto,
    ipAddress?: string,
  ) {
    this.assertOutletAuthorized(user, outletId);

    const priceOverridePaise =
      dto.priceOverrideRupees !== undefined && dto.priceOverrideRupees !== null
        ? rupeesToPaise(dto.priceOverrideRupees)
        : undefined;

    const override = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.outletProductOverride.upsert({
        where: {
          tenantId_outletId_productId: {
            tenantId: user.tenantId,
            outletId,
            productId,
          },
        },
        update: {
          isAvailable: dto.isAvailable,
          ...(priceOverridePaise !== undefined
            ? {
                priceOverridePaise,
                priceOverride: paiseToRupees(priceOverridePaise),
              }
            : {}),
        },
        create: {
          tenantId: user.tenantId,
          outletId,
          productId,
          isAvailable: dto.isAvailable,
          ...(priceOverridePaise !== undefined
            ? {
                priceOverridePaise,
                priceOverride: paiseToRupees(priceOverridePaise),
              }
            : {}),
        },
      }),
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId,
      actorUserId: user.userId,
      action: "PRODUCT_AVAILABILITY_UPDATED",
      entityType: "product",
      entityId: productId,
      afterState: { isAvailable: dto.isAvailable, priceOverridePaise },
      ipAddress,
    });

    this.kitchenGateway?.emitAvailabilityChanged(user.tenantId, outletId, {
      productId,
      isAvailable: dto.isAvailable,
    });

    return override;
  }

  /**
   * Compressed outlet catalog snapshot for offline-first POS local IndexedDB caching.
   * Returns a deterministic ETag so clients can avoid re-downloading unchanged catalogs.
   */
  async getCatalogSnapshot(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAuthorized(user, outletId);

    const snapshot = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [taxGroups, categories, products, tables, kitchenStations] =
        await Promise.all([
          tx.taxGroup.findMany({ where: { deletedAt: null, isActive: true } }),
          tx.category.findMany({
            where: { deletedAt: null, isActive: true },
            orderBy: { sortOrder: "asc" },
          }),
          tx.product.findMany({
            where: { deletedAt: null, isActive: true },
            include: {
              variants: { where: { deletedAt: null, isActive: true } },
              outletOverrides: { where: { outletId } },
            },
          }),
          tx.diningTable.findMany({
            where: { outletId, deletedAt: null, isActive: true },
            orderBy: [{ sectionName: "asc" }, { tableNumber: "asc" }],
          }),
          tx.kitchenStation.findMany({
            where: { outletId, deletedAt: null, isActive: true },
            orderBy: { name: "asc" },
          }),
        ]);

      return {
        outletId,
        taxGroups,
        categories,
        products: products.map(({ outletOverrides, ...p }) => {
          const ov = outletOverrides[0];
          const effectivePricePaise = ov?.priceOverridePaise ?? p.basePricePaise;
          return {
            ...p,
            effectivePricePaise,
            effectivePriceRupees: paiseToRupees(effectivePricePaise),
            isAvailable: ov ? ov.isAvailable : true,
          };
        }),
        tables,
        kitchenStations,
      };
    });

    const etag = `"${createHash("sha256")
      .update(JSON.stringify(snapshot))
      .digest("hex")
      .slice(0, 24)}"`;

    return { snapshot, etag };
  }
}
