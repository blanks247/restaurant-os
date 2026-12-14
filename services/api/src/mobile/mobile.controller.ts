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
import { PERMISSIONS, type AuthenticatedTenantUser } from "@restaurant-os/types";
import type { Request } from "express";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
} from "../security/tenant-auth.guard";
import {
  CreatePrintJobDto,
  RegisterDeviceDto,
  RevokeDeviceDto,
  UpdateDevicePreferencesDto,
  UpdatePrintJobStatusDto,
} from "./mobile.dto";
import { MobileService } from "./mobile.service";

@Controller("api/v1/mobile")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class MobileController {
  constructor(private readonly mobileService: MobileService) {}

  @Get("notifications/status")
  getNotificationStatus() {
    return this.mobileService.getNotificationProviderStatus();
  }

  @Post("devices/register")
  registerDevice(
    @Req() req: Request & { user: AuthenticatedTenantUser },
    @Body() dto: RegisterDeviceDto,
  ) {
    return this.mobileService.registerDevice(req.user, dto);
  }

  @Patch("devices/:deviceId/preferences")
  updatePreferences(
    @Req() req: Request & { user: AuthenticatedTenantUser },
    @Param("deviceId") deviceId: string,
    @Body() dto: UpdateDevicePreferencesDto,
  ) {
    return this.mobileService.updateDevicePreferences(req.user, deviceId, dto);
  }

  @Post("devices/revoke")
  revokeDevice(
    @Req() req: Request & { user: AuthenticatedTenantUser },
    @Body() dto: RevokeDeviceDto,
  ) {
    return this.mobileService.revokeDevice(req.user, dto);
  }

  @Get("devices")
  listDevices(@Req() req: Request & { user: AuthenticatedTenantUser }) {
    return this.mobileService.listDevices(req.user);
  }

  @Post("print-jobs")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  createPrintJob(
    @Req() req: Request & { user: AuthenticatedTenantUser },
    @Body() dto: CreatePrintJobDto,
  ) {
    return this.mobileService.createPrintJob(req.user, dto);
  }

  @Patch("print-jobs/:jobId/status")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  updatePrintJobStatus(
    @Req() req: Request & { user: AuthenticatedTenantUser },
    @Param("jobId") jobId: string,
    @Body() dto: UpdatePrintJobStatusDto,
  ) {
    return this.mobileService.updatePrintJobStatus(req.user, jobId, dto);
  }

  @Get("print-jobs")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  listPrintJobs(
    @Req() req: Request & { user: AuthenticatedTenantUser },
    @Query("outletId") outletId?: string,
  ) {
    return this.mobileService.listPrintJobs(req.user, outletId);
  }
}
