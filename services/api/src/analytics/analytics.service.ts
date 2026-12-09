import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { serializeBigInts } from "@restaurant-os/utils";

export interface AnalyticsRangeFilter {
  outletId?: string;
  from?: string;
  to?: string;
}

function resolveAnalyticsRange(from?: string, to?: string): {
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
} {
  const end = to ? new Date(to) : new Date();
  if (Number.isNaN(end.getTime())) {
    throw new BadRequestException("Invalid 'to' date parameter.");
  }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
    end.setUTCHours(23, 59, 59, 999);
  }
  const start = from
    ? new Date(from)
    : new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(start.getTime())) {
    throw new BadRequestException("Invalid 'from' date parameter.");
  }
  if (start > end) {
    throw new BadRequestException("'from' date must be before or equal to 'to' date.");
  }
  const spanMs = Math.max(24 * 60 * 60 * 1000, end.getTime() - start.getTime());
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - spanMs);
  return { start, end, prevStart, prevEnd };
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaClient) {}

  private assertOutletScope(
    user: AuthenticatedTenantUser,
    requestedOutletId?: string,
  ): string[] | undefined {
    if (requestedOutletId) {
      if (!user.isAllOutlets && !user.allowedOutletIds.includes(requestedOutletId)) {
        throw new ForbiddenException({
          code: "OUTLET_ACCESS_DENIED",
          message: "Not authorized to view analytics for this outlet.",
        });
      }
      return [requestedOutletId];
    }
    return user.isAllOutlets ? undefined : user.allowedOutletIds;
  }

  async getOverview(user: AuthenticatedTenantUser, filter: AnalyticsRangeFilter) {
    const outletFilter = this.assertOutletScope(user, filter.outletId);
    const { start, end, prevStart, prevEnd } = resolveAnalyticsRange(
      filter.from,
      filter.to,
    );

    const data = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [
        currentBills,
        priorBills,
        onlineOrders,
        payments,
        refunds,
        wastageLogs,
        onlineCustomerOrders,
      ] = await Promise.all([
        tx.bill.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: { not: "VOIDED" },
            finalizedAt: { gte: start, lte: end },
          },
          select: {
            id: true,
            orderId: true,
            subtotalPaise: true,
            discountPaise: true,
            taxTotalPaise: true,
            grandTotalPaise: true,
            finalizedAt: true,
          },
        }),
        tx.bill.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: { not: "VOIDED" },
            finalizedAt: { gte: prevStart, lte: prevEnd },
          },
          select: { subtotalPaise: true, discountPaise: true, grandTotalPaise: true },
        }),
        tx.onlineOrder.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: { not: "CANCELLED" },
            createdAt: { gte: start, lte: end },
          },
          select: {
            id: true,
            orderId: true,
            channel: true,
            grandTotalPaise: true,
            customerPhone: true,
          },
        }),
        tx.payment.findMany({
          where: {
            tenantId: user.tenantId,
            verificationStatus: { in: ["MANUAL_CONFIRMED", "GATEWAY_CONFIRMED"] },
            ...(outletFilter ? { bill: { outletId: { in: outletFilter } } } : {}),
            paidAt: { gte: start, lte: end },
          },
          select: { method: true, amountPaise: true },
        }),
        tx.refund.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { bill: { outletId: { in: outletFilter } } } : {}),
            createdAt: { gte: start, lte: end },
          },
          select: { amountPaise: true },
        }),
        tx.wastageLog.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            createdAt: { gte: start, lte: end },
          },
          select: { costPaise: true },
        }),
        tx.onlineOrder.groupBy({
          by: ["customerPhone"],
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
          },
          _count: { id: true },
        }),
      ]);

      const onlineOrderIds = new Set(
        onlineOrders.map((o) => o.orderId).filter(Boolean) as string[],
      );

      let grossSalesPaise = 0n;
      let discountsPaise = 0n;
      let taxCollectedPaise = 0n;
      let grandTotalPaise = 0n;
      let onlineSalesPaise = 0n;
      let offlinePosSalesPaise = 0n;
      let onlineBillCount = 0;
      let offlineBillCount = 0;

      const dailyMap = new Map<
        string,
        { date: string; bills: number; netSalesPaise: bigint; grandTotalPaise: bigint }
      >();

      for (const b of currentBills) {
        const net = BigInt(b.subtotalPaise - b.discountPaise);
        const gt = BigInt(b.grandTotalPaise);
        grossSalesPaise += BigInt(b.subtotalPaise);
        discountsPaise += BigInt(b.discountPaise);
        taxCollectedPaise += BigInt(b.taxTotalPaise);
        grandTotalPaise += gt;

        if (onlineOrderIds.has(b.orderId)) {
          onlineSalesPaise += gt;
          onlineBillCount += 1;
        } else {
          offlinePosSalesPaise += gt;
          offlineBillCount += 1;
        }

        const day = b.finalizedAt.toISOString().slice(0, 10);
        const cur = dailyMap.get(day) ?? {
          date: day,
          bills: 0,
          netSalesPaise: 0n,
          grandTotalPaise: 0n,
        };
        cur.bills += 1;
        cur.netSalesPaise += net;
        cur.grandTotalPaise += gt;
        dailyMap.set(day, cur);
      }

      let priorGrandTotalPaise = 0n;
      for (const pb of priorBills) {
        priorGrandTotalPaise += BigInt(pb.grandTotalPaise);
      }

      let refundsPaise = 0n;
      for (const r of refunds) {
        refundsPaise += BigInt(r.amountPaise);
      }

      let wastageCostPaise = 0n;
      for (const w of wastageLogs) {
        wastageCostPaise += w.costPaise;
      }

      const paymentMethods: Record<string, bigint> = {};
      for (const p of payments) {
        paymentMethods[p.method] =
          (paymentMethods[p.method] ?? 0n) + BigInt(p.amountPaise);
      }

      const avgOrderValuePaise =
        currentBills.length > 0
          ? grandTotalPaise / BigInt(currentBills.length)
          : 0n;

      const salesGrowthBps =
        priorGrandTotalPaise > 0n
          ? Number(
              ((grandTotalPaise - priorGrandTotalPaise) * 10000n) /
                priorGrandTotalPaise,
            )
          : null;

      const totalKnownCustomers = onlineCustomerOrders.length;
      const repeatCustomers = onlineCustomerOrders.filter(
        (c) => c._count.id >= 2,
      ).length;
      const repeatRateBps =
        totalKnownCustomers > 0
          ? Math.round((repeatCustomers * 10000) / totalKnownCustomers)
          : 0;

      const dailySeries = Array.from(dailyMap.values()).sort((a, b) =>
        a.date.localeCompare(b.date),
      );

      return {
        dateRange: { from: start.toISOString(), to: end.toISOString() },
        comparisonRange: { from: prevStart.toISOString(), to: prevEnd.toISOString() },
        kpis: {
          billCount: currentBills.length,
          grossSalesPaise,
          discountsPaise,
          refundsPaise,
          taxCollectedPaise,
          grandTotalPaise,
          avgOrderValuePaise,
          priorPeriodGrandTotalPaise: priorGrandTotalPaise,
          salesGrowthBps,
          wastageCostPaise,
          totalKnownCustomers,
          repeatCustomers,
          repeatRateBps,
        },
        channelSplit: {
          onlineSalesPaise,
          onlineBillCount,
          offlinePosSalesPaise,
          offlineBillCount,
        },
        paymentMethods,
        dailySeries,
      };
    });

    return serializeBigInts(data);
  }

  async getProductAndCategoryPerformance(
    user: AuthenticatedTenantUser,
    filter: AnalyticsRangeFilter,
  ) {
    const outletFilter = this.assertOutletScope(user, filter.outletId);
    const { start, end } = resolveAnalyticsRange(filter.from, filter.to);

    const data = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [items, allProducts] = await Promise.all([
        tx.orderItem.findMany({
          where: {
            tenantId: user.tenantId,
            status: { not: "CANCELLED" },
            order: {
              ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
              status: { not: "CANCELLED" },
              createdAt: { gte: start, lte: end },
            },
          },
          select: {
            productId: true,
            productNameSnapshot: true,
            quantity: true,
            unitPricePaise: true,
            lineTotalPaise: true,
          },
        }),
        tx.product.findMany({
          where: { tenantId: user.tenantId },
          select: {
            id: true,
            nameI18n: true,
            category: { select: { id: true, nameI18n: true } },
          },
        }),
      ]);

      const productLookup = new Map(allProducts.map((p) => [p.id, p]));
      const prodMap = new Map<
        string,
        {
          productId: string;
          nameI18n: unknown;
          categoryNameI18n: unknown;
          quantitySold: number;
          revenuePaise: bigint;
        }
      >();
      const catMap = new Map<
        string,
        {
          categoryId: string;
          nameI18n: unknown;
          quantitySold: number;
          revenuePaise: bigint;
        }
      >();

      for (const it of items) {
        const prod = productLookup.get(it.productId);
        const rev = BigInt(it.lineTotalPaise);
        const pCur = prodMap.get(it.productId) ?? {
          productId: it.productId,
          nameI18n: prod?.nameI18n ?? { "en-IN": it.productNameSnapshot },
          categoryNameI18n: prod?.category?.nameI18n ?? { "en-IN": "Uncategorized" },
          quantitySold: 0,
          revenuePaise: 0n,
        };
        pCur.quantitySold += it.quantity;
        pCur.revenuePaise += rev;
        prodMap.set(it.productId, pCur);

        if (prod?.category) {
          const cId = prod.category.id;
          const cCur = catMap.get(cId) ?? {
            categoryId: cId,
            nameI18n: prod.category.nameI18n,
            quantitySold: 0,
            revenuePaise: 0n,
          };
          cCur.quantitySold += it.quantity;
          cCur.revenuePaise += rev;
          catMap.set(cId, cCur);
        }
      }

      const products = Array.from(prodMap.values()).sort((a, b) =>
        b.revenuePaise > a.revenuePaise ? 1 : b.revenuePaise < a.revenuePaise ? -1 : 0,
      );
      const categories = Array.from(catMap.values()).sort((a, b) =>
        b.revenuePaise > a.revenuePaise ? 1 : b.revenuePaise < a.revenuePaise ? -1 : 0,
      );

      return {
        dateRange: { from: start.toISOString(), to: end.toISOString() },
        products,
        categories,
      };
    });

    return serializeBigInts(data);
  }

  async getHourlySales(user: AuthenticatedTenantUser, filter: AnalyticsRangeFilter) {
    const outletFilter = this.assertOutletScope(user, filter.outletId);
    const { start, end } = resolveAnalyticsRange(filter.from, filter.to);

    const data = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const bills = await tx.bill.findMany({
        where: {
          tenantId: user.tenantId,
          ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
          status: { not: "VOIDED" },
          finalizedAt: { gte: start, lte: end },
        },
        select: { finalizedAt: true, grandTotalPaise: true },
      });

      const buckets = Array.from({ length: 24 }, (_, hour) => ({
        hour,
        label: `${String(hour).padStart(2, "0")}:00`,
        billCount: 0,
        salesPaise: 0n,
      }));

      for (const b of bills) {
        // IST offset (+05:30) for Indian restaurant peak-hour accuracy
        const istMs = b.finalizedAt.getTime() + 330 * 60 * 1000;
        const hr = new Date(istMs).getUTCHours();
        buckets[hr].billCount += 1;
        buckets[hr].salesPaise += BigInt(b.grandTotalPaise);
      }

      let peakHour = buckets[0];
      for (const b of buckets) {
        if (b.salesPaise > peakHour.salesPaise) peakHour = b;
      }

      return {
        dateRange: { from: start.toISOString(), to: end.toISOString() },
        timezone: "Asia/Kolkata",
        peakHour: peakHour.billCount > 0 ? peakHour.label : null,
        hourly: buckets,
      };
    });

    return serializeBigInts(data);
  }

  async getCashierPerformance(
    user: AuthenticatedTenantUser,
    filter: AnalyticsRangeFilter,
  ) {
    const outletFilter = this.assertOutletScope(user, filter.outletId);
    const { start, end } = resolveAnalyticsRange(filter.from, filter.to);

    const data = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [bills, users] = await Promise.all([
        tx.bill.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            finalizedAt: { gte: start, lte: end },
          },
          select: {
            status: true,
            grandTotalPaise: true,
            discountPaise: true,
            order: { select: { createdBy: true } },
          },
        }),
        tx.user.findMany({
          where: { tenantId: user.tenantId },
          select: { id: true, fullName: true, email: true },
        }),
      ]);

      const userMap = new Map(users.map((u) => [u.id, u]));
      const agg = new Map<
        string,
        {
          userId: string;
          fullName: string;
          billsFinalized: number;
          voidedBills: number;
          netSalesPaise: bigint;
          discountsAppliedPaise: bigint;
        }
      >();

      for (const b of bills) {
        const uid = b.order.createdBy ?? "system";
        const u = userMap.get(uid);
        const cur = agg.get(uid) ?? {
          userId: uid,
          fullName: u?.fullName ?? "Online / System",
          billsFinalized: 0,
          voidedBills: 0,
          netSalesPaise: 0n,
          discountsAppliedPaise: 0n,
        };
        if (b.status === "VOIDED") {
          cur.voidedBills += 1;
        } else {
          cur.billsFinalized += 1;
          cur.netSalesPaise += BigInt(b.grandTotalPaise);
          cur.discountsAppliedPaise += BigInt(b.discountPaise);
        }
        agg.set(uid, cur);
      }

      const cashiers = Array.from(agg.values()).sort((a, b) =>
        b.netSalesPaise > a.netSalesPaise ? 1 : -1,
      );
      return {
        dateRange: { from: start.toISOString(), to: end.toISOString() },
        cashiers,
      };
    });

    return serializeBigInts(data);
  }

  async getOutletComparison(
    user: AuthenticatedTenantUser,
    filter: Pick<AnalyticsRangeFilter, "from" | "to">,
  ) {
    const outletFilter = this.assertOutletScope(user, undefined);
    const { start, end } = resolveAnalyticsRange(filter.from, filter.to);

    const data = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const outlets = await tx.outlet.findMany({
        where: {
          tenantId: user.tenantId,
          ...(outletFilter ? { id: { in: outletFilter } } : {}),
        },
        select: { id: true, name: true, code: true },
        orderBy: { createdAt: "asc" },
      });

      const [bills, onlineOrders, expenses] = await Promise.all([
        tx.bill.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: { not: "VOIDED" },
            finalizedAt: { gte: start, lte: end },
          },
          select: { outletId: true, subtotalPaise: true, discountPaise: true, grandTotalPaise: true },
        }),
        tx.onlineOrder.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: { not: "CANCELLED" },
            createdAt: { gte: start, lte: end },
          },
          select: { outletId: true, grandTotalPaise: true },
        }),
        tx.expense.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: "ACTIVE",
            expenseDate: { gte: start, lte: end },
          },
          select: { outletId: true, amountPaise: true },
        }),
      ]);

      const rows = outlets.map((o) => {
        const oBills = bills.filter((b) => b.outletId === o.id);
        const oOnline = onlineOrders.filter((on) => on.outletId === o.id);
        const oExp = expenses.filter((e) => e.outletId === o.id);

        let netSalesPaise = 0n;
        let grandTotalPaise = 0n;
        for (const b of oBills) {
          netSalesPaise += BigInt(b.subtotalPaise - b.discountPaise);
          grandTotalPaise += BigInt(b.grandTotalPaise);
        }
        let onlineSalesPaise = 0n;
        for (const on of oOnline) {
          onlineSalesPaise += on.grandTotalPaise;
        }
        let expensesPaise = 0n;
        for (const e of oExp) {
          expensesPaise += e.amountPaise;
        }

        const avgOrderValuePaise =
          oBills.length > 0 ? grandTotalPaise / BigInt(oBills.length) : 0n;

        return {
          outletId: o.id,
          outletName: o.name,
          outletCode: o.code,
          billCount: oBills.length,
          onlineOrderCount: oOnline.length,
          netSalesPaise,
          grandTotalPaise,
          onlineSalesPaise,
          expensesPaise,
          avgOrderValuePaise,
        };
      });

      return {
        dateRange: { from: start.toISOString(), to: end.toISOString() },
        outlets: rows,
      };
    });

    return serializeBigInts(data);
  }
}
