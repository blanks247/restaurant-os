import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import {
  calculateShiftExpectedCashPaise,
  paiseToRupees,
  rupeesToPaise,
} from "@restaurant-os/utils";
import { AuditLogService } from "../security/audit-log.service";
import type { CashMovementDto, CloseShiftDto, OpenShiftDto } from "./pos.dto";

@Injectable()
export class RegisterShiftService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string): void {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "Not authorized for the requested outlet.",
      });
    }
  }

  async openShift(
    user: AuthenticatedTenantUser,
    dto: OpenShiftDto,
    ipAddress?: string,
  ) {
    this.assertOutletAccess(user, dto.outletId);
    const openingFloatPaise = rupeesToPaise(dto.openingFloatRupees);

    const shift = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existingOpen = await tx.registerShift.findFirst({
        where: {
          outletId: dto.outletId,
          cashierUserId: user.userId,
          status: "OPEN",
        },
      });
      if (existingOpen) {
        throw new ConflictException({
          code: "SHIFT_ALREADY_OPEN",
          message: "You already have an open cash register shift for this outlet.",
        });
      }

      return tx.registerShift.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          terminalId: dto.terminalId ?? null,
          cashierUserId: user.userId,
          status: "OPEN",
          openingFloatPaise,
        },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: dto.outletId,
      actorUserId: user.userId,
      action: "SHIFT_OPENED",
      entityType: "register_shift",
      entityId: shift.id,
      afterState: { openingFloatPaise },
      ipAddress,
    });

    return {
      ...shift,
      openingFloatRupees: paiseToRupees(shift.openingFloatPaise),
    };
  }

  async recordCashMovement(
    user: AuthenticatedTenantUser,
    shiftId: string,
    dto: CashMovementDto,
    ipAddress?: string,
  ) {
    const amountPaise = rupeesToPaise(dto.amountRupees);

    const movement = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const shift = await tx.registerShift.findFirst({
        where: { id: shiftId },
      });
      if (!shift) throw new NotFoundException("Cash shift not found.");
      this.assertOutletAccess(user, shift.outletId);
      if (shift.status !== "OPEN") {
        throw new ConflictException({
          code: "SHIFT_ALREADY_CLOSED",
          message: "Cannot record cash movements on a closed shift.",
        });
      }

      const created = await tx.cashMovement.create({
        data: {
          tenantId: user.tenantId,
          shiftId,
          movementType: dto.movementType,
          amountPaise,
          reason: dto.reason.trim(),
          actorUserId: user.userId,
        },
      });

      return { created, outletId: shift.outletId };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: movement.outletId,
      actorUserId: user.userId,
      action: `SHIFT_${dto.movementType}`,
      entityType: "cash_movement",
      entityId: movement.created.id,
      afterState: { shiftId, amountPaise, reason: dto.reason.trim() },
      ipAddress,
    });

    return {
      ...movement.created,
      amountRupees: paiseToRupees(movement.created.amountPaise),
    };
  }

  async closeShift(
    user: AuthenticatedTenantUser,
    shiftId: string,
    dto: CloseShiftDto,
    ipAddress?: string,
  ) {
    const actualCashPaise = rupeesToPaise(dto.actualCashRupees);

    const closed = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const shift = await tx.registerShift.findFirst({
        where: { id: shiftId },
        include: { cashMovements: true },
      });
      if (!shift) throw new NotFoundException("Cash shift not found.");
      this.assertOutletAccess(user, shift.outletId);
      if (shift.status !== "OPEN") {
        throw new ConflictException({
          code: "SHIFT_ALREADY_CLOSED",
          message: "This shift is already closed.",
        });
      }

      // Sum confirmed cash payments received during this shift
      const cashPayments = await tx.payment.findMany({
        where: {
          shiftId,
          method: "CASH",
          verificationStatus: { in: ["MANUAL_CONFIRMED", "GATEWAY_CONFIRMED"] },
        },
        select: { amountPaise: true },
      });
      const cashSalesPaise = cashPayments.reduce((sum, p) => sum + p.amountPaise, 0);

      // Sum cash refunds processed during this shift's window for this outlet
      const cashRefunds = await tx.refund.findMany({
        where: {
          outletId: shift.outletId,
          method: "CASH",
          createdAt: { gte: shift.openedAt },
        },
        select: { amountPaise: true },
      });
      const cashRefundsPaise = cashRefunds.reduce((sum, r) => sum + r.amountPaise, 0);

      const cashInPaise = shift.cashMovements
        .filter((m) => m.movementType === "CASH_IN")
        .reduce((sum, m) => sum + m.amountPaise, 0);
      const cashOutPaise = shift.cashMovements
        .filter((m) => m.movementType === "CASH_OUT")
        .reduce((sum, m) => sum + m.amountPaise, 0);

      const expectedCashPaise = calculateShiftExpectedCashPaise({
        openingFloatPaise: shift.openingFloatPaise,
        cashSalesPaise,
        cashInPaise,
        cashOutPaise,
        cashRefundsPaise,
      });

      const variancePaise = actualCashPaise - expectedCashPaise;
      if (variancePaise !== 0 && (!dto.varianceNote || dto.varianceNote.trim().length < 3)) {
        throw new BadRequestException({
          code: "VARIANCE_NOTE_REQUIRED",
          message:
            "A variance explanation note (min 3 characters) is required when actual cash differs from expected cash.",
        });
      }

      const updated = await tx.registerShift.update({
        where: { id: shiftId },
        data: {
          status: "CLOSED",
          expectedCashPaise,
          actualCashPaise,
          variancePaise,
          varianceNote: dto.varianceNote?.trim() ?? null,
          closedAt: new Date(),
        },
      });

      return {
        updated,
        breakdown: {
          openingFloatPaise: shift.openingFloatPaise,
          cashSalesPaise,
          cashInPaise,
          cashOutPaise,
          cashRefundsPaise,
          expectedCashPaise,
          actualCashPaise,
          variancePaise,
        },
      };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: closed.updated.outletId,
      actorUserId: user.userId,
      action: "SHIFT_CLOSED",
      entityType: "register_shift",
      entityId: shiftId,
      afterState: closed.breakdown,
      ipAddress,
    });

    return {
      ...closed.updated,
      expectedCashRupees: paiseToRupees(closed.breakdown.expectedCashPaise),
      actualCashRupees: paiseToRupees(closed.breakdown.actualCashPaise),
      varianceRupees: paiseToRupees(closed.breakdown.variancePaise),
      breakdown: closed.breakdown,
    };
  }

  async listShifts(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const shifts = await tx.registerShift.findMany({
        where: { outletId },
        include: {
          cashMovements: { orderBy: { createdAt: "asc" } },
        },
        orderBy: { openedAt: "desc" },
        take: 40,
      });

      const cashierIds = Array.from(new Set(shifts.map((s) => s.cashierUserId)));
      const cashiers = cashierIds.length
        ? await tx.user.findMany({
            where: { id: { in: cashierIds } },
            select: { id: true, fullName: true },
          })
        : [];
      const cashierNameById = new Map(cashiers.map((c) => [c.id, c.fullName]));

      const enriched = await Promise.all(
        shifts.map(async (s) => {
          const cashPayments = await tx.payment.findMany({
            where: {
              shiftId: s.id,
              method: "CASH",
              verificationStatus: { in: ["MANUAL_CONFIRMED", "GATEWAY_CONFIRMED"] },
            },
            select: { amountPaise: true },
          });
          const cashSalesPaise = cashPayments.reduce((sum, p) => sum + p.amountPaise, 0);
          const cashInPaise = s.cashMovements
            .filter((m) => m.movementType === "CASH_IN")
            .reduce((sum, m) => sum + m.amountPaise, 0);
          const cashOutPaise = s.cashMovements
            .filter((m) => m.movementType === "CASH_OUT")
            .reduce((sum, m) => sum + m.amountPaise, 0);
          const cashRefunds = await tx.refund.findMany({
            where: {
              outletId: s.outletId,
              method: "CASH",
              createdAt: {
                gte: s.openedAt,
                ...(s.closedAt ? { lte: s.closedAt } : {}),
              },
            },
            select: { amountPaise: true },
          });
          const cashRefundsPaise = cashRefunds.reduce((sum, r) => sum + r.amountPaise, 0);
          const liveExpectedPaise = calculateShiftExpectedCashPaise({
            openingFloatPaise: s.openingFloatPaise,
            cashSalesPaise,
            cashInPaise,
            cashOutPaise,
            cashRefundsPaise,
          });

          return {
            ...s,
            cashierName: cashierNameById.get(s.cashierUserId) ?? "Staff",
            openingFloatRupees: paiseToRupees(s.openingFloatPaise),
            cashSalesRupees: paiseToRupees(cashSalesPaise),
            cashInRupees: paiseToRupees(cashInPaise),
            cashOutRupees: paiseToRupees(cashOutPaise),
            cashRefundsRupees: paiseToRupees(cashRefundsPaise),
            liveExpectedCashRupees: paiseToRupees(liveExpectedPaise),
            expectedCashRupees:
              s.expectedCashPaise !== null ? paiseToRupees(s.expectedCashPaise) : null,
            actualCashRupees:
              s.actualCashPaise !== null ? paiseToRupees(s.actualCashPaise) : null,
            varianceRupees:
              s.variancePaise !== null ? paiseToRupees(s.variancePaise) : null,
            cashMovements: s.cashMovements.map((m) => ({
              ...m,
              amountRupees: paiseToRupees(m.amountPaise),
            })),
          };
        }),
      );

      return enriched;
    });
  }
}
