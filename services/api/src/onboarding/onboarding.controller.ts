import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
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
import { ResetDemoDataDto, UpdateOnboardingStepDto } from "./onboarding.dto";
import { OnboardingService } from "./onboarding.service";

@Controller("api/v1/onboarding")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class OnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @Get("status")
  async getStatus(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.onboardingService.getStatus(req.user!) };
  }

  @Patch("step")
  @RequirePermissions(PERMISSIONS.TENANT_SETTINGS_WRITE)
  async updateStep(
    @Body() dto: UpdateOnboardingStepDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.onboardingService.updateStep(
        req.user!,
        dto.step,
        dto.completed,
        req.ip,
      ),
    };
  }

  @Post("import-sample")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async importSample(
    @Body() body: { outletId: string },
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? body.outletId;
    return {
      data: await this.onboardingService.importSampleData(
        req.user!,
        outletId,
        req.ip,
      ),
    };
  }

  @Delete("demo-data")
  @RequirePermissions(PERMISSIONS.TENANT_SETTINGS_WRITE)
  async resetDemoData(
    @Body() dto: ResetDemoDataDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.onboardingService.resetDemoData(
        req.user!,
        dto.confirmReset,
        req.ip,
      ),
    };
  }
}
