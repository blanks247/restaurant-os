import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

export class CreateMenuScheduleDto {
  @IsUUID()
  outletId!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsIn(["HAPPY_HOUR", "BREAKFAST", "LUNCH", "DINNER", "SEASONAL", "CUSTOM"])
  scheduleType!: "HAPPY_HOUR" | "BREAKFAST" | "LUNCH" | "DINNER" | "SEASONAL" | "CUSTOM";

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  daysOfWeek?: number[];

  @IsString()
  @Matches(/^\d{2}:\d{2}$/)
  startTime!: string;

  @IsString()
  @Matches(/^\d{2}:\d{2}$/)
  endTime!: string;

  @IsOptional()
  @IsDateString()
  validFrom?: string;

  @IsOptional()
  @IsDateString()
  validTo?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9000)
  discountBps?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  productIds?: string[];
}

export class ToggleMenuScheduleDto {
  @IsBoolean()
  isActive!: boolean;
}

export class BulkMenuProductRowDto {
  @IsString()
  @IsNotEmpty()
  categoryName!: string;

  @IsString()
  @IsNotEmpty()
  nameEn!: string;

  @IsOptional()
  @IsString()
  nameHi?: string;

  @IsOptional()
  @IsString()
  nameTe?: string;

  @IsOptional()
  @IsString()
  shortCode?: string;

  @IsInt()
  @Min(0)
  basePricePaise!: number;

  @IsOptional()
  @IsIn(["VEG", "NON_VEG", "EGG", "VEGAN"])
  foodType?: "VEG" | "NON_VEG" | "EGG" | "VEGAN";
}

export class BulkMenuImportDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BulkMenuProductRowDto)
  rows!: BulkMenuProductRowDto[];
}

export class DuplicateOutletMenuDto {
  @IsUUID()
  sourceOutletId!: string;

  @IsUUID()
  targetOutletId!: string;
}
