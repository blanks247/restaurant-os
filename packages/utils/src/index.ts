import type { SupportedLocale } from "@restaurant-os/types";

export interface TaxComponentInput {
  name: string; // e.g., "CGST", "SGST", "IGST"
  ratePct: number; // e.g., 2.5 for 2.5%
}

export interface LineTaxCalculationInput {
  /** Base amount in rupees (e.g., 180.00) */
  amountRupees: number;
  /** Discount in rupees applied before tax */
  discountRupees?: number;
  isTaxInclusive: boolean;
  components: TaxComponentInput[];
}

export interface LineTaxBreakdown {
  name: string;
  ratePct: number;
  amountPaise: number;
  amountRupees: number;
}

export interface LineTaxResult {
  taxablePaise: number;
  taxTotalPaise: number;
  grossTotalPaise: number;
  taxableRupees: number;
  taxTotalRupees: number;
  grossTotalRupees: number;
  breakdown: LineTaxBreakdown[];
}

export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) {
    throw new Error("Invalid monetary amount");
  }
  return Math.round(rupees * 100);
}

export function paiseToRupees(paise: number): number {
  return Math.round(paise) / 100;
}

/**
 * Exact integer-paise GST calculation supporting both tax-exclusive and tax-inclusive pricing.
 * Never uses unrounded floating-point accumulation.
 */
export function calculateGst(input: LineTaxCalculationInput): LineTaxResult {
  const basePaise = rupeesToPaise(input.amountRupees);
  const discountPaise = rupeesToPaise(input.discountRupees ?? 0);

  if (basePaise < 0 || discountPaise < 0) {
    throw new Error("Amounts and discounts cannot be negative");
  }
  if (discountPaise > basePaise) {
    throw new Error("Discount cannot exceed base amount");
  }

  const netInputPaise = basePaise - discountPaise;
  const totalRatePct = input.components.reduce((acc, c) => acc + c.ratePct, 0);

  if (totalRatePct <= 0 || netInputPaise === 0) {
    return {
      taxablePaise: netInputPaise,
      taxTotalPaise: 0,
      grossTotalPaise: netInputPaise,
      taxableRupees: paiseToRupees(netInputPaise),
      taxTotalRupees: 0,
      grossTotalRupees: paiseToRupees(netInputPaise),
      breakdown: input.components.map((c) => ({
        name: c.name,
        ratePct: c.ratePct,
        amountPaise: 0,
        amountRupees: 0,
      })),
    };
  }

  let taxablePaise: number;
  let breakdown: LineTaxBreakdown[];

  if (input.isTaxInclusive) {
    taxablePaise = Math.round((netInputPaise * 100) / (100 + totalRatePct));
    const totalTaxPaise = netInputPaise - taxablePaise;

    // Distribute tax across components proportionally while ensuring sum === totalTaxPaise
    let allocated = 0;
    breakdown = input.components.map((c, idx) => {
      const isLast = idx === input.components.length - 1;
      const compPaise = isLast
        ? totalTaxPaise - allocated
        : Math.round((totalTaxPaise * c.ratePct) / totalRatePct);
      allocated += compPaise;
      return {
        name: c.name,
        ratePct: c.ratePct,
        amountPaise: compPaise,
        amountRupees: paiseToRupees(compPaise),
      };
    });

    return {
      taxablePaise,
      taxTotalPaise: totalTaxPaise,
      grossTotalPaise: netInputPaise,
      taxableRupees: paiseToRupees(taxablePaise),
      taxTotalRupees: paiseToRupees(totalTaxPaise),
      grossTotalRupees: paiseToRupees(netInputPaise),
      breakdown,
    };
  }

  // Tax-exclusive
  taxablePaise = netInputPaise;
  breakdown = input.components.map((c) => {
    const compPaise = Math.round((taxablePaise * c.ratePct) / 100);
    return {
      name: c.name,
      ratePct: c.ratePct,
      amountPaise: compPaise,
      amountRupees: paiseToRupees(compPaise),
    };
  });

  const taxTotalPaise = breakdown.reduce((sum, b) => sum + b.amountPaise, 0);
  const grossTotalPaise = taxablePaise + taxTotalPaise;

  return {
    taxablePaise,
    taxTotalPaise,
    grossTotalPaise,
    taxableRupees: paiseToRupees(taxablePaise),
    taxTotalRupees: paiseToRupees(taxTotalPaise),
    grossTotalRupees: paiseToRupees(grossTotalPaise),
    breakdown,
  };
}

/**
 * Computes Indian Rupee cash rounding difference to nearest ₹1 (optional per outlet config).
 */
export function calculateRoundOffPaise(grossTotalPaise: number): {
  roundOffPaise: number;
  payablePaise: number;
} {
  const payablePaise = Math.round(grossTotalPaise / 100) * 100;
  return {
    roundOffPaise: payablePaise - grossTotalPaise,
    payablePaise,
  };
}

/**
 * Formats currency using regional Indian numbering (e.g., ₹1,25,000.00).
 */
export function formatCurrency(
  amountRupees: number,
  locale: SupportedLocale = "en-IN",
  currency: string = "INR",
): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amountRupees);
}

/**
 * Computes expected cash at register shift close in paise.
 */
export function calculateShiftExpectedCashPaise(params: {
  openingFloatPaise: number;
  cashSalesPaise: number;
  cashInPaise: number;
  cashOutPaise: number;
  cashRefundsPaise: number;
}): number {
  return (
    params.openingFloatPaise +
    params.cashSalesPaise +
    params.cashInPaise -
    params.cashOutPaise -
    params.cashRefundsPaise
  );
}

/**
 * Phase 6 Inventory Precision Engine:
 * - All stock quantities use integer micro-base units (1 base unit = 1000 micro-units).
 *   Example: 1 g = 1000n, 1 kg = 1_000_000n, 1 ml = 1000n, 1 L = 1_000_000n, 1 pcs = 1000n.
 * - All unit costs & valuations use integer paise per base unit (BigInt).
 * - All API payloads serialize BigInt values as exact decimal strings to avoid JS Number precision loss.
 */
export const MICRO_UNIT_SCALE = 1000n;

export function parseBigIntStrict(
  value: string | number | bigint,
  fieldName: string = "value",
): bigint {
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new Error(`${fieldName} must be a safe integer or decimal string`);
    }
    return BigInt(value);
  }
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`${fieldName} must be a valid integer string`);
  }
  return BigInt(trimmed);
}

export function quantityToMicroUnits(
  quantity: number,
  factorToBaseUnits: number = 1,
): bigint {
  if (!Number.isFinite(quantity) || !Number.isFinite(factorToBaseUnits) || factorToBaseUnits <= 0) {
    throw new Error("Invalid quantity or unit conversion factor");
  }
  return BigInt(Math.round(quantity * factorToBaseUnits * 1000));
}

export function microUnitsToDisplay(microUnits: bigint | string): string {
  const val = typeof microUnits === "string" ? parseBigIntStrict(microUnits) : microUnits;
  const neg = val < 0n;
  const abs = neg ? -val : val;
  const whole = abs / MICRO_UNIT_SCALE;
  const frac = abs % MICRO_UNIT_SCALE;
  if (frac === 0n) {
    return `${neg ? "-" : ""}${whole.toString()}`;
  }
  const fracStr = frac.toString().padStart(3, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toString()}.${fracStr}`;
}

/**
 * Computes exact stock line value in integer paise using half-up integer rounding.
 * unitCostPaisePerBase is paise per 1 base unit (= 1000 micro-units).
 */
export function computeStockLineValuePaise(
  qtyMicro: bigint,
  unitCostPaisePerBase: bigint,
): bigint {
  if (unitCostPaisePerBase < 0n) {
    throw new Error("Unit cost cannot be negative");
  }
  if (qtyMicro === 0n || unitCostPaisePerBase === 0n) {
    return 0n;
  }
  const neg = qtyMicro < 0n;
  const absQty = neg ? -qtyMicro : qtyMicro;
  const paise = (absQty * unitCostPaisePerBase + MICRO_UNIT_SCALE / 2n) / MICRO_UNIT_SCALE;
  return neg ? -paise : paise;
}

export interface WacCalculationInput {
  currentQtyMicro: bigint;
  currentWacPaisePerBase: bigint;
  incomingQtyMicro: bigint;
  incomingUnitCostPaisePerBase: bigint;
}

export interface WacCalculationResult {
  newQtyMicro: bigint;
  newWacPaisePerBase: bigint;
  newTotalValuePaise: bigint;
  incomingTotalCostPaise: bigint;
}

/**
 * Concurrency-safe, zero-float Moving Weighted Average Cost (WAC) calculation.
 * Preserves exact integer precision across arbitrarily large stock balances.
 */
export function computeWeightedAverageCost(
  input: WacCalculationInput,
): WacCalculationResult {
  const {
    currentQtyMicro,
    currentWacPaisePerBase,
    incomingQtyMicro,
    incomingUnitCostPaisePerBase,
  } = input;

  if (incomingQtyMicro <= 0n) {
    throw new Error("Incoming quantity for WAC calculation must be positive");
  }
  if (incomingUnitCostPaisePerBase < 0n || currentWacPaisePerBase < 0n) {
    throw new Error("Unit cost cannot be negative");
  }

  const incomingTotalCostPaise = computeStockLineValuePaise(
    incomingQtyMicro,
    incomingUnitCostPaisePerBase,
  );
  const newQtyMicro = currentQtyMicro + incomingQtyMicro;

  let newWacPaisePerBase: bigint;
  if (currentQtyMicro <= 0n || newQtyMicro <= 0n) {
    newWacPaisePerBase = incomingUnitCostPaisePerBase;
  } else {
    const numerator =
      currentQtyMicro * currentWacPaisePerBase +
      incomingQtyMicro * incomingUnitCostPaisePerBase;
    newWacPaisePerBase = (numerator + newQtyMicro / 2n) / newQtyMicro;
  }

  const newTotalValuePaise =
    newQtyMicro > 0n
      ? computeStockLineValuePaise(newQtyMicro, newWacPaisePerBase)
      : 0n;

  return {
    newQtyMicro,
    newWacPaisePerBase,
    newTotalValuePaise,
    incomingTotalCostPaise,
  };
}

/**
 * Recursively converts BigInt fields to exact decimal strings for safe JSON API responses.
 */
export function serializeBigInts<T>(value: T): unknown {
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeBigInts(item));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeBigInts(v);
    }
    return out;
  }
  return value;
}

/**
 * Phase 6.2 + 6.3 Pure Integer Recipe Costing, Contribution Margin & Smart Reorder Math.
 * NEVER uses floating-point accumulation for monetary values.
 * IMPORTANT: Contribution Margin = Selling Price - Total Recipe Cost (Food + Packaging + Labor).
 * Contribution Margin is NOT Net Business Profit (which also deducts rent, utilities, overheads).
 */
export interface RecipeIngredientCostInput {
  quantityMicro: bigint;
  /** Wastage / trim buffer in basis points (e.g. 500 = 5.00% extra ingredient required) */
  wastageBufferBps: number;
  unitCostPaisePerBase: bigint;
  isPackaging: boolean;
}

export interface RecipeCostResult {
  ingredientCostPaise: bigint;
  packagingCostPaise: bigint;
  laborCostPaise: bigint;
  totalRecipeCostPaise: bigint;
  sellingPricePaise: bigint;
  /** Food + packaging + labor cost as basis points of selling price (e.g. 3250 = 32.50%) */
  foodCostBps: number;
  /** Selling Price minus Total Recipe Cost (NOT net profit) */
  contributionMarginPaise: bigint;
  /** Margin percentage in basis points (e.g. 6750 = 67.50%) */
  contributionMarginBps: number;
}

export function applyWastageBufferMicro(
  quantityMicro: bigint,
  wastageBufferBps: number,
): bigint {
  if (quantityMicro < 0n || wastageBufferBps < 0) {
    throw new Error("Quantity and wastage buffer cannot be negative");
  }
  if (wastageBufferBps === 0) return quantityMicro;
  const bps = BigInt(Math.round(wastageBufferBps));
  return (quantityMicro * (10000n + bps) + 5000n) / 10000n;
}

export function calculateRecipeCost(params: {
  ingredients: RecipeIngredientCostInput[];
  yieldServings: number;
  laborCostPaise: bigint;
  sellingPricePaise: bigint;
}): RecipeCostResult {
  const yieldBig = BigInt(Math.max(1, Math.round(params.yieldServings)));
  let batchIngredientPaise = 0n;
  let batchPackagingPaise = 0n;

  for (const line of params.ingredients) {
    const effectiveMicro = applyWastageBufferMicro(
      line.quantityMicro,
      line.wastageBufferBps,
    );
    const lineCost = computeStockLineValuePaise(
      effectiveMicro,
      line.unitCostPaisePerBase,
    );
    if (line.isPackaging) {
      batchPackagingPaise += lineCost;
    } else {
      batchIngredientPaise += lineCost;
    }
  }

  const ingredientCostPaise = (batchIngredientPaise + yieldBig / 2n) / yieldBig;
  const packagingCostPaise = (batchPackagingPaise + yieldBig / 2n) / yieldBig;
  const laborCostPaise = params.laborCostPaise;
  const totalRecipeCostPaise =
    ingredientCostPaise + packagingCostPaise + laborCostPaise;
  const contributionMarginPaise = params.sellingPricePaise - totalRecipeCostPaise;

  let foodCostBps = 0;
  let contributionMarginBps = 0;
  if (params.sellingPricePaise > 0n) {
    foodCostBps = Number(
      (totalRecipeCostPaise * 10000n + params.sellingPricePaise / 2n) /
        params.sellingPricePaise,
    );
    contributionMarginBps = Number(
      (contributionMarginPaise * 10000n + params.sellingPricePaise / 2n) /
        params.sellingPricePaise,
    );
  }

  return {
    ingredientCostPaise,
    packagingCostPaise,
    laborCostPaise,
    totalRecipeCostPaise,
    sellingPricePaise: params.sellingPricePaise,
    foodCostBps,
    contributionMarginPaise,
    contributionMarginBps,
  };
}

export type MenuEngineeringQuadrant = "STAR" | "PLOWHORSE" | "PUZZLE" | "DOG";

export function classifyMenuEngineering(params: {
  unitsSold: number;
  avgUnitsSold: number;
  contributionMarginPaise: bigint;
  avgContributionMarginPaise: bigint;
}): MenuEngineeringQuadrant {
  const highPop = params.unitsSold >= params.avgUnitsSold;
  const highMargin =
    params.contributionMarginPaise >= params.avgContributionMarginPaise;
  if (highPop && highMargin) return "STAR";
  if (highPop && !highMargin) return "PLOWHORSE";
  if (!highPop && highMargin) return "PUZZLE";
  return "DOG";
}

/**
 * Explainable Smart Reorder Intelligence:
 * Computes recommended purchase quantity in micro-base units using transparent inputs.
 * Estimates are operational suggestions, never guaranteed demand predictions.
 */
export function calculateSmartReorderMicro(params: {
  onHandMicro: bigint;
  pendingPoMicro: bigint;
  minStockMicro: bigint;
  maxStockMicro: bigint;
  dailyConsumptionMicro: bigint;
  dailyWastageMicro: bigint;
  leadTimeDays: number;
  safetyDays?: number;
}): {
  recommendedMicro: bigint;
  projectedLeadTimeDemandMicro: bigint;
  effectiveAvailableMicro: bigint;
  targetStockMicro: bigint;
} {
  const lead = BigInt(Math.max(1, Math.round(params.leadTimeDays)));
  const safety = BigInt(Math.max(1, Math.round(params.safetyDays ?? 2)));
  const dailyNeed = params.dailyConsumptionMicro + params.dailyWastageMicro;
  const projectedLeadTimeDemandMicro = dailyNeed * lead;
  const demandTarget = dailyNeed * (lead + safety);
  const parTarget =
    params.maxStockMicro > params.minStockMicro
      ? params.maxStockMicro
      : params.minStockMicro * 2n;
  const targetStockMicro = demandTarget > parTarget ? demandTarget : parTarget;
  const effectiveAvailableMicro = params.onHandMicro + params.pendingPoMicro;
  const deficit = targetStockMicro - effectiveAvailableMicro;
  const needsReorder =
    effectiveAvailableMicro <= params.minStockMicro ||
    effectiveAvailableMicro < projectedLeadTimeDemandMicro;

  return {
    recommendedMicro: needsReorder && deficit > 0n ? deficit : 0n,
    projectedLeadTimeDemandMicro,
    effectiveAvailableMicro,
    targetStockMicro,
  };
}

/**
 * Phase 7 Online Ordering, Delivery, Coupons, State Machine & Profitability Math.
 * All monetary inputs and outputs are exact integer paise (zero floating-point accumulation).
 * IMPORTANT: Contribution Margin is NOT Net Business Profit.
 */
export function calculateCouponDiscountPaise(params: {
  subtotalPaise: number;
  discountType: "PERCENT" | "FLAT_PAISE";
  /** For PERCENT: basis points (e.g., 1500 = 15%); for FLAT_PAISE: integer paise */
  discountValue: number;
  minOrderPaise?: number;
  maxDiscountPaise?: number | null;
}): { eligible: boolean; discountPaise: number; reason?: string } {
  const minOrder = params.minOrderPaise ?? 0;
  if (params.subtotalPaise < minOrder) {
    return {
      eligible: false,
      discountPaise: 0,
      reason: `Minimum order of ₹${(minOrder / 100).toFixed(2)} required.`,
    };
  }
  let raw = 0;
  if (params.discountType === "PERCENT") {
    raw = Math.round((params.subtotalPaise * params.discountValue) / 10000);
  } else {
    raw = Math.round(params.discountValue);
  }
  if (params.maxDiscountPaise != null && params.maxDiscountPaise > 0) {
    raw = Math.min(raw, params.maxDiscountPaise);
  }
  return {
    eligible: true,
    discountPaise: Math.max(0, Math.min(raw, params.subtotalPaise)),
  };
}

export function calculateDeliveryChargePaise(params: {
  orderType: "DELIVERY" | "PICKUP" | "TAKEAWAY" | "DINE_IN";
  subtotalPaise: number;
  zoneFeePaise: number;
  freeDeliveryAbovePaise?: number | null;
  minOrderPaise?: number;
}): { eligible: boolean; deliveryFeePaise: number; reason?: string } {
  if (params.orderType !== "DELIVERY") {
    return { eligible: true, deliveryFeePaise: 0 };
  }
  const minOrder = params.minOrderPaise ?? 0;
  if (params.subtotalPaise < minOrder) {
    return {
      eligible: false,
      deliveryFeePaise: 0,
      reason: `Minimum delivery order of ₹${(minOrder / 100).toFixed(2)} required for this zone.`,
    };
  }
  if (
    params.freeDeliveryAbovePaise != null &&
    params.freeDeliveryAbovePaise > 0 &&
    params.subtotalPaise >= params.freeDeliveryAbovePaise
  ) {
    return { eligible: true, deliveryFeePaise: 0 };
  }
  return { eligible: true, deliveryFeePaise: Math.max(0, Math.round(params.zoneFeePaise)) };
}

export type OnlineOrderLifecycleStatus =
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

const ALLOWED_ONLINE_ORDER_TRANSITIONS: Record<
  OnlineOrderLifecycleStatus,
  readonly OnlineOrderLifecycleStatus[]
> = {
  RECEIVED: ["PAYMENT_PENDING", "PAYMENT_CONFIRMED", "ACCEPTED", "CANCELLED"],
  PAYMENT_PENDING: ["PAYMENT_CONFIRMED", "CANCELLED"],
  PAYMENT_CONFIRMED: ["ACCEPTED", "CANCELLED", "REFUNDED"],
  ACCEPTED: ["PREPARING", "CANCELLED", "REFUNDED"],
  PREPARING: ["READY", "CANCELLED", "REFUNDED"],
  READY: ["DISPATCHED", "DELIVERED", "CANCELLED", "REFUNDED"],
  DISPATCHED: ["DELIVERED", "CANCELLED", "REFUNDED"],
  DELIVERED: ["REFUNDED"],
  CANCELLED: ["REFUNDED"],
  REFUNDED: [],
};

export function isValidOnlineOrderTransition(
  from: OnlineOrderLifecycleStatus,
  to: OnlineOrderLifecycleStatus,
): boolean {
  if (from === to) return true;
  return ALLOWED_ONLINE_ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface OnlineProfitabilityInput {
  grossItemSalesPaise: bigint;
  discountsPaise: bigint;
  gstCollectedPaise: bigint;
  platformCommissionPaise: bigint;
  gatewayFeePaise: bigint;
  packagingCostPaise: bigint;
  deliveryCostPaise: bigint;
  refundsPaise: bigint;
  otherExpensesPaise?: bigint;
}

export interface OnlineProfitabilityResult {
  netSalesExclTaxPaise: bigint;
  totalChannelCostsPaise: bigint;
  /** Contribution Margin = Net Sales - (Commission + Gateway + Packaging + Delivery + Refunds + Other). NOT Net Profit. */
  contributionMarginPaise: bigint;
  contributionMarginBps: number;
}

export function calculateOnlineOrderProfitability(
  input: OnlineProfitabilityInput,
): OnlineProfitabilityResult {
  const netSalesExclTaxPaise = input.grossItemSalesPaise - input.discountsPaise;
  const totalChannelCostsPaise =
    input.platformCommissionPaise +
    input.gatewayFeePaise +
    input.packagingCostPaise +
    input.deliveryCostPaise +
    input.refundsPaise +
    (input.otherExpensesPaise ?? 0n);

  const contributionMarginPaise = netSalesExclTaxPaise - totalChannelCostsPaise;
  const contributionMarginBps =
    netSalesExclTaxPaise > 0n
      ? Number(
          (contributionMarginPaise * 10000n + netSalesExclTaxPaise / 2n) /
            netSalesExclTaxPaise,
        )
      : 0;

  return {
    netSalesExclTaxPaise,
    totalChannelCostsPaise,
    contributionMarginPaise,
    contributionMarginBps,
  };
}

// ============================================================================
// PHASE 8: FINANCE P&L ESTIMATE, CASH FLOW & SAAS MRR / CHURN MATH (BIGINT PAISE)
// ============================================================================

export interface PnlEstimateInput {
  grossSalesPaise: bigint;
  discountsPaise: bigint;
  refundsPaise: bigint;
  taxesCollectedPaise: bigint;
  cogsPaise: bigint;
  operatingExpensesPaise: bigint;
}

export interface PnlEstimateResult {
  grossSalesPaise: bigint;
  discountsPaise: bigint;
  refundsPaise: bigint;
  netSalesPaise: bigint;
  taxesCollectedPaise: bigint;
  cogsPaise: bigint;
  grossProfitPaise: bigint;
  grossMarginBps: number;
  operatingExpensesPaise: bigint;
  /** Estimated Operating Profit = Gross Profit - Operating Expenses. Explicitly NOT audited actual accounting profit. */
  estimatedOperatingProfitPaise: bigint;
  operatingMarginBps: number;
  isAuditedAccountingProfit: false;
}

export function calculatePnlEstimate(input: PnlEstimateInput): PnlEstimateResult {
  const netSalesPaise =
    input.grossSalesPaise - input.discountsPaise - input.refundsPaise;
  const grossProfitPaise = netSalesPaise - input.cogsPaise;
  const estimatedOperatingProfitPaise =
    grossProfitPaise - input.operatingExpensesPaise;

  const grossMarginBps =
    netSalesPaise > 0n
      ? Number((grossProfitPaise * 10000n + netSalesPaise / 2n) / netSalesPaise)
      : 0;
  const operatingMarginBps =
    netSalesPaise > 0n
      ? Number(
          (estimatedOperatingProfitPaise * 10000n + netSalesPaise / 2n) /
            netSalesPaise,
        )
      : 0;

  return {
    grossSalesPaise: input.grossSalesPaise,
    discountsPaise: input.discountsPaise,
    refundsPaise: input.refundsPaise,
    netSalesPaise,
    taxesCollectedPaise: input.taxesCollectedPaise,
    cogsPaise: input.cogsPaise,
    grossProfitPaise,
    grossMarginBps,
    operatingExpensesPaise: input.operatingExpensesPaise,
    estimatedOperatingProfitPaise,
    operatingMarginBps,
    isAuditedAccountingProfit: false,
  };
}

export interface CashFlowSummaryResult {
  totalInflowsPaise: bigint;
  totalOutflowsPaise: bigint;
  netCashFlowPaise: bigint;
}

export function calculateCashFlowSummary(params: {
  inflowsPaise: bigint;
  refundOutflowsPaise: bigint;
  supplierOutflowsPaise: bigint;
  expenseOutflowsPaise: bigint;
}): CashFlowSummaryResult {
  const totalOutflowsPaise =
    params.refundOutflowsPaise +
    params.supplierOutflowsPaise +
    params.expenseOutflowsPaise;
  return {
    totalInflowsPaise: params.inflowsPaise,
    totalOutflowsPaise,
    netCashFlowPaise: params.inflowsPaise - totalOutflowsPaise,
  };
}

export interface SaasSubscriptionMetricInput {
  status: "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELLED";
  billingCycle: string;
  monthlyPricePaise: bigint;
  annualPricePaise: bigint;
}

export interface SaasMrrChurnResult {
  activeSubscriptions: number;
  trialingSubscriptions: number;
  cancelledSubscriptions: number;
  mrrPaise: bigint;
  arrPaise: bigint;
  /** Churn rate in basis points (100 bps = 1.00%) = cancelled / (active + past_due + cancelled) */
  churnRateBps: number;
}

export function calculateSaasMrrAndChurn(
  subscriptions: SaasSubscriptionMetricInput[],
): SaasMrrChurnResult {
  let activeSubscriptions = 0;
  let trialingSubscriptions = 0;
  let pastDueSubscriptions = 0;
  let cancelledSubscriptions = 0;
  let mrrPaise = 0n;

  for (const sub of subscriptions) {
    if (sub.status === "ACTIVE") {
      activeSubscriptions += 1;
      if (sub.billingCycle === "ANNUAL" && sub.annualPricePaise > 0n) {
        mrrPaise += (sub.annualPricePaise + 6n) / 12n;
      } else {
        mrrPaise += sub.monthlyPricePaise;
      }
    } else if (sub.status === "TRIALING") {
      trialingSubscriptions += 1;
    } else if (sub.status === "PAST_DUE") {
      pastDueSubscriptions += 1;
    } else if (sub.status === "CANCELLED") {
      cancelledSubscriptions += 1;
    }
  }

  const paidPool = activeSubscriptions + pastDueSubscriptions + cancelledSubscriptions;
  const churnRateBps =
    paidPool > 0
      ? Math.round((cancelledSubscriptions * 10000) / paidPool)
      : 0;

  return {
    activeSubscriptions,
    trialingSubscriptions,
    cancelledSubscriptions,
    mrrPaise,
    arrPaise: mrrPaise * 12n,
    churnRateBps,
  };
}

// ============================================================================
// PHASE 9: CRM RFM SEGMENTATION, LOYALTY POINTS, STAFF PAYROLL & MENU SCHEDULES
// ============================================================================

export type CustomerRfmSegment =
  | "CHAMPION"
  | "LOYAL"
  | "NEW"
  | "AT_RISK"
  | "HIBERNATING";

export function classifyCustomerRfmSegment(params: {
  daysSinceLastOrder: number | null;
  orderCount: number;
  totalSpendPaise: bigint;
}): CustomerRfmSegment {
  if (params.orderCount <= 1 && (params.daysSinceLastOrder === null || params.daysSinceLastOrder <= 30)) {
    return "NEW";
  }
  const recency = params.daysSinceLastOrder ?? 999;
  if (recency <= 14 && params.orderCount >= 5 && params.totalSpendPaise >= 200000n) {
    return "CHAMPION";
  }
  if (recency <= 30 && params.orderCount >= 3) {
    return "LOYAL";
  }
  if (recency > 60) {
    return "HIBERNATING";
  }
  return "AT_RISK";
}

export function calculateLoyaltyEarnPoints(params: {
  netSpendPaise: bigint;
  pointsPer100Rupees: number;
}): number {
  if (params.netSpendPaise <= 0n || params.pointsPer100Rupees <= 0) return 0;
  // 100 rupees = 10000 paise
  return Number((params.netSpendPaise * BigInt(params.pointsPer100Rupees)) / 10000n);
}

export function calculateLoyaltyRedeemPaise(params: {
  pointsToRedeem: number;
  availablePoints: number;
  paisePerPoint: number;
  minRedeemPoints: number;
  maxDiscountPaise?: bigint;
}): { eligible: boolean; discountPaise: bigint; reason?: string } {
  if (params.pointsToRedeem < params.minRedeemPoints) {
    return {
      eligible: false,
      discountPaise: 0n,
      reason: `Minimum ${params.minRedeemPoints} points required to redeem.`,
    };
  }
  if (params.pointsToRedeem > params.availablePoints) {
    return {
      eligible: false,
      discountPaise: 0n,
      reason: "Insufficient loyalty points balance.",
    };
  }
  let discount = BigInt(params.pointsToRedeem) * BigInt(params.paisePerPoint);
  if (params.maxDiscountPaise !== undefined && discount > params.maxDiscountPaise) {
    discount = params.maxDiscountPaise;
  }
  return { eligible: true, discountPaise: discount };
}

export function calculateStaffPayrollPaise(params: {
  workedMinutes: number;
  hourlyRatePaise: bigint;
  monthlySalaryPaise: bigint;
  daysPresent: number;
  workingDaysInMonth?: number;
}): bigint {
  if (params.hourlyRatePaise > 0n) {
    return (BigInt(Math.max(0, params.workedMinutes)) * params.hourlyRatePaise) / 60n;
  }
  if (params.monthlySalaryPaise > 0n) {
    const baseDays = BigInt(Math.max(1, params.workingDaysInMonth ?? 26));
    const present = BigInt(Math.max(0, params.daysPresent));
    return (params.monthlySalaryPaise * present) / baseDays;
  }
  return 0n;
}

export function isMenuScheduleActiveNow(params: {
  daysOfWeek: number[];
  startTime: string; // "HH:MM"
  endTime: string; // "HH:MM"
  validFrom?: Date | null;
  validTo?: Date | null;
  now?: Date;
}): boolean {
  const now = params.now ?? new Date();
  if (params.validFrom && now < params.validFrom) return false;
  if (params.validTo && now > params.validTo) return false;

  // Convert UTC to IST (+05:30)
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  const dow = ist.getUTCDay();
  if (params.daysOfWeek.length > 0 && !params.daysOfWeek.includes(dow)) {
    return false;
  }
  const curMins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const [sh, sm] = params.startTime.split(":").map(Number);
  const [eh, em] = params.endTime.split(":").map(Number);
  const startMins = (sh || 0) * 60 + (sm || 0);
  const endMins = (eh || 0) * 60 + (em || 0);
  return curMins >= startMins && curMins <= endMins;
}

// ============================================================================
// PHASE 10: RESTAURANT HEALTH SCORE, EXPLAINABLE FORECASTING & ANOMALIES
// ============================================================================

export interface RestaurantHealthInput {
  billCount: number;
  netSalesPaise: bigint;
  cogsPaise: bigint;
  operatingExpensesPaise: bigint;
  wastageCostPaise: bigint;
  totalInventoryItems: number;
  lowStockItems: number;
  repeatRateBps: number;
}

export interface RestaurantHealthResult {
  status: "COMPUTED" | "INSUFFICIENT_DATA";
  overallScore: number; // 0..100
  grade: "A" | "B" | "C" | "D" | "N/A";
  components: {
    foodCostScore: number;
    operatingMarginScore: number;
    wastageControlScore: number;
    inventoryHealthScore: number;
    customerRetentionScore: number;
  };
  recommendations: string[];
}

export function calculateRestaurantHealthScore(
  input: RestaurantHealthInput,
): RestaurantHealthResult {
  if (input.billCount < 3 || input.netSalesPaise <= 0n) {
    return {
      status: "INSUFFICIENT_DATA",
      overallScore: 0,
      grade: "N/A",
      components: {
        foodCostScore: 0,
        operatingMarginScore: 0,
        wastageControlScore: 0,
        inventoryHealthScore: 0,
        customerRetentionScore: 0,
      },
      recommendations: [
        "Record at least 3 finalized bills to compute a reliable Restaurant Health Score.",
      ],
    };
  }

  const foodCostPct = Number((input.cogsPaise * 10000n) / input.netSalesPaise) / 100;
  const opProfit = input.netSalesPaise - input.cogsPaise - input.operatingExpensesPaise;
  const opMarginPct = Number((opProfit * 10000n) / input.netSalesPaise) / 100;
  const wastagePct = Number((input.wastageCostPaise * 10000n) / input.netSalesPaise) / 100;

  // 1. Food cost target <= 32% -> 100, >= 55% -> 20
  const foodCostScore = Math.max(
    10,
    Math.min(100, Math.round(100 - Math.max(0, foodCostPct - 32) * 3.5)),
  );
  // 2. Operating margin >= 20% -> 100, <= 0% -> 20
  const operatingMarginScore = Math.max(
    10,
    Math.min(100, Math.round(20 + Math.max(0, Math.min(25, opMarginPct)) * 3.2)),
  );
  // 3. Wastage <= 1% -> 100, >= 8% -> 15
  const wastageControlScore = Math.max(
    15,
    Math.min(100, Math.round(100 - Math.max(0, wastagePct - 1) * 12)),
  );
  // 4. Inventory health: ratio of non-low-stock items
  const inventoryHealthScore =
    input.totalInventoryItems > 0
      ? Math.max(
          20,
          Math.round(
            ((input.totalInventoryItems - input.lowStockItems) /
              input.totalInventoryItems) *
              100,
          ),
        )
      : 80;
  // 5. Repeat rate: 40%+ -> 100
  const repeatPct = input.repeatRateBps / 100;
  const customerRetentionScore = Math.max(
    20,
    Math.min(100, Math.round(20 + Math.min(40, repeatPct) * 2)),
  );

  const overallScore = Math.round(
    foodCostScore * 0.25 +
      operatingMarginScore * 0.25 +
      wastageControlScore * 0.2 +
      inventoryHealthScore * 0.15 +
      customerRetentionScore * 0.15,
  );

  const grade =
    overallScore >= 80 ? "A" : overallScore >= 65 ? "B" : overallScore >= 50 ? "C" : "D";

  const recommendations: string[] = [];
  if (foodCostPct > 35) {
    recommendations.push(
      `Food cost is ${foodCostPct.toFixed(1)}% (above 35% target); review high-cost recipes and supplier prices.`,
    );
  }
  if (wastagePct > 2) {
    recommendations.push(
      `Wastage is ${wastagePct.toFixed(1)}% of net sales; audit FEFO expiry batches and prep portions.`,
    );
  }
  if (input.lowStockItems > 0) {
    recommendations.push(
      `${input.lowStockItems} inventory item(s) are below minimum par level; review Smart Reorder suggestions.`,
    );
  }
  if (opMarginPct < 10) {
    recommendations.push(
      `Estimated operating margin is ${opMarginPct.toFixed(1)}%; review operating expenses and discount leakage.`,
    );
  }
  if (recommendations.length === 0) {
    recommendations.push("Core operational metrics are within healthy target thresholds.");
  }

  return {
    status: "COMPUTED",
    overallScore,
    grade,
    components: {
      foodCostScore,
      operatingMarginScore,
      wastageControlScore,
      inventoryHealthScore,
      customerRetentionScore,
    },
    recommendations,
  };
}

export interface DailySalesPoint {
  date: string; // YYYY-MM-DD
  salesPaise: bigint;
  billCount: number;
}

export interface SalesForecastResult {
  dataSufficiency: "INSUFFICIENT" | "LOW" | "SUFFICIENT";
  horizonDays: number;
  historicalDaysUsed: number;
  projectedTotalSalesPaise: bigint;
  projectedDailyAvgSalesPaise: bigint;
  projectedDailyAvgBills: number;
  trendDirection: "UP" | "FLAT" | "DOWN";
  basisExplanation: string;
  disclaimer: string;
}

export function calculateSalesForecast(params: {
  history: DailySalesPoint[];
  horizonDays: number;
}): SalesForecastResult {
  const days = params.history.length;
  const horizon = Math.max(1, Math.min(90, params.horizonDays));

  if (days < 3) {
    return {
      dataSufficiency: "INSUFFICIENT",
      horizonDays: horizon,
      historicalDaysUsed: days,
      projectedTotalSalesPaise: 0n,
      projectedDailyAvgSalesPaise: 0n,
      projectedDailyAvgBills: 0,
      trendDirection: "FLAT",
      basisExplanation: `Only ${days} active sales day(s) recorded; at least 3 days of historical data are required for a baseline forecast.`,
      disclaimer:
        "Operational estimate only — insufficient historical sales data to project reliably.",
    };
  }

  const sorted = [...params.history].sort((a, b) => a.date.localeCompare(b.date));
  let totalSales = 0n;
  let totalBills = 0;
  for (const p of sorted) {
    totalSales += p.salesPaise;
    totalBills += p.billCount;
  }

  const avgDailySales = totalSales / BigInt(days);
  const avgDailyBills = Math.round((totalBills / days) * 10) / 10;

  // Compare second half vs first half to detect trend direction
  const mid = Math.floor(days / 2);
  let firstHalf = 0n;
  let secondHalf = 0n;
  for (let i = 0; i < mid; i++) firstHalf += sorted[i].salesPaise;
  for (let i = mid; i < days; i++) secondHalf += sorted[i].salesPaise;
  const firstAvg = mid > 0 ? firstHalf / BigInt(mid) : 0n;
  const secondAvg = days - mid > 0 ? secondHalf / BigInt(days - mid) : 0n;

  let trendDirection: "UP" | "FLAT" | "DOWN" = "FLAT";
  if (firstAvg > 0n) {
    const diffBps = Number(((secondAvg - firstAvg) * 10000n) / firstAvg);
    if (diffBps > 500) trendDirection = "UP";
    else if (diffBps < -500) trendDirection = "DOWN";
  }

  const dataSufficiency = days >= 14 ? "SUFFICIENT" : "LOW";
  return {
    dataSufficiency,
    horizonDays: horizon,
    historicalDaysUsed: days,
    projectedTotalSalesPaise: avgDailySales * BigInt(horizon),
    projectedDailyAvgSalesPaise: avgDailySales,
    projectedDailyAvgBills: avgDailyBills,
    trendDirection,
    basisExplanation: `Simple moving average across ${days} historical operating day(s) (${sorted[0].date} to ${sorted[days - 1].date}).`,
    disclaimer:
      "Forecast is a statistical operational estimate based strictly on recorded historical sales — not a guaranteed future result.",
  };
}

export function detectSupplierPriceAnomalies(
  entries: Array<{
    itemId: string;
    itemName: string;
    supplierName: string;
    previousUnitCostPaise: bigint;
    latestUnitCostPaise: bigint;
  }>,
  thresholdBps = 1000, // 10% spike
) {
  return entries
    .filter((e) => e.previousUnitCostPaise > 0n)
    .map((e) => {
      const changeBps = Number(
        ((e.latestUnitCostPaise - e.previousUnitCostPaise) * 10000n) /
          e.previousUnitCostPaise,
      );
      return { ...e, changeBps };
    })
    .filter((e) => Math.abs(e.changeBps) >= thresholdBps)
    .sort((a, b) => Math.abs(b.changeBps) - Math.abs(a.changeBps));
}
