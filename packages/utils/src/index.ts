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
