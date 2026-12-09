import {
  Body,
  Controller,
  Get,
  Param,
  Post,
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
  ApproveSubstitutionDto,
  BulkUpsertRecipesDto,
  DuplicateRecipeDto,
  UpsertRecipeDto,
} from "./recipes.dto";
import { RecipesService } from "./recipes.service";

@Controller("api/v1")
@UseGuards(TenantAuthGuard, PermissionsGuard)
export class RecipesController {
  constructor(private readonly recipesService: RecipesService) {}

  @Get("recipes")
  @RequirePermissions(PERMISSIONS.RECIPE_STEPS_READ)
  async listRecipes(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.recipesService.listRecipes(req.user!) };
  }

  @Post("recipes")
  @RequirePermissions(PERMISSIONS.RECIPE_WRITE)
  async upsertRecipe(
    @Body() dto: UpsertRecipeDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return { data: await this.recipesService.upsertRecipe(req.user!, dto) };
  }

  @Post("recipes/bulk")
  @RequirePermissions(PERMISSIONS.RECIPE_WRITE)
  async bulkUpsertRecipes(
    @Body() dto: BulkUpsertRecipesDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return { data: await this.recipesService.bulkUpsertRecipes(req.user!, dto) };
  }

  @Get("recipes/import-history")
  @RequirePermissions(PERMISSIONS.RECIPE_STEPS_READ)
  async listImportHistory(@Req() req: TenantAuthenticatedRequest) {
    return { data: await this.recipesService.listImportHistory(req.user!) };
  }

  @Post("recipes/:recipeId/duplicate")
  @RequirePermissions(PERMISSIONS.RECIPE_WRITE)
  async duplicateRecipe(
    @Param("recipeId") recipeId: string,
    @Body() dto: DuplicateRecipeDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.recipesService.duplicateRecipe(req.user!, recipeId, dto),
    };
  }

  @Post("recipes/:recipeId/substitutions")
  @RequirePermissions(PERMISSIONS.INVENTORY_APPROVE)
  async approveSubstitution(
    @Param("recipeId") recipeId: string,
    @Body() dto: ApproveSubstitutionDto,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    return {
      data: await this.recipesService.approveSubstitution(
        req.user!,
        recipeId,
        dto,
      ),
    };
  }

  @Get("food-costing")
  @RequirePermissions(PERMISSIONS.RECIPE_COST_READ)
  async getFoodCostingReport(
    @Query("outletId") queryOutletId: string,
    @Req() req: TenantAuthenticatedRequest,
  ) {
    const outletId = req.activeOutletId ?? queryOutletId;
    return {
      data: await this.recipesService.getFoodCostingReport(req.user!, outletId),
    };
  }
}
