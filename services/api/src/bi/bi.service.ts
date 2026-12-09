import { ForbiddenException, Injectable } from "@nestjs/common";
import PDFDocument from "pdfkit";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import {
  calculateRestaurantHealthScore,
  calculateSalesForecast,
  detectSupplierPriceAnomalies,
  serializeBigInts,
} from "@restaurant-os/utils";
import { AnalyticsService } from "../analytics/analytics.service";
import { FinanceService } from "../finance/finance.service";

export interface BiFilter {
  outletId?: string;
  from?: string;
  to?: string;
}

const DOW_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function fmtRs(paise: string | bigint | number): string {
  const n = Number(paise || 0) / 100;
  return `Rs. ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

@Injectable()
export class BiService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly financeService: FinanceService,
    private readonly analyticsService: AnalyticsService,
  ) {}

  private assertOutletScope(
    user: AuthenticatedTenantUser,
    requestedOutletId?: string,
  ): string[] | undefined {
    if (requestedOutletId) {
      if (!user.isAllOutlets && !user.allowedOutletIds.includes(requestedOutletId)) {
        throw new ForbiddenException({
          code: "OUTLET_ACCESS_DENIED",
          message: "Not authorized to view business intelligence for this outlet.",
        });
      }
      return [requestedOutletId];
    }
    return user.isAllOutlets ? undefined : user.allowedOutletIds;
  }

  async getHealthScore(user: AuthenticatedTenantUser, filter: BiFilter) {
    const outletFilter = this.assertOutletScope(user, filter.outletId);

    const [pnl, overview, invMetrics] = await Promise.all([
      this.financeService.getPnlEstimate(user, filter) as Promise<{
        dateRange: { from: string; to: string };
        billCount: number;
        netSalesPaise: string;
        cogsPaise: string;
        operatingExpensesPaise: string;
      }>,
      this.analyticsService.getOverview(user, filter) as Promise<{
        kpis: { wastageCostPaise: string; repeatRateBps: number };
      }>,
      withTenantContext(this.prisma, user.tenantId, async (tx) => {
        const items = await tx.inventoryItem.findMany({
          where: { tenantId: user.tenantId, isActive: true },
          select: { id: true, minStockMicro: true },
        });
        const balances = await tx.outletStockBalance.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
          },
          select: { itemId: true, onHandMicro: true },
        });
        const balByItem = new Map<string, bigint>();
        for (const b of balances) {
          balByItem.set(b.itemId, (balByItem.get(b.itemId) ?? 0n) + b.onHandMicro);
        }
        let lowStockItems = 0;
        for (const it of items) {
          if (it.minStockMicro > 0n && (balByItem.get(it.id) ?? 0n) < it.minStockMicro) {
            lowStockItems += 1;
          }
        }
        return { totalInventoryItems: items.length, lowStockItems };
      }),
    ]);

    const score = calculateRestaurantHealthScore({
      billCount: pnl.billCount,
      netSalesPaise: BigInt(pnl.netSalesPaise || "0"),
      cogsPaise: BigInt(pnl.cogsPaise || "0"),
      operatingExpensesPaise: BigInt(pnl.operatingExpensesPaise || "0"),
      wastageCostPaise: BigInt(overview.kpis.wastageCostPaise || "0"),
      totalInventoryItems: invMetrics.totalInventoryItems,
      lowStockItems: invMetrics.lowStockItems,
      repeatRateBps: overview.kpis.repeatRateBps,
    });

    return serializeBigInts({
      dateRange: pnl.dateRange,
      ...score,
      inputsSummary: {
        billCount: pnl.billCount,
        netSalesPaise: pnl.netSalesPaise,
        cogsPaise: pnl.cogsPaise,
        operatingExpensesPaise: pnl.operatingExpensesPaise,
        wastageCostPaise: overview.kpis.wastageCostPaise,
        totalInventoryItems: invMetrics.totalInventoryItems,
        lowStockItems: invMetrics.lowStockItems,
        repeatRateBps: overview.kpis.repeatRateBps,
      },
    });
  }

  async getDeepInsights(user: AuthenticatedTenantUser, filter: BiFilter) {
    const outletFilter = this.assertOutletScope(user, filter.outletId);
    const end = filter.to ? new Date(filter.to) : new Date();
    if (filter.to && /^\d{4}-\d{2}-\d{2}$/.test(filter.to)) {
      end.setUTCHours(23, 59, 59, 999);
    }
    const start = filter.from
      ? new Date(filter.from)
      : new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);

    const [prodPerf, dbData] = await Promise.all([
      this.analyticsService.getProductAndCategoryPerformance(user, filter) as Promise<{
        products: Array<{
          productId: string;
          nameI18n: Record<string, string>;
          quantitySold: number;
          revenuePaise: string;
        }>;
      }>,
      withTenantContext(this.prisma, user.tenantId, async (tx) => {
        const [bills, wastageLogs, supplierPayments, priceHistory] = await Promise.all([
          tx.bill.findMany({
            where: {
              tenantId: user.tenantId,
              ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
              status: { not: "VOIDED" },
              finalizedAt: { gte: start, lte: end },
            },
            select: { finalizedAt: true, grandTotalPaise: true },
          }),
          tx.wastageLog.findMany({
            where: {
              tenantId: user.tenantId,
              ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
              createdAt: { gte: start, lte: end },
            },
            include: { item: { select: { sku: true, nameI18n: true } } },
          }),
          tx.supplierPayment.findMany({
            where: {
              tenantId: user.tenantId,
              ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
              paidAt: { gte: start, lte: end },
            },
            include: { supplier: { select: { id: true, name: true } } },
          }),
          tx.supplierPriceHistory.findMany({
            where: { tenantId: user.tenantId },
            orderBy: { effectiveAt: "desc" },
            take: 200,
            include: {
              item: { select: { id: true, nameI18n: true } },
              supplier: { select: { id: true, name: true } },
            },
          }),
        ]);

        // Day of week IST
        const dowBuckets = DOW_LABELS.map((day, idx) => ({
          dayIndex: idx,
          day,
          billCount: 0,
          salesPaise: 0n,
        }));
        for (const b of bills) {
          const ist = new Date(b.finalizedAt.getTime() + 330 * 60 * 1000);
          const d = ist.getUTCDay();
          dowBuckets[d].billCount += 1;
          dowBuckets[d].salesPaise += BigInt(b.grandTotalPaise);
        }

        // Top wasted ingredients
        const wasteMap = new Map<
          string,
          { itemId: string; sku: string; nameI18n: unknown; totalCostPaise: bigint; count: number }
        >();
        for (const w of wastageLogs) {
          const cur = wasteMap.get(w.itemId) ?? {
            itemId: w.itemId,
            sku: w.item.sku,
            nameI18n: w.item.nameI18n,
            totalCostPaise: 0n,
            count: 0,
          };
          cur.totalCostPaise += w.costPaise;
          cur.count += 1;
          wasteMap.set(w.itemId, cur);
        }
        const topWastedIngredients = Array.from(wasteMap.values()).sort((a, b) =>
          b.totalCostPaise > a.totalCostPaise ? 1 : -1,
        );

        // Supplier spend
        const supMap = new Map<
          string,
          { supplierId: string; supplierName: string; paidPaise: bigint; paymentCount: number }
        >();
        for (const sp of supplierPayments) {
          const cur = supMap.get(sp.supplierId) ?? {
            supplierId: sp.supplierId,
            supplierName: sp.supplier.name,
            paidPaise: 0n,
            paymentCount: 0,
          };
          cur.paidPaise += sp.amountPaise;
          cur.paymentCount += 1;
          supMap.set(sp.supplierId, cur);
        }
        const supplierSpend = Array.from(supMap.values()).sort((a, b) =>
          b.paidPaise > a.paidPaise ? 1 : -1,
        );

        // Supplier price anomaly detection (latest newUnitCostPaise vs previousUnitCostPaise)
        const seenPairs = new Set<string>();
        const anomalyInputs: Array<{
          itemId: string;
          itemName: string;
          supplierName: string;
          previousUnitCostPaise: bigint;
          latestUnitCostPaise: bigint;
        }> = [];
        for (const ph of priceHistory) {
          const key = `${ph.supplierId}:${ph.itemId}`;
          if (seenPairs.has(key)) continue;
          seenPairs.add(key);
          const i18n = ph.item.nameI18n as Record<string, string>;
          anomalyInputs.push({
            itemId: ph.itemId,
            itemName: i18n?.["en-IN"] ?? Object.values(i18n)[0] ?? "Item",
            supplierName: ph.supplier.name,
            previousUnitCostPaise: ph.previousUnitCostPaise,
            latestUnitCostPaise: ph.newUnitCostPaise,
          });
        }
        const priceAnomalies = detectSupplierPriceAnomalies(anomalyInputs, 1000);

        return { dowBuckets, topWastedIngredients, supplierSpend, priceAnomalies };
      }),
    ]);

    const bestSelling = prodPerf.products.slice(0, 5);
    const slowMoving =
      prodPerf.products.length > 1
        ? [...prodPerf.products].reverse().slice(0, 5)
        : prodPerf.products;

    return serializeBigInts({
      dateRange: { from: start.toISOString(), to: end.toISOString() },
      bestSelling,
      slowMoving,
      dayOfWeekSales: dbData.dowBuckets,
      topWastedIngredients: dbData.topWastedIngredients.slice(0, 10),
      supplierSpend: dbData.supplierSpend,
      supplierPriceAnomalies: dbData.priceAnomalies,
    });
  }

  async getSalesForecast(
    user: AuthenticatedTenantUser,
    params: BiFilter & { horizonDays?: number },
  ) {
    this.assertOutletScope(user, params.outletId);
    const overview = (await this.analyticsService.getOverview(user, params)) as {
      dailySeries: Array<{ date: string; bills: number; grandTotalPaise: string }>;
    };

    const forecast = calculateSalesForecast({
      history: overview.dailySeries.map((d) => ({
        date: d.date,
        salesPaise: BigInt(d.grandTotalPaise || "0"),
        billCount: d.bills,
      })),
      horizonDays: params.horizonDays ?? 7,
    });

    return serializeBigInts(forecast);
  }

  async generateExecutiveSummaryPdf(
    user: AuthenticatedTenantUser,
    filter: BiFilter,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const [health, pnl, insights, forecast] = await Promise.all([
      this.getHealthScore(user, filter) as Promise<{
        dateRange: { from: string; to: string };
        status: string;
        overallScore: number;
        grade: string;
        recommendations: string[];
      }>,
      this.financeService.getPnlEstimate(user, filter) as Promise<{
        billCount: number;
        grossSalesPaise: string;
        netSalesPaise: string;
        cogsPaise: string;
        operatingExpensesPaise: string;
        estimatedOperatingProfitPaise: string;
        disclaimer: string;
      }>,
      this.getDeepInsights(user, filter) as Promise<{
        bestSelling: Array<{ nameI18n: Record<string, string>; quantitySold: number; revenuePaise: string }>;
      }>,
      this.getSalesForecast(user, { ...filter, horizonDays: 7 }) as Promise<{
        dataSufficiency: string;
        projectedTotalSalesPaise: string;
        basisExplanation: string;
        disclaimer: string;
      }>,
    ]);

    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: "A4", margin: 45 });
      const chunks: Buffer[] = [];
      doc.on("data", (c: Buffer) => chunks.push(c));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      doc.fontSize(18).font("Helvetica-Bold").text("RestaurantOS — Executive Business Summary");
      doc
        .fontSize(9)
        .font("Helvetica")
        .text(
          `Period: ${health.dateRange.from.slice(0, 10)} to ${health.dateRange.to.slice(0, 10)}  |  Generated: ${new Date().toISOString().slice(0, 16)} UTC`,
        );
      doc.moveDown();

      doc.fontSize(12).font("Helvetica-Bold").text("1. Financial Summary (P&L Estimate)");
      doc
        .fontSize(10)
        .font("Helvetica")
        .text(`Bills: ${pnl.billCount}`)
        .text(`Gross Sales: ${fmtRs(pnl.grossSalesPaise)}   |   Net Sales: ${fmtRs(pnl.netSalesPaise)}`)
        .text(`COGS (Recipe Stock): ${fmtRs(pnl.cogsPaise)}   |   Operating Expenses: ${fmtRs(pnl.operatingExpensesPaise)}`)
        .text(`Estimated Operating Profit: ${fmtRs(pnl.estimatedOperatingProfitPaise)}`);
      doc.fontSize(8).fillColor("#64748b").text(pnl.disclaimer);
      doc.fillColor("#000000").moveDown();

      doc.fontSize(12).font("Helvetica-Bold").text("2. Restaurant Health Score");
      doc
        .fontSize(10)
        .font("Helvetica")
        .text(
          health.status === "COMPUTED"
            ? `Score: ${health.overallScore}/100 (Grade ${health.grade})`
            : "Status: INSUFFICIENT_DATA (fewer than 3 finalized bills)",
        );
      for (const rec of health.recommendations) {
        doc.fontSize(9).text(`• ${rec}`);
      }
      doc.moveDown();

      doc.fontSize(12).font("Helvetica-Bold").text("3. Top Performing Products");
      if (insights.bestSelling.length === 0) {
        doc.fontSize(9).font("Helvetica").text("No product sales recorded in this period.");
      } else {
        for (const p of insights.bestSelling) {
          const nm = p.nameI18n?.["en-IN"] ?? Object.values(p.nameI18n ?? {})[0] ?? "Item";
          doc.fontSize(9).font("Helvetica").text(`• ${nm}: ${p.quantitySold} sold — ${fmtRs(p.revenuePaise)}`);
        }
      }
      doc.moveDown();

      doc.fontSize(12).font("Helvetica-Bold").text("4. 7-Day Sales Forecast (Operational Estimate)");
      doc
        .fontSize(9)
        .font("Helvetica")
        .text(`Data Sufficiency: ${forecast.dataSufficiency}`)
        .text(`Projected 7-Day Sales: ${fmtRs(forecast.projectedTotalSalesPaise)}`)
        .text(`Basis: ${forecast.basisExplanation}`)
        .fontSize(8)
        .fillColor("#64748b")
        .text(forecast.disclaimer);

      doc.end();
    });

    return {
      filename: `restaurantos-executive-summary-${new Date().toISOString().slice(0, 10)}.pdf`,
      buffer,
    };
  }
}
