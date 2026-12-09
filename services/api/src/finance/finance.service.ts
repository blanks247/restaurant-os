import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import {
  calculateCashFlowSummary,
  calculatePnlEstimate,
  parseBigIntStrict,
  serializeBigInts,
} from "@restaurant-os/utils";
import { buildCursorPage, normalizePageLimit } from "../common/pagination.util";
import { AuditLogService } from "../security/audit-log.service";
import type { CreateExpenseDto, ExpenseCategoryDto, VoidExpenseDto } from "./finance.dto";

export interface DateRangeFilter {
  outletId?: string;
  from?: string;
  to?: string;
}

function resolveDateRange(from?: string, to?: string): { start: Date; end: Date } {
  const end = to ? new Date(to) : new Date();
  if (Number.isNaN(end.getTime())) {
    throw new BadRequestException("Invalid 'to' date parameter.");
  }
  // If date-only YYYY-MM-DD, include entire day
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
  return { start, end };
}

function csvEscape(val: string | number | bigint | null | undefined): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletScope(
    user: AuthenticatedTenantUser,
    requestedOutletId?: string,
  ): string[] | undefined {
    if (requestedOutletId) {
      if (!user.isAllOutlets && !user.allowedOutletIds.includes(requestedOutletId)) {
        throw new ForbiddenException({
          code: "OUTLET_ACCESS_DENIED",
          message: "Not authorized to access financial data for this outlet.",
        });
      }
      return [requestedOutletId];
    }
    return user.isAllOutlets ? undefined : user.allowedOutletIds;
  }

  async createExpense(user: AuthenticatedTenantUser, dto: CreateExpenseDto) {
    this.assertOutletScope(user, dto.outletId);
    const amountPaise = parseBigIntStrict(dto.amountPaise, "amountPaise");
    const gstInputPaise = dto.gstInputPaise
      ? parseBigIntStrict(dto.gstInputPaise, "gstInputPaise")
      : 0n;
    if (amountPaise <= 0n) {
      throw new BadRequestException("Expense amountPaise must be greater than 0.");
    }
    if (gstInputPaise > amountPaise) {
      throw new BadRequestException("gstInputPaise cannot exceed total amountPaise.");
    }

    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.expense.findUnique({
        where: {
          tenantId_idempotencyKey: {
            tenantId: user.tenantId,
            idempotencyKey: dto.idempotencyKey,
          },
        },
      });
      if (existing) {
        return { expense: existing, idempotentReplay: true };
      }

      const outlet = await tx.outlet.findFirst({
        where: { id: dto.outletId, tenantId: user.tenantId },
      });
      if (!outlet) {
        throw new NotFoundException("Outlet not found.");
      }

      const created = await tx.expense.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          category: dto.category,
          title: dto.title.trim(),
          vendorName: dto.vendorName?.trim() || null,
          amountPaise,
          gstInputPaise,
          paymentMethod: dto.paymentMethod,
          paymentReference: dto.paymentReference?.trim() || null,
          receiptNumber: dto.receiptNumber?.trim() || null,
          expenseDate: new Date(dto.expenseDate),
          notes: dto.notes?.trim() || null,
          status: "ACTIVE",
          recordedBy: user.userId,
          idempotencyKey: dto.idempotencyKey,
        },
      });
      return { expense: created, idempotentReplay: false };
    });

    if (!res.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        actorUserId: user.userId,
        action: "EXPENSE_RECORDED",
        entityType: "expense",
        entityId: res.expense.id,
        afterState: {
          outletId: dto.outletId,
          category: dto.category,
          amountPaise: dto.amountPaise,
          paymentMethod: dto.paymentMethod,
        },
      });
    }

    return serializeBigInts(res);
  }

  async listExpenses(
    user: AuthenticatedTenantUser,
    query: {
      outletId?: string;
      category?: ExpenseCategoryDto;
      status?: "ACTIVE" | "VOIDED";
      from?: string;
      to?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    const outletFilter = this.assertOutletScope(user, query.outletId);
    const limit = normalizePageLimit(query.limit);
    const range = query.from || query.to ? resolveDateRange(query.from, query.to) : null;

    const page = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const rows = await tx.expense.findMany({
        where: {
          tenantId: user.tenantId,
          ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
          ...(query.category ? { category: query.category } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(range ? { expenseDate: { gte: range.start, lte: range.end } } : {}),
        },
        orderBy: [{ expenseDate: "desc" }, { id: "desc" }],
        take: limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      });
      return buildCursorPage(rows, limit);
    });

    return serializeBigInts({
      expenses: page.items,
      pagination: page.pagination,
    });
  }

  async voidExpense(
    user: AuthenticatedTenantUser,
    expenseId: string,
    dto: VoidExpenseDto,
  ) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const exp = await tx.expense.findFirst({
        where: { id: expenseId, tenantId: user.tenantId },
      });
      if (!exp) {
        throw new NotFoundException("Expense not found.");
      }
      this.assertOutletScope(user, exp.outletId);
      if (exp.status === "VOIDED") {
        throw new BadRequestException("Expense is already voided.");
      }

      return tx.expense.update({
        where: { id: exp.id },
        data: {
          status: "VOIDED",
          voidReason: dto.reason.trim(),
          voidedBy: user.userId,
          voidedAt: new Date(),
        },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "EXPENSE_VOIDED",
      entityType: "expense",
      entityId: updated.id,
      afterState: { reason: dto.reason.trim() },
    });

    return serializeBigInts(updated);
  }

  /**
   * Real-data P&L Estimate derived from finalized Bills, Refunds, Stock Movement COGS & Active Expenses.
   * Explicitly distinguishes Estimated Operating Profit from Audited Actual Accounting Profit.
   */
  async getPnlEstimate(user: AuthenticatedTenantUser, filter: DateRangeFilter) {
    const outletFilter = this.assertOutletScope(user, filter.outletId);
    const { start, end } = resolveDateRange(filter.from, filter.to);

    const result = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [bills, refunds, cogsMovements, expenses] = await Promise.all([
        tx.bill.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: { in: ["PAID", "PARTIAL", "REFUNDED", "UNPAID"] },
            finalizedAt: { gte: start, lte: end },
          },
          select: {
            subtotalPaise: true,
            discountPaise: true,
            taxTotalPaise: true,
            grandTotalPaise: true,
          },
        }),
        tx.refund.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { bill: { outletId: { in: outletFilter } } } : {}),
            createdAt: { gte: start, lte: end },
          },
          select: { amountPaise: true },
        }),
        tx.stockMovement.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            movementType: { in: ["RECIPE_SALE_DEDUCTION", "RECIPE_VOID_REVERSAL"] },
            createdAt: { gte: start, lte: end },
          },
          select: { movementType: true, totalCostPaise: true },
        }),
        tx.expense.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: "ACTIVE",
            expenseDate: { gte: start, lte: end },
          },
          select: { category: true, amountPaise: true },
        }),
      ]);

      let grossSalesPaise = 0n;
      let discountsPaise = 0n;
      let taxesCollectedPaise = 0n;
      for (const b of bills) {
        grossSalesPaise += BigInt(b.subtotalPaise);
        discountsPaise += BigInt(b.discountPaise);
        taxesCollectedPaise += BigInt(b.taxTotalPaise);
      }

      let refundsPaise = 0n;
      for (const r of refunds) {
        refundsPaise += BigInt(r.amountPaise);
      }

      let cogsPaise = 0n;
      for (const m of cogsMovements) {
        const cost = m.totalCostPaise < 0n ? -m.totalCostPaise : m.totalCostPaise;
        if (m.movementType === "RECIPE_SALE_DEDUCTION") {
          cogsPaise += cost;
        } else {
          cogsPaise -= cost;
        }
      }
      if (cogsPaise < 0n) cogsPaise = 0n;

      let operatingExpensesPaise = 0n;
      const expensesByCategory: Record<string, bigint> = {};
      for (const e of expenses) {
        operatingExpensesPaise += e.amountPaise;
        expensesByCategory[e.category] =
          (expensesByCategory[e.category] ?? 0n) + e.amountPaise;
      }

      const pnl = calculatePnlEstimate({
        grossSalesPaise,
        discountsPaise,
        refundsPaise,
        taxesCollectedPaise,
        cogsPaise,
        operatingExpensesPaise,
      });

      return {
        dateRange: { from: start.toISOString(), to: end.toISOString() },
        outletScope: outletFilter ?? "ALL_AUTHORIZED",
        billCount: bills.length,
        expenseCount: expenses.length,
        ...pnl,
        expensesByCategory,
        disclaimer:
          "Estimated Operating Profit is computed from recorded POS/online sales, recipe-based stock COGS, and logged operating expenses. It is NOT audited Actual Accounting Profit and excludes depreciation, interest, and income tax adjustments.",
      };
    });

    return serializeBigInts(result);
  }

  async getCashFlow(user: AuthenticatedTenantUser, filter: DateRangeFilter) {
    const outletFilter = this.assertOutletScope(user, filter.outletId);
    const { start, end } = resolveDateRange(filter.from, filter.to);

    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [payments, refunds, supplierPayments, expenses] = await Promise.all([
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
          select: { method: true, amountPaise: true },
        }),
        tx.supplierPayment.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            paidAt: { gte: start, lte: end },
          },
          select: { method: true, amountPaise: true },
        }),
        tx.expense.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: "ACTIVE",
            expenseDate: { gte: start, lte: end },
          },
          select: { paymentMethod: true, amountPaise: true },
        }),
      ]);

      let inflowsPaise = 0n;
      const inflowsByMethod: Record<string, bigint> = {};
      for (const p of payments) {
        const amt = BigInt(p.amountPaise);
        inflowsPaise += amt;
        inflowsByMethod[p.method] = (inflowsByMethod[p.method] ?? 0n) + amt;
      }

      let refundOutflowsPaise = 0n;
      for (const r of refunds) {
        refundOutflowsPaise += BigInt(r.amountPaise);
      }

      let supplierOutflowsPaise = 0n;
      const outflowsByMethod: Record<string, bigint> = {};
      for (const sp of supplierPayments) {
        supplierOutflowsPaise += sp.amountPaise;
        outflowsByMethod[sp.method] =
          (outflowsByMethod[sp.method] ?? 0n) + sp.amountPaise;
      }

      let expenseOutflowsPaise = 0n;
      for (const e of expenses) {
        expenseOutflowsPaise += e.amountPaise;
        outflowsByMethod[e.paymentMethod] =
          (outflowsByMethod[e.paymentMethod] ?? 0n) + e.amountPaise;
      }

      const summary = calculateCashFlowSummary({
        inflowsPaise,
        refundOutflowsPaise,
        supplierOutflowsPaise,
        expenseOutflowsPaise,
      });

      return {
        dateRange: { from: start.toISOString(), to: end.toISOString() },
        ...summary,
        refundOutflowsPaise,
        supplierOutflowsPaise,
        expenseOutflowsPaise,
        inflowsByMethod,
        outflowsByMethod,
      };
    });

    return serializeBigInts(res);
  }

  async getGstSummary(user: AuthenticatedTenantUser, filter: DateRangeFilter) {
    const outletFilter = this.assertOutletScope(user, filter.outletId);
    const { start, end } = resolveDateRange(filter.from, filter.to);

    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [bills, grns, expenses] = await Promise.all([
        tx.bill.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: { not: "VOIDED" },
            finalizedAt: { gte: start, lte: end },
          },
          select: {
            subtotalPaise: true,
            discountPaise: true,
            taxTotalPaise: true,
            taxBreakdown: true,
          },
        }),
        tx.goodsReceivedNote.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            receivedAt: { gte: start, lte: end },
          },
          select: { taxTotalPaise: true },
        }),
        tx.expense.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: "ACTIVE",
            expenseDate: { gte: start, lte: end },
          },
          select: { gstInputPaise: true },
        }),
      ]);

      let taxableSalesPaise = 0n;
      let outputTaxPaise = 0n;
      let cgstPaise = 0n;
      let sgstPaise = 0n;
      let igstPaise = 0n;

      for (const b of bills) {
        taxableSalesPaise += BigInt(b.subtotalPaise - b.discountPaise);
        outputTaxPaise += BigInt(b.taxTotalPaise);
        const breakdown = Array.isArray(b.taxBreakdown)
          ? (b.taxBreakdown as Array<{ name?: string; amountPaise?: number }>)
          : [];
        if (breakdown.length > 0) {
          for (const comp of breakdown) {
            const amt = BigInt(comp.amountPaise ?? 0);
            const nm = (comp.name ?? "").toUpperCase();
            if (nm.includes("CGST")) cgstPaise += amt;
            else if (nm.includes("SGST")) sgstPaise += amt;
            else if (nm.includes("IGST")) igstPaise += amt;
          }
        } else {
          const half = BigInt(b.taxTotalPaise) / 2n;
          cgstPaise += half;
          sgstPaise += BigInt(b.taxTotalPaise) - half;
        }
      }

      let inputGstFromPurchasesPaise = 0n;
      for (const g of grns) {
        inputGstFromPurchasesPaise += g.taxTotalPaise;
      }

      let inputGstFromExpensesPaise = 0n;
      for (const e of expenses) {
        inputGstFromExpensesPaise += e.gstInputPaise;
      }

      const totalInputGstPaise = inputGstFromPurchasesPaise + inputGstFromExpensesPaise;
      const estimatedNetGstPayablePaise = outputTaxPaise - totalInputGstPaise;

      return {
        dateRange: { from: start.toISOString(), to: end.toISOString() },
        invoiceCount: bills.length,
        taxableSalesPaise,
        outputTaxPaise,
        cgstPaise,
        sgstPaise,
        igstPaise,
        inputGstFromPurchasesPaise,
        inputGstFromExpensesPaise,
        totalInputGstPaise,
        estimatedNetGstPayablePaise,
        disclaimer:
          "Summary for internal GST reconciliation and accountant review. Verify against GSTR-2B before filing GSTR-1 / GSTR-3B.",
      };
    });

    return serializeBigInts(res);
  }

  async exportAccountingCsv(
    user: AuthenticatedTenantUser,
    filter: DateRangeFilter,
  ): Promise<{ filename: string; csv: string }> {
    const outletFilter = this.assertOutletScope(user, filter.outletId);
    const { start, end } = resolveDateRange(filter.from, filter.to);

    const lines = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const [bills, expenses, supplierPayments] = await Promise.all([
        tx.bill.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: { not: "VOIDED" },
            finalizedAt: { gte: start, lte: end },
          },
          orderBy: { finalizedAt: "asc" },
          select: {
            finalizedAt: true,
            invoiceNumber: true,
            subtotalPaise: true,
            discountPaise: true,
            taxTotalPaise: true,
            grandTotalPaise: true,
          },
        }),
        tx.expense.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            status: "ACTIVE",
            expenseDate: { gte: start, lte: end },
          },
          orderBy: { expenseDate: "asc" },
        }),
        tx.supplierPayment.findMany({
          where: {
            tenantId: user.tenantId,
            ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
            paidAt: { gte: start, lte: end },
          },
          orderBy: { paidAt: "asc" },
          include: { supplier: { select: { name: true } } },
        }),
      ]);

      const rows: string[] = [
        "Date,VoucherType,Reference,Category,Description,PaymentMethod,TaxableINR,GstINR,TotalINR",
      ];

      for (const b of bills) {
        const taxable = (b.subtotalPaise - b.discountPaise) / 100;
        rows.push(
          [
            b.finalizedAt.toISOString().slice(0, 10),
            "SALES_INVOICE",
            b.invoiceNumber,
            "RESTAURANT_SALES",
            `POS/Online Invoice ${b.invoiceNumber}`,
            "MIXED",
            taxable.toFixed(2),
            (b.taxTotalPaise / 100).toFixed(2),
            (b.grandTotalPaise / 100).toFixed(2),
          ]
            .map(csvEscape)
            .join(","),
        );
      }

      for (const e of expenses) {
        const total = Number(e.amountPaise) / 100;
        const gst = Number(e.gstInputPaise) / 100;
        rows.push(
          [
            e.expenseDate.toISOString().slice(0, 10),
            "EXPENSE",
            e.receiptNumber ?? e.id.slice(0, 8),
            e.category,
            e.title,
            e.paymentMethod,
            (total - gst).toFixed(2),
            gst.toFixed(2),
            total.toFixed(2),
          ]
            .map(csvEscape)
            .join(","),
        );
      }

      for (const sp of supplierPayments) {
        const total = Number(sp.amountPaise) / 100;
        rows.push(
          [
            sp.paidAt.toISOString().slice(0, 10),
            "SUPPLIER_PAYMENT",
            sp.referenceNumber ?? sp.id.slice(0, 8),
            "PROCUREMENT",
            `Payment to ${sp.supplier.name}`,
            sp.method,
            total.toFixed(2),
            "0.00",
            total.toFixed(2),
          ]
            .map(csvEscape)
            .join(","),
        );
      }

      return rows;
    });

    const filename = `restaurantos-accounting-${start.toISOString().slice(0, 10)}-to-${end
      .toISOString()
      .slice(0, 10)}.csv`;
    return { filename, csv: lines.join("\n") };
  }
}
