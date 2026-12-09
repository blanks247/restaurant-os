import { describe, expect, it } from "vitest";
import {
  applyWastageBufferMicro,
  calculateCashFlowSummary,
  calculateCouponDiscountPaise,
  calculateDeliveryChargePaise,
  calculateGst,
  calculateLoyaltyEarnPoints,
  calculateLoyaltyRedeemPaise,
  calculateOnlineOrderProfitability,
  calculatePnlEstimate,
  calculateRecipeCost,
  calculateRestaurantHealthScore,
  calculateRoundOffPaise,
  calculateSaasMrrAndChurn,
  calculateSalesForecast,
  calculateShiftExpectedCashPaise,
  calculateSmartReorderMicro,
  calculateStaffPayrollPaise,
  classifyCustomerRfmSegment,
  classifyMenuEngineering,
  computeStockLineValuePaise,
  computeWeightedAverageCost,
  detectSupplierPriceAnomalies,
  formatCurrency,
  isMenuScheduleActiveNow,
  isValidOnlineOrderTransition,
  microUnitsToDisplay,
  parseBigIntStrict,
  quantityToMicroUnits,
  rupeesToPaise,
  serializeBigInts,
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

  it("converts inventory quantities to exact micro-base units and formats display strings", () => {
    // 2.5 kg -> 2,500 g -> 2,500,000 micro-grams
    expect(quantityToMicroUnits(2.5, 1000)).toBe(2_500_000n);
    expect(microUnitsToDisplay(2_500_000n)).toBe("2500");
    expect(microUnitsToDisplay(1500n)).toBe("1.5");
    expect(microUnitsToDisplay(-250n)).toBe("-0.25");
    expect(parseBigIntStrict("90071992547409931234")).toBe(90071992547409931234n);
    expect(() => parseBigIntStrict("12.5")).toThrow();
  });

  it("computes Moving Weighted Average Cost (WAC) with zero floating-point drift", () => {
    // Start with 10 kg (10,000 g) chicken @ ₹200/kg (= 20 paise/g)
    // Receive 5 kg (5,000 g) chicken @ ₹260/kg (= 26 paise/g)
    // Expected WAC: (10000*20 + 5000*26) / 15000 = 330000 / 15000 = 22 paise/g (₹220/kg)
    const wac = computeWeightedAverageCost({
      currentQtyMicro: quantityToMicroUnits(10, 1000),
      currentWacPaisePerBase: 20n,
      incomingQtyMicro: quantityToMicroUnits(5, 1000),
      incomingUnitCostPaisePerBase: 26n,
    });
    expect(wac.newQtyMicro).toBe(15_000_000n);
    expect(wac.newWacPaisePerBase).toBe(22n);
    expect(wac.incomingTotalCostPaise).toBe(130_000n); // ₹1,300.00
    expect(wac.newTotalValuePaise).toBe(330_000n); // ₹3,300.00
    expect(computeStockLineValuePaise(1_500_000n, 22n)).toBe(33_000n);
  });

  it("serializes nested BigInts into exact decimal strings without precision loss", () => {
    const huge = 9007199254740995123n;
    const serialized = serializeBigInts({
      qtyMicro: huge,
      nested: [{ costPaise: 45000n }],
      when: new Date("2026-12-09T00:00:00.000Z"),
    });
    expect(JSON.stringify(serialized)).toContain("9007199254740995123");
    expect(serialized).toEqual({
      qtyMicro: "9007199254740995123",
      nested: [{ costPaise: "45000" }],
      when: "2026-12-09T00:00:00.000Z",
    });
  });

  it("calculates recipe cost with wastage buffer, packaging, labor, contribution margin & menu engineering", () => {
    // 150g chicken with 10% trim buffer (= 165g) @ 20 paise/g = 3300 paise (₹33.00)
    // 1 burger box packaging @ 500 paise/pc = 500 paise (₹5.00)
    // Labor allocation = 1200 paise (₹12.00) -> Total cost = 5000 paise (₹50.00)
    // Selling price = 18000 paise (₹180.00) -> Contribution margin = 13000 paise (₹130.00)
    expect(applyWastageBufferMicro(150_000n, 1000)).toBe(165_000n);
    const res = calculateRecipeCost({
      ingredients: [
        { quantityMicro: 150_000n, wastageBufferBps: 1000, unitCostPaisePerBase: 20n, isPackaging: false },
        { quantityMicro: 1_000n, wastageBufferBps: 0, unitCostPaisePerBase: 500n, isPackaging: true },
      ],
      yieldServings: 1,
      laborCostPaise: 1200n,
      sellingPricePaise: 18000n,
    });
    expect(res.ingredientCostPaise).toBe(3300n);
    expect(res.packagingCostPaise).toBe(500n);
    expect(res.totalRecipeCostPaise).toBe(5000n);
    expect(res.contributionMarginPaise).toBe(13000n);
    expect(res.foodCostBps).toBe(2778); // 27.78%
    expect(
      classifyMenuEngineering({
        unitsSold: 120,
        avgUnitsSold: 80,
        contributionMarginPaise: 13000n,
        avgContributionMarginPaise: 10000n,
      }),
    ).toBe("STAR");
  });

  it("computes explainable smart reorder recommendations accounting for pending POs and lead time", () => {
    const rec = calculateSmartReorderMicro({
      onHandMicro: 1_500_000n, // 1.5 kg
      pendingPoMicro: 500_000n, // 0.5 kg pending -> 2.0 kg effective
      minStockMicro: 2_000_000n, // 2 kg min -> triggers reorder
      maxStockMicro: 10_000_000n, // 10 kg max
      dailyConsumptionMicro: 2_000_000n, // 2 kg/day
      dailyWastageMicro: 100_000n, // 0.1 kg/day
      leadTimeDays: 3,
      safetyDays: 2,
    });
    // demandTarget = 2.1 kg * 5 days = 10.5 kg > 10 kg par -> deficit = 10.5 - 2.0 = 8.5 kg
    expect(rec.targetStockMicro).toBe(10_500_000n);
    expect(rec.recommendedMicro).toBe(8_500_000n);
  });

  it("calculates coupons, delivery charges, online order state transitions & profitability contribution margin", () => {
    // 20% off capped at ₹100 (10000 paise) on ₹800 (80000 paise)
    const c1 = calculateCouponDiscountPaise({
      subtotalPaise: 80000,
      discountType: "PERCENT",
      discountValue: 2000,
      minOrderPaise: 50000,
      maxDiscountPaise: 10000,
    });
    expect(c1).toEqual({ eligible: true, discountPaise: 10000 });

    const c2 = calculateCouponDiscountPaise({
      subtotalPaise: 30000,
      discountType: "FLAT_PAISE",
      discountValue: 5000,
      minOrderPaise: 50000,
    });
    expect(c2.eligible).toBe(false);

    // Delivery charge: ₹40 fee, free above ₹500
    expect(
      calculateDeliveryChargePaise({
        orderType: "DELIVERY",
        subtotalPaise: 35000,
        zoneFeePaise: 4000,
        freeDeliveryAbovePaise: 50000,
        minOrderPaise: 20000,
      }),
    ).toEqual({ eligible: true, deliveryFeePaise: 4000 });

    expect(
      calculateDeliveryChargePaise({
        orderType: "DELIVERY",
        subtotalPaise: 55000,
        zoneFeePaise: 4000,
        freeDeliveryAbovePaise: 50000,
      }),
    ).toEqual({ eligible: true, deliveryFeePaise: 0 });

    expect(
      calculateDeliveryChargePaise({
        orderType: "PICKUP",
        subtotalPaise: 10000,
        zoneFeePaise: 4000,
      }),
    ).toEqual({ eligible: true, deliveryFeePaise: 0 });

    // State machine
    expect(isValidOnlineOrderTransition("RECEIVED", "PAYMENT_PENDING")).toBe(true);
    expect(isValidOnlineOrderTransition("PAYMENT_CONFIRMED", "ACCEPTED")).toBe(true);
    expect(isValidOnlineOrderTransition("DELIVERED", "PREPARING")).toBe(false);

    // Online order profitability (Contribution Margin != Net Profit)
    const prof = calculateOnlineOrderProfitability({
      grossItemSalesPaise: 100000n, // ₹1,000
      discountsPaise: 10000n, // ₹100 -> Net Sales ₹900
      gstCollectedPaise: 4500n,
      platformCommissionPaise: 20000n, // ₹200 (Swiggy/Zomato)
      gatewayFeePaise: 2000n, // ₹20
      packagingCostPaise: 3000n, // ₹30
      deliveryCostPaise: 4000n, // ₹40
      refundsPaise: 0n,
    });
    expect(prof.netSalesExclTaxPaise).toBe(90000n);
    expect(prof.totalChannelCostsPaise).toBe(29000n);
    expect(prof.contributionMarginPaise).toBe(61000n); // ₹610
    expect(prof.contributionMarginBps).toBe(6778); // 67.78%
  });

  it("calculates P&L estimates (distinct from audited profit), cash flow, and SaaS MRR/churn", () => {
    const pnl = calculatePnlEstimate({
      grossSalesPaise: 500000n, // ₹5,000
      discountsPaise: 25000n, // ₹250
      refundsPaise: 15000n, // ₹150
      taxesCollectedPaise: 23000n, // ₹230 GST
      cogsPaise: 160000n, // ₹1,600
      operatingExpensesPaise: 120000n, // ₹1,200
    });
    expect(pnl.netSalesPaise).toBe(460000n);
    expect(pnl.grossProfitPaise).toBe(300000n);
    expect(pnl.estimatedOperatingProfitPaise).toBe(180000n);
    expect(pnl.isAuditedAccountingProfit).toBe(false);

    const cf = calculateCashFlowSummary({
      inflowsPaise: 483000n,
      refundOutflowsPaise: 15000n,
      supplierOutflowsPaise: 100000n,
      expenseOutflowsPaise: 120000n,
    });
    expect(cf.totalOutflowsPaise).toBe(235000n);
    expect(cf.netCashFlowPaise).toBe(248000n);

    const saas = calculateSaasMrrAndChurn([
      { status: "ACTIVE", billingCycle: "MONTHLY", monthlyPricePaise: 199900n, annualPricePaise: 1999000n },
      { status: "ACTIVE", billingCycle: "ANNUAL", monthlyPricePaise: 399900n, annualPricePaise: 3999000n },
      { status: "TRIALING", billingCycle: "MONTHLY", monthlyPricePaise: 99900n, annualPricePaise: 999000n },
      { status: "CANCELLED", billingCycle: "MONTHLY", monthlyPricePaise: 49900n, annualPricePaise: 499000n },
    ]);
    expect(saas.activeSubscriptions).toBe(2);
    expect(saas.trialingSubscriptions).toBe(1);
    expect(saas.cancelledSubscriptions).toBe(1);
    expect(saas.mrrPaise).toBe(199900n + 333250n); // ₹1999 + ₹3332.50
    expect(saas.churnRateBps).toBe(3333); // 1 / 3 = 33.33%
  });

  it("calculates CRM RFM segmentation, loyalty earn/redeem, staff payroll & IST menu schedule windows", () => {
    expect(
      classifyCustomerRfmSegment({
        daysSinceLastOrder: 5,
        orderCount: 8,
        totalSpendPaise: 350000n,
      }),
    ).toBe("CHAMPION");
    expect(
      classifyCustomerRfmSegment({
        daysSinceLastOrder: 75,
        orderCount: 2,
        totalSpendPaise: 40000n,
      }),
    ).toBe("HIBERNATING");

    expect(calculateLoyaltyEarnPoints({ netSpendPaise: 54000n, pointsPer100Rupees: 5 })).toBe(27);
    expect(
      calculateLoyaltyRedeemPaise({
        pointsToRedeem: 60,
        availablePoints: 100,
        paisePerPoint: 100,
        minRedeemPoints: 50,
      }),
    ).toEqual({ eligible: true, discountPaise: 6000n });
    expect(
      calculateLoyaltyRedeemPaise({
        pointsToRedeem: 20,
        availablePoints: 100,
        paisePerPoint: 100,
        minRedeemPoints: 50,
      }).eligible,
    ).toBe(false);

    // Hourly payroll: 480 mins (8h) * ₹150/hr (15000 paise) = ₹1200 (120000 paise)
    expect(
      calculateStaffPayrollPaise({
        workedMinutes: 480,
        hourlyRatePaise: 15000n,
        monthlySalaryPaise: 0n,
        daysPresent: 1,
      }),
    ).toBe(120000n);

    // Menu schedule IST window: 11:00 UTC = 16:30 IST (inside 16:00-19:00 Happy Hour)
    expect(
      isMenuScheduleActiveNow({
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        startTime: "16:00",
        endTime: "19:00",
        now: new Date("2026-12-09T11:00:00.000Z"),
      }),
    ).toBe(true);
    expect(
      isMenuScheduleActiveNow({
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        startTime: "16:00",
        endTime: "19:00",
        now: new Date("2026-12-09T06:00:00.000Z"), // 11:30 IST
      }),
    ).toBe(false);
  });

  it("computes Restaurant Health Score, explainable Sales Forecast & Supplier Price Anomalies", () => {
    // Insufficient data check
    const insuff = calculateRestaurantHealthScore({
      billCount: 1,
      netSalesPaise: 10000n,
      cogsPaise: 3000n,
      operatingExpensesPaise: 2000n,
      wastageCostPaise: 0n,
      totalInventoryItems: 5,
      lowStockItems: 0,
      repeatRateBps: 0,
    });
    expect(insuff.status).toBe("INSUFFICIENT_DATA");

    // Healthy restaurant
    const healthy = calculateRestaurantHealthScore({
      billCount: 50,
      netSalesPaise: 1000000n, // ₹10,000
      cogsPaise: 280000n, // 28% food cost
      operatingExpensesPaise: 450000n, // 27% op margin
      wastageCostPaise: 5000n, // 0.5% wastage
      totalInventoryItems: 20,
      lowStockItems: 1,
      repeatRateBps: 3500, // 35% repeat
    });
    expect(healthy.status).toBe("COMPUTED");
    expect(healthy.overallScore).toBeGreaterThanOrEqual(80);
    expect(healthy.grade).toBe("A");

    // Sales forecast with insufficient vs sufficient days
    expect(calculateSalesForecast({ history: [], horizonDays: 7 }).dataSufficiency).toBe(
      "INSUFFICIENT",
    );
    const fc = calculateSalesForecast({
      history: [
        { date: "2026-12-01", salesPaise: 100000n, billCount: 10 },
        { date: "2026-12-02", salesPaise: 120000n, billCount: 12 },
        { date: "2026-12-03", salesPaise: 140000n, billCount: 14 },
        { date: "2026-12-04", salesPaise: 160000n, billCount: 16 },
      ],
      horizonDays: 7,
    });
    expect(fc.dataSufficiency).toBe("LOW");
    expect(fc.projectedDailyAvgSalesPaise).toBe(130000n);
    expect(fc.projectedTotalSalesPaise).toBe(910000n);
    expect(fc.trendDirection).toBe("UP");

    // Supplier price anomaly detection (>= 10% spike)
    const anomalies = detectSupplierPriceAnomalies([
      {
        itemId: "i1",
        itemName: "Arabica Beans",
        supplierName: "Godavari Roasters",
        previousUnitCostPaise: 100n,
        latestUnitCostPaise: 125n, // +25%
      },
      {
        itemId: "i2",
        itemName: "Milk",
        supplierName: "Dairy Co",
        previousUnitCostPaise: 60n,
        latestUnitCostPaise: 62n, // +3.3% (below 10%)
      },
    ]);
    expect(anomalies.length).toBe(1);
    expect(anomalies[0].changeBps).toBe(2500);
  });
});
