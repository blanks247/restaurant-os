import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import {
  applyWastageBufferMicro,
  calculateRecipeCost,
  classifyMenuEngineering,
  parseBigIntStrict,
  serializeBigInts,
} from "@restaurant-os/utils";
import { InventoryService } from "../inventory/inventory.service";
import { AuditLogService } from "../security/audit-log.service";
import type {
  ApproveSubstitutionDto,
  BulkUpsertRecipesDto,
  DuplicateRecipeDto,
  UpsertRecipeDto,
} from "./recipes.dto";

function packagingAppliesToOrderType(
  scope: string,
  orderType: string,
): boolean {
  if (scope === "NONE" || scope === "ALL_ORDERS") return true;
  if (scope === "DINE_IN_ONLY") return orderType === "DINE_IN";
  if (scope === "TAKEAWAY_DELIVERY_PICKUP") {
    return (
      orderType === "TAKEAWAY" ||
      orderType === "DELIVERY" ||
      orderType === "PICKUP"
    );
  }
  return true;
}

@Injectable()
export class RecipesService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly inventoryService: InventoryService,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string): void {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "You are not authorized to access this outlet.",
      });
    }
  }

  /**
   * Computes and persists a RecipeCostSnapshot inside an existing transaction.
   * Called both on recipe save AND automatically when a GRN changes ingredient WAC!
   */
  async computeAndSnapshotRecipeInTx(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      outletId: string;
      recipeId: string;
      triggerReason: "RECIPE_SAVED" | "GRN_PRICE_CHANGE" | "MANUAL_RECALC";
    },
  ) {
    const recipe = await tx.recipe.findFirst({
      where: { id: params.recipeId, tenantId: params.tenantId },
      include: {
        product: {
          include: {
            outletOverrides: {
              where: { tenantId: params.tenantId, outletId: params.outletId },
            },
          },
        },
        variant: true,
        versions: {
          orderBy: { versionNumber: "desc" },
          take: 1,
          include: { ingredients: true },
        },
      },
    });
    if (!recipe) return null;

    const version =
      (recipe.activeVersionId
        ? await tx.recipeVersion.findFirst({
            where: { id: recipe.activeVersionId, tenantId: params.tenantId },
            include: { ingredients: true },
          })
        : null) ?? recipe.versions[0];
    if (!version) return null;

    const itemIds = version.ingredients.map((i) => i.itemId);
    const balances = await tx.outletStockBalance.findMany({
      where: {
        tenantId: params.tenantId,
        outletId: params.outletId,
        itemId: { in: itemIds },
      },
    });
    const wacMap = new Map(balances.map((b) => [b.itemId, b.weightedAvgCostPaise]));

    const sellingPricePaise = BigInt(
      recipe.variant?.pricePaise ??
        recipe.product.outletOverrides[0]?.priceOverridePaise ??
        recipe.product.basePricePaise,
    );

    const calc = calculateRecipeCost({
      ingredients: version.ingredients.map((ing) => ({
        quantityMicro: ing.quantityMicro,
        wastageBufferBps: ing.wastageBufferBps,
        unitCostPaisePerBase: wacMap.get(ing.itemId) ?? 0n,
        isPackaging: ing.packagingScope !== "NONE",
      })),
      yieldServings: recipe.yieldServings,
      laborCostPaise: recipe.laborCostPaise,
      sellingPricePaise,
    });

    const snapshot = await tx.recipeCostSnapshot.create({
      data: {
        tenantId: params.tenantId,
        outletId: params.outletId,
        recipeId: recipe.id,
        versionId: version.id,
        ingredientCostPaise: calc.ingredientCostPaise,
        packagingCostPaise: calc.packagingCostPaise,
        laborCostPaise: calc.laborCostPaise,
        totalCostPaise: calc.totalRecipeCostPaise,
        sellingPricePaise: calc.sellingPricePaise,
        foodCostBps: calc.foodCostBps,
        contributionMarginPaise: calc.contributionMarginPaise,
        triggerReason: params.triggerReason,
      },
    });

    return { snapshot, calc };
  }

  /**
   * Automatically recalculates and snapshots every active recipe affected by updated inventory items
   * (called transactionally by ProcurementService when a GRN updates ingredient WAC).
   */
  async recalculateAffectedRecipesInTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    affectedItemIds: string[],
  ): Promise<number> {
    if (affectedItemIds.length === 0) return 0;

    const affectedIngredients = await tx.recipeIngredient.findMany({
      where: { tenantId, itemId: { in: affectedItemIds } },
      select: { version: { select: { recipeId: true, id: true } } },
    });

    const uniqueRecipeIds = Array.from(
      new Set(affectedIngredients.map((a) => a.version.recipeId)),
    );
    let count = 0;
    for (const recipeId of uniqueRecipeIds) {
      const res = await this.computeAndSnapshotRecipeInTx(tx, {
        tenantId,
        outletId,
        recipeId,
        triggerReason: "GRN_PRICE_CHANGE",
      });
      if (res) count += 1;
    }
    return count;
  }

  async upsertRecipe(user: AuthenticatedTenantUser, dto: UpsertRecipeDto) {
    const laborPaise = dto.laborCostPaise
      ? parseBigIntStrict(dto.laborCostPaise, "laborCostPaise")
      : 0n;

    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const product = await tx.product.findFirst({
          where: { id: dto.productId, tenantId: user.tenantId, deletedAt: null },
        });
        if (!product) {
          throw new NotFoundException({
            code: "PRODUCT_NOT_FOUND",
            message: "Menu product not found for this tenant.",
          });
        }

        let recipe = await tx.recipe.findFirst({
          where: {
            tenantId: user.tenantId,
            productId: dto.productId,
            variantId: dto.variantId ?? null,
          },
          include: { versions: { orderBy: { versionNumber: "desc" }, take: 1 } },
        });

        const nextVersionNumber = (recipe?.versions[0]?.versionNumber ?? 0) + 1;

        if (!recipe) {
          recipe = await tx.recipe.create({
            data: {
              tenantId: user.tenantId,
              productId: dto.productId,
              variantId: dto.variantId ?? null,
              nameI18n: dto.nameI18n,
              yieldServings: dto.yieldServings ?? 1,
              servingSizeLabel: dto.servingSizeLabel?.trim() || "1 Portion",
              laborCostPaise: laborPaise,
              maxFoodCostBps: dto.maxFoodCostBps ?? 3500,
              prepInstructionsI18n: dto.prepInstructionsI18n ?? {},
            },
            include: { versions: true },
          });
        } else {
          await tx.recipe.update({
            where: { id: recipe.id },
            data: {
              nameI18n: dto.nameI18n,
              yieldServings: dto.yieldServings ?? recipe.yieldServings,
              servingSizeLabel:
                dto.servingSizeLabel?.trim() ?? recipe.servingSizeLabel,
              laborCostPaise: laborPaise,
              maxFoodCostBps: dto.maxFoodCostBps ?? recipe.maxFoodCostBps,
              prepInstructionsI18n:
                dto.prepInstructionsI18n ?? (recipe.prepInstructionsI18n as object),
            },
          });
        }

        const version = await tx.recipeVersion.create({
          data: {
            tenantId: user.tenantId,
            recipeId: recipe.id,
            versionNumber: nextVersionNumber,
            effectiveFrom: dto.effectiveFrom
              ? new Date(dto.effectiveFrom)
              : new Date(),
            notes: dto.versionNotes ?? null,
            createdBy: user.userId,
            ingredients: {
              create: dto.ingredients.map((ing) => ({
                itemId: ing.itemId,
                quantityMicro: parseBigIntStrict(ing.quantityMicro, "quantityMicro"),
                wastageBufferBps: ing.wastageBufferBps ?? 0,
                packagingScope: ing.packagingScope ?? "NONE",
                isOptional: ing.isOptional ?? false,
              })),
            },
          },
          include: {
            ingredients: {
              include: {
                item: {
                  select: { id: true, sku: true, nameI18n: true, baseUnit: true, itemType: true },
                },
              },
            },
          },
        });

        await tx.recipe.update({
          where: { id: recipe.id },
          data: { activeVersionId: version.id },
        });

        const snapshotOutletId = dto.outletId ?? user.allowedOutletIds[0];
        let snapshot = null;
        if (snapshotOutletId) {
          const snapRes = await this.computeAndSnapshotRecipeInTx(tx, {
            tenantId: user.tenantId,
            outletId: snapshotOutletId,
            recipeId: recipe.id,
            triggerReason: "RECIPE_SAVED",
          });
          snapshot = snapRes?.snapshot ?? null;
        }

        const fullRecipe = await tx.recipe.findFirstOrThrow({
          where: { id: recipe.id },
          include: {
            product: { select: { id: true, nameI18n: true, basePricePaise: true } },
            variant: { select: { id: true, nameI18n: true, pricePaise: true } },
            versions: {
              orderBy: { versionNumber: "desc" },
              include: {
                ingredients: {
                  include: {
                    item: {
                      select: { id: true, sku: true, nameI18n: true, baseUnit: true, itemType: true },
                    },
                  },
                },
              },
            },
            substitutions: true,
          },
        });

        return { recipe: fullRecipe, activeVersion: version, snapshot };
      },
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "RECIPE_VERSION_SAVED",
      entityType: "recipe",
      entityId: res.recipe.id,
      afterState: {
        productId: dto.productId,
        versionNumber: res.activeVersion.versionNumber,
        ingredientCount: dto.ingredients.length,
      },
    });

    return serializeBigInts(res);
  }

  async bulkUpsertRecipes(
    user: AuthenticatedTenantUser,
    dto: BulkUpsertRecipesDto,
  ) {
    const results: unknown[] = [];
    const errors: Array<{ rowIndex: number; productId: string; error: string }> = [];

    for (let idx = 0; idx < dto.recipes.length; idx++) {
      const r = dto.recipes[idx];
      try {
        results.push(await this.upsertRecipe(user, r));
      } catch (err) {
        errors.push({
          rowIndex: idx + 1,
          productId: r.productId,
          error: err instanceof Error ? err.message : "Validation failed",
        });
      }
    }

    const batch = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) =>
        tx.recipeImportBatch.create({
          data: {
            tenantId: user.tenantId,
            fileName: dto.fileName?.trim() || "bulk-recipes.csv",
            totalRows: dto.recipes.length,
            importedRows: results.length,
            failedRows: errors.length,
            errorSummary: errors,
            importedBy: user.userId,
          },
        }),
    );

    return {
      batchId: batch.id,
      count: results.length,
      failedCount: errors.length,
      errors,
      recipes: results,
    };
  }

  async listImportHistory(user: AuthenticatedTenantUser) {
    const batches = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) =>
        tx.recipeImportBatch.findMany({
          where: { tenantId: user.tenantId },
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
    );
    return { batches };
  }

  async duplicateRecipe(
    user: AuthenticatedTenantUser,
    sourceRecipeId: string,
    dto: DuplicateRecipeDto,
  ) {
    const source = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) =>
        tx.recipe.findFirst({
          where: { id: sourceRecipeId, tenantId: user.tenantId },
          include: {
            versions: {
              orderBy: { versionNumber: "desc" },
              take: 1,
              include: { ingredients: true },
            },
          },
        }),
    );
    if (!source || !source.versions[0]) {
      throw new NotFoundException({
        code: "RECIPE_NOT_FOUND",
        message: "Source recipe not found.",
      });
    }

    const v = source.versions[0];
    return this.upsertRecipe(user, {
      productId: dto.targetProductId,
      variantId: dto.targetVariantId,
      nameI18n: dto.nameI18n ?? (source.nameI18n as Record<string, string>),
      yieldServings: source.yieldServings,
      servingSizeLabel: source.servingSizeLabel,
      laborCostPaise: source.laborCostPaise.toString(),
      maxFoodCostBps: source.maxFoodCostBps,
      prepInstructionsI18n: source.prepInstructionsI18n as Record<string, string>,
      versionNotes: `Duplicated from recipe ${source.id}`,
      outletId: dto.outletId,
      ingredients: v.ingredients.map((i) => ({
        itemId: i.itemId,
        quantityMicro: i.quantityMicro.toString(),
        wastageBufferBps: i.wastageBufferBps,
        packagingScope: i.packagingScope as UpsertRecipeDto["ingredients"][0]["packagingScope"],
        isOptional: i.isOptional,
      })),
    });
  }

  async approveSubstitution(
    user: AuthenticatedTenantUser,
    recipeId: string,
    dto: ApproveSubstitutionDto,
  ) {
    if (dto.originalItemId === dto.substituteItemId) {
      throw new BadRequestException({
        code: "INVALID_SUBSTITUTION",
        message: "Substitute item must differ from original item.",
      });
    }

    const sub = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const recipe = await tx.recipe.findFirst({
          where: { id: recipeId, tenantId: user.tenantId },
        });
        if (!recipe) {
          throw new NotFoundException({
            code: "RECIPE_NOT_FOUND",
            message: "Recipe not found.",
          });
        }
        return tx.recipeSubstitution.create({
          data: {
            tenantId: user.tenantId,
            recipeId: recipe.id,
            originalItemId: dto.originalItemId,
            substituteItemId: dto.substituteItemId,
            conversionRatioBps: dto.conversionRatioBps ?? 10000,
            reason: dto.reason.trim(),
            approvedBy: user.userId,
          },
        });
      },
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "RECIPE_SUBSTITUTION_APPROVED",
      entityType: "recipe_substitution",
      entityId: sub.id,
      afterState: {
        recipeId,
        originalItemId: dto.originalItemId,
        substituteItemId: dto.substituteItemId,
        reason: dto.reason.trim(),
      },
    });

    return serializeBigInts(sub);
  }

  async listRecipes(user: AuthenticatedTenantUser) {
    const recipes = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) =>
        tx.recipe.findMany({
          where: { tenantId: user.tenantId, isActive: true },
          include: {
            product: { select: { id: true, nameI18n: true, basePricePaise: true, shortCode: true } },
            variant: { select: { id: true, nameI18n: true, pricePaise: true } },
            versions: {
              orderBy: { versionNumber: "desc" },
              include: {
                ingredients: {
                  include: {
                    item: {
                      select: { id: true, sku: true, nameI18n: true, baseUnit: true, itemType: true },
                    },
                  },
                },
              },
            },
            substitutions: true,
            costSnapshots: {
              orderBy: { createdAt: "desc" },
              take: 5,
            },
          },
          orderBy: { updatedAt: "desc" },
        }),
    );

    return serializeBigInts({ recipes });
  }

  /**
   * Real-time Food Costing, Contribution Margin (explicitly NOT net profit) & Menu Engineering Report.
   * Uses outlet-specific selling prices and live Moving WAC.
   */
  async getFoodCostingReport(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);

    const report = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const recipes = await tx.recipe.findMany({
          where: { tenantId: user.tenantId, isActive: true },
          include: {
            product: {
              include: {
                outletOverrides: {
                  where: { tenantId: user.tenantId, outletId },
                },
              },
            },
            variant: true,
            versions: {
              orderBy: { versionNumber: "desc" },
              take: 1,
              include: {
                ingredients: {
                  include: {
                    item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
                  },
                },
              },
            },
            costSnapshots: {
              where: { outletId },
              orderBy: { createdAt: "desc" },
              take: 5,
            },
          },
        });

        const balances = await tx.outletStockBalance.findMany({
          where: { tenantId: user.tenantId, outletId },
        });
        const wacMap = new Map(balances.map((b) => [b.itemId, b.weightedAvgCostPaise]));

        // Sales volume over last 30 days for Menu Engineering popularity axis
        const since = new Date(Date.now() - 30 * 86400_000);
        const soldItems = await tx.orderItem.groupBy({
          by: ["productId"],
          where: {
            tenantId: user.tenantId,
            status: "ACTIVE",
            order: { outletId, createdAt: { gte: since } },
          },
          _sum: { quantity: true },
        });
        const salesMap = new Map(
          soldItems.map((s) => [s.productId, s._sum.quantity ?? 0]),
        );

        const computed = recipes.map((r) => {
          const v = r.versions[0];
          const sellingPricePaise = BigInt(
            r.variant?.pricePaise ??
              r.product.outletOverrides[0]?.priceOverridePaise ??
              r.product.basePricePaise,
          );

          const calc = calculateRecipeCost({
            ingredients: (v?.ingredients ?? []).map((ing) => ({
              quantityMicro: ing.quantityMicro,
              wastageBufferBps: ing.wastageBufferBps,
              unitCostPaisePerBase: wacMap.get(ing.itemId) ?? 0n,
              isPackaging: ing.packagingScope !== "NONE",
            })),
            yieldServings: r.yieldServings,
            laborCostPaise: r.laborCostPaise,
            sellingPricePaise,
          });

          const unitsSold30d = salesMap.get(r.productId) ?? 0;
          const isLowMarginAlert = calc.foodCostBps > r.maxFoodCostBps;

          return {
            recipeId: r.id,
            productId: r.productId,
            variantId: r.variantId,
            nameI18n: r.nameI18n,
            yieldServings: r.yieldServings,
            maxFoodCostBps: r.maxFoodCostBps,
            unitsSold30d,
            isLowMarginAlert,
            ...calc,
            recentSnapshots: r.costSnapshots,
            derivationFormula:
              "Contribution Margin = Outlet Selling Price − (Ingredient Cost with Wastage Buffer + Packaging Cost + Labor Allocation). Note: Contribution Margin is NOT Net Business Profit.",
          };
        });

        const avgUnits =
          computed.length > 0
            ? computed.reduce((s, c) => s + c.unitsSold30d, 0) / computed.length
            : 0;
        const avgMargin =
          computed.length > 0
            ? computed.reduce((s, c) => s + c.contributionMarginPaise, 0n) /
              BigInt(computed.length)
            : 0n;

        const itemsWithQuadrant = computed.map((c) => ({
          ...c,
          menuEngineeringQuadrant: classifyMenuEngineering({
            unitsSold: c.unitsSold30d,
            avgUnitsSold: avgUnits,
            contributionMarginPaise: c.contributionMarginPaise,
            avgContributionMarginPaise: avgMargin,
          }),
        }));

        return {
          outletId,
          disclaimer:
            "Contribution Margin reflects direct recipe cost (ingredients + packaging + labor) vs. selling price. It is NOT audited net business profit.",
          lowMarginAlertCount: itemsWithQuadrant.filter((i) => i.isLowMarginAlert)
            .length,
          items: itemsWithQuadrant,
        };
      },
    );

    return serializeBigInts(report);
  }

  // ---------------------------------------------------------------------------
  // POS BILLING & OFFLINE SYNC INTEGRATION: Automatic FEFO Recipe Deduction & Void Reversal
  // ---------------------------------------------------------------------------

  /**
   * Automatically deducts recipe ingredients + order-type-applicable packaging for a finalized bill.
   * - Idempotent per (billId, itemId) via stock_movements(tenant_id, idempotency_key)
   * - Never drops a finalized/offline customer bill on stock shortage; records NEGATIVE_STOCK_EXCEPTION in audit_logs
   */
  async deductForBillInTx(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      outletId: string;
      billId: string;
      orderType: string;
      items: Array<{ productId: string; variantId?: string | null; quantity: number }>;
      actorUserId: string;
    },
  ): Promise<{
    deductedMovements: number;
    negativeStockExceptions: Array<{ itemId: string; balanceAfterMicro: string }>;
  }> {
    if (params.items.length === 0) {
      return { deductedMovements: 0, negativeStockExceptions: [] };
    }

    const productIds = Array.from(new Set(params.items.map((i) => i.productId)));
    const recipes = await tx.recipe.findMany({
      where: {
        tenantId: params.tenantId,
        productId: { in: productIds },
        isActive: true,
      },
      include: {
        versions: {
          orderBy: { versionNumber: "desc" },
          take: 1,
          include: { ingredients: true },
        },
      },
    });

    // Aggregate total micro consumption per inventory item across all bill items
    const consumptionMap = new Map<string, bigint>();

    for (const sold of params.items) {
      const recipe =
        (sold.variantId
          ? recipes.find(
              (r) => r.productId === sold.productId && r.variantId === sold.variantId,
            )
          : null) ??
        recipes.find((r) => r.productId === sold.productId && !r.variantId);

      if (!recipe || !recipe.versions[0]) continue;

      const yieldDiv = BigInt(Math.max(1, recipe.yieldServings));
      const qtyBig = BigInt(Math.max(1, sold.quantity));

      for (const ing of recipe.versions[0].ingredients) {
        if (!packagingAppliesToOrderType(ing.packagingScope, params.orderType)) {
          continue;
        }
        const withBuffer = applyWastageBufferMicro(
          ing.quantityMicro,
          ing.wastageBufferBps,
        );
        const totalForLine = (withBuffer * qtyBig + yieldDiv / 2n) / yieldDiv;
        if (totalForLine > 0n) {
          consumptionMap.set(
            ing.itemId,
            (consumptionMap.get(ing.itemId) ?? 0n) + totalForLine,
          );
        }
      }
    }

    // Sort itemIds deterministically to prevent deadlocks under concurrent bills!
    const sortedItemIds = Array.from(consumptionMap.keys()).sort();
    let deductedMovements = 0;
    const negativeStockExceptions: Array<{
      itemId: string;
      balanceAfterMicro: string;
    }> = [];

    for (const itemId of sortedItemIds) {
      const consumeMicro = consumptionMap.get(itemId)!;
      const res = await this.inventoryService.applyStockDeltaInTx(tx, {
        tenantId: params.tenantId,
        outletId: params.outletId,
        itemId,
        deltaMicro: -consumeMicro,
        movementType: "RECIPE_SALE_DEDUCTION",
        referenceType: "BILL",
        referenceId: params.billId,
        reasonCode: `POS_SALE_${params.orderType}`,
        idempotencyKey: `bill-deduct:${params.billId}:${itemId}`,
        actorUserId: params.actorUserId,
        allowNegativeOverride: true, // Never lose a finalized/offline customer bill
      });

      if (!res.idempotentReplay) {
        deductedMovements += 1;
      }
      if (res.negativeStockException) {
        negativeStockExceptions.push({
          itemId,
          balanceAfterMicro: res.balanceAfterMicro.toString(),
        });
      }
    }

    if (negativeStockExceptions.length > 0) {
      await tx.auditLog.create({
        data: {
          tenantId: params.tenantId,
          outletId: params.outletId,
          actorUserId: params.actorUserId,
          action: "NEGATIVE_STOCK_EXCEPTION",
          entityType: "bill",
          entityId: params.billId,
          afterState: {
            reason: "Bill finalized while stock was below required recipe quantity",
            exceptions: negativeStockExceptions,
          },
        },
      });
    }

    return { deductedMovements, negativeStockExceptions };
  }

  /**
   * Compensating movement when a finalized bill is voided.
   * - Never deletes original RECIPE_SALE_DEDUCTION movements.
   * - If `foodAlreadyPrepared = true`, records wastage instead of returning prepared food to usable stock!
   */
  async reverseForVoidedBillInTx(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      outletId: string;
      billId: string;
      reason: string;
      actorUserId: string;
      foodAlreadyPrepared?: boolean;
    },
  ): Promise<number> {
    const deductions = await tx.stockMovement.findMany({
      where: {
        tenantId: params.tenantId,
        outletId: params.outletId,
        movementType: "RECIPE_SALE_DEDUCTION",
        referenceType: "BILL",
        referenceId: params.billId,
      },
      orderBy: { itemId: "asc" },
    });

    if (deductions.length === 0) return 0;

    let reversedCount = 0;
    for (const d of deductions) {
      const qtyMicro = -d.deltaMicro;
      if (qtyMicro <= 0n) continue;

      if (params.foodAlreadyPrepared) {
        // Food was already cooked and cannot be returned to usable inventory -> log wastage!
        await tx.wastageLog.create({
          data: {
            tenantId: params.tenantId,
            outletId: params.outletId,
            itemId: d.itemId,
            batchId: d.batchId,
            quantityMicro: qtyMicro,
            costPaise: d.totalCostPaise,
            reason: "OTHER",
            notes: `Voided bill ${params.billId} (prepared food non-returnable): ${params.reason}`,
            loggedBy: params.actorUserId,
          },
        });
        reversedCount += 1;
      } else {
        const res = await this.inventoryService.applyStockDeltaInTx(tx, {
          tenantId: params.tenantId,
          outletId: params.outletId,
          itemId: d.itemId,
          deltaMicro: qtyMicro,
          movementType: "RECIPE_VOID_REVERSAL",
          explicitUnitCostPaise: d.unitCostPaise,
          referenceType: "BILL_VOID",
          referenceId: params.billId,
          reasonCode: "BILL_VOID_REVERSAL",
          notes: params.reason,
          idempotencyKey: `bill-void-rev:${params.billId}:${d.itemId}`,
          actorUserId: params.actorUserId,
        });
        if (!res.idempotentReplay) reversedCount += 1;
      }
    }

    return reversedCount;
  }
}
