import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class RegisterDeviceDto {
  @IsIn(["ANDROID", "IOS"])
  platform!: "ANDROID" | "IOS";

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  deviceName!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(512)
  fcmToken!: string;

  @IsOptional()
  @IsUUID()
  outletId?: string;

  @IsOptional()
  @IsObject()
  enabledTopics?: {
    newOrders?: boolean;
    kitchenUpdates?: boolean;
    lowStockAlerts?: boolean;
    businessAlerts?: boolean;
  };
}

export class UpdateDevicePreferencesDto {
  @IsObject()
  enabledTopics!: {
    newOrders?: boolean;
    kitchenUpdates?: boolean;
    lowStockAlerts?: boolean;
    businessAlerts?: boolean;
  };
}

export class RevokeDeviceDto {
  @IsString()
  @MinLength(10)
  @MaxLength(512)
  fcmToken!: string;
}

export class CreatePrintJobDto {
  @IsUUID()
  outletId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  printerName!: string;

  @IsIn(["LAN_TCP", "BLUETOOTH", "USB"])
  transport!: "LAN_TCP" | "BLUETOOTH" | "USB";

  @IsIn(["RECEIPT", "KOT", "TEST"])
  jobType!: "RECEIPT" | "KOT" | "TEST";

  @IsIn([58, 80])
  paperWidthMm!: 58 | 80;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  referenceId?: string;

  @IsString()
  @MinLength(6)
  @MaxLength(120)
  idempotencyKey!: string;

  @IsOptional()
  @IsBoolean()
  isReprint?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reprintReason?: string;
}

export class UpdatePrintJobStatusDto {
  @IsIn(["SENT", "COMPLETED", "FAILED"])
  status!: "SENT" | "COMPLETED" | "FAILED";

  @IsOptional()
  @IsInt()
  @Min(1)
  attemptCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  errorMessage?: string;
}
