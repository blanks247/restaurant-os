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
  calculateStaffPayrollPaise,
  parseBigIntStrict,
  serializeBigInts,
} from "@restaurant-os/utils";
import { AuditLogService } from "../security/audit-log.service";
import type {
  ClockInDto,
  ClockOutDto,
  CreateLeaveRequestDto,
  CreateShiftRosterDto,
  CreateStaffTaskDto,
  ReviewLeaveRequestDto,
  UpdateShiftRosterDto,
  UpdateStaffCompensationDto,
  UpdateStaffTaskStatusDto,
} from "./staff-ops.dto";

@Injectable()
export class StaffOpsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string) {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "Not authorized to manage staff operations for this outlet.",
      });
    }
  }

  async clockIn(user: AuthenticatedTenantUser, dto: ClockInDto) {
    this.assertOutletAccess(user, dto.outletId);
    const targetUserId = dto.userId ?? user.userId;

    const record = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const open = await tx.staffAttendance.findFirst({
        where: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          userId: targetUserId,
          clockOutAt: null,
        },
      });
      if (open) {
        throw new ConflictException("Employee is already clocked in at this outlet.");
      }

      return tx.staffAttendance.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          userId: targetUserId,
          status: "CLOCKED_IN",
          notes: dto.notes?.trim() || null,
        },
        include: { user: { select: { fullName: true, email: true } } },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "STAFF_CLOCK_IN",
      entityType: "staff_attendance",
      entityId: record.id,
      afterState: { targetUserId, outletId: dto.outletId },
    });

    return serializeBigInts({ attendance: record });
  }

  async clockOut(user: AuthenticatedTenantUser, dto: ClockOutDto) {
    this.assertOutletAccess(user, dto.outletId);
    const targetUserId = dto.userId ?? user.userId;

    const record = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const open = await tx.staffAttendance.findFirst({
        where: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          userId: targetUserId,
          clockOutAt: null,
        },
        orderBy: { clockInAt: "desc" },
      });
      if (!open) {
        throw new BadRequestException("No active clock-in session found for employee.");
      }

      const now = new Date();
      const workedMinutes = Math.max(
        1,
        Math.round((now.getTime() - open.clockInAt.getTime()) / 60_000),
      );
      return tx.staffAttendance.update({
        where: { id: open.id },
        data: {
          clockOutAt: now,
          workedMinutes,
          status: "CLOCKED_OUT",
          notes: dto.notes?.trim() ?? open.notes,
        },
        include: { user: { select: { fullName: true, email: true } } },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "STAFF_CLOCK_OUT",
      entityType: "staff_attendance",
      entityId: record.id,
      afterState: { targetUserId, workedMinutes: record.workedMinutes },
    });

    return serializeBigInts({ attendance: record });
  }

  async listAttendance(
    user: AuthenticatedTenantUser,
    outletId: string,
    filters?: {
      date?: string;
      userId?: string;
      status?: string;
      page?: number;
      limit?: number;
    },
  ) {
    this.assertOutletAccess(user, outletId);
    const page = Math.max(1, filters?.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters?.limit ?? 20));
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = {
      tenantId: user.tenantId,
      outletId,
    };
    if (filters?.userId) where.userId = filters.userId;
    if (filters?.status) where.status = filters.status;
    if (filters?.date) {
      const start = new Date(`${filters.date}T00:00:00.000Z`);
      const end = new Date(`${filters.date}T23:59:59.999Z`);
      if (!Number.isNaN(start.getTime())) {
        where.clockInAt = { gte: start, lte: end };
      }
    }

    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [attendances, total, activeSession, lastSessionToday] = await Promise.all([
        tx.staffAttendance.findMany({
          where,
          include: { user: { select: { id: true, fullName: true, email: true } } },
          orderBy: { clockInAt: "desc" },
          skip,
          take: limit,
        }),
        tx.staffAttendance.count({ where }),
        tx.staffAttendance.findFirst({
          where: {
            tenantId: user.tenantId,
            outletId,
            userId: user.userId,
            clockOutAt: null,
          },
          orderBy: { clockInAt: "desc" },
        }),
        tx.staffAttendance.findFirst({
          where: {
            tenantId: user.tenantId,
            outletId,
            userId: user.userId,
            clockInAt: { gte: new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z") },
          },
          orderBy: { clockInAt: "desc" },
        }),
      ]);
      return {
        attendances,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        activeSession,
        lastSessionToday,
      };
    });
    return serializeBigInts(res);
  }

  async createLeaveRequest(user: AuthenticatedTenantUser, dto: CreateLeaveRequestDto) {
    this.assertOutletAccess(user, dto.outletId);
    const fromDate = new Date(dto.fromDate);
    const toDate = new Date(dto.toDate);
    if (toDate < fromDate) {
      throw new BadRequestException("toDate must be on or after fromDate.");
    }

    const leave = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.staffLeaveRequest.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          userId: dto.userId ?? user.userId,
          leaveType: dto.leaveType,
          fromDate,
          toDate,
          reason: dto.reason.trim(),
        },
        include: { user: { select: { fullName: true, email: true } } },
      }),
    );
    return serializeBigInts({ leave });
  }

  async listLeaveRequests(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    const leaves = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.staffLeaveRequest.findMany({
        where: { tenantId: user.tenantId, outletId },
        include: { user: { select: { id: true, fullName: true, email: true } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    );
    return serializeBigInts({ leaves });
  }

  async reviewLeaveRequest(
    user: AuthenticatedTenantUser,
    leaveId: string,
    dto: ReviewLeaveRequestDto,
  ) {
    if (
      dto.status === "REJECTED" &&
      (!dto.reviewNotes || dto.reviewNotes.trim().length < 3)
    ) {
      throw new BadRequestException({
        code: "REJECTION_REASON_REQUIRED",
        message: "A rejection reason (minimum 3 characters) is mandatory when rejecting a leave request.",
      });
    }

    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const leave = await tx.staffLeaveRequest.findFirst({
        where: { id: leaveId, tenantId: user.tenantId },
      });
      if (!leave) throw new NotFoundException("Leave request not found.");
      this.assertOutletAccess(user, leave.outletId);

      return tx.staffLeaveRequest.update({
        where: { id: leave.id },
        data: {
          status: dto.status,
          reviewedBy: user.userId,
          reviewedAt: new Date(),
          reviewNotes: dto.reviewNotes?.trim() || null,
        },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: `STAFF_LEAVE_${dto.status}`,
      entityType: "staff_leave_request",
      entityId: updated.id,
      afterState: { status: dto.status, reviewNotes: dto.reviewNotes ?? null },
    });

    return serializeBigInts({ leave: updated });
  }

  async createShiftRoster(user: AuthenticatedTenantUser, dto: CreateShiftRosterDto) {
    this.assertOutletAccess(user, dto.outletId);
    if (!dto.isWeeklyOff && dto.startTime >= dto.endTime) {
      throw new BadRequestException("Shift end time must be after start time.");
    }
    const shiftDate = new Date(dto.shiftDate);

    const roster = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      // Detect overlapping shifts for the same employee on the same date
      const existingSameDay = await tx.staffShiftRoster.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          userId: dto.userId,
          shiftDate,
        },
      });
      for (const ex of existingSameDay) {
        if (
          ex.isWeeklyOff ||
          dto.isWeeklyOff ||
          (dto.startTime < ex.endTime && dto.endTime > ex.startTime)
        ) {
          throw new ConflictException({
            code: "ROSTER_OVERLAP",
            message: `Overlapping shift detected for this employee on ${dto.shiftDate} (${ex.isWeeklyOff ? "Weekly OFF" : `${ex.startTime}–${ex.endTime}`}).`,
          });
        }
      }

      return tx.staffShiftRoster.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          userId: dto.userId,
          shiftDate,
          startTime: dto.isWeeklyOff ? "00:00" : dto.startTime,
          endTime: dto.isWeeklyOff ? "00:00" : dto.endTime,
          roleLabel: dto.isWeeklyOff ? "Weekly OFF" : dto.roleLabel.trim(),
          isWeeklyOff: dto.isWeeklyOff ?? false,
          notes: dto.notes?.trim() || null,
        },
        include: { user: { select: { id: true, fullName: true } } },
      });
    });
    return serializeBigInts({ roster });
  }

  async updateShiftRoster(
    user: AuthenticatedTenantUser,
    rosterId: string,
    dto: UpdateShiftRosterDto,
  ) {
    const roster = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const found = await tx.staffShiftRoster.findFirst({
        where: { id: rosterId, tenantId: user.tenantId },
      });
      if (!found) throw new NotFoundException("Shift roster not found.");
      this.assertOutletAccess(user, found.outletId);

      const nextOff = dto.isWeeklyOff ?? found.isWeeklyOff;
      const nextStart = nextOff ? "00:00" : (dto.startTime ?? found.startTime);
      const nextEnd = nextOff ? "00:00" : (dto.endTime ?? found.endTime);
      if (!nextOff && nextStart >= nextEnd) {
        throw new BadRequestException("Shift end time must be after start time.");
      }

      return tx.staffShiftRoster.update({
        where: { id: found.id },
        data: {
          ...(dto.shiftDate ? { shiftDate: new Date(dto.shiftDate) } : {}),
          startTime: nextStart,
          endTime: nextEnd,
          roleLabel: nextOff ? "Weekly OFF" : (dto.roleLabel?.trim() ?? found.roleLabel),
          isWeeklyOff: nextOff,
          ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
        },
        include: { user: { select: { id: true, fullName: true } } },
      });
    });
    return serializeBigInts({ roster });
  }

  async deleteShiftRoster(user: AuthenticatedTenantUser, rosterId: string) {
    await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const found = await tx.staffShiftRoster.findFirst({
        where: { id: rosterId, tenantId: user.tenantId },
      });
      if (!found) throw new NotFoundException("Shift roster not found.");
      this.assertOutletAccess(user, found.outletId);
      await tx.staffShiftRoster.delete({ where: { id: found.id } });
    });
    return { deleted: true };
  }

  async listShiftRosters(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    const rosters = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.staffShiftRoster.findMany({
        where: { tenantId: user.tenantId, outletId },
        include: { user: { select: { id: true, fullName: true } } },
        orderBy: [{ shiftDate: "asc" }, { startTime: "asc" }],
        take: 200,
      }),
    );
    return serializeBigInts({ rosters });
  }

  async createTask(user: AuthenticatedTenantUser, dto: CreateStaffTaskDto) {
    this.assertOutletAccess(user, dto.outletId);
    const task = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.staffTask.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          assignedToUserId: dto.assignedToUserId,
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          priority: dto.priority ?? "NORMAL",
          dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
          createdBy: user.userId,
        },
        include: { assignee: { select: { fullName: true } } },
      }),
    );
    return serializeBigInts({ task });
  }

  async listTasks(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    const tasks = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.staffTask.findMany({
        where: { tenantId: user.tenantId, outletId },
        include: { assignee: { select: { id: true, fullName: true } } },
        orderBy: [{ status: "asc" }, { createdAt: "desc" }],
        take: 100,
      }),
    );
    return serializeBigInts({ tasks });
  }

  async updateTaskStatus(
    user: AuthenticatedTenantUser,
    taskId: string,
    dto: UpdateStaffTaskStatusDto,
  ) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const task = await tx.staffTask.findFirst({
        where: { id: taskId, tenantId: user.tenantId },
      });
      if (!task) throw new NotFoundException("Task not found.");
      this.assertOutletAccess(user, task.outletId);
      return tx.staffTask.update({
        where: { id: task.id },
        data: {
          status: dto.status,
          completedAt: dto.status === "DONE" ? new Date() : null,
        },
      });
    });
    return serializeBigInts({ task: updated });
  }

  async updateCompensation(
    user: AuthenticatedTenantUser,
    targetUserId: string,
    dto: UpdateStaffCompensationDto,
  ) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const emp = await tx.user.findFirst({
        where: { id: targetUserId, tenantId: user.tenantId },
      });
      if (!emp) throw new NotFoundException("Employee not found.");
      return tx.user.update({
        where: { id: emp.id },
        data: {
          ...(dto.hourlyRatePaise !== undefined
            ? { hourlyRatePaise: parseBigIntStrict(dto.hourlyRatePaise, "hourlyRatePaise") }
            : {}),
          ...(dto.monthlySalaryPaise !== undefined
            ? {
                monthlySalaryPaise: parseBigIntStrict(
                  dto.monthlySalaryPaise,
                  "monthlySalaryPaise",
                ),
              }
            : {}),
        },
        select: {
          id: true,
          fullName: true,
          hourlyRatePaise: true,
          monthlySalaryPaise: true,
        },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "STAFF_COMPENSATION_UPDATED",
      entityType: "user",
      entityId: targetUserId,
      afterState: dto as Record<string, unknown>,
    });

    return serializeBigInts({ employee: updated });
  }

  async getPayrollSummary(
    user: AuthenticatedTenantUser,
    outletId: string,
    month?: string, // YYYY-MM
  ) {
    this.assertOutletAccess(user, outletId);
    const now = new Date();
    const targetMonth = month && /^\d{4}-\d{2}$/.test(month)
      ? month
      : now.toISOString().slice(0, 7);
    const start = new Date(`${targetMonth}-01T00:00:00.000Z`);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);

    const data = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [users, attendances, approvedLeaves] = await Promise.all([
        tx.user.findMany({
          where: { tenantId: user.tenantId, isActive: true },
          select: {
            id: true,
            fullName: true,
            email: true,
            hourlyRatePaise: true,
            monthlySalaryPaise: true,
          },
        }),
        tx.staffAttendance.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            clockInAt: { gte: start, lt: end },
          },
        }),
        tx.staffLeaveRequest.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            status: "APPROVED",
            fromDate: { gte: start, lt: end },
          },
        }),
      ]);

      const rows = users.map((u) => {
        const uAtt = attendances.filter((a) => a.userId === u.id);
        const workedMinutes = uAtt.reduce((sum, a) => sum + a.workedMinutes, 0);
        const uniqueDays = new Set(
          uAtt.map((a) => a.clockInAt.toISOString().slice(0, 10)),
        ).size;
        const leaveCount = approvedLeaves.filter((l) => l.userId === u.id).length;

        const estimatedPayPaise = calculateStaffPayrollPaise({
          workedMinutes,
          hourlyRatePaise: u.hourlyRatePaise,
          monthlySalaryPaise: u.monthlySalaryPaise,
          daysPresent: uniqueDays,
          workingDaysInMonth: 26,
        });

        return {
          userId: u.id,
          fullName: u.fullName,
          email: u.email,
          daysPresent: uniqueDays,
          workedMinutes,
          approvedLeaves: leaveCount,
          hourlyRatePaise: u.hourlyRatePaise,
          monthlySalaryPaise: u.monthlySalaryPaise,
          estimatedPayPaise,
        };
      });

      return { month: targetMonth, outletId, payroll: rows };
    });

    return serializeBigInts(data);
  }

  async exportPayrollCsv(
    user: AuthenticatedTenantUser,
    outletId: string,
    month?: string,
  ): Promise<{ filename: string; csv: string }> {
    const summary = (await this.getPayrollSummary(user, outletId, month)) as {
      month: string;
      payroll: Array<{
        fullName: string;
        email: string;
        daysPresent: number;
        workedMinutes: number;
        approvedLeaves: number;
        estimatedPayPaise: string;
      }>;
    };

    const lines = [
      "Month,Employee,Email,DaysPresent,WorkedHours,ApprovedLeaves,EstimatedPayINR",
      ...summary.payroll.map((r) =>
        [
          summary.month,
          `"${r.fullName.replace(/"/g, '""')}"`,
          r.email,
          r.daysPresent,
          (r.workedMinutes / 60).toFixed(2),
          r.approvedLeaves,
          (Number(r.estimatedPayPaise) / 100).toFixed(2),
        ].join(","),
      ),
    ];

    return {
      filename: `restaurantos-payroll-${summary.month}.csv`,
      csv: lines.join("\n"),
    };
  }
}
