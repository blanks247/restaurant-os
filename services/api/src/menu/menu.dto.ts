import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from "class-validator";

export class CreateTaxGroupDto {
  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsBoolean()
  isInclusive?: boolean;

  @IsArray()
  components!: Array<{ name: string; ratePct: number }>;
}

export class CreateCategoryDto {
  @IsObject()
  nameI18n!: Record<string, string>;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class CreateProductDto {
  @IsString()
  categoryId!: string;

  @IsOptional()
  @IsString()
  taxGroupId?: string;

  @IsOptional()
  @IsString()
  kitchenStationId?: string;

  @IsOptional()
  @IsString()
  shortCode?: string;

  @IsOptional()
  @IsString()
  barcode?: string;

  @IsObject()
  nameI18n!: Record<string, string>;

  @IsOptional()
  @IsObject()
  descriptionI18n?: Record<string, string>;

  @IsOptional()
  @IsIn(["VEG", "NON_VEG", "EGG", "VEGAN", "JAIN", "NOT_APPLICABLE"])
  dietaryType?: "VEG" | "NON_VEG" | "EGG" | "VEGAN" | "JAIN" | "NOT_APPLICABLE";

  /** Price in rupees — converted to exact integer paise via @restaurant-os/utils */
  @IsNumber()
  @Min(0)
  basePriceRupees!: number;
}

export class ToggleAvailabilityDto {
  @IsBoolean()
  isAvailable!: boolean;

  @IsOptional()
  @IsIn(["AVAILABLE", "OUT_OF_STOCK", "TEMPORARILY_UNAVAILABLE", "PERMANENTLY_DISABLED"])
  availabilityStatus?:
    | "AVAILABLE"
    | "OUT_OF_STOCK"
    | "TEMPORARILY_UNAVAILABLE"
    | "PERMANENTLY_DISABLED";

  @IsOptional()
  @IsNumber()
  @Min(0)
  priceOverrideRupees?: number | null;
}
