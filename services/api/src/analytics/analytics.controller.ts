import { Controller, Get, Query, Req, UseGuards } from "@nestjs/common";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import { AnalyticsService } from "./analytics.service";

@Controller("api/v1/analytics")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get("overview")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async overview(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return {
      data: await this.analyticsService.getOverview(req.user!, { outletId, from, to }),
    };
  }

  @Get("products")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async products(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return {
      data: await this.analyticsService.getProductAndCategoryPerformance(req.user!, {
        outletId,
        from,
        to,
      }),
    };
  }

  @Get("hourly")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async hourly(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return {
      data: await this.analyticsService.getHourlySales(req.user!, { outletId, from, to }),
    };
  }

  @Get("cashiers")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async cashiers(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return {
      data: await this.analyticsService.getCashierPerformance(req.user!, {
        outletId,
        from,
        to,
      }),
    };
  }

  @Get("outlets")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async outlets(
    @Req() req: TenantAuthenticatedRequest,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return {
      data: await this.analyticsService.getOutletComparison(req.user!, { from, to }),
    };
  }
}
