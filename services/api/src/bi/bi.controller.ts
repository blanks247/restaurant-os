import { Controller, Get, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import { BiService } from "./bi.service";

@Controller("api/v1/bi")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class BiController {
  constructor(private readonly biService: BiService) {}

  @Get("health-score")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async healthScore(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return {
      data: await this.biService.getHealthScore(req.user!, { outletId, from, to }),
    };
  }

  @Get("deep-insights")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async deepInsights(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return {
      data: await this.biService.getDeepInsights(req.user!, { outletId, from, to }),
    };
  }

  @Get("forecast")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async forecast(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("horizonDays") horizonDays?: string,
  ) {
    return {
      data: await this.biService.getSalesForecast(req.user!, {
        outletId,
        from,
        to,
        horizonDays: horizonDays ? Number(horizonDays) : 7,
      }),
    };
  }

  @Get("executive-summary/pdf")
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async executiveSummaryPdf(
    @Req() req: TenantAuthenticatedRequest,
    @Res() res: Response,
    @Query("outletId") outletId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const { filename, buffer } = await this.biService.generateExecutiveSummaryPdf(
      req.user!,
      { outletId, from, to },
    );
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  }
}
