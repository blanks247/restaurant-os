import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";

export class OpenShiftDto {
  @IsString()
  outletId!: string;

  @IsOptional()
  @IsString()
  terminalId?: string;

  @IsNumber()
  @Min(0)
  openingFloatRupees!: number;
}

export class CashMovementDto {
  @IsIn(["CASH_IN", "CASH_OUT"])
  movementType!: "CASH_IN" | "CASH_OUT";

  @IsNumber()
  @Min(0.01)
  amountRupees!: number;

  @IsString()
  @MinLength(3)
  reason!: string;
}

export class CloseShiftDto {
  @IsNumber()
  @Min(0)
  actualCashRupees!: number;

  @IsOptional()
  @IsString()
  varianceNote?: string;
}

export class OrderItemInputDto {
  @IsString()
  productId!: string;

  @IsOptional()
  @IsString()
  variantId?: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @IsString()
  kitchenNotes?: string;
}

export class CreateOrderDto {
  @IsString()
  outletId!: string;

  @IsOptional()
  @IsString()
  shiftId?: string;

  @IsOptional()
  @IsString()
  tableId?: string;

  @IsString()
  @MinLength(6)
  idempotencyKey!: string;

  @IsOptional()
  @IsString()
  offlineRef?: string;

  @IsIn(["DINE_IN", "TAKEAWAY", "DELIVERY", "PICKUP"])
  orderType!: "DINE_IN" | "TAKEAWAY" | "DELIVERY" | "PICKUP";

  @IsOptional()
  @IsString()
  notes?: string;

  /** When false, creates/parks the order without dispatching a KOT to the kitchen yet. Defaults to true. */
  @IsOptional()
  @IsBoolean()
  dispatchKot?: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items!: OrderItemInputDto[];
}

export class AddOrderItemsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderItemInputDto)
  items!: OrderItemInputDto[];
}

export class CancelOrderDto {
  @IsString()
  @MinLength(3)
  reason!: string;
}

export class FinalizeBillDto {
  @IsOptional()
  @IsIn(["AMOUNT", "PERCENT"])
  discountType?: "AMOUNT" | "PERCENT";

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10000000)
  discountRupees?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  discountPercent?: number;

  @IsOptional()
  @IsString()
  discountReason?: string;

  @IsOptional()
  @Matches(/^\d{4,6}$/)
  managerOverridePin?: string;

  @IsOptional()
  @IsString()
  offlineBillRef?: string;
}

export class ReplaceBillItemDto {
  @IsString()
  removedOrderItemId!: string;

  @IsString()
  replacementProductId!: string;

  @IsInt()
  @Min(1)
  replacementQuantity!: number;

  @IsString()
  @MinLength(3)
  reason!: string;

  @IsIn(["CASH", "UPI", "CARD", "WALLET", "OTHER"])
  paymentMethod!: "CASH" | "UPI" | "CARD" | "WALLET" | "OTHER";

  @IsOptional()
  @Matches(/^\d{4,6}$/)
  managerOverridePin?: string;

  @IsOptional()
  @IsBoolean()
  foodAlreadyPrepared?: boolean;
}

export class CapturePaymentDto {
  @IsString()
  @MinLength(6)
  idempotencyKey!: string;

  @IsIn(["CASH", "UPI", "CARD", "WALLET", "OTHER"])
  method!: "CASH" | "UPI" | "CARD" | "WALLET" | "OTHER";

  @IsNumber()
  @Min(0.01)
  amountRupees!: number;

  @IsOptional()
  @IsIn([
    "OFFLINE_RECORDED",
    "MANUAL_CONFIRMED",
    "GATEWAY_CONFIRMED",
    "PENDING_CONFIRMATION",
    "FAILED",
  ])
  verificationStatus?:
    | "OFFLINE_RECORDED"
    | "MANUAL_CONFIRMED"
    | "GATEWAY_CONFIRMED"
    | "PENDING_CONFIRMATION"
    | "FAILED";

  @IsOptional()
  @IsString()
  referenceNumber?: string;

  @IsOptional()
  @IsString()
  shiftId?: string;
}

export class VoidBillDto {
  @IsString()
  @MinLength(3)
  reason!: string;

  @IsOptional()
  @Matches(/^\d{4,6}$/)
  managerOverridePin?: string;

  /** When true, prepared food cannot be returned to usable stock and is logged as wastage instead */
  @IsOptional()
  @IsBoolean()
  foodAlreadyPrepared?: boolean;
}

export class RefundBillDto {
  @IsNumber()
  @Min(0.01)
  amountRupees!: number;

  @IsIn(["CASH", "UPI", "CARD", "WALLET", "OTHER"])
  method!: "CASH" | "UPI" | "CARD" | "WALLET" | "OTHER";

  @IsString()
  @MinLength(3)
  reason!: string;

  @IsOptional()
  @IsString()
  paymentId?: string;

  @IsOptional()
  @Matches(/^\d{4,6}$/)
  managerOverridePin?: string;
}

export class SplitOrderDto {
  @IsString()
  @MinLength(6)
  idempotencyKey!: string;

  @IsArray()
  @IsString({ each: true })
  itemIds!: string[];
}

export class MergeOrdersDto {
  @IsString()
  targetOrderId!: string;

  @IsArray()
  @IsString({ each: true })
  sourceOrderIds!: string[];
}
