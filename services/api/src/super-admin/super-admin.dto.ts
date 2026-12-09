import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Min,
  MinLength,
} from "class-validator";

export class SuperAdminLoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(6)
  password!: string;
}

export class CreatePlanDto {
  @IsString()
  @Matches(/^[a-z0-9_-]{2,32}$/)
  code!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsNumber()
  @Min(0)
  monthlyPrice!: number;

  @IsNumber()
  @Min(0)
  annualPrice!: number;

  @IsInt()
  @Min(1)
  maxOutlets!: number;

  @IsInt()
  @Min(1)
  maxEmployees!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  trialDays?: number;

  @IsOptional()
  @IsObject()
  featureFlags?: Record<string, unknown>;
}

export class UpdatePlanDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyPrice?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  annualPrice?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxOutlets?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxEmployees?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  trialDays?: number;

  @IsOptional()
  @IsObject()
  featureFlags?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ProvisionTenantDto {
  @IsString()
  @IsNotEmpty()
  restaurantName!: string;

  @IsString()
  @IsNotEmpty()
  ownerName!: string;

  @IsEmail()
  ownerEmail!: string;

  @IsString()
  @MinLength(8)
  ownerPassword!: string;

  @IsOptional()
  @IsString()
  planCode?: string;

  @IsOptional()
  @IsIn(["TRIAL", "ACTIVE"])
  initialStatus?: "TRIAL" | "ACTIVE";
}

export class UpdateTenantStatusDto {
  @IsIn(["TRIAL", "ACTIVE", "SUSPENDED", "DEACTIVATED"])
  status!: "TRIAL" | "ACTIVE" | "SUSPENDED" | "DEACTIVATED";

  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class UpdateTenantSubscriptionDto {
  @IsUUID()
  planId!: string;

  @IsIn(["TRIALING", "ACTIVE", "PAST_DUE", "CANCELLED"])
  status!: "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELLED";

  @IsOptional()
  @IsIn(["MONTHLY", "ANNUAL"])
  billingCycle?: "MONTHLY" | "ANNUAL";

  @IsOptional()
  @IsInt()
  @Min(1)
  extendDays?: number;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/)
  paymentAmountPaise?: string;

  @IsOptional()
  @IsString()
  paymentMethod?: string;

  @IsOptional()
  @IsString()
  paymentReference?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateAnnouncementDto {
  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsString()
  @IsNotEmpty()
  message!: string;

  @IsOptional()
  @IsIn(["INFO", "WARNING", "CRITICAL"])
  severity?: "INFO" | "WARNING" | "CRITICAL";
}

export class ToggleAnnouncementDto {
  @IsBoolean()
  isActive!: boolean;
}
