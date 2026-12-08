import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
  MinLength,
} from "class-validator";
import { RoleCode, SUPPORTED_LOCALES, type SupportedLocale } from "@restaurant-os/types";

export class CreateOutletDto {
  @IsString()
  @MinLength(2)
  name!: string;

  @IsString()
  @MinLength(2)
  code!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  gstinOverride?: string;

  @IsOptional()
  @IsIn(SUPPORTED_LOCALES)
  defaultLocale?: SupportedLocale;
}

export class CreateTableDto {
  @IsString()
  outletId!: string;

  @IsOptional()
  @IsString()
  sectionName?: string;

  @IsString()
  @MinLength(1)
  tableNumber!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number;
}

export class CreateKitchenStationDto {
  @IsString()
  outletId!: string;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsString()
  @MinLength(2)
  code!: string;
}

export class CreateStaffDto {
  @IsString()
  @MinLength(2)
  fullName!: string;

  @IsEmail()
  email!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsOptional()
  @Matches(/^\d{4,6}$/, { message: "Staff PIN must be 4 to 6 digits." })
  pin?: string;

  @IsEnum(RoleCode)
  roleCode!: RoleCode;

  @IsOptional()
  @IsBoolean()
  isAllOutlets?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  outletIds?: string[];

  @IsOptional()
  @IsIn(SUPPORTED_LOCALES)
  preferredLocale?: SupportedLocale;
}

export class UpdateStaffPinDto {
  @IsString()
  @Matches(/^\d{4,6}$/, { message: "Staff PIN must be 4 to 6 digits." })
  pin!: string;
}
