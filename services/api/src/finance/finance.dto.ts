import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from "class-validator";

export const EXPENSE_CATEGORIES = [
  "RENT",
  "ELECTRICITY",
  "UTILITIES",
  "PAYROLL",
  "STAFF_EXPENSE",
  "SUPPLIER_MISC",
  "MAINTENANCE",
  "MARKETING",
  "PACKAGING_MISC",
  "OTHER",
] as const;

export type ExpenseCategoryDto = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_PAYMENT_METHODS = [
  "CASH",
  "UPI",
  "BANK_TRANSFER",
  "CARD",
  "CHEQUE",
] as const;

export type ExpensePaymentMethodDto = (typeof EXPENSE_PAYMENT_METHODS)[number];

export class CreateExpenseDto {
  @IsUUID()
  outletId!: string;

  @IsIn(EXPENSE_CATEGORIES)
  category!: ExpenseCategoryDto;

  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsOptional()
  @IsString()
  vendorName?: string;

  @IsString()
  @Matches(/^\d+$/, { message: "amountPaise must be a non-negative integer string" })
  amountPaise!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: "gstInputPaise must be a non-negative integer string" })
  gstInputPaise?: string;

  @IsIn(EXPENSE_PAYMENT_METHODS)
  paymentMethod!: ExpensePaymentMethodDto;

  @IsOptional()
  @IsString()
  paymentReference?: string;

  @IsOptional()
  @IsString()
  receiptNumber?: string;

  @IsDateString()
  expenseDate!: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class VoidExpenseDto {
  @IsString()
  @IsNotEmpty()
  reason!: string;
}
