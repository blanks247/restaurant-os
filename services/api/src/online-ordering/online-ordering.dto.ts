import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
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

export class UpsertStorefrontConfigDto {
  @IsUUID()
  outletId!: string;

  @IsString()
  @Matches(/^[a-z0-9-]{3,48}$/)
  slug!: string;

  @IsString()
  @IsNotEmpty()
  brandTitle!: string;

  @IsOptional()
  @IsObject()
  taglineI18n?: Record<string, string>;

  @IsOptional()
  @IsString()
  primaryColor?: string;

  @IsOptional()
  @IsBoolean()
  isOrderingEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  enableDelivery?: boolean;

  @IsOptional()
  @IsBoolean()
  enablePickup?: boolean;

  @IsOptional()
  @IsBoolean()
  enableTakeaway?: boolean;

  @IsOptional()
  @IsBoolean()
  allowGuestCheckout?: boolean;

  @IsOptional()
  @IsBoolean()
  enableOnlinePayment?: boolean;

  @IsOptional()
  @IsBoolean()
  enableCashOnDelivery?: boolean;

  @IsOptional()
  @IsString()
  supportWhatsappPhone?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  defaultPackagingPaise?: number;
}

export class CreateCouponDto {
  @IsString()
  @IsNotEmpty()
  code!: string;

  @IsIn(["PERCENT", "FLAT_PAISE"])
  discountType!: "PERCENT" | "FLAT_PAISE";

  @IsInt()
  @Min(1)
  discountValue!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderPaise?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxDiscountPaise?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  usageLimit?: number;
}

export class CreateDeliveryZoneDto {
  @IsUUID()
  outletId!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsArray()
  pincodes?: string[];

  @IsInt()
  @Min(0)
  deliveryFeePaise!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  freeDeliveryAbovePaise?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderPaise?: number;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(180)
  estimatedMinutes?: number;
}

export class OnlineCartItemDto {
  @IsUUID()
  productId!: string;

  @IsOptional()
  @IsUUID()
  variantId?: string;

  @IsInt()
  @Min(1)
  @Max(99)
  quantity!: number;

  @IsOptional()
  @IsString()
  kitchenNotes?: string;
}

export class PlacePublicOrderDto {
  @IsIn(["DELIVERY", "PICKUP", "TAKEAWAY"])
  orderType!: "DELIVERY" | "PICKUP" | "TAKEAWAY";

  @IsString()
  @IsNotEmpty()
  customerName!: string;

  @IsString()
  @IsNotEmpty()
  customerPhone!: string;

  @IsOptional()
  @IsIn(["en-IN", "hi-IN", "te-IN"])
  customerLocale?: "en-IN" | "hi-IN" | "te-IN";

  @IsOptional()
  @IsUUID()
  deliveryZoneId?: string;

  @IsOptional()
  @IsObject()
  deliveryAddress?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  couponCode?: string;

  @IsIn(["ONLINE", "COD"])
  paymentMode!: "ONLINE" | "COD";

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OnlineCartItemDto)
  items!: OnlineCartItemDto[];
}

export class PlaceQrOrderDto {
  @IsOptional()
  @IsString()
  customerName?: string;

  @IsOptional()
  @IsString()
  customerPhone?: string;

  @IsOptional()
  @IsIn(["en-IN", "hi-IN", "te-IN"])
  customerLocale?: "en-IN" | "hi-IN" | "te-IN";

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OnlineCartItemDto)
  items!: OnlineCartItemDto[];
}

export class VerifyOnlinePaymentDto {
  @IsString()
  @IsNotEmpty()
  gatewayOrderId!: string;

  @IsString()
  @IsNotEmpty()
  gatewayPaymentId!: string;

  @IsString()
  @IsNotEmpty()
  signature!: string;
}

export class UpdateOnlineOrderStatusDto {
  @IsIn([
    "RECEIVED",
    "PAYMENT_PENDING",
    "PAYMENT_CONFIRMED",
    "ACCEPTED",
    "PREPARING",
    "READY",
    "DISPATCHED",
    "DELIVERED",
    "CANCELLED",
    "REFUNDED",
  ])
  status!:
    | "RECEIVED"
    | "PAYMENT_PENDING"
    | "PAYMENT_CONFIRMED"
    | "ACCEPTED"
    | "PREPARING"
    | "READY"
    | "DISPATCHED"
    | "DELIVERED"
    | "CANCELLED"
    | "REFUNDED";

  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsBoolean()
  foodAlreadyPrepared?: boolean;
}

export class AssignDeliveryDto {
  @IsOptional()
  @IsString()
  deliveryPartnerName?: string;

  @IsOptional()
  @IsString()
  deliveryPartnerPhone?: string;

  @IsIn([
    "UNASSIGNED",
    "ASSIGNED",
    "PICKED_UP",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "FAILED",
  ])
  deliveryStatus!:
    | "UNASSIGNED"
    | "ASSIGNED"
    | "PICKED_UP"
    | "OUT_FOR_DELIVERY"
    | "DELIVERED"
    | "FAILED";

  @IsOptional()
  @IsInt()
  @Min(0)
  deliveryCostPaise?: number;

  @IsOptional()
  @IsString()
  deliveryFailureReason?: string;
}

export class RefundOnlineOrderDto {
  @Matches(/^\d+$/)
  amountPaise!: string;

  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class CustomerAuthDto {
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsString()
  @IsNotEmpty()
  password!: string;

  @IsOptional()
  @IsObject()
  address?: Record<string, unknown>;
}
