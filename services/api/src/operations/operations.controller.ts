import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import {
  CreateKitchenStationDto,
  CreateOutletDto,
  CreateStaffDto,
  CreateTableDto,
  UpdateStaffPinDto,
} from "./operations.dto";
import { OperationsService } from "./operations.service";

@Controller("api/v1")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class OperationsController {
  constructor(private readonly ops: OperationsService) {}

  @Get("outlets")
  async listOutlets(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.ops.listOutlets(req.user!) };
  }

  @Post("outlets")
  @RequirePermissions(PERMISSIONS.OUTLET_MANAGE)
  async createOutlet(
    @Body() dto: CreateOutletDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return { data: await this.ops.createOutlet(req.user!, dto, req.ip) };
  }

  @Get("tables")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async listTables(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return { data: await this.ops.listTables(req.user!, outletId) };
  }

  @Post("tables")
  @RequirePermissions(PERMISSIONS.OUTLET_MANAGE)
  async createTable(
    @Body() dto: CreateTableDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return { data: await this.ops.createTable(req.user!, dto, req.ip) };
  }

  @Get("kitchen-stations")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async listStations(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return { data: await this.ops.listKitchenStations(req.user!, outletId) };
  }

  @Post("kitchen-stations")
  @RequirePermissions(PERMISSIONS.OUTLET_MANAGE)
  async createStation(
    @Body() dto: CreateKitchenStationDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return { data: await this.ops.createKitchenStation(req.user!, dto, req.ip) };
  }

  @Get("staff")
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  async listStaff(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.ops.listStaff(req.user!) };
  }

  @Post("staff")
  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  async createStaff(
    @Body() dto: CreateStaffDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return { data: await this.ops.createStaff(req.user!, dto, req.ip) };
  }

  @Patch("staff/:staffId/pin")
  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  async updatePin(
    @Param("staffId") staffId: string,
    @Body() dto: UpdateStaffPinDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return { data: await this.ops.updateStaffPin(req.user!, staffId, dto.pin, req.ip) };
  }
}
