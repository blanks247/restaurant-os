import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
  UpdateKotItemStatusDto,
  UpdateKotPriorityDto,
  UpdateKotStatusDto,
} from "./kitchen.dto";
import { KitchenService } from "./kitchen.service";

@Controller("api/v1/kitchen")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class KitchenController {
  constructor(private readonly kitchenService: KitchenService) {}

  @Get("kots")
  @RequirePermissions(PERMISSIONS.KDS_VIEW)
  async listKots(
    @Query("outletId") queryOutletId: string,
    @Query("stationId") stationId: string | undefined,
    @Query("updatedAfter") updatedAfter: string | undefined,
    @Query("includeServed") includeServed: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.kitchenService.listKots(req.user!, outletId, {
        stationId: stationId || undefined,
        updatedAfter: updatedAfter || undefined,
        includeServed: includeServed === "true",
      }),
    };
  }

  @Patch("kots/:id/status")
  @RequirePermissions(PERMISSIONS.KDS_UPDATE)
  async updateStatus(
    @Param("id") kotId: string,
    @Body() dto: UpdateKotStatusDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.kitchenService.updateKotStatus(
        req.user!,
        kotId,
        dto,
        req.ip,
      ),
    };
  }

  @Patch("kots/:id/priority")
  @RequirePermissions(PERMISSIONS.KDS_UPDATE)
  async updatePriority(
    @Param("id") kotId: string,
    @Body() dto: UpdateKotPriorityDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.kitchenService.updateKotPriority(
        req.user!,
        kotId,
        dto,
        req.ip,
      ),
    };
  }

  @Patch("kots/:id/items/:orderItemId/status")
  @RequirePermissions(PERMISSIONS.KDS_UPDATE)
  async updateItemStatus(
    @Param("id") kotId: string,
    @Param("orderItemId") orderItemId: string,
    @Body() dto: UpdateKotItemStatusDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.kitchenService.updateKotItemStatus(
        req.user!,
        kotId,
        orderItemId,
        dto,
        req.ip,
      ),
    };
  }
}
