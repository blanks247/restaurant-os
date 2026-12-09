import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import {
  Prisma,
  PrismaClient,
  withTenantContext,
} from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import {
  computeStockLineValuePaise,
  computeWeightedAverageCost,
  parseBigIntStrict,
  serializeBigInts,
} from "@restaurant-os/utils";
import {
  buildCursorPage,
  normalizePageLimit,
} from "../common/pagination.util";
import { AuditLogService } from "../security/audit-log.service";
import type {
  AddBatchDto,
  AddUnitConversionDto,
  ApproveStockCountDto,
  CancelTransferDto,
  CreateInventoryItemDto,
  CreateStockCountDto,
  CreateStockTransferDto,
  DispatchTransferDto,
  LogWastageDto,
  OpeningStockDto,
  ReceiveTransferDto,
  StockAdjustmentDto,
  UpdateInventoryItemDto,
  UpdateNegativeStockSettingDto,
} from "./inventory.dto";

interface LockedBalanceRow {
  id: string;
  on_hand_micro: bigint;
  in_transit_out_micro: bigint;
  opening_stock_micro: bigint;
  weighted_avg_cost_paise: bigint;
  total_value_paise: bigint;
}

interface LockedBatchRow {
  id: string;
  remaining_micro: bigint;
  unit_cost_paise: bigint;
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string): void {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "You are not authorized to access inventory for this outlet.",
      });
    }
  }

  private async getAllowNegativeStock(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<boolean> {
    const restaurant = await tx.restaurant.findFirst({
      where: { tenantId },
      select: { allowNegativeStock: true },
    });
    return restaurant?.allowNegativeStock ?? false;
  }

  private async ensureAndLockBalance(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    itemId: string,
  ): Promise<LockedBalanceRow> {
    const id = randomUUID();
    await tx.$executeRaw`
      INSERT INTO public.outlet_stock_balances (
        id, tenant_id, outlet_id, item_id,
        on_hand_micro, in_transit_out_micro, opening_stock_micro,
        weighted_avg_cost_paise, total_value_paise, updated_at
      )
      VALUES (
        ${id}::uuid, ${tenantId}::uuid, ${outletId}::uuid, ${itemId}::uuid,
        0, 0, 0, 0, 0, NOW()
      )
      ON CONFLICT (tenant_id, outlet_id, item_id) DO NOTHING
    `;

    const rows = await tx.$queryRaw<LockedBalanceRow[]>`
      SELECT id, on_hand_micro, in_transit_out_micro, opening_stock_micro,
             weighted_avg_cost_paise, total_value_paise
      FROM public.outlet_stock_balances
      WHERE tenant_id = ${tenantId}::uuid
        AND outlet_id = ${outletId}::uuid
        AND item_id = ${itemId}::uuid
      FOR UPDATE
    `;

    if (!rows[0]) {
      throw new NotFoundException({
        code: "STOCK_BALANCE_LOCK_FAILED",
        message: "Failed to initialize and lock outlet stock balance.",
      });
    }
    return rows[0];
  }

  /**
   * Core atomic stock mutation primitive:
   * - Enforces idempotency via stock_movements(tenant_id, idempotency_key)
   * - Acquires row-level FOR UPDATE lock on outlet_stock_balances
   * - Enforces restaurant allow_negative_stock guard
   * - Computes exact BigInt Moving Weighted Average Cost (WAC) on receipts
   * - Performs FEFO batch deduction for batch-tracked items on outflows
   * - Appends immutable row to stock_movements
   */
  async applyStockDeltaInTx(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      outletId: string;
      itemId: string;
      deltaMicro: bigint;
      inTransitOutDeltaMicro?: bigint;
      movementType: Prisma.StockMovementUncheckedCreateInput["movementType"];
      explicitUnitCostPaise?: bigint;
      batchId?: string;
      referenceType?: string;
      referenceId?: string;
      reasonCode?: string;
      notes?: string;
      idempotencyKey?: string;
      actorUserId: string;
      isOpening?: boolean;
      allowNegativeOverride?: boolean;
    },
  ): Promise<{
    idempotentReplay: boolean;
    movementId: string;
    balanceAfterMicro: bigint;
    unitCostPaise: bigint;
    totalCostPaise: bigint;
    wacAfterPaise: bigint;
    primaryBatchId: string | null;
    negativeStockException: boolean;
  }> {
    if (params.idempotencyKey) {
      const existing = await tx.stockMovement.findFirst({
        where: {
          tenantId: params.tenantId,
          idempotencyKey: params.idempotencyKey,
        },
      });
      if (existing) {
        const bal = await tx.outletStockBalance.findFirst({
          where: {
            tenantId: params.tenantId,
            outletId: params.outletId,
            itemId: params.itemId,
          },
        });
        return {
          idempotentReplay: true,
          movementId: existing.id,
          balanceAfterMicro: existing.balanceAfterMicro,
          unitCostPaise: existing.unitCostPaise,
          totalCostPaise: existing.totalCostPaise,
          wacAfterPaise: bal?.weightedAvgCostPaise ?? existing.unitCostPaise,
          primaryBatchId: existing.batchId,
          negativeStockException: existing.balanceAfterMicro < 0n,
        };
      }
    }

    const item = await tx.inventoryItem.findFirst({
      where: { id: params.itemId, tenantId: params.tenantId },
      select: { id: true, trackBatches: true },
    });
    if (!item) {
      throw new NotFoundException({
        code: "INVENTORY_ITEM_NOT_FOUND",
        message: "Inventory item not found for this tenant.",
      });
    }

    const locked = await this.ensureAndLockBalance(
      tx,
      params.tenantId,
      params.outletId,
      params.itemId,
    );

    const currentOnHand = BigInt(locked.on_hand_micro);
    const currentInTransitOut = BigInt(locked.in_transit_out_micro);
    const currentWac = BigInt(locked.weighted_avg_cost_paise);
    const nextOnHand = currentOnHand + params.deltaMicro;
    const nextInTransitOut =
      currentInTransitOut + (params.inTransitOutDeltaMicro ?? 0n);

    if (nextInTransitOut < 0n) {
      throw new ConflictException({
        code: "INVALID_IN_TRANSIT_STATE",
        message: "In-transit stock cannot become negative.",
      });
    }

    const allowNegative = await this.getAllowNegativeStock(tx, params.tenantId);
    const negativeStockException = nextOnHand < 0n && !allowNegative;
    if (negativeStockException && !params.allowNegativeOverride) {
      throw new BadRequestException({
        code: "INSUFFICIENT_STOCK",
        message:
          "Insufficient stock. Negative stock is disabled in restaurant settings.",
      });
    }

    let nextWac = currentWac;
    let movementUnitCost = currentWac;
    let movementTotalCost = 0n;
    let nextTotalValue = 0n;

    if (params.deltaMicro > 0n) {
      const incomingUnitCost = params.explicitUnitCostPaise ?? currentWac;
      const wacRes = computeWeightedAverageCost({
        currentQtyMicro: currentOnHand,
        currentWacPaisePerBase: currentWac,
        incomingQtyMicro: params.deltaMicro,
        incomingUnitCostPaisePerBase: incomingUnitCost,
      });
      nextWac = wacRes.newWacPaisePerBase;
      movementUnitCost = incomingUnitCost;
      movementTotalCost = wacRes.incomingTotalCostPaise;
      nextTotalValue = wacRes.newTotalValuePaise;
    } else if (params.deltaMicro < 0n) {
      movementUnitCost = params.explicitUnitCostPaise ?? currentWac;
      movementTotalCost = computeStockLineValuePaise(
        -params.deltaMicro,
        movementUnitCost,
      );
      nextTotalValue =
        nextOnHand > 0n
          ? computeStockLineValuePaise(nextOnHand, nextWac)
          : 0n;
    } else {
      nextTotalValue =
        nextOnHand > 0n
          ? computeStockLineValuePaise(nextOnHand, nextWac)
          : 0n;
    }

    // FEFO batch consumption for batch-tracked items on outflows
    let primaryBatchId: string | null = params.batchId ?? null;
    if (params.deltaMicro < 0n && item.trackBatches) {
      let remainingToDeduct = -params.deltaMicro;
      if (params.batchId) {
        const batches = await tx.$queryRaw<LockedBatchRow[]>`
          SELECT id, remaining_micro, unit_cost_paise
          FROM public.inventory_batches
          WHERE tenant_id = ${params.tenantId}::uuid
            AND outlet_id = ${params.outletId}::uuid
            AND item_id = ${params.itemId}::uuid
            AND id = ${params.batchId}::uuid
          FOR UPDATE
        `;
        const b = batches[0];
        if (!b) {
          throw new NotFoundException({
            code: "BATCH_NOT_FOUND",
            message: "Specified inventory batch not found.",
          });
        }
        const avail = BigInt(b.remaining_micro);
        if (avail < remainingToDeduct && !allowNegative) {
          throw new BadRequestException({
            code: "INSUFFICIENT_BATCH_STOCK",
            message: "Insufficient remaining quantity in the specified batch.",
          });
        }
        const nextRem = avail > remainingToDeduct ? avail - remainingToDeduct : 0n;
        await tx.inventoryBatch.update({
          where: { id: b.id },
          data: {
            remainingMicro: nextRem,
            status: nextRem === 0n ? "DEPLETED" : "ACTIVE",
          },
        });
        primaryBatchId = b.id;
      } else {
        const fefoBatches = await tx.$queryRaw<LockedBatchRow[]>`
          SELECT id, remaining_micro, unit_cost_paise
          FROM public.inventory_batches
          WHERE tenant_id = ${params.tenantId}::uuid
            AND outlet_id = ${params.outletId}::uuid
            AND item_id = ${params.itemId}::uuid
            AND status = 'ACTIVE'
            AND remaining_micro > 0
          ORDER BY expires_at ASC NULLS LAST, created_at ASC
          FOR UPDATE
        `;
        for (const b of fefoBatches) {
          if (remainingToDeduct <= 0n) break;
          const avail = BigInt(b.remaining_micro);
          const take = avail >= remainingToDeduct ? remainingToDeduct : avail;
          const nextRem = avail - take;
          await tx.inventoryBatch.update({
            where: { id: b.id },
            data: {
              remainingMicro: nextRem,
              status: nextRem === 0n ? "DEPLETED" : "ACTIVE",
            },
          });
          if (!primaryBatchId) {
            primaryBatchId = b.id;
          }
          remainingToDeduct -= take;
        }
      }
    }

    await tx.outletStockBalance.update({
      where: { id: locked.id },
      data: {
        onHandMicro: nextOnHand,
        inTransitOutMicro: nextInTransitOut,
        openingStockMicro: params.isOpening
          ? BigInt(locked.opening_stock_micro) + params.deltaMicro
          : undefined,
        weightedAvgCostPaise: nextWac,
        totalValuePaise: nextTotalValue,
      },
    });

    const movement = await tx.stockMovement.create({
      data: {
        tenantId: params.tenantId,
        outletId: params.outletId,
        itemId: params.itemId,
        batchId: primaryBatchId,
        movementType: params.movementType,
        deltaMicro: params.deltaMicro,
        balanceAfterMicro: nextOnHand,
        unitCostPaise: movementUnitCost,
        totalCostPaise: movementTotalCost,
        referenceType: params.referenceType ?? null,
        referenceId: params.referenceId ?? null,
        reasonCode: params.reasonCode ?? null,
        notes: params.notes ?? null,
        idempotencyKey: params.idempotencyKey ?? null,
        actorUserId: params.actorUserId,
      },
    });

    return {
      idempotentReplay: false,
      movementId: movement.id,
      balanceAfterMicro: nextOnHand,
      unitCostPaise: movementUnitCost,
      totalCostPaise: movementTotalCost,
      wacAfterPaise: nextWac,
      primaryBatchId,
      negativeStockException,
    };
  }

  // ---------------------------------------------------------------------------
  // 1. Restaurant Negative-Stock Setting & Inventory Items / Units
  // ---------------------------------------------------------------------------

  async updateNegativeStockSetting(
    user: AuthenticatedTenantUser,
    dto: UpdateNegativeStockSettingDto,
  ) {
    const updated = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const restaurant = await tx.restaurant.findFirst({
          where: { tenantId: user.tenantId },
        });
        if (!restaurant) {
          throw new NotFoundException({
            code: "RESTAURANT_NOT_FOUND",
            message: "Restaurant not found.",
          });
        }
        return tx.restaurant.update({
          where: { id: restaurant.id },
          data: { allowNegativeStock: dto.allowNegativeStock },
          select: { id: true, allowNegativeStock: true },
        });
      },
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "INVENTORY_NEGATIVE_STOCK_SETTING_UPDATED",
      entityType: "restaurant",
      entityId: updated.id,
      afterState: { allowNegativeStock: updated.allowNegativeStock },
    });

    return updated;
  }

  async createItem(user: AuthenticatedTenantUser, dto: CreateInventoryItemDto) {
    const factor = dto.purchaseToBaseFactor
      ? parseBigIntStrict(dto.purchaseToBaseFactor, "purchaseToBaseFactor")
      : 1000n;
    if (factor <= 0n) {
      throw new BadRequestException({
        code: "INVALID_UNIT_FACTOR",
        message: "purchaseToBaseFactor must be greater than zero.",
      });
    }

    const minStock = dto.minStockMicro
      ? parseBigIntStrict(dto.minStockMicro, "minStockMicro")
      : 0n;
    const maxStock = dto.maxStockMicro
      ? parseBigIntStrict(dto.maxStockMicro, "maxStockMicro")
      : 0n;

    const item = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const dup = await tx.inventoryItem.findFirst({
          where: { tenantId: user.tenantId, sku: dto.sku.trim().toUpperCase() },
        });
        if (dup) {
          throw new ConflictException({
            code: "SKU_ALREADY_EXISTS",
            message: `Inventory SKU ${dto.sku} already exists.`,
          });
        }
        return tx.inventoryItem.create({
          data: {
            tenantId: user.tenantId,
            sku: dto.sku.trim().toUpperCase(),
            nameI18n: dto.nameI18n,
            categoryName: dto.categoryName?.trim() || "General",
            itemType: dto.itemType,
            baseUnit: dto.baseUnit,
            purchaseUnit: dto.purchaseUnit?.trim().toUpperCase() || "KG",
            purchaseToBaseFactor: factor,
            minStockMicro: minStock,
            maxStockMicro: maxStock,
            trackBatches: dto.trackBatches ?? false,
          },
          include: { unitConversions: true },
        });
      },
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "INVENTORY_ITEM_CREATED",
      entityType: "inventory_item",
      entityId: item.id,
      afterState: { sku: item.sku, itemType: item.itemType, baseUnit: item.baseUnit },
    });

    return serializeBigInts(item);
  }

  async updateItem(
    user: AuthenticatedTenantUser,
    itemId: string,
    dto: UpdateInventoryItemDto,
  ) {
    const updated = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const existing = await tx.inventoryItem.findFirst({
          where: { id: itemId, tenantId: user.tenantId },
        });
        if (!existing) {
          throw new NotFoundException({
            code: "INVENTORY_ITEM_NOT_FOUND",
            message: "Inventory item not found.",
          });
        }
        return tx.inventoryItem.update({
          where: { id: existing.id },
          data: {
            nameI18n: dto.nameI18n ?? undefined,
            categoryName: dto.categoryName?.trim() ?? undefined,
            purchaseUnit: dto.purchaseUnit?.trim().toUpperCase() ?? undefined,
            purchaseToBaseFactor: dto.purchaseToBaseFactor
              ? parseBigIntStrict(dto.purchaseToBaseFactor, "purchaseToBaseFactor")
              : undefined,
            minStockMicro: dto.minStockMicro
              ? parseBigIntStrict(dto.minStockMicro, "minStockMicro")
              : undefined,
            maxStockMicro: dto.maxStockMicro
              ? parseBigIntStrict(dto.maxStockMicro, "maxStockMicro")
              : undefined,
            trackBatches: dto.trackBatches ?? undefined,
            isActive: dto.isActive ?? undefined,
          },
          include: { unitConversions: true },
        });
      },
    );

    return serializeBigInts(updated);
  }

  async addUnitConversion(
    user: AuthenticatedTenantUser,
    itemId: string,
    dto: AddUnitConversionDto,
  ) {
    const factor = parseBigIntStrict(dto.toBaseFactor, "toBaseFactor");
    if (factor <= 0n) {
      throw new BadRequestException({
        code: "INVALID_UNIT_FACTOR",
        message: "toBaseFactor must be greater than zero.",
      });
    }

    const conv = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const item = await tx.inventoryItem.findFirst({
          where: { id: itemId, tenantId: user.tenantId },
        });
        if (!item) {
          throw new NotFoundException({
            code: "INVENTORY_ITEM_NOT_FOUND",
            message: "Inventory item not found.",
          });
        }
        return tx.inventoryUnitConversion.upsert({
          where: {
            tenantId_itemId_unitName: {
              tenantId: user.tenantId,
              itemId,
              unitName: dto.unitName.trim().toUpperCase(),
            },
          },
          update: { toBaseFactor: factor },
          create: {
            tenantId: user.tenantId,
            itemId,
            unitName: dto.unitName.trim().toUpperCase(),
            toBaseFactor: factor,
          },
        });
      },
    );

    return serializeBigInts(conv);
  }

  async listItemsWithBalances(
    user: AuthenticatedTenantUser,
    outletId: string,
    itemType?: "RAW_MATERIAL" | "PACKAGING" | "SEMI_FINISHED",
  ) {
    this.assertOutletAccess(user, outletId);

    const result = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const allowNegativeStock = await this.getAllowNegativeStock(
          tx,
          user.tenantId,
        );
        const items = await tx.inventoryItem.findMany({
          where: {
            tenantId: user.tenantId,
            isActive: true,
            ...(itemType ? { itemType } : {}),
          },
          include: {
            unitConversions: true,
            balances: {
              where: { tenantId: user.tenantId, outletId },
            },
          },
          orderBy: [{ itemType: "asc" }, { sku: "asc" }],
        });

        return {
          allowNegativeStock,
          items: items.map((item) => {
            const bal = item.balances[0];
            const onHandMicro = bal?.onHandMicro ?? 0n;
            const inTransitOutMicro = bal?.inTransitOutMicro ?? 0n;
            const isLowStock =
              item.minStockMicro > 0n && onHandMicro <= item.minStockMicro;
            return {
              ...item,
              balance: {
                onHandMicro,
                inTransitOutMicro,
                openingStockMicro: bal?.openingStockMicro ?? 0n,
                weightedAvgCostPaise: bal?.weightedAvgCostPaise ?? 0n,
                totalValuePaise: bal?.totalValuePaise ?? 0n,
                lastCountedAt: bal?.lastCountedAt ?? null,
              },
              isLowStock,
            };
          }),
        };
      },
    );

    return serializeBigInts(result);
  }

  // ---------------------------------------------------------------------------
  // 2. Opening Stock, Adjustments & Batches (FEFO)
  // ---------------------------------------------------------------------------

  async recordOpeningStock(user: AuthenticatedTenantUser, dto: OpeningStockDto) {
    this.assertOutletAccess(user, dto.outletId);
    const qty = parseBigIntStrict(dto.quantityMicro, "quantityMicro");
    const unitCost = parseBigIntStrict(dto.unitCostPaise, "unitCostPaise");
    if (qty <= 0n) {
      throw new BadRequestException({
        code: "INVALID_QUANTITY",
        message: "Opening stock quantity must be positive.",
      });
    }

    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        let batchId: string | undefined;
        if (dto.batchNumber) {
          const existingMove = await tx.stockMovement.findFirst({
            where: {
              tenantId: user.tenantId,
              idempotencyKey: dto.idempotencyKey,
            },
          });
          if (!existingMove) {
            const batch = await tx.inventoryBatch.create({
              data: {
                tenantId: user.tenantId,
                outletId: dto.outletId,
                itemId: dto.itemId,
                batchNumber: dto.batchNumber.trim(),
                expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
                initialMicro: qty,
                remainingMicro: qty,
                unitCostPaise: unitCost,
                status: "ACTIVE",
              },
            });
            batchId = batch.id;
          }
        }

        return this.applyStockDeltaInTx(tx, {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          itemId: dto.itemId,
          deltaMicro: qty,
          movementType: "OPENING",
          explicitUnitCostPaise: unitCost,
          batchId,
          referenceType: "OPENING_STOCK",
          reasonCode: "OPENING_STOCK",
          notes: dto.notes,
          idempotencyKey: dto.idempotencyKey,
          actorUserId: user.userId,
          isOpening: true,
        });
      },
    );

    if (!res.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        action: "INVENTORY_OPENING_STOCK_RECORDED",
        entityType: "stock_movement",
        entityId: res.movementId,
        afterState: serializeBigInts({
          outletId: dto.outletId,
          itemId: dto.itemId,
          quantityMicro: qty,
          unitCostPaise: unitCost,
        }) as Record<string, unknown>,
      });
    }

    return serializeBigInts(res);
  }

  async recordAdjustment(user: AuthenticatedTenantUser, dto: StockAdjustmentDto) {
    this.assertOutletAccess(user, dto.outletId);
    const delta = parseBigIntStrict(dto.deltaMicro, "deltaMicro");
    if (delta === 0n) {
      throw new BadRequestException({
        code: "ZERO_ADJUSTMENT",
        message: "Stock adjustment delta cannot be zero.",
      });
    }
    const explicitCost = dto.unitCostPaise
      ? parseBigIntStrict(dto.unitCostPaise, "unitCostPaise")
      : undefined;

    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) =>
        this.applyStockDeltaInTx(tx, {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          itemId: dto.itemId,
          deltaMicro: delta,
          movementType: "MANUAL_ADJUSTMENT",
          explicitUnitCostPaise: explicitCost,
          batchId: dto.batchId,
          referenceType: "MANUAL_ADJUSTMENT",
          reasonCode: dto.reasonCode.trim(),
          notes: dto.notes,
          idempotencyKey: dto.idempotencyKey,
          actorUserId: user.userId,
        }),
    );

    if (!res.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        action: "INVENTORY_MANUAL_ADJUSTMENT",
        entityType: "stock_movement",
        entityId: res.movementId,
        afterState: serializeBigInts({
          outletId: dto.outletId,
          itemId: dto.itemId,
          deltaMicro: delta,
          reasonCode: dto.reasonCode,
        }) as Record<string, unknown>,
      });
    }

    return serializeBigInts(res);
  }

  async addBatch(user: AuthenticatedTenantUser, dto: AddBatchDto) {
    this.assertOutletAccess(user, dto.outletId);
    const qty = parseBigIntStrict(dto.quantityMicro, "quantityMicro");
    const unitCost = parseBigIntStrict(dto.unitCostPaise, "unitCostPaise");
    if (qty <= 0n) {
      throw new BadRequestException({
        code: "INVALID_QUANTITY",
        message: "Batch quantity must be positive.",
      });
    }

    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const existingMove = await tx.stockMovement.findFirst({
          where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
        });
        if (existingMove) {
          const existingBatch = existingMove.batchId
            ? await tx.inventoryBatch.findFirst({
                where: { id: existingMove.batchId, tenantId: user.tenantId },
              })
            : null;
          return {
            idempotentReplay: true,
            batch: existingBatch,
            movementId: existingMove.id,
          };
        }

        const batch = await tx.inventoryBatch.create({
          data: {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            itemId: dto.itemId,
            batchNumber: dto.batchNumber.trim(),
            manufacturedAt: dto.manufacturedAt
              ? new Date(dto.manufacturedAt)
              : null,
            expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
            initialMicro: qty,
            remainingMicro: qty,
            unitCostPaise: unitCost,
            status: "ACTIVE",
          },
        });

        const move = await this.applyStockDeltaInTx(tx, {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          itemId: dto.itemId,
          deltaMicro: qty,
          movementType: "MANUAL_ADJUSTMENT",
          explicitUnitCostPaise: unitCost,
          batchId: batch.id,
          referenceType: "BATCH_RECEIPT",
          referenceId: batch.id,
          reasonCode: "BATCH_ADDED",
          notes: dto.notes,
          idempotencyKey: dto.idempotencyKey,
          actorUserId: user.userId,
        });

        return { idempotentReplay: false, batch, movementId: move.movementId };
      },
    );

    return serializeBigInts(res);
  }

  async listBatches(
    user: AuthenticatedTenantUser,
    outletId: string,
    expiringWithinDays?: number,
  ) {
    this.assertOutletAccess(user, outletId);
    const now = new Date();
    const cutoff =
      expiringWithinDays !== undefined
        ? new Date(now.getTime() + expiringWithinDays * 86400_000)
        : undefined;

    const batches = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        // Auto-flag any active batch whose expiry timestamp has passed
        await tx.inventoryBatch.updateMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            status: "ACTIVE",
            expiresAt: { lt: now },
          },
          data: { status: "EXPIRED" },
        });

        return tx.inventoryBatch.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            ...(cutoff ? { expiresAt: { lte: cutoff } } : {}),
          },
          include: {
            item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
          },
          orderBy: [{ status: "asc" }, { expiresAt: "asc" }],
        });
      },
    );

    return serializeBigInts({ batches });
  }

  // ---------------------------------------------------------------------------
  // 3. Wastage Management
  // ---------------------------------------------------------------------------

  async logWastage(user: AuthenticatedTenantUser, dto: LogWastageDto) {
    this.assertOutletAccess(user, dto.outletId);
    const qty = parseBigIntStrict(dto.quantityMicro, "quantityMicro");
    if (qty <= 0n) {
      throw new BadRequestException({
        code: "INVALID_QUANTITY",
        message: "Wastage quantity must be positive.",
      });
    }

    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const move = await this.applyStockDeltaInTx(tx, {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          itemId: dto.itemId,
          deltaMicro: -qty,
          movementType: "WASTAGE",
          batchId: dto.batchId,
          referenceType: "WASTAGE",
          reasonCode: dto.reason,
          notes: dto.notes,
          idempotencyKey: dto.idempotencyKey,
          actorUserId: user.userId,
        });

        if (move.idempotentReplay) {
          return { idempotentReplay: true, movementId: move.movementId };
        }

        const wastage = await tx.wastageLog.create({
          data: {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            itemId: dto.itemId,
            batchId: move.primaryBatchId,
            quantityMicro: qty,
            costPaise: move.totalCostPaise,
            reason: dto.reason,
            notes: dto.notes ?? null,
            loggedBy: user.userId,
          },
        });

        return { idempotentReplay: false, wastage, movementId: move.movementId };
      },
    );

    if (!res.idempotentReplay && res.wastage) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        action: "INVENTORY_WASTAGE_LOGGED",
        entityType: "wastage_log",
        entityId: res.wastage.id,
        afterState: serializeBigInts({
          outletId: dto.outletId,
          itemId: dto.itemId,
          quantityMicro: qty,
          costPaise: res.wastage.costPaise,
          reason: dto.reason,
        }) as Record<string, unknown>,
      });
    }

    return serializeBigInts(res);
  }

  async listWastage(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    const logs = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) =>
        tx.wastageLog.findMany({
          where: { tenantId: user.tenantId, outletId },
          include: {
            item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
            batch: { select: { id: true, batchNumber: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
    );
    return serializeBigInts({ logs });
  }

  // ---------------------------------------------------------------------------
  // 4. Physical Stock Counts & Approvals
  // ---------------------------------------------------------------------------

  async createStockCount(user: AuthenticatedTenantUser, dto: CreateStockCountDto) {
    this.assertOutletAccess(user, dto.outletId);

    const count = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const countNumber = `CNT-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
        const balances = await tx.outletStockBalance.findMany({
          where: {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            itemId: { in: dto.items.map((i) => i.itemId) },
          },
        });
        const balMap = new Map(balances.map((b) => [b.itemId, b]));

        return tx.stockCount.create({
          data: {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            countNumber,
            status: "PENDING_APPROVAL",
            notes: dto.notes ?? null,
            createdBy: user.userId,
            items: {
              create: dto.items.map((entry) => {
                const bal = balMap.get(entry.itemId);
                const theoretical = bal?.onHandMicro ?? 0n;
                const counted = parseBigIntStrict(entry.countedMicro, "countedMicro");
                const variance = counted - theoretical;
                const wac = bal?.weightedAvgCostPaise ?? 0n;
                const varianceCost = computeStockLineValuePaise(variance, wac);
                return {
                  itemId: entry.itemId,
                  theoreticalMicro: theoretical,
                  countedMicro: counted,
                  varianceMicro: variance,
                  varianceCostPaise: varianceCost,
                };
              }),
            },
          },
          include: {
            items: {
              include: {
                item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
              },
            },
          },
        });
      },
    );

    return serializeBigInts(count);
  }

  async approveStockCount(
    user: AuthenticatedTenantUser,
    countId: string,
    dto: ApproveStockCountDto,
  ) {
    const result = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const count = await tx.stockCount.findFirst({
          where: { id: countId, tenantId: user.tenantId },
          include: { items: true },
        });
        if (!count) {
          throw new NotFoundException({
            code: "STOCK_COUNT_NOT_FOUND",
            message: "Physical stock count not found.",
          });
        }
        this.assertOutletAccess(user, count.outletId);

        if (count.status === "APPROVED") {
          return { idempotentReplay: true, count };
        }
        if (count.status !== "PENDING_APPROVAL" && count.status !== "DRAFT") {
          throw new ConflictException({
            code: "STOCK_COUNT_NOT_APPROVABLE",
            message: `Stock count in status ${count.status} cannot be approved.`,
          });
        }

        const sortedItems = [...count.items].sort((a, b) =>
          a.itemId.localeCompare(b.itemId),
        );
        const now = new Date();

        for (const line of sortedItems) {
          // Re-read locked live balance so variance adjusts cleanly to countedMicro
          const locked = await this.ensureAndLockBalance(
            tx,
            user.tenantId,
            count.outletId,
            line.itemId,
          );
          const liveDelta = line.countedMicro - BigInt(locked.on_hand_micro);
          if (liveDelta !== 0n) {
            await this.applyStockDeltaInTx(tx, {
              tenantId: user.tenantId,
              outletId: count.outletId,
              itemId: line.itemId,
              deltaMicro: liveDelta,
              movementType: "PHYSICAL_COUNT_ADJ",
              referenceType: "STOCK_COUNT",
              referenceId: count.id,
              reasonCode: "PHYSICAL_COUNT_VARIANCE",
              notes: `Approved ${count.countNumber}`,
              idempotencyKey: `${dto.idempotencyKey}:${line.itemId}`,
              actorUserId: user.userId,
            });
          }
          await tx.outletStockBalance.update({
            where: { id: locked.id },
            data: { lastCountedAt: now },
          });
        }

        const approved = await tx.stockCount.update({
          where: { id: count.id },
          data: {
            status: "APPROVED",
            approvedBy: user.userId,
            approvedAt: now,
          },
          include: { items: true },
        });

        return { idempotentReplay: false, count: approved };
      },
    );

    if (!result.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        action: "INVENTORY_STOCK_COUNT_APPROVED",
        entityType: "stock_count",
        entityId: countId,
        afterState: { countNumber: result.count.countNumber, status: "APPROVED" },
      });
    }

    return serializeBigInts(result);
  }

  async listStockCounts(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    const counts = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) =>
        tx.stockCount.findMany({
          where: { tenantId: user.tenantId, outletId },
          include: {
            items: {
              include: {
                item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
              },
            },
          },
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
    );
    return serializeBigInts({ counts });
  }

  // ---------------------------------------------------------------------------
  // 5. Inter-Outlet Stock Transfers (In-Transit, Idempotency & Cancellation Reversal)
  // ---------------------------------------------------------------------------

  async createTransfer(
    user: AuthenticatedTenantUser,
    dto: CreateStockTransferDto,
  ) {
    if (dto.fromOutletId === dto.toOutletId) {
      throw new BadRequestException({
        code: "SAME_OUTLET_TRANSFER",
        message: "Source and destination outlets must be different.",
      });
    }
    this.assertOutletAccess(user, dto.fromOutletId);

    const transfer = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const outlets = await tx.outlet.findMany({
          where: {
            tenantId: user.tenantId,
            id: { in: [dto.fromOutletId, dto.toOutletId] },
          },
          select: { id: true },
        });
        if (outlets.length !== 2) {
          throw new NotFoundException({
            code: "OUTLET_NOT_FOUND",
            message: "Both source and destination outlets must belong to your tenant.",
          });
        }

        const transferNumber = `TRF-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
        return tx.stockTransfer.create({
          data: {
            tenantId: user.tenantId,
            transferNumber,
            fromOutletId: dto.fromOutletId,
            toOutletId: dto.toOutletId,
            status: "DRAFT",
            notes: dto.notes ?? null,
            createdBy: user.userId,
            items: {
              create: dto.items.map((i) => {
                const q = parseBigIntStrict(i.quantityMicro, "quantityMicro");
                if (q <= 0n) {
                  throw new BadRequestException({
                    code: "INVALID_QUANTITY",
                    message: "Transfer quantity must be positive.",
                  });
                }
                return {
                  itemId: i.itemId,
                  quantityMicro: q,
                };
              }),
            },
          },
          include: {
            fromOutlet: { select: { id: true, name: true, code: true } },
            toOutlet: { select: { id: true, name: true, code: true } },
            items: {
              include: {
                item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
              },
            },
          },
        });
      },
    );

    return serializeBigInts(transfer);
  }

  async dispatchTransfer(
    user: AuthenticatedTenantUser,
    transferId: string,
    dto: DispatchTransferDto,
  ) {
    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const existingByKey = await tx.stockTransfer.findFirst({
          where: {
            tenantId: user.tenantId,
            dispatchIdempotencyKey: dto.idempotencyKey,
          },
          include: { items: true },
        });
        if (existingByKey) {
          return { idempotentReplay: true, transfer: existingByKey };
        }

        const transfer = await tx.stockTransfer.findFirst({
          where: { id: transferId, tenantId: user.tenantId },
          include: { items: true },
        });
        if (!transfer) {
          throw new NotFoundException({
            code: "TRANSFER_NOT_FOUND",
            message: "Stock transfer not found.",
          });
        }
        this.assertOutletAccess(user, transfer.fromOutletId);

        if (transfer.status !== "DRAFT") {
          throw new ConflictException({
            code: "TRANSFER_ALREADY_PROCESSED",
            message: `Cannot dispatch transfer in status ${transfer.status}.`,
          });
        }

        const sortedItems = [...transfer.items].sort((a, b) =>
          a.itemId.localeCompare(b.itemId),
        );

        for (const line of sortedItems) {
          const move = await this.applyStockDeltaInTx(tx, {
            tenantId: user.tenantId,
            outletId: transfer.fromOutletId,
            itemId: line.itemId,
            deltaMicro: -line.quantityMicro,
            inTransitOutDeltaMicro: line.quantityMicro,
            movementType: "TRANSFER_OUT",
            referenceType: "STOCK_TRANSFER",
            referenceId: transfer.id,
            reasonCode: "TRANSFER_DISPATCHED",
            notes: `Dispatched ${transfer.transferNumber}`,
            idempotencyKey: `${dto.idempotencyKey}:${line.itemId}`,
            actorUserId: user.userId,
          });

          // Snapshot source WAC at dispatch so destination receives exact cost basis
          await tx.stockTransferItem.update({
            where: { id: line.id },
            data: { unitCostPaise: move.unitCostPaise },
          });
        }

        const updated = await tx.stockTransfer.update({
          where: { id: transfer.id },
          data: {
            status: "DISPATCHED",
            dispatchIdempotencyKey: dto.idempotencyKey,
            dispatchedBy: user.userId,
            dispatchedAt: new Date(),
          },
          include: { items: true },
        });

        return { idempotentReplay: false, transfer: updated };
      },
    );

    if (!res.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        action: "INVENTORY_TRANSFER_DISPATCHED",
        entityType: "stock_transfer",
        entityId: transferId,
        afterState: { transferNumber: res.transfer.transferNumber, status: "DISPATCHED" },
      });
    }

    return serializeBigInts(res);
  }

  async receiveTransfer(
    user: AuthenticatedTenantUser,
    transferId: string,
    dto: ReceiveTransferDto,
  ) {
    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const existingByKey = await tx.stockTransfer.findFirst({
          where: {
            tenantId: user.tenantId,
            receiveIdempotencyKey: dto.idempotencyKey,
          },
          include: { items: true },
        });
        if (existingByKey) {
          return { idempotentReplay: true, transfer: existingByKey };
        }

        const transfer = await tx.stockTransfer.findFirst({
          where: { id: transferId, tenantId: user.tenantId },
          include: { items: true },
        });
        if (!transfer) {
          throw new NotFoundException({
            code: "TRANSFER_NOT_FOUND",
            message: "Stock transfer not found.",
          });
        }
        this.assertOutletAccess(user, transfer.toOutletId);

        if (transfer.status !== "DISPATCHED") {
          throw new ConflictException({
            code: "TRANSFER_NOT_IN_TRANSIT",
            message: `Transfer must be DISPATCHED before receiving (current: ${transfer.status}).`,
          });
        }

        const sortedItems = [...transfer.items].sort((a, b) =>
          a.itemId.localeCompare(b.itemId),
        );

        for (const line of sortedItems) {
          // 1. Clear in-transit balance on source outlet
          const srcLocked = await this.ensureAndLockBalance(
            tx,
            user.tenantId,
            transfer.fromOutletId,
            line.itemId,
          );
          const nextInTransit =
            BigInt(srcLocked.in_transit_out_micro) - line.quantityMicro;
          if (nextInTransit < 0n) {
            throw new ConflictException({
              code: "IN_TRANSIT_UNDERFLOW",
              message: "Source in-transit balance inconsistency detected.",
            });
          }
          await tx.outletStockBalance.update({
            where: { id: srcLocked.id },
            data: { inTransitOutMicro: nextInTransit },
          });

          // 2. Credit destination outlet with exact dispatched unit cost (updating dest WAC)
          await this.applyStockDeltaInTx(tx, {
            tenantId: user.tenantId,
            outletId: transfer.toOutletId,
            itemId: line.itemId,
            deltaMicro: line.quantityMicro,
            movementType: "TRANSFER_IN",
            explicitUnitCostPaise: line.unitCostPaise,
            referenceType: "STOCK_TRANSFER",
            referenceId: transfer.id,
            reasonCode: "TRANSFER_RECEIVED",
            notes: `Received ${transfer.transferNumber}`,
            idempotencyKey: `${dto.idempotencyKey}:${line.itemId}`,
            actorUserId: user.userId,
          });
        }

        const updated = await tx.stockTransfer.update({
          where: { id: transfer.id },
          data: {
            status: "RECEIVED",
            receiveIdempotencyKey: dto.idempotencyKey,
            receivedBy: user.userId,
            receivedAt: new Date(),
          },
          include: { items: true },
        });

        return { idempotentReplay: false, transfer: updated };
      },
    );

    if (!res.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        action: "INVENTORY_TRANSFER_RECEIVED",
        entityType: "stock_transfer",
        entityId: transferId,
        afterState: { transferNumber: res.transfer.transferNumber, status: "RECEIVED" },
      });
    }

    return serializeBigInts(res);
  }

  async cancelTransfer(
    user: AuthenticatedTenantUser,
    transferId: string,
    dto: CancelTransferDto,
  ) {
    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const existingByKey = await tx.stockTransfer.findFirst({
          where: {
            tenantId: user.tenantId,
            cancelIdempotencyKey: dto.idempotencyKey,
          },
          include: { items: true },
        });
        if (existingByKey) {
          return { idempotentReplay: true, transfer: existingByKey };
        }

        const transfer = await tx.stockTransfer.findFirst({
          where: { id: transferId, tenantId: user.tenantId },
          include: { items: true },
        });
        if (!transfer) {
          throw new NotFoundException({
            code: "TRANSFER_NOT_FOUND",
            message: "Stock transfer not found.",
          });
        }
        this.assertOutletAccess(user, transfer.fromOutletId);

        if (transfer.status === "RECEIVED") {
          throw new ConflictException({
            code: "TRANSFER_ALREADY_RECEIVED",
            message:
              "Received transfers cannot be cancelled. Create a reverse transfer instead.",
          });
        }
        if (transfer.status === "CANCELLED") {
          return { idempotentReplay: true, transfer };
        }

        // If already DISPATCHED (in transit), post compensating TRANSFER_CANCEL_REVERSAL to source
        if (transfer.status === "DISPATCHED") {
          const sortedItems = [...transfer.items].sort((a, b) =>
            a.itemId.localeCompare(b.itemId),
          );
          for (const line of sortedItems) {
            await this.applyStockDeltaInTx(tx, {
              tenantId: user.tenantId,
              outletId: transfer.fromOutletId,
              itemId: line.itemId,
              deltaMicro: line.quantityMicro,
              inTransitOutDeltaMicro: -line.quantityMicro,
              movementType: "TRANSFER_CANCEL_REVERSAL",
              explicitUnitCostPaise: line.unitCostPaise,
              referenceType: "STOCK_TRANSFER",
              referenceId: transfer.id,
              reasonCode: "TRANSFER_CANCELLED",
              notes: `Cancelled ${transfer.transferNumber}: ${dto.reason.trim()}`,
              idempotencyKey: `${dto.idempotencyKey}:${line.itemId}`,
              actorUserId: user.userId,
            });
          }
        }

        const updated = await tx.stockTransfer.update({
          where: { id: transfer.id },
          data: {
            status: "CANCELLED",
            cancelIdempotencyKey: dto.idempotencyKey,
            cancelledBy: user.userId,
            cancelledAt: new Date(),
            cancelReason: dto.reason.trim(),
          },
          include: { items: true },
        });

        return { idempotentReplay: false, transfer: updated };
      },
    );

    if (!res.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        action: "INVENTORY_TRANSFER_CANCELLED",
        entityType: "stock_transfer",
        entityId: transferId,
        afterState: {
          transferNumber: res.transfer.transferNumber,
          status: "CANCELLED",
          reason: dto.reason.trim(),
        },
      });
    }

    return serializeBigInts(res);
  }

  async listTransfers(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    const transfers = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) =>
        tx.stockTransfer.findMany({
          where: {
            tenantId: user.tenantId,
            OR: [{ fromOutletId: outletId }, { toOutletId: outletId }],
          },
          include: {
            fromOutlet: { select: { id: true, name: true, code: true } },
            toOutlet: { select: { id: true, name: true, code: true } },
            items: {
              include: {
                item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
              },
            },
          },
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
    );
    return serializeBigInts({ transfers });
  }

  // ---------------------------------------------------------------------------
  // 6. Immutable Stock Ledger, Valuation Summary & Balance Reconciliation
  // ---------------------------------------------------------------------------

  async listMovements(
    user: AuthenticatedTenantUser,
    outletId: string,
    options?: {
      itemId?: string;
      movementType?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    this.assertOutletAccess(user, outletId);
    const limit = normalizePageLimit(options?.limit, 25, 100);
    const result = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        if (options?.cursor) {
          const exists = await tx.stockMovement.findFirst({
            where: { id: options.cursor, tenantId: user.tenantId, outletId },
            select: { id: true },
          });
          if (!exists) {
            return { items: [], pagination: { limit, hasMore: false, nextCursor: null } };
          }
        }
        const rows = await tx.stockMovement.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            ...(options?.itemId ? { itemId: options.itemId } : {}),
            ...(options?.movementType
              ? {
                  movementType:
                    options.movementType as Prisma.StockMovementUncheckedCreateInput["movementType"],
                }
              : {}),
          },
          include: {
            item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
            batch: { select: { id: true, batchNumber: true } },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(options?.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
        });
        return buildCursorPage(rows, limit);
      },
    );
    return serializeBigInts({
      movements: result.items,
      pagination: result.pagination,
    });
  }

  async getValuationSummary(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);

    const summary = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const items = await tx.inventoryItem.findMany({
          where: { tenantId: user.tenantId, isActive: true },
          include: {
            balances: {
              where: { tenantId: user.tenantId, outletId },
            },
          },
        });

        let totalValuePaise = 0n;
        let rawMaterialValuePaise = 0n;
        let packagingValuePaise = 0n;
        let inTransitValuePaise = 0n;
        let lowStockCount = 0;

        for (const item of items) {
          const b = item.balances[0];
          const onHandMicro = b?.onHandMicro ?? 0n;
          const totalVal = b?.totalValuePaise ?? 0n;

          totalValuePaise += totalVal;
          if (item.itemType === "PACKAGING") {
            packagingValuePaise += totalVal;
          } else {
            rawMaterialValuePaise += totalVal;
          }
          if (b && b.inTransitOutMicro > 0n) {
            inTransitValuePaise += computeStockLineValuePaise(
              b.inTransitOutMicro,
              b.weightedAvgCostPaise,
            );
          }
          if (item.minStockMicro > 0n && onHandMicro <= item.minStockMicro) {
            lowStockCount += 1;
          }
        }

        const expiringCutoff = new Date(Date.now() + 7 * 86400_000);
        const expiringBatchesCount = await tx.inventoryBatch.count({
          where: {
            tenantId: user.tenantId,
            outletId,
            status: "ACTIVE",
            remainingMicro: { gt: 0n },
            expiresAt: { lte: expiringCutoff },
          },
        });

        return {
          totalItemsTracked: items.length,
          totalValuePaise,
          rawMaterialValuePaise,
          packagingValuePaise,
          inTransitValuePaise,
          lowStockCount,
          expiringBatchesCount,
        };
      },
    );

    return serializeBigInts(summary);
  }

  /**
   * Reconciles live outlet_stock_balances against the immutable stock_movements ledger.
   * Guarantees zero drift between cached balances and append-only ledger truth.
   */
  async reconcileOutletBalances(
    user: AuthenticatedTenantUser,
    outletId: string,
  ) {
    this.assertOutletAccess(user, outletId);

    const report = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const balances = await tx.outletStockBalance.findMany({
          where: { tenantId: user.tenantId, outletId },
          include: { item: { select: { id: true, sku: true, nameI18n: true } } },
        });

        const ledgerSums = await tx.$queryRaw<
          Array<{ item_id: string; sum_delta_micro: bigint }>
        >`
          SELECT item_id, COALESCE(SUM(delta_micro), 0)::bigint AS sum_delta_micro
          FROM public.stock_movements
          WHERE tenant_id = ${user.tenantId}::uuid
            AND outlet_id = ${outletId}::uuid
          GROUP BY item_id
        `;

        const ledgerMap = new Map(
          ledgerSums.map((r) => [r.item_id, BigInt(r.sum_delta_micro)]),
        );

        const discrepancies: Array<{
          itemId: string;
          sku: string;
          balanceOnHandMicro: bigint;
          ledgerSumMicro: bigint;
          driftMicro: bigint;
        }> = [];

        for (const bal of balances) {
          const ledgerSum = ledgerMap.get(bal.itemId) ?? 0n;
          if (bal.onHandMicro !== ledgerSum) {
            discrepancies.push({
              itemId: bal.itemId,
              sku: bal.item.sku,
              balanceOnHandMicro: bal.onHandMicro,
              ledgerSumMicro: ledgerSum,
              driftMicro: bal.onHandMicro - ledgerSum,
            });
          }
        }

        return {
          outletId,
          checkedItems: balances.length,
          isConsistent: discrepancies.length === 0,
          discrepancies,
          reconciledAt: new Date().toISOString(),
        };
      },
    );

    return serializeBigInts(report);
  }
}
