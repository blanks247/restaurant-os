import { describe, expect, it } from "vitest";
import {
  calculateGst,
  calculateRoundOffPaise,
  calculateShiftExpectedCashPaise,
  formatCurrency,
  rupeesToPaise,
} from "./index";

describe("Financial & GST Calculation Engine", () => {
  const gst5 = [
    { name: "CGST", ratePct: 2.5 },
    { name: "SGST", ratePct: 2.5 },
  ];

  it("calculates exclusive 5% GST accurately in paise", () => {
    const res = calculateGst({
      amountRupees: 450,
      discountRupees: 0,
      isTaxInclusive: false,
      components: gst5,
    });
    expect(res.taxableRupees).toBe(450);
    expect(res.taxTotalRupees).toBe(22.5);
    expect(res.grossTotalRupees).toBe(472.5);
    expect(res.breakdown[0].amountRupees).toBe(11.25);
    expect(res.breakdown[1].amountRupees).toBe(11.25);
  });

  it("calculates inclusive 5% GST so taxable + tax equals gross exactly", () => {
    const res = calculateGst({
      amountRupees: 105,
      isTaxInclusive: true,
      components: gst5,
    });
    expect(res.taxablePaise).toBe(10000);
    expect(res.taxTotalPaise).toBe(500);
    expect(res.grossTotalPaise).toBe(10500);
    expect(res.breakdown[0].amountPaise + res.breakdown[1].amountPaise).toBe(500);
  });

  it("applies discount before calculating GST", () => {
    const res = calculateGst({
      amountRupees: 500,
      discountRupees: 50,
      isTaxInclusive: false,
      components: gst5,
    });
    expect(res.taxableRupees).toBe(450);
    expect(res.taxTotalRupees).toBe(22.5);
    expect(res.grossTotalRupees).toBe(472.5);
  });

  it("rejects negative amounts or discount exceeding base amount", () => {
    expect(() =>
      calculateGst({
        amountRupees: 100,
        discountRupees: 150,
        isTaxInclusive: false,
        components: gst5,
      }),
    ).toThrow("Discount cannot exceed base amount");
  });

  it("computes round-off to nearest rupee", () => {
    expect(calculateRoundOffPaise(47250)).toEqual({
      roundOffPaise: 50,
      payablePaise: 47300,
    });
    expect(calculateRoundOffPaise(47240)).toEqual({
      roundOffPaise: -40,
      payablePaise: 47200,
    });
  });

  it("computes register shift expected cash accurately", () => {
    const expected = calculateShiftExpectedCashPaise({
      openingFloatPaise: rupeesToPaise(2000),
      cashSalesPaise: rupeesToPaise(14500),
      cashInPaise: rupeesToPaise(500),
      cashOutPaise: rupeesToPaise(1200),
      cashRefundsPaise: rupeesToPaise(300),
    });
    expect(expected).toBe(rupeesToPaise(15500));
  });

  it("calculates exclusive and inclusive 18% IGST accurately in paise", () => {
    const igst18 = [{ name: "IGST", ratePct: 18 }];
    const excl = calculateGst({
      amountRupees: 1000,
      isTaxInclusive: false,
      components: igst18,
    });
    expect(excl.taxableRupees).toBe(1000);
    expect(excl.taxTotalRupees).toBe(180);
    expect(excl.grossTotalRupees).toBe(1180);
    expect(excl.breakdown).toEqual([
      { name: "IGST", ratePct: 18, amountPaise: 18000, amountRupees: 180 },
    ]);

    const incl = calculateGst({
      amountRupees: 1180,
      isTaxInclusive: true,
      components: igst18,
    });
    expect(incl.taxablePaise).toBe(100000);
    expect(incl.taxTotalPaise).toBe(18000);
    expect(incl.grossTotalPaise).toBe(118000);
  });

  it("formats Indian currency with lakh grouping", () => {
    expect(formatCurrency(125000, "en-IN")).toContain("1,25,000.00");
  });
});
