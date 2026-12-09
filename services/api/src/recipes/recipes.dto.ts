import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

const UNSIGNED_INT_STR = /^\d+$/;

export enum PackagingScopeDto {
  NONE = "NONE",
  DINE_IN_ONLY = "DINE_IN_ONLY",
  TAKEAWAY_DELIVERY_PICKUP = "TAKEAWAY_DELIVERY_PICKUP",
  ALL_ORDERS = "ALL_ORDERS",
}

export class RecipeIngredientInputDto {
  @IsUUID()
  itemId!: string;

  /** Quantity in micro-base units per recipe yield (1 base unit = 1000 micro-units) */
  @Matches(UNSIGNED_INT_STR)
  quantityMicro!: string;

  /** Wastage / trim buffer in basis points (e.g. 500 = 5.00%) */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5000)
  wastageBufferBps?: number;

  @IsOptional()
  @IsEnum(PackagingScopeDto)
  packagingScope?: PackagingScopeDto;

  @IsOptional()
  @IsBoolean()
  isOptional?: boolean;
}

export class UpsertRecipeDto {
  @IsUUID()
  productId!: string;

  @IsOptional()
  @IsUUID()
  variantId?: string;

  @IsObject()
  nameI18n!: Record<string, string>;

  @IsOptional()
  @IsInt()
  @Min(1)
  yieldServings?: number;

  @IsOptional()
  @IsString()
  servingSizeLabel?: string;

  /** Labor cost per serving in integer paise */
  @IsOptional()
  @Matches(UNSIGNED_INT_STR)
  laborCostPaise?: string;

  /** Alert threshold in basis points (e.g. 3500 = 35% max food cost) */
  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(9500)
  maxFoodCostBps?: number;

  @IsOptional()
  @IsObject()
  prepInstructionsI18n?: Record<string, string>;

  @IsOptional()
  @IsISO8601()
  effectiveFrom?: string;

  @IsOptional()
  @IsString()
  versionNotes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RecipeIngredientInputDto)
  ingredients!: RecipeIngredientInputDto[];

  /** Optional outletId to capture immediate cost snapshot against that outlet's WAC & pricing */
  @IsOptional()
  @IsUUID()
  outletId?: string;
}

export class DuplicateRecipeDto {
  @IsUUID()
  targetProductId!: string;

  @IsOptional()
  @IsUUID()
  targetVariantId?: string;

  @IsOptional()
  @IsObject()
  nameI18n?: Record<string, string>;

  @IsOptional()
  @IsUUID()
  outletId?: string;
}

export class BulkUpsertRecipesDto {
  @IsOptional()
  @IsString()
  fileName?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => UpsertRecipeDto)
  recipes!: UpsertRecipeDto[];
}

export class ApproveSubstitutionDto {
  @IsUUID()
  originalItemId!: string;

  @IsUUID()
  substituteItemId!: string;

  /** Ratio in basis points (10000 = 1:1) */
  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(100000)
  conversionRatioBps?: number;

  @IsString()
  @IsNotEmpty()
  reason!: string;
}
