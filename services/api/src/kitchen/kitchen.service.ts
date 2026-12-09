import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { AuditLogService } from "../security/audit-log.service";
import type {
  UpdateKotItemStatusDto,
  UpdateKotPriorityDto,
  UpdateKotStatusDto,
} from "./kitchen.dto";
import { KitchenGateway } from "./kitchen.gateway";

export interface KotItemSnapshot {
  orderItemId: string;
  productId?: string;
  name: string;
  quantity: number;
  notes?: string | null;
  status: "NEW" | "PREPARING" | "READY" | "CANCELLED";
}

@Injectable()
export class KitchenService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
    private readonly gateway: KitchenGateway,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string): void {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "Not authorized to access this outlet's kitchen.",
      });
    }
  }

  /**
   * Lists persisted KOTs from PostgreSQL (source of truth).
   * Supports station filtering and incremental `updatedAfter` HTTP polling fallback / recovery.
   */
  async listKots(
    user: AuthenticatedTenantUser,
    outletId: string,
    options: {
      stationId?: string;
      updatedAfter?: string;
      includeServed?: boolean;
    } = {},
  ) {
    this.assertOutletAccess(user, outletId);

    const kots = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.kot.findMany({
        where: {
          outletId,
          ...(options.stationId ? { stationId: options.stationId } : {}),
          ...(options.updatedAfter
            ? { updatedAt: { gt: new Date(options.updatedAfter) } }
            : {}),
          ...(!options.includeServed && !options.updatedAfter
            ? { status: { notIn: ["SERVED", "CANCELLED"] } }
            : {}),
        },
        include: {
          station: { select: { id: true, name: true, code: true } },
          order: {
            select: {
              id: true,
              orderNumber: true,
              orderType: true,
              table: { select: { tableNumber: true, sectionName: true } },
            },
          },
        },
        orderBy: [{ priority: "desc" }, { firedAt: "asc" }],
        take: 100,
      }),
    );

    return {
      serverTime: new Date().toISOString(),
      kots,
    };
  }

  async updateKotStatus(
    user: AuthenticatedTenantUser,
    kotId: string,
    dto: UpdateKotStatusDto,
    ipAddress?: string,
  ) {
    const result = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      if (dto.idempotencyKey) {
        const existingKey = await tx.idempotencyKey.findUnique({
          where: {
            tenantId_key: { tenantId: user.tenantId, key: dto.idempotencyKey },
          },
        });
        if (existingKey) {
          const current = await tx.kot.findFirstOrThrow({
            where: { id: kotId },
            include: {
              station: { select: { id: true, name: true, code: true } },
              order: {
                select: {
                  id: true,
                  orderNumber: true,
                  orderType: true,
                  table: { select: { tableNumber: true, sectionName: true } },
                },
              },
            },
          });
          return { kot: current, idempotentReplay: true };
        }
      }

      const existing = await tx.kot.findFirst({ where: { id: kotId } });
      if (!existing) throw new NotFoundException("KOT not found.");
      this.assertOutletAccess(user, existing.outletId);

      const now = new Date();
      const updated = await tx.kot.update({
        where: { id: kotId },
        data: {
          status: dto.status,
          ...(dto.status === "ACCEPTED" && !existing.acceptedAt
            ? { acceptedAt: now }
            : {}),
          ...(dto.status === "PREPARING" && !existing.prepStartedAt
            ? { prepStartedAt: now }
            : {}),
          ...(dto.status === "READY" && !existing.readyAt ? { readyAt: now } : {}),
          ...(dto.status === "SERVED" && !existing.servedAt ? { servedAt: now } : {}),
        },
        include: {
          station: { select: { id: true, name: true, code: true } },
          order: {
            select: {
              id: true,
              orderNumber: true,
              orderType: true,
              table: { select: { tableNumber: true, sectionName: true } },
            },
          },
        },
      });

      if (dto.status === "PREPARING") {
        await tx.order.updateMany({
          where: { id: existing.orderId, status: { in: ["OPEN", "CONFIRMED"] } },
          data: { status: "PREPARING" },
        });
      } else if (dto.status === "READY") {
        const remainingNotReady = await tx.kot.count({
          where: {
            orderId: existing.orderId,
            status: { notIn: ["READY", "SERVED", "CANCELLED"] },
          },
        });
        if (remainingNotReady === 0) {
          await tx.order.updateMany({
            where: {
              id: existing.orderId,
              status: { in: ["OPEN", "CONFIRMED", "PREPARING"] },
            },
            data: { status: "READY" },
          });
        }
      }

      if (dto.idempotencyKey) {
        await tx.idempotencyKey.create({
          data: {
            tenantId: user.tenantId,
            key: dto.idempotencyKey,
            endpoint: `/api/v1/kitchen/kots/${kotId}/status`,
            responseStatus: 200,
            responseBody: { kotId, status: dto.status },
          },
        });
      }

      return { kot: updated, idempotentReplay: false };
    });

    if (!result.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        outletId: result.kot.outletId,
        actorUserId: user.userId,
        action: "KOT_STATUS_UPDATED",
        entityType: "kot",
        entityId: kotId,
        afterState: { status: dto.status },
        ipAddress,
      });

      this.gateway.emitKotUpdated(
        user.tenantId,
        result.kot.outletId,
        result.kot.stationId,
        result.kot,
      );
    }

    return result;
  }

  async updateKotPriority(
    user: AuthenticatedTenantUser,
    kotId: string,
    dto: UpdateKotPriorityDto,
    ipAddress?: string,
  ) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.kot.findFirst({ where: { id: kotId } });
      if (!existing) throw new NotFoundException("KOT not found.");
      this.assertOutletAccess(user, existing.outletId);

      return tx.kot.update({
        where: { id: kotId },
        data: { priority: dto.priority },
        include: {
          station: { select: { id: true, name: true, code: true } },
          order: {
            select: {
              id: true,
              orderNumber: true,
              orderType: true,
              table: { select: { tableNumber: true, sectionName: true } },
            },
          },
        },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: updated.outletId,
      actorUserId: user.userId,
      action: "KOT_PRIORITY_UPDATED",
      entityType: "kot",
      entityId: kotId,
      afterState: { priority: dto.priority },
      ipAddress,
    });

    this.gateway.emitKotUpdated(
      user.tenantId,
      updated.outletId,
      updated.stationId,
      updated,
    );

    return updated;
  }

  /**
   * Item-level status update supporting partial order completion.
   * When all active items in the KOT reach READY, automatically advances the KOT to READY.
   */
  async updateKotItemStatus(
    user: AuthenticatedTenantUser,
    kotId: string,
    orderItemId: string,
    dto: UpdateKotItemStatusDto,
    ipAddress?: string,
  ) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.kot.findFirst({ where: { id: kotId } });
      if (!existing) throw new NotFoundException("KOT not found.");
      this.assertOutletAccess(user, existing.outletId);

      const items = (existing.itemsSnapshot as unknown as KotItemSnapshot[]) ?? [];
      const targetIdx = items.findIndex((i) => i.orderItemId === orderItemId);
      if (targetIdx === -1) {
        throw new NotFoundException("Order item not found on this KOT.");
      }

      const nextItems = items.map((item, idx) =>
        idx === targetIdx ? { ...item, status: dto.status } : item,
      );

      const activeItems = nextItems.filter((i) => i.status !== "CANCELLED");
      const allReady =
        activeItems.length > 0 && activeItems.every((i) => i.status === "READY");
      const anyPreparingOrReady = activeItems.some(
        (i) => i.status === "PREPARING" || i.status === "READY",
      );

      const now = new Date();
      let nextKotStatus = existing.status;
      if (allReady) {
        nextKotStatus = "READY";
      } else if (
        anyPreparingOrReady &&
        (existing.status === "NEW" ||
          existing.status === "QUEUED" ||
          existing.status === "ACCEPTED")
      ) {
        nextKotStatus = "PREPARING";
      }

      return tx.kot.update({
        where: { id: kotId },
        data: {
          itemsSnapshot: nextItems as never,
          status: nextKotStatus,
          ...(nextKotStatus === "PREPARING" && !existing.prepStartedAt
            ? { prepStartedAt: now }
            : {}),
          ...(nextKotStatus === "READY" && !existing.readyAt ? { readyAt: now } : {}),
        },
        include: {
          station: { select: { id: true, name: true, code: true } },
          order: {
            select: {
              id: true,
              orderNumber: true,
              orderType: true,
              table: { select: { tableNumber: true, sectionName: true } },
            },
          },
        },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: updated.outletId,
      actorUserId: user.userId,
      action: "KOT_ITEM_STATUS_UPDATED",
      entityType: "kot",
      entityId: kotId,
      afterState: { orderItemId, itemStatus: dto.status, kotStatus: updated.status },
      ipAddress,
    });

    this.gateway.emitKotUpdated(
      user.tenantId,
      updated.outletId,
      updated.stationId,
      updated,
    );

    return updated;
  }
}
