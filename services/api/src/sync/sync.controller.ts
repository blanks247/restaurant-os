import {
  Body,
  Controller,
  Get,
  Headers,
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
import { SyncPushDto } from "./sync.dto";
import { SyncService } from "./sync.service";

@Controller("api/v1/sync")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Post("push")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async push(
    @Body() dto: SyncPushDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.syncService.pushEvents(req.user!, dto, req.ip),
    };
  }

  @Get("pull")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async pull(
    @Query("outletId") queryOutletId: string,
    @Query("since") since: string | undefined,
    @Headers("if-none-match") ifNoneMatch: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.syncService.pullUpdates(
        req.user!,
        outletId,
        since,
        ifNoneMatch,
      ),
    };
  }
}
