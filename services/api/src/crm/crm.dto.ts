import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from "class-validator";

export class UpsertCustomerDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  phone!: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsIn(["en-IN", "hi-IN", "te-IN"])
  preferredLocale?: "en-IN" | "hi-IN" | "te-IN";

  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @IsOptional()
  @IsBoolean()
  marketingConsent?: boolean;

  @IsOptional()
  @IsBoolean()
  whatsappOptIn?: boolean;

  @IsOptional()
  @IsIn(["NONE", "SILVER", "GOLD", "PLATINUM"])
  membershipTier?: "NONE" | "SILVER" | "GOLD" | "PLATINUM";

  @IsOptional()
  @IsString()
  referredByCode?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class UpsertLoyaltyProgramDto {
  @IsInt()
  @Min(0)
  @Max(100)
  pointsPer100Rupees!: number;

  @IsInt()
  @Min(1)
  @Max(10000)
  paisePerPointRedeem!: number;

  @IsInt()
  @Min(1)
  minRedeemPoints!: number;

  @IsInt()
  @Min(0)
  birthdayBonusPoints!: number;

  @IsInt()
  @Min(0)
  referralBonusPoints!: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class LoyaltyEarnDto {
  @IsString()
  @Matches(/^\d+$/)
  netSpendPaise!: string;

  @IsOptional()
  @IsString()
  referenceOrder?: string;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class LoyaltyRedeemDto {
  @IsInt()
  @Min(1)
  pointsToRedeem!: number;

  @IsOptional()
  @IsString()
  referenceOrder?: string;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class CreateFeedbackDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  customerId!: string;

  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  comment?: string;

  @IsOptional()
  @IsIn(["POS", "ONLINE", "QR_TABLE", "WHATSAPP"])
  channel?: "POS" | "ONLINE" | "QR_TABLE" | "WHATSAPP";
}

export class LaunchCampaignDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsIn(["WHATSAPP", "SMS", "EMAIL"])
  channel!: "WHATSAPP" | "SMS" | "EMAIL";

  @IsIn(["ALL", "CHAMPION", "LOYAL", "NEW", "AT_RISK", "HIBERNATING"])
  segmentFilter!: "ALL" | "CHAMPION" | "LOYAL" | "NEW" | "AT_RISK" | "HIBERNATING";

  @IsString()
  @IsNotEmpty()
  messageTemplate!: string;
}
