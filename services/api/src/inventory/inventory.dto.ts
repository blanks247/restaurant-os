import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ValidateNested,
} from "class-validator";

const UNSIGNED_INT_STR = /^\d+$/;
const SIGNED_INT_STR = /^-?\d+$/;

export enum InventoryItemTypeDto {
  RAW_MATERIAL = "RAW_MATERIAL",
  PACKAGING = "PACKAGING",
  SEMI_FINISHED = "SEMI_FINISHED",
}

export enum BaseUnitDto {
  GRAM = "GRAM",
  MILLILITER = "MILLILITER",
  PIECE = "PIECE",
}

export enum WastageReasonDto {
  EXPIRED = "EXPIRED",
  SPOILED = "SPOILED",
  BURNT = "BURNT",
  DROPPED = "DROPPED",
  PREP_LOSS = "PREP_LOSS",
  OTHER = "OTHER",
}

export class CreateInventoryItemDto {
  @IsString()
  @IsNotEmpty()
  sku!: string;

  @IsObject()
  nameI18n!: Record<string, string>;

  @IsOptional()
  @IsString()
  categoryName?: string;

  @IsEnum(InventoryItemTypeDto)
  itemType!: InventoryItemTypeDto;

  @IsEnum(BaseUnitDto)
  baseUnit!: BaseUnitDto;

  @IsOptional()
  @IsString()
  purchaseUnit?: string;

  /** Base units per 1 purchase unit (integer string, e.g. "1000" for 1 KG = 1000 GRAM) */
  @IsOptional()
  @Matches(UNSIGNED_INT_STR)
  purchaseToBaseFactor?: string;

  /** Minimum stock threshold in micro-base units (1 base unit = 1000 micro-units) */
  @IsOptional()
  @Matches(UNSIGNED_INT_STR)
  minStockMicro?: string;

  /** Maximum par stock in micro-base units */
  @IsOptional()
  @Matches(UNSIGNED_INT_STR)
  maxStockMicro?: string;

  @IsOptional()
  @IsBoolean()
  trackBatches?: boolean;
}

export class UpdateInventoryItemDto {
  @IsOptional()
  @IsObject()
  nameI18n?: Record<string, string>;

  @IsOptional()
  @IsString()
  categoryName?: string;

  @IsOptional()
  @IsString()
  purchaseUnit?: string;

  @IsOptional()
  @Matches(UNSIGNED_INT_STR)
  purchaseToBaseFactor?: string;

  @IsOptional()
  @Matches(UNSIGNED_INT_STR)
  minStockMicro?: string;

  @IsOptional()
  @Matches(UNSIGNED_INT_STR)
  maxStockMicro?: string;

  @IsOptional()
  @IsBoolean()
  trackBatches?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class AddUnitConversionDto {
  @IsString()
  @IsNotEmpty()
  unitName!: string;

  /** Base units per 1 custom unit (e.g. "12" for 1 DOZEN = 12 PIECE) */
  @Matches(UNSIGNED_INT_STR)
  toBaseFactor!: string;
}

export class UpdateNegativeStockSettingDto {
  @IsBoolean()
  allowNegativeStock!: boolean;
}

export class OpeningStockDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  itemId!: string;

  /** Positive integer string in micro-base units (1 base unit = 1000 micro-units) */
  @Matches(UNSIGNED_INT_STR)
  quantityMicro!: string;

  /** Unit cost in integer paise per 1 base unit */
  @Matches(UNSIGNED_INT_STR)
  unitCostPaise!: string;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsOptional()
  @IsString()
  batchNumber?: string;

  @IsOptional()
  @IsISO8601()
  expiresAt?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class StockAdjustmentDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  itemId!: string;

  /** Signed integer string in micro-base units (positive adds, negative deducts) */
  @Matches(SIGNED_INT_STR)
  deltaMicro!: string;

  /** Optional unit cost in paise per base unit (used for positive adjustments) */
  @IsOptional()
  @Matches(UNSIGNED_INT_STR)
  unitCostPaise?: string;

  @IsString()
  @IsNotEmpty()
  reasonCode!: string;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsOptional()
  @IsUUID()
  batchId?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class AddBatchDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  itemId!: string;

  @IsString()
  @IsNotEmpty()
  batchNumber!: string;

  @Matches(UNSIGNED_INT_STR)
  quantityMicro!: string;

  @Matches(UNSIGNED_INT_STR)
  unitCostPaise!: string;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsOptional()
  @IsISO8601()
  manufacturedAt?: string;

  @IsOptional()
  @IsISO8601()
  expiresAt?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class LogWastageDto {
  @IsUUID()
  outletId!: string;

  @IsUUID()
  itemId!: string;

  @Matches(UNSIGNED_INT_STR)
  quantityMicro!: string;

  @IsEnum(WastageReasonDto)
  reason!: WastageReasonDto;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsOptional()
  @IsUUID()
  batchId?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class StockCountEntryDto {
  @IsUUID()
  itemId!: string;

  @Matches(UNSIGNED_INT_STR)
  countedMicro!: string;
}

export class CreateStockCountDto {
  @IsUUID()
  outletId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => StockCountEntryDto)
  items!: StockCountEntryDto[];

  @IsOptional()
  @IsString()
  notes?: string;
}

export class ApproveStockCountDto {
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class TransferItemInputDto {
  @IsUUID()
  itemId!: string;

  @Matches(UNSIGNED_INT_STR)
  quantityMicro!: string;
}

export class CreateStockTransferDto {
  @IsUUID()
  fromOutletId!: string;

  @IsUUID()
  toOutletId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => TransferItemInputDto)
  items!: TransferItemInputDto[];

  @IsOptional()
  @IsString()
  notes?: string;
}

export class DispatchTransferDto {
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class ReceiveTransferDto {
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class CancelTransferDto {
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsString()
  @IsNotEmpty()
  reason!: string;
}
