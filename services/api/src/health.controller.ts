import { Controller, Get, Req, UseGuards } from "@nestjs/common";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "./security/tenant-auth.guard";

@Controller("api/v1")
export class HealthController {
  @Get("health/live")
  live() {
    return { status: "ok", service: "restaurantos-api", timestamp: new Date().toISOString() };
  }

  @Get("me")
  @UseGuards(TenantAuthGuard, PermissionsGuard)
  @RequirePermissions(PERMISSIONS.MENU_READ)
  me(@Req() req: TenantAuthenticatedRequest) {
    return {
      data: {
        userId: req.user?.userId,
        tenantId: req.user?.tenantId,
        roleCode: req.user?.roleCode,
        preferredLocale: req.user?.preferredLocale,
        activeOutletId: req.activeOutletId ?? null,
      },
    };
  }
}
