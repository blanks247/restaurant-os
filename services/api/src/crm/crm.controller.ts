import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import {
  CreateFeedbackDto,
  LaunchCampaignDto,
  LoyaltyEarnDto,
  LoyaltyRedeemDto,
  UpsertCustomerDto,
  UpsertLoyaltyProgramDto,
} from "./crm.dto";
import { CrmService } from "./crm.service";

@Controller("api/v1/crm")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class CrmController {
  constructor(private readonly crmService: CrmService) {}

  @Get("loyalty-program")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async getProgram(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.crmService.getLoyaltyProgram(req.user!) };
  }

  @Put("loyalty-program")
  @RequirePermissions(PERMISSIONS.TENANT_SETTINGS_WRITE)
  async upsertProgram(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: UpsertLoyaltyProgramDto,
  ) {
    return { data: await this.crmService.upsertLoyaltyProgram(req.user!, dto) };
  }

  @Get("customers")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async listCustomers(
    @Req() req: TenantAuthenticatedRequest,
    @Query("search") search?: string,
    @Query("segment") segment?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return {
      data: await this.crmService.listCustomers(req.user!, {
        search,
        segment,
        cursor,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Post("customers")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async upsertCustomer(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: UpsertCustomerDto,
  ) {
    return { data: await this.crmService.upsertCustomer(req.user!, dto) };
  }

  @Get("customers/:id/history")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async customerHistory(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return { data: await this.crmService.getCustomerHistory(req.user!, id) };
  }

  @Post("customers/:id/loyalty/earn")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async earnPoints(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LoyaltyEarnDto,
  ) {
    return { data: await this.crmService.earnLoyaltyPoints(req.user!, id, dto) };
  }

  @Post("customers/:id/loyalty/redeem")
  @RequirePermissions(PERMISSIONS.POS_DISCOUNT_APPLY)
  async redeemPoints(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LoyaltyRedeemDto,
  ) {
    return { data: await this.crmService.redeemLoyaltyPoints(req.user!, id, dto) };
  }

  @Post("customers/:id/birthday-bonus")
  @RequirePermissions(PERMISSIONS.POS_DISCOUNT_APPLY)
  async birthdayBonus(
    @Req() req: TenantAuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return { data: await this.crmService.awardBirthdayBonus(req.user!, id) };
  }

  @Post("feedback")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async recordFeedback(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: CreateFeedbackDto,
  ) {
    return { data: await this.crmService.recordFeedback(req.user!, dto) };
  }

  @Get("feedback")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async listFeedbacks(
    @Req() req: TenantAuthenticatedRequest,
    @Query("outletId") outletId?: string,
  ) {
    return { data: await this.crmService.listFeedbacks(req.user!, outletId) };
  }

  @Post("campaigns")
  @RequirePermissions(PERMISSIONS.TENANT_SETTINGS_WRITE)
  async launchCampaign(
    @Req() req: TenantAuthenticatedRequest,
    @Body() dto: LaunchCampaignDto,
  ) {
    return { data: await this.crmService.launchCampaign(req.user!, dto) };
  }

  @Get("campaigns")
  @RequirePermissions(PERMISSIONS.POS_ORDER_CREATE)
  async listCampaigns(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.crmService.listCampaigns(req.user!) };
  }
}
