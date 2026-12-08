import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MinLength,
} from "class-validator";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@restaurant-os/types";

export class RegisterTenantDto {
  @IsString()
  @MinLength(2)
  restaurantName!: string;

  @IsString()
  @MinLength(2)
  ownerName!: string;

  @IsEmail()
  email!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsOptional()
  @IsIn(SUPPORTED_LOCALES)
  preferredLocale?: SupportedLocale;
}

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  password!: string;

  @IsOptional()
  @IsString()
  tenantSlug?: string;
}

export class PinSwitchDto {
  @IsString()
  @Matches(/^\d{4,6}$/, { message: "PIN must be 4 to 6 digits." })
  pin!: string;

  @IsString()
  outletId!: string;
}

export class UpdateLocaleDto {
  @IsIn(SUPPORTED_LOCALES)
  preferredLocale!: SupportedLocale;
}
