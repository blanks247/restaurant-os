import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { PERMISSIONS } from "@restaurant-os/types";
import {
  PermissionsGuard,
  RequirePermissions,
  TenantAuthGuard,
  type TenantAuthenticatedRequest,
} from "../security/tenant-auth.guard";
import {
  CreateCategoryDto,
  CreateProductDto,
  CreateTaxGroupDto,
  ToggleAvailabilityDto,
} from "./menu.dto";
import { MenuService } from "./menu.service";

@Controller("api/v1")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class MenuController {
  constructor(private readonly menu: MenuService) {}

  @Get("tax-groups")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async listTaxGroups(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.menu.listTaxGroups(req.user!) };
  }

  @Post("tax-groups")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async createTaxGroup(
    @Body() dto: CreateTaxGroupDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return { data: await this.menu.createTaxGroup(req.user!, dto, req.ip) };
  }

  @Get("categories")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async listCategories(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.menu.listCategories(req.user!) };
  }

  @Post("categories")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async createCategory(
    @Body() dto: CreateCategoryDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return { data: await this.menu.createCategory(req.user!, dto, req.ip) };
  }

  @Delete("categories/:id")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async deleteCategory(
    @Param("id") id: string,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return { data: await this.menu.softDeleteCategory(req.user!, id, req.ip) };
  }

  @Get("products")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async listProducts(
    @Query("outletId") queryOutletId: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return { data: await this.menu.listProducts(req.user!, outletId) };
  }

  @Post("products")
  @RequirePermissions(PERMISSIONS.MENU_WRITE)
  async createProduct(
    @Body() dto: CreateProductDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return { data: await this.menu.createProduct(req.user!, dto, req.ip) };
  }

  @Patch("outlets/:outletId/products/:productId/availability")
  @RequirePermissions(PERMISSIONS.MENU_AVAILABILITY_TOGGLE)
  async toggleAvailability(
    @Param("outletId") outletId: string,
    @Param("productId") productId: string,
    @Body() dto: ToggleAvailabilityDto,
    @Req() req: Request & TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.menu.toggleOutletAvailability(
        req.user!,
        outletId,
        productId,
        dto,
        req.ip,
      ),
    };
  }

  @Get("pos/catalog-snapshot")
  @RequirePermissions(PERMISSIONS.MENU_READ)
  async catalogSnapshot(
    @Query("outletId") queryOutletId: string,
    @Headers("if-none-match") ifNoneMatch: string | undefined,
    @Req() req: TenantAuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    const { snapshot, etag } = await this.menu.getCatalogSnapshot(
      req.user!,
      outletId,
    );

    res.setHeader("ETag", etag);
    if (ifNoneMatch && ifNoneMatch === etag) {
      res.status(HttpStatus.NOT_MODIFIED);
      return;
    }

    return { data: snapshot, meta: { etag } };
  }
}
