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
  BulkMenuImportDto,
  CreateMenuScheduleDto,
  DuplicateOutletMenuDto,
  ToggleMenuScheduleDto,
  UpdateMenuScheduleDto,
} from "./menu-schedules.dto";
import { MenuSchedulesService } from "./menu-schedules.service";

@Controller("api/v1/menu")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class MenuSchedulesController {
  constructor(private readonly schedulesService: MenuSchedulesService) {}

  @Post("schedules")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async createSchedule(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: CreateMenuScheduleDto,
  ) {
    return { data: await this.schedulesService.createSchedule(req.user!, dto) };
  }

  @Get("schedules")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async listSchedules(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId", ParseUUIDPipe) outletId: string,
  ) {
    return { data: await this.schedulesService.listSchedules(req.user!, outletId) };
  }

  @Patch("schedules/:id")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async updateSchedule(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateMenuScheduleDto,
  ) {
    return { data: await this.schedulesService.updateSchedule(req.user!, id, dto) };
  }

  @Patch("schedules/:id/toggle")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async toggleSchedule(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ToggleMenuScheduleDto,
  ) {
    return {
      data: await this.schedulesService.toggleSchedule(req.user!, id, dto.isActive),
    };
  }

  @Delete("schedules/:id")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async deleteSchedule(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return { data: await this.schedulesService.deleteSchedule(req.user!, id) };
  }

  @Post("bulk-import")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async bulkImport(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: BulkMenuImportDto,
  ) {
    return { data: await this.schedulesService.bulkImportMenu(req.user!, dto) };
  }

  @Get("export-csv")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async exportCsv(
    @Req() req: TenantAuthenticatedRequest,
    @Res() res: Response,
  ) {
    const { filename, csv } = await this.schedulesService.exportMenuCsv(req.user!);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Post("duplicate-outlet")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async duplicateOutlet(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: DuplicateOutletMenuDto,
  ) {
    return { data: await this.schedulesService.duplicateOutletMenu(req.user!, dto) };
  }
}
