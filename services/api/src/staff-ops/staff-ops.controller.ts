import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import {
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
import { StaffOpsService } from "./staff-ops.service";

@Controller("api/v1/staff-ops")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class StaffOpsController {
  constructor(private readonly staffOpsService: StaffOpsService) {}

  @Post("attendance/clock-in")
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  async clockIn(@Req() req: TenantAuthenticatedRequest, @Body() dto: ClockInDto) {
    return { data: await this.staffOpsService.clockIn(req.user!, dto) };
  }

  @Post("attendance/clock-out")
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  async clockOut(@Req() req: TenantAuthenticatedRequest, @Body() dto: ClockOutDto) {
    return { data: await this.staffOpsService.clockOut(req.user!, dto) };
  }

  @Get("attendance")
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  async listAttendance(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId", ParseUUIDPipe) outletId: string,
    @Query("date") date?: string,
    @Query("userId") userId?: string,
    @Query("status") status?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    return {
      data: await this.staffOpsService.listAttendance(req.user!, outletId, {
        date,
        userId,
        status,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Post("leaves")
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  async createLeave(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: CreateLeaveRequestDto,
  ) {
    return { data: await this.staffOpsService.createLeaveRequest(req.user!, dto) };
  }

  @Get("leaves")
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  async listLeaves(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId", ParseUUIDPipe) outletId: string,
  ) {
    return { data: await this.staffOpsService.listLeaveRequests(req.user!, outletId) };
  }

  @Patch("leaves/:id/review")
  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  async reviewLeave(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ReviewLeaveRequestDto,
  ) {
    return { data: await this.staffOpsService.reviewLeaveRequest(req.user!, id, dto) };
  }

  @Post("rosters")
  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  async createRoster(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: CreateShiftRosterDto,
  ) {
    return { data: await this.staffOpsService.createShiftRoster(req.user!, dto) };
  }

  @Get("rosters")
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  async listRosters(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId", ParseUUIDPipe) outletId: string,
  ) {
    return { data: await this.staffOpsService.listShiftRosters(req.user!, outletId) };
  }

  @Patch("rosters/:id")
  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  async updateRoster(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateShiftRosterDto,
  ) {
    return { data: await this.staffOpsService.updateShiftRoster(req.user!, id, dto) };
  }

  @Delete("rosters/:id")
  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  async deleteRoster(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return { data: await this.staffOpsService.deleteShiftRoster(req.user!, id) };
  }

  @Post("tasks")
  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  async createTask(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: CreateStaffTaskDto,
  ) {
    return { data: await this.staffOpsService.createTask(req.user!, dto) };
  }

  @Get("tasks")
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  async listTasks(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId", ParseUUIDPipe) outletId: string,
  ) {
    return { data: await this.staffOpsService.listTasks(req.user!, outletId) };
  }

  @Patch("tasks/:id/status")
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  async updateTaskStatus(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateStaffTaskStatusDto,
  ) {
    return { data: await this.staffOpsService.updateTaskStatus(req.user!, id, dto) };
  }

  @Patch("users/:userId/compensation")
  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  async updateCompensation(
    @Req() req: TenantAuthenticatedRequest,
    @Param("userId", ParseUUIDPipe) userId: string,
    @Body() dto: UpdateStaffCompensationDto,
  ) {
    return {
      data: await this.staffOpsService.updateCompensation(req.user!, userId, dto),
    };
  }

  @Get("payroll")
  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  async getPayroll(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId", ParseUUIDPipe) outletId: string,
    @Query("month") month?: string,
  ) {
    return {
      data: await this.staffOpsService.getPayrollSummary(req.user!, outletId, month),
    };
  }

  @Get("payroll/export-csv")
  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  async exportPayrollCsv(
    @Req() req: TenantAuthenticatedRequest,
    @Res() res: Response,
    @Query("outletId", ParseUUIDPipe) outletId: string,
    @Query("month") month?: string,
  ) {
    const { filename, csv } = await this.staffOpsService.exportPayrollCsv(
      req.user!,
      outletId,
      month,
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(csv);
  }
}
