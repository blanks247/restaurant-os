import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

const UNSIGNED_INT_STR = /^\d+$/;

export enum SupplierPaymentMethodDto {
  CASH = "CASH",
  UPI = "UPI",
  BANK_TRANSFER = "BANK_TRANSFER",
  CHEQUE = "CHEQUE",
}

export class CreateSupplierDto {
  @IsString()
  @IsNotEmpty()
  code!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsString()
  contactName?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  gstin?: string;

  @IsOptional()
  @IsString()
  billingAddress?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  paymentTermsDays?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  leadTimeDays?: number;
}

export class MapSupplierItemDto {
  @IsUUID()
  itemId!: string;

  @IsOptional()
  @IsString()
  supplierSku?: string;

  @Matches(UNSIGNED_INT_STR)
  unitCostPaise!: string;

  @IsOptional()
  @IsBoolean()
  isPreferred?: boolean;

  @IsOptional()
  @Matches(UNSIGNED_INT_STR)
  minOrderMicro?: string;
}

export class PoLineInputDto {
  @IsUUID()
  itemId!: string;

  @Matches(UNSIGNED_INT_STR)
  orderedMicro!: string;

  @Matches(UNSIGNED_INT_STR)
  unitCostPaise!: string;

  /** Tax rate in basis points (e.g. 500 = 5%, 1800 = 18%) */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2800)
  taxRateBps?: number;
}

export class CreatePurchaseOrderDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  supplierId!: string;

  @IsOptional()
  @IsISO8601()
  expectedDeliveryAt?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PoLineInputDto)
  items!: PoLineInputDto[];
}

export class CancelPurchaseOrderDto {
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class GrnLineInputDto {
  @IsOptional()
  @IsUUID()
  poItemId?: string;

  @IsUUID()
  itemId!: string;

  @Matches(UNSIGNED_INT_STR)
  receivedMicro!: string;

  @IsOptional()
  @Matches(UNSIGNED_INT_STR)
  rejectedMicro?: string;

  @Matches(UNSIGNED_INT_STR)
  unitCostPaise!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2800)
  taxRateBps?: number;

  @IsOptional()
  @IsString()
  batchNumber?: string;

  @IsOptional()
  @IsISO8601()
  expiresAt?: string;
}

export class CreateGrnDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  supplierId!: string;

  @IsOptional()
  @IsUUID()
  purchaseOrderId?: string;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => GrnLineInputDto)
  items!: GrnLineInputDto[];
}

export class CreateSupplierInvoiceDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  supplierId!: string;

  @IsOptional()
  @IsUUID()
  grnId?: string;

  @IsString()
  @IsNotEmpty()
  invoiceNumber!: string;

  @IsOptional()
  @IsISO8601()
  invoiceDate?: string;

  @IsOptional()
  @IsISO8601()
  dueDate?: string;

  @Matches(UNSIGNED_INT_STR)
  subtotalPaise!: string;

  @Matches(UNSIGNED_INT_STR)
  taxTotalPaise!: string;
}

export class RecordSupplierPaymentDto {
  @IsUUID()
  invoiceId!: string;

  @Matches(UNSIGNED_INT_STR)
  amountPaise!: string;

  @IsEnum(SupplierPaymentMethodDto)
  method!: SupplierPaymentMethodDto;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsOptional()
  @IsString()
  referenceNumber?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class PurchaseReturnLineDto {
  @IsUUID()
  itemId!: string;

  @Matches(UNSIGNED_INT_STR)
  quantityMicro!: string;

  @Matches(UNSIGNED_INT_STR)
  unitCostPaise!: string;
}

export class CreatePurchaseReturnDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  supplierId!: string;

  @IsOptional()
  @IsUUID()
  grnId?: string;

  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsString()
  @IsNotEmpty()
  reason!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseReturnLineDto)
  items!: PurchaseReturnLineDto[];
}
