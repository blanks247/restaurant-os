import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import {
  CreateAnnouncementDto,
  CreatePlanDto,
  ProvisionTenantDto,
  SuperAdminLoginDto,
  ToggleAnnouncementDto,
  UpdatePlanDto,
  UpdateTenantStatusDto,
  UpdateTenantSubscriptionDto,
} from "./super-admin.dto";
import {
  type AuthenticatedSuperAdmin,
  CurrentSuperAdmin,
  SuperAdminAuthGuard,
} from "./super-admin.guard";
import { SuperAdminService } from "./super-admin.service";

@Controller("api/v1/admin")
export class SuperAdminController {
  constructor(private readonly superAdminService: SuperAdminService) {}

  @Post("auth/login")
  async login(@Body() dto: SuperAdminLoginDto, @Req() req: Request) {
    return {
      data: await this.superAdminService.login(dto, req.ip),
    };
  }

  @Get("overview")
  @UseGuards(SuperAdminAuthGuard)
  async overview() {
    return { data: await this.superAdminService.getOverview() };
  }

  @Get("tenants")
  @UseGuards(SuperAdminAuthGuard)
  async listTenants(
    @Query("status") status?: string,
    @Query("search") search?: string,
    @Query("limit") limit?: string,
  ) {
    return {
      data: await this.superAdminService.listTenants({
        status,
        search,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Post("tenants")
  @UseGuards(SuperAdminAuthGuard)
  async provisionTenant(
    @CurrentSuperAdmin() admin: AuthenticatedSuperAdmin,
    @Body() dto: ProvisionTenantDto,
    @Req() req: Request,
  ) {
    return {
      data: await this.superAdminService.provisionTenant(admin, dto, req.ip),
    };
  }

  @Patch("tenants/:id/status")
  @UseGuards(SuperAdminAuthGuard)
  async updateTenantStatus(
    @CurrentSuperAdmin() admin: AuthenticatedSuperAdmin,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateTenantStatusDto,
    @Req() req: Request,
  ) {
    return {
      data: await this.superAdminService.updateTenantStatus(admin, id, dto, req.ip),
    };
  }

  @Patch("tenants/:id/subscription")
  @UseGuards(SuperAdminAuthGuard)
  async updateTenantSubscription(
    @CurrentSuperAdmin() admin: AuthenticatedSuperAdmin,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateTenantSubscriptionDto,
    @Req() req: Request,
  ) {
    return {
      data: await this.superAdminService.updateTenantSubscription(
        admin,
        id,
        dto,
        req.ip,
      ),
    };
  }

  @Get("plans")
  @UseGuards(SuperAdminAuthGuard)
  async listPlans() {
    return { data: await this.superAdminService.listPlans() };
  }

  @Post("plans")
  @UseGuards(SuperAdminAuthGuard)
  async createPlan(
    @CurrentSuperAdmin() admin: AuthenticatedSuperAdmin,
    @Body() dto: CreatePlanDto,
    @Req() req: Request,
  ) {
    return { data: await this.superAdminService.createPlan(admin, dto, req.ip) };
  }

  @Patch("plans/:id")
  @UseGuards(SuperAdminAuthGuard)
  async updatePlan(
    @CurrentSuperAdmin() admin: AuthenticatedSuperAdmin,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdatePlanDto,
    @Req() req: Request,
  ) {
    return {
      data: await this.superAdminService.updatePlan(admin, id, dto, req.ip),
    };
  }

  @Get("announcements")
  @UseGuards(SuperAdminAuthGuard)
  async listAnnouncements() {
    return { data: await this.superAdminService.listAnnouncements() };
  }

  @Post("announcements")
  @UseGuards(SuperAdminAuthGuard)
  async createAnnouncement(
    @CurrentSuperAdmin() admin: AuthenticatedSuperAdmin,
    @Body() dto: CreateAnnouncementDto,
    @Req() req: Request,
  ) {
    return {
      data: await this.superAdminService.createAnnouncement(admin, dto, req.ip),
    };
  }

  @Patch("announcements/:id")
  @UseGuards(SuperAdminAuthGuard)
  async toggleAnnouncement(
    @CurrentSuperAdmin() admin: AuthenticatedSuperAdmin,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ToggleAnnouncementDto,
    @Req() req: Request,
  ) {
    return {
      data: await this.superAdminService.toggleAnnouncement(
        admin,
        id,
        dto.isActive,
        req.ip,
      ),
    };
  }

  @Get("audit-logs")
  @UseGuards(SuperAdminAuthGuard)
  async listAuditLogs(
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return {
      data: await this.superAdminService.listPlatformAuditLogs({
        cursor,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }
}

@Controller("api/v1/announcements")
export class PublicAnnouncementsController {
  constructor(private readonly superAdminService: SuperAdminService) {}

  @Get("active")
  async getActive() {
    return { data: await this.superAdminService.listActiveAnnouncements() };
  }
}
