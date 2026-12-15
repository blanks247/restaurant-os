import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { Optional } from "@nestjs/common";
import { Prisma, PrismaClient, withTenantContext } from "@restaurant-os/database";
import {
  PERMISSIONS,
  RoleCode,
  type AuthenticatedTenantUser,
} from "@restaurant-os/types";
import {
  calculateGst,
  calculateRoundOffPaise,
  paiseToRupees,
  rupeesToPaise,
  type TaxComponentInput,
} from "@restaurant-os/utils";
import { KitchenGateway } from "../kitchen/kitchen.gateway";
import { RecipesService } from "../recipes/recipes.service";
import { AuditLogService } from "../security/audit-log.service";
import { verifySecret } from "../security/password.util";
import { RateLimiterService } from "../security/rate-limiter.service";
import type {
  AddOrderItemsDto,
  CancelOrderDto,
  CapturePaymentDto,
  CreateOrderDto,
  FinalizeBillDto,
  MergeOrdersDto,
  RefundBillDto,
  ReplaceBillItemDto,
  SplitOrderDto,
  VoidBillDto,
} from "./pos.dto";

const CONFIRMED_PAYMENT_STATUSES = new Set([
  "MANUAL_CONFIRMED",
  "GATEWAY_CONFIRMED",
]);

export function getIndianFinancialYear(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1; // 1..12
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endShort}`;
}

@Injectable()
export class PosBillingService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
    private readonly rateLimiter: RateLimiterService,
    @Optional() private readonly kitchenGateway?: KitchenGateway,
    @Optional() private readonly recipesService?: RecipesService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string): void {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "Not authorized to access this outlet.",
      });
    }
  }

  /**
   * Concurrency-safe atomic invoice number allocator using PostgreSQL UPSERT row lock.
   * Safe under simultaneous requests from multiple billing terminals.
   */
  private async allocateInvoiceNumber(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    outletCode: string,
  ): Promise<string> {
    const fy = getIndianFinancialYear();
    const prefix = `INV/${outletCode}/${fy}`;

    const rows = await tx.$queryRaw<Array<{ prefix: string; last_number: number }>>`
      INSERT INTO public.outlet_invoice_sequences
        (id, tenant_id, outlet_id, financial_year, prefix, last_number, updated_at)
      VALUES
        (gen_random_uuid(), ${tenantId}::uuid, ${outletId}::uuid, ${fy}, ${prefix}, 1, NOW())
      ON CONFLICT (tenant_id, outlet_id, financial_year)
      DO UPDATE SET
        last_number = public.outlet_invoice_sequences.last_number + 1,
        updated_at = NOW()
      RETURNING prefix, last_number
    `;

    const seq = rows[0];
    return `${seq.prefix}/${String(seq.last_number).padStart(5, "0")}`;
  }

  private async verifyManagerOverridePin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    pin: string,
  ): Promise<string> {
    const rateKey = `mgr-override:${tenantId}:${outletId}`;
    this.rateLimiter.assertNotLocked(rateKey);

    const managers = await tx.user.findMany({
      where: {
        tenantId,
        isActive: true,
        deletedAt: null,
        pinHash: { not: null },
        outletRoles: {
          some: {
            OR: [{ isAllOutlets: true }, { outletId }],
            role: { code: { in: [RoleCode.OWNER, RoleCode.MANAGER] } },
          },
        },
      },
      select: { id: true, pinHash: true },
    });

    for (const mgr of managers) {
      if (mgr.pinHash && (await verifySecret(pin, mgr.pinHash))) {
        this.rateLimiter.reset(rateKey);
        return mgr.id;
      }
    }

    this.rateLimiter.recordFailure({
      key: rateKey,
      maxFailures: 5,
      windowMs: 5 * 60 * 1000,
      lockoutMs: 5 * 60 * 1000,
    });
    throw new UnauthorizedException({
      code: "INVALID_MANAGER_PIN",
      message: "Invalid Manager/Owner override PIN.",
    });
  }

  async createOrder(
    user: AuthenticatedTenantUser,
    dto: CreateOrderDto,
    ipAddress?: string,
  ) {
    this.assertOutletAccess(user, dto.outletId);
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException({
        code: "EMPTY_ORDER",
        message: "Order must contain at least one item.",
      });
    }

    const result = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      // Idempotency check
      const existing = await tx.order.findFirst({
        where: { idempotencyKey: dto.idempotencyKey },
        include: {
          items: true,
          kots: {
            include: {
              station: { select: { id: true, name: true, code: true } },
              order: {
                select: {
                  id: true,
                  orderNumber: true,
                  orderType: true,
                  table: { select: { tableNumber: true, sectionName: true } },
                },
              },
            },
          },
        },
      });
      if (existing) {
        return { order: existing, idempotentReplay: true };
      }

      const productIds = Array.from(new Set(dto.items.map((i) => i.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: productIds }, deletedAt: null },
        include: {
          taxGroup: true,
          outletOverrides: { where: { outletId: dto.outletId } },
        },
      });
      const productById = new Map(products.map((p) => [p.id, p]));

      const orderNumber = `ORD-${Date.now().toString().slice(-6)}-${Math.floor(
        10 + Math.random() * 89,
      )}`;

      const order = await tx.order.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          shiftId: dto.shiftId ?? null,
          tableId: dto.tableId ?? null,
          orderNumber,
          offlineRef: dto.offlineRef ?? null,
          idempotencyKey: dto.idempotencyKey,
          orderType: dto.orderType,
          source: "POS",
          status: "OPEN",
          notes: dto.notes?.trim() ?? null,
          createdBy: user.userId,
        },
      });

      const createdItems = [];
      for (const itemInput of dto.items) {
        const product = productById.get(itemInput.productId);
        if (!product) {
          throw new NotFoundException(`Product ${itemInput.productId} not found.`);
        }
        const override = product.outletOverrides[0];
        if (override && !override.isAvailable) {
          throw new ConflictException({
            code: "PRODUCT_OUT_OF_STOCK",
            message: `Product is currently marked Out of Stock.`,
          });
        }

        const unitPricePaise = override?.priceOverridePaise ?? product.basePricePaise;
        const grossLinePaise = unitPricePaise * itemInput.quantity;
        const components =
          (product.taxGroup?.components as unknown as TaxComponentInput[]) ?? [];
        const taxCalc = calculateGst({
          amountRupees: paiseToRupees(grossLinePaise),
          isTaxInclusive: product.taxGroup?.isInclusive ?? false,
          components,
        });

        const nameMap = product.nameI18n as Record<string, string>;
        const snapshotName = nameMap["en-IN"] ?? Object.values(nameMap)[0] ?? "Item";

        const orderItem = await tx.orderItem.create({
          data: {
            tenantId: user.tenantId,
            orderId: order.id,
            productId: product.id,
            variantId: itemInput.variantId ?? null,
            productNameSnapshot: snapshotName,
            quantity: itemInput.quantity,
            unitPricePaise,
            taxPaise: taxCalc.taxTotalPaise,
            lineTotalPaise: taxCalc.grossTotalPaise,
            kitchenNotes: itemInput.kitchenNotes?.trim() ?? null,
          },
        });
        createdItems.push(orderItem);
      }

      // Route items by Kitchen Station -> 1 persistent idempotent KOT per station
      // Only dispatch immediately when dispatchKot !== false (decouples Payment/Hold from KOT!)
      const shouldDispatchKot = dto.dispatchKot !== false;
      if (shouldDispatchKot) {
        const itemsByStation = new Map<string | null, typeof createdItems>();
        for (const ci of createdItems) {
          const prod = productById.get(ci.productId);
          const stId = prod?.kitchenStationId ?? null;
          const list = itemsByStation.get(stId) ?? [];
          list.push(ci);
          itemsByStation.set(stId, list);
        }

        let stationIdx = 1;
        for (const [stationId, stItems] of itemsByStation.entries()) {
          const suffixPart = itemsByStation.size > 1 ? `-S${stationIdx++}` : "";
          await tx.kot.create({
            data: {
              tenantId: user.tenantId,
              outletId: dto.outletId,
              orderId: order.id,
              stationId,
              kotNumber: `KOT-${orderNumber.slice(-6)}${suffixPart}`,
              idempotencyKey: `kot:${order.id}:${stationId ?? "default"}`,
              status: "NEW",
              itemsSnapshot: stItems.map((ci) => ({
                orderItemId: ci.id,
                productId: ci.productId,
                name: ci.productNameSnapshot,
                quantity: ci.quantity,
                notes: ci.kitchenNotes,
                status: "NEW",
              })),
            },
          });
        }
      }

      if (dto.tableId) {
        await tx.diningTable.updateMany({
          where: { id: dto.tableId, outletId: dto.outletId },
          data: { status: "OCCUPIED" },
        });
      }

      const fullOrder = await tx.order.findFirstOrThrow({
        where: { id: order.id },
        include: {
          items: true,
          kots: {
            include: {
              station: { select: { id: true, name: true, code: true } },
              order: {
                select: {
                  id: true,
                  orderNumber: true,
                  orderType: true,
                  table: { select: { tableNumber: true, sectionName: true } },
                },
              },
            },
          },
        },
      });

      return { order: fullOrder, idempotentReplay: false };
    });

    if (!result.idempotentReplay) {
      for (const kot of result.order.kots) {
        this.kitchenGateway?.emitKotCreated(
          user.tenantId,
          dto.outletId,
          kot.stationId,
          kot,
        );
      }
      await this.auditLog.record({
        tenantId: user.tenantId,
        outletId: dto.outletId,
        actorUserId: user.userId,
        action: "ORDER_CREATED",
        entityType: "order",
        entityId: result.order.id,
        afterState: {
          orderNumber: result.order.orderNumber,
          orderType: dto.orderType,
          itemCount: dto.items.length,
        },
        ipAddress,
      });
    }

    return result;
  }

  async setHoldStatus(
    user: AuthenticatedTenantUser,
    orderId: string,
    hold: boolean,
  ) {
    return withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const order = await tx.order.findFirst({ where: { id: orderId } });
      if (!order) throw new NotFoundException("Order not found.");
      this.assertOutletAccess(user, order.outletId);

      return tx.order.update({
        where: { id: orderId },
        data: { status: hold ? "HELD" : "OPEN" },
      });
    });
  }

  async finalizeBill(
    user: AuthenticatedTenantUser,
    orderId: string,
    dto: FinalizeBillDto,
    ipAddress?: string,
  ) {
    if ((dto.discountRupees ?? 0) < 0 || (dto.discountPercent ?? 0) < 0) {
      throw new BadRequestException("Discount values cannot be negative.");
    }
    if ((dto.discountPercent ?? 0) > 100) {
      throw new BadRequestException("Percentage discount cannot exceed 100%.");
    }

    const finalized = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId },
        include: {
          outlet: true,
          bill: true,
          items: { where: { status: "ACTIVE" } },
        },
      });
      if (!order) throw new NotFoundException("Order not found.");
      this.assertOutletAccess(user, order.outletId);

      // Idempotent if bill already finalized for this order
      if (order.bill) {
        return { bill: order.bill, idempotentReplay: true };
      }

      if (order.items.length === 0) {
        throw new BadRequestException("Cannot finalize bill for an order with no active items.");
      }

      const productIds = Array.from(new Set(order.items.map((i) => i.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: productIds } },
        include: { taxGroup: true },
      });
      const prodById = new Map(products.map((p) => [p.id, p]));

      const rawSubtotalPaise = order.items.reduce(
        (sum, item) => sum + item.unitPricePaise * item.quantity,
        0,
      );

      // Support both PERCENT (%) and fixed AMOUNT (₹) discounts with exact integer-paise rounding
      let discountPaise = 0;
      if (dto.discountType === "PERCENT" || (dto.discountPercent !== undefined && dto.discountPercent > 0)) {
        const pct = dto.discountPercent ?? 0;
        if (pct < 0 || pct > 100) {
          throw new BadRequestException("Percentage discount must be between 0% and 100%.");
        }
        discountPaise = Math.round((rawSubtotalPaise * pct) / 100);
      } else {
        discountPaise = rupeesToPaise(dto.discountRupees ?? 0);
      }

      if (discountPaise > rawSubtotalPaise) {
        throw new BadRequestException("Discount cannot exceed eligible bill subtotal.");
      }

      let discountActorId: string | null = null;
      if (discountPaise > 0) {
        if (!dto.discountReason || dto.discountReason.trim().length < 3) {
          throw new BadRequestException({
            code: "DISCOUNT_REASON_REQUIRED",
            message: "A discount reason (min 3 characters) is required.",
          });
        }
        const discountPct = (discountPaise / rawSubtotalPaise) * 100;
        if (discountPct > user.maxDiscountPct) {
          if (!dto.managerOverridePin) {
            throw new ForbiddenException({
              code: "MANAGER_PIN_REQUIRED_FOR_DISCOUNT",
              message: `Discount ${discountPct.toFixed(1)}% exceeds your role cap (${user.maxDiscountPct}%). Manager PIN required.`,
            });
          }
          discountActorId = await this.verifyManagerOverridePin(
            tx,
            user.tenantId,
            order.outletId,
            dto.managerOverridePin,
          );
        } else {
          discountActorId = user.userId;
        }
      }

      // Compute exact integer-paise GST per line with proportional pre-tax discount
      const taxTotalsByComponent = new Map<string, { name: string; ratePct: number; amountPaise: number }>();
      let totalTaxablePaise = 0;
      let totalTaxPaise = 0;
      let remainingDiscountPaise = discountPaise;

      order.items.forEach((item, idx) => {
        const lineBasePaise = item.unitPricePaise * item.quantity;
        const isLast = idx === order.items.length - 1;
        const lineDiscountPaise = isLast
          ? remainingDiscountPaise
          : Math.round((discountPaise * lineBasePaise) / rawSubtotalPaise);
        remainingDiscountPaise -= lineDiscountPaise;

        const prod = prodById.get(item.productId);
        const components =
          (prod?.taxGroup?.components as unknown as TaxComponentInput[]) ?? [];
        const taxRes = calculateGst({
          amountRupees: paiseToRupees(lineBasePaise),
          discountRupees: paiseToRupees(lineDiscountPaise),
          isTaxInclusive: prod?.taxGroup?.isInclusive ?? false,
          components,
        });

        totalTaxablePaise += taxRes.taxablePaise;
        totalTaxPaise += taxRes.taxTotalPaise;

        for (const comp of taxRes.breakdown) {
          const key = `${comp.name}:${comp.ratePct}`;
          const prev = taxTotalsByComponent.get(key);
          taxTotalsByComponent.set(key, {
            name: comp.name,
            ratePct: comp.ratePct,
            amountPaise: (prev?.amountPaise ?? 0) + comp.amountPaise,
          });
        }
      });

      const exactGrossPaise = totalTaxablePaise + totalTaxPaise;
      const { roundOffPaise, payablePaise } = calculateRoundOffPaise(exactGrossPaise);

      // Atomic concurrency-safe invoice sequence allocation
      const invoiceNumber = await this.allocateInvoiceNumber(
        tx,
        user.tenantId,
        order.outletId,
        order.outlet.code,
      );

      const taxBreakdown = Array.from(taxTotalsByComponent.values()).map((c) => ({
        ...c,
        amountRupees: paiseToRupees(c.amountPaise),
      }));

      const bill = await tx.bill.create({
        data: {
          tenantId: user.tenantId,
          outletId: order.outletId,
          orderId: order.id,
          invoiceNumber,
          offlineBillRef: dto.offlineBillRef ?? order.offlineRef ?? null,
          subtotalPaise: totalTaxablePaise,
          discountPaise,
          discountReason: dto.discountReason?.trim() ?? null,
          discountBy: discountActorId,
          taxTotalPaise: totalTaxPaise,
          taxBreakdown,
          roundOffPaise,
          grandTotalPaise: payablePaise,
          grandTotal: paiseToRupees(payablePaise),
          status: "UNPAID",
          isDemo: order.isDemo,
        },
      });

      if (order.tableId) {
        await tx.diningTable.updateMany({
          where: { id: order.tableId },
          data: { status: "BILLED" },
        });
      }

      // Phase 6.2: Automatic idempotent FEFO recipe & packaging deduction inside the same transaction
      if (this.recipesService) {
        await this.recipesService.deductForBillInTx(tx, {
          tenantId: user.tenantId,
          outletId: order.outletId,
          billId: bill.id,
          orderType: order.orderType,
          items: order.items
            .filter((i) => i.status === "ACTIVE")
            .map((i) => ({
              productId: i.productId,
              variantId: i.variantId,
              quantity: i.quantity,
            })),
          actorUserId: user.userId,
        });
      }

      return { bill, idempotentReplay: false };
    });

    if (!finalized.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        outletId: finalized.bill.outletId,
        actorUserId: user.userId,
        action: "BILL_FINALIZED",
        entityType: "bill",
        entityId: finalized.bill.id,
        afterState: {
          invoiceNumber: finalized.bill.invoiceNumber,
          grandTotalPaise: finalized.bill.grandTotalPaise,
          discountPaise: finalized.bill.discountPaise,
        },
        ipAddress,
      });
    }

    return {
      ...finalized,
      bill: {
        ...finalized.bill,
        subtotalRupees: paiseToRupees(finalized.bill.subtotalPaise),
        discountRupees: paiseToRupees(finalized.bill.discountPaise),
        taxTotalRupees: paiseToRupees(finalized.bill.taxTotalPaise),
        roundOffRupees: paiseToRupees(finalized.bill.roundOffPaise),
        grandTotalRupees: paiseToRupees(finalized.bill.grandTotalPaise),
      },
    };
  }

  /**
   * Captures full, partial, split, or failed payment with idempotency protection.
   * CRITICAL: Never treats unverified UPI/Card payments (PENDING_CONFIRMATION,
   * OFFLINE_RECORDED, FAILED) as settled revenue.
   */
  async capturePayment(
    user: AuthenticatedTenantUser,
    billId: string,
    dto: CapturePaymentDto,
    ipAddress?: string,
  ) {
    const amountPaise = rupeesToPaise(dto.amountRupees);

    // Default verification status: CASH -> MANUAL_CONFIRMED; UPI/CARD -> PENDING_CONFIRMATION unless explicitly confirmed
    const verificationStatus =
      dto.verificationStatus ??
      (dto.method === "CASH" ? "MANUAL_CONFIRMED" : "PENDING_CONFIRMATION");

    const result = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      // Idempotency check
      const existingPayment = await tx.payment.findFirst({
        where: { idempotencyKey: dto.idempotencyKey },
      });
      if (existingPayment) {
        const bill = await tx.bill.findFirstOrThrow({
          where: { id: existingPayment.billId },
          include: { payments: true },
        });
        return { payment: existingPayment, bill, idempotentReplay: true };
      }

      const bill = await tx.bill.findFirst({
        where: { id: billId },
        include: { payments: true, order: true },
      });
      if (!bill) throw new NotFoundException("Bill not found.");
      this.assertOutletAccess(user, bill.outletId);

      if (bill.status === "VOIDED" || bill.status === "REFUNDED") {
        throw new ConflictException({
          code: "BILL_NOT_PAYABLE",
          message: `Cannot capture payment on a ${bill.status} bill.`,
        });
      }

      const payment = await tx.payment.create({
        data: {
          tenantId: user.tenantId,
          outletId: bill.outletId,
          billId: bill.id,
          shiftId: dto.shiftId ?? bill.order.shiftId ?? null,
          method: dto.method,
          verificationStatus,
          amountPaise,
          amount: paiseToRupees(amountPaise),
          referenceNumber: dto.referenceNumber?.trim() ?? null,
          idempotencyKey: dto.idempotencyKey,
        },
      });

      const allPayments = [...bill.payments, payment];
      const confirmedPaidPaise = allPayments
        .filter((p) => CONFIRMED_PAYMENT_STATUSES.has(p.verificationStatus))
        .reduce((sum, p) => sum + p.amountPaise, 0);

      let nextBillStatus = bill.status;
      if (confirmedPaidPaise >= bill.grandTotalPaise) {
        nextBillStatus = "PAID";
      } else if (confirmedPaidPaise > 0) {
        nextBillStatus = "PARTIAL";
      }

      const updatedBill = await tx.bill.update({
        where: { id: bill.id },
        data: { status: nextBillStatus },
        include: { payments: true },
      });

      if (nextBillStatus === "PAID") {
        await tx.order.update({
          where: { id: bill.orderId },
          data: { status: "COMPLETED" },
        });
        if (bill.order.tableId) {
          await tx.diningTable.updateMany({
            where: { id: bill.order.tableId },
            data: { status: "AVAILABLE" },
          });
        }
      }

      return { payment, bill: updatedBill, idempotentReplay: false };
    });

    if (!result.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        outletId: result.bill.outletId,
        actorUserId: user.userId,
        action: "PAYMENT_RECORDED",
        entityType: "payment",
        entityId: result.payment.id,
        afterState: {
          billId,
          method: dto.method,
          verificationStatus,
          amountPaise,
          billStatus: result.bill.status,
        },
        ipAddress,
      });
    }

    return result;
  }

  async voidBill(
    user: AuthenticatedTenantUser,
    billId: string,
    dto: VoidBillDto,
    ipAddress?: string,
  ) {
    const voided = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const bill = await tx.bill.findFirst({
        where: { id: billId },
        include: { payments: true },
      });
      if (!bill) throw new NotFoundException("Bill not found.");
      this.assertOutletAccess(user, bill.outletId);

      const confirmedPaid = bill.payments
        .filter((p) => CONFIRMED_PAYMENT_STATUSES.has(p.verificationStatus))
        .reduce((s, p) => s + p.amountPaise, 0);
      if (confirmedPaid > 0) {
        throw new ConflictException({
          code: "USE_REFUND_FOR_PAID_BILL",
          message: "Cannot void a bill with confirmed payments. Issue a refund instead.",
        });
      }

      let approverId = user.userId;
      if (!user.permissions.includes(PERMISSIONS.POS_BILL_VOID)) {
        if (!dto.managerOverridePin) {
          throw new ForbiddenException({
            code: "MANAGER_PIN_REQUIRED_FOR_VOID",
            message: "Manager PIN override required to void this bill.",
          });
        }
        approverId = await this.verifyManagerOverridePin(
          tx,
          user.tenantId,
          bill.outletId,
          dto.managerOverridePin,
        );
      }

      const updated = await tx.bill.update({
        where: { id: billId },
        data: {
          status: "VOIDED",
          voidReason: dto.reason.trim(),
          voidedBy: approverId,
          voidedAt: new Date(),
        },
      });

      await tx.order.update({
        where: { id: bill.orderId },
        data: { status: "CANCELLED" },
      });

      // Phase 6.2: Compensating stock movement (or wastage if food already prepared)
      if (this.recipesService) {
        await this.recipesService.reverseForVoidedBillInTx(tx, {
          tenantId: user.tenantId,
          outletId: bill.outletId,
          billId: bill.id,
          reason: dto.reason.trim(),
          actorUserId: approverId,
          foodAlreadyPrepared: dto.foodAlreadyPrepared ?? false,
        });
      }

      return { updated, approverId };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: voided.updated.outletId,
      actorUserId: user.userId,
      action: "BILL_VOIDED",
      entityType: "bill",
      entityId: billId,
      afterState: { reason: dto.reason.trim(), approvedBy: voided.approverId },
      ipAddress,
    });

    return voided.updated;
  }

  async refundBill(
    user: AuthenticatedTenantUser,
    billId: string,
    dto: RefundBillDto,
    ipAddress?: string,
  ) {
    const amountPaise = rupeesToPaise(dto.amountRupees);

    const refunded = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const bill = await tx.bill.findFirst({
        where: { id: billId },
        include: { payments: true, refunds: true },
      });
      if (!bill) throw new NotFoundException("Bill not found.");
      this.assertOutletAccess(user, bill.outletId);

      const confirmedPaidPaise = bill.payments
        .filter((p) => CONFIRMED_PAYMENT_STATUSES.has(p.verificationStatus))
        .reduce((s, p) => s + p.amountPaise, 0);
      const alreadyRefundedPaise = bill.refunds.reduce((s, r) => s + r.amountPaise, 0);
      const refundablePaise = confirmedPaidPaise - alreadyRefundedPaise;

      if (amountPaise > refundablePaise) {
        throw new BadRequestException({
          code: "REFUND_EXCEEDS_PAID_AMOUNT",
          message: `Maximum refundable amount is ₹${paiseToRupees(refundablePaise).toFixed(2)}.`,
        });
      }

      let approverId = user.userId;
      if (!user.permissions.includes(PERMISSIONS.POS_BILL_REFUND)) {
        if (!dto.managerOverridePin) {
          throw new ForbiddenException({
            code: "MANAGER_PIN_REQUIRED_FOR_REFUND",
            message: "Manager PIN override required to issue a refund.",
          });
        }
        approverId = await this.verifyManagerOverridePin(
          tx,
          user.tenantId,
          bill.outletId,
          dto.managerOverridePin,
        );
      }

      const refund = await tx.refund.create({
        data: {
          tenantId: user.tenantId,
          outletId: bill.outletId,
          billId: bill.id,
          paymentId: dto.paymentId ?? null,
          amountPaise,
          amount: paiseToRupees(amountPaise),
          method: dto.method,
          reason: dto.reason.trim(),
          approvedBy: approverId,
          processedBy: user.userId,
        },
      });

      const totalRefundedPaise = alreadyRefundedPaise + amountPaise;
      if (totalRefundedPaise >= confirmedPaidPaise) {
        await tx.bill.update({
          where: { id: bill.id },
          data: { status: "REFUNDED" },
        });
      }

      return { refund, outletId: bill.outletId, approverId };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: refunded.outletId,
      actorUserId: user.userId,
      action: "BILL_REFUNDED",
      entityType: "refund",
      entityId: refunded.refund.id,
      afterState: {
        billId,
        amountPaise,
        method: dto.method,
        reason: dto.reason.trim(),
        approvedBy: refunded.approverId,
      },
      ipAddress,
    });

    return refunded.refund;
  }

  /**
   * Splits an unfinalized OPEN/HELD order into two separate orders by moving
   * selected active items into a new order. Transactional & idempotent.
   */
  async splitOrder(
    user: AuthenticatedTenantUser,
    sourceOrderId: string,
    dto: SplitOrderDto,
    ipAddress?: string,
  ) {
    if (!dto.itemIds || dto.itemIds.length === 0) {
      throw new BadRequestException({
        code: "SPLIT_ITEMS_REQUIRED",
        message: "Select at least one item to split into a new bill.",
      });
    }

    const result = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      // Idempotency check
      const existingSplit = await tx.order.findFirst({
        where: { idempotencyKey: dto.idempotencyKey },
        include: { items: true },
      });
      if (existingSplit) {
        const sourceOrder = await tx.order.findFirstOrThrow({
          where: { id: sourceOrderId },
          include: { items: true },
        });
        return { sourceOrder, newOrder: existingSplit, idempotentReplay: true };
      }

      const source = await tx.order.findFirst({
        where: { id: sourceOrderId },
        include: {
          bill: true,
          items: { where: { status: "ACTIVE" } },
        },
      });
      if (!source) throw new NotFoundException("Source order not found.");
      this.assertOutletAccess(user, source.outletId);

      if (source.bill) {
        throw new ConflictException({
          code: "CANNOT_SPLIT_FINALIZED_BILL",
          message: "Cannot split an order after its bill has been finalized.",
        });
      }
      if (source.status !== "OPEN" && source.status !== "HELD") {
        throw new ConflictException({
          code: "ORDER_NOT_SPLITTABLE",
          message: `Order in status ${source.status} cannot be split.`,
        });
      }

      const requestedSet = new Set(dto.itemIds);
      const validIds = source.items
        .map((i) => i.id)
        .filter((id) => requestedSet.has(id));

      if (validIds.length === 0 || validIds.length >= source.items.length) {
        throw new BadRequestException({
          code: "INVALID_SPLIT_SELECTION",
          message:
            "Split must move at least one item and leave at least one item on the original order.",
        });
      }

      const newOrder = await tx.order.create({
        data: {
          tenantId: user.tenantId,
          outletId: source.outletId,
          shiftId: source.shiftId,
          tableId: source.tableId,
          orderNumber: `${source.orderNumber}-S`,
          idempotencyKey: dto.idempotencyKey,
          orderType: source.orderType,
          source: source.source,
          status: source.status,
          notes: `Split from ${source.orderNumber}`,
          isDemo: source.isDemo,
          createdBy: user.userId,
        },
      });

      await tx.orderItem.updateMany({
        where: { id: { in: validIds }, orderId: source.id },
        data: { orderId: newOrder.id },
      });

      const [updatedSource, populatedNew] = await Promise.all([
        tx.order.findFirstOrThrow({
          where: { id: source.id },
          include: { items: true },
        }),
        tx.order.findFirstOrThrow({
          where: { id: newOrder.id },
          include: { items: true },
        }),
      ]);

      return {
        sourceOrder: updatedSource,
        newOrder: populatedNew,
        idempotentReplay: false,
      };
    });

    if (!result.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        outletId: result.sourceOrder.outletId,
        actorUserId: user.userId,
        action: "ORDER_SPLIT",
        entityType: "order",
        entityId: result.sourceOrder.id,
        afterState: {
          newOrderId: result.newOrder.id,
          movedItemIds: dto.itemIds,
        },
        ipAddress,
      });
    }

    return result;
  }

  /**
   * Merges one or more unfinalized OPEN/HELD orders into a target order in the same outlet.
   * Never hard-deletes merged source orders; marks them CANCELLED with an audit trail.
   */
  async mergeOrders(
    user: AuthenticatedTenantUser,
    dto: MergeOrdersDto,
    ipAddress?: string,
  ) {
    const uniqueSources = Array.from(
      new Set((dto.sourceOrderIds ?? []).filter((id) => id !== dto.targetOrderId)),
    );
    if (uniqueSources.length === 0) {
      throw new BadRequestException({
        code: "MERGE_SOURCES_REQUIRED",
        message: "Provide at least one distinct source order to merge into the target order.",
      });
    }

    const merged = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const target = await tx.order.findFirst({
        where: { id: dto.targetOrderId },
        include: { bill: true },
      });
      if (!target) throw new NotFoundException("Target order not found.");
      this.assertOutletAccess(user, target.outletId);

      if (target.bill) {
        throw new ConflictException({
          code: "CANNOT_MERGE_FINALIZED_BILL",
          message: "Cannot merge into an order that already has a finalized bill.",
        });
      }

      const sources = await tx.order.findMany({
        where: { id: { in: uniqueSources } },
        include: { bill: true },
      });
      if (sources.length !== uniqueSources.length) {
        throw new NotFoundException("One or more source orders were not found.");
      }

      for (const src of sources) {
        if (src.outletId !== target.outletId) {
          throw new ForbiddenException({
            code: "CROSS_OUTLET_MERGE_FORBIDDEN",
            message: "Cannot merge orders belonging to different outlets.",
          });
        }
        if (src.bill) {
          throw new ConflictException({
            code: "CANNOT_MERGE_FINALIZED_BILL",
            message: `Order ${src.orderNumber} already has a finalized bill and cannot be merged.`,
          });
        }
        if (src.status !== "OPEN" && src.status !== "HELD") {
          throw new ConflictException({
            code: "ORDER_NOT_MERGEABLE",
            message: `Order ${src.orderNumber} in status ${src.status} cannot be merged.`,
          });
        }
      }

      // Move all active items onto target order
      await tx.orderItem.updateMany({
        where: { orderId: { in: uniqueSources }, status: "ACTIVE" },
        data: { orderId: target.id },
      });

      // Mark merged source orders CANCELLED (never hard-deleted) & release unused tables
      for (const src of sources) {
        await tx.order.update({
          where: { id: src.id },
          data: {
            status: "CANCELLED",
            notes: `Merged into ${target.orderNumber}`,
          },
        });
        if (src.tableId && src.tableId !== target.tableId) {
          await tx.diningTable.updateMany({
            where: { id: src.tableId },
            data: { status: "AVAILABLE" },
          });
        }
      }

      return tx.order.findFirstOrThrow({
        where: { id: target.id },
        include: { items: true },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: merged.outletId,
      actorUserId: user.userId,
      action: "ORDERS_MERGED",
      entityType: "order",
      entityId: merged.id,
      afterState: { mergedSourceOrderIds: uniqueSources },
      ipAddress,
    });

    return merged;
  }

  /**
   * Appends new items to an existing OPEN/HELD order without duplicating the order or resending old KOTs.
   */
  async addOrderItems(
    user: AuthenticatedTenantUser,
    orderId: string,
    dto: AddOrderItemsDto,
    ipAddress?: string,
  ) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId },
        include: { bill: true },
      });
      if (!order) throw new NotFoundException("Order not found.");
      this.assertOutletAccess(user, order.outletId);
      if (order.bill) {
        throw new ConflictException("Cannot add items to an already finalized bill.");
      }
      if (order.status !== "OPEN" && order.status !== "HELD") {
        throw new ConflictException(`Cannot add items to an order in status ${order.status}.`);
      }

      const productIds = Array.from(new Set(dto.items.map((i) => i.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: productIds }, deletedAt: null },
        include: {
          taxGroup: true,
          outletOverrides: { where: { outletId: order.outletId } },
        },
      });
      const productById = new Map(products.map((p) => [p.id, p]));

      for (const itemInput of dto.items) {
        const product = productById.get(itemInput.productId);
        if (!product) {
          throw new NotFoundException(`Product ${itemInput.productId} not found.`);
        }
        const override = product.outletOverrides[0];
        if (override && !override.isAvailable) {
          throw new ConflictException({
            code: "PRODUCT_OUT_OF_STOCK",
            message: "Product is currently marked Out of Stock.",
          });
        }
        const unitPricePaise = override?.priceOverridePaise ?? product.basePricePaise;
        const grossLinePaise = unitPricePaise * itemInput.quantity;
        const components =
          (product.taxGroup?.components as unknown as TaxComponentInput[]) ?? [];
        const taxCalc = calculateGst({
          amountRupees: paiseToRupees(grossLinePaise),
          isTaxInclusive: product.taxGroup?.isInclusive ?? false,
          components,
        });
        const nameMap = product.nameI18n as Record<string, string>;
        const snapshotName = nameMap["en-IN"] ?? Object.values(nameMap)[0] ?? "Item";

        await tx.orderItem.create({
          data: {
            tenantId: user.tenantId,
            orderId: order.id,
            productId: product.id,
            variantId: itemInput.variantId ?? null,
            productNameSnapshot: snapshotName,
            quantity: itemInput.quantity,
            unitPricePaise,
            taxPaise: taxCalc.taxTotalPaise,
            lineTotalPaise: taxCalc.grossTotalPaise,
            kitchenNotes: itemInput.kitchenNotes?.trim() ?? null,
          },
        });
      }

      return tx.order.findFirstOrThrow({
        where: { id: order.id },
        include: { items: true, kots: true, table: true },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: updated.outletId,
      actorUserId: user.userId,
      action: "ORDER_ITEMS_ADDED",
      entityType: "order",
      entityId: orderId,
      afterState: { addedCount: dto.items.length },
      ipAddress,
    });

    return updated;
  }

  /**
   * Explicitly dispatches KOTs ONLY for active order items that have NOT yet been sent to the kitchen.
   * Guarantees zero duplicate KOTs on resume, retry, or payment completion.
   */
  async dispatchKotForOrder(
    user: AuthenticatedTenantUser,
    orderId: string,
    ipAddress?: string,
  ) {
    const dispatched = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId },
        include: {
          items: { where: { status: "ACTIVE" } },
          kots: true,
        },
      });
      if (!order) throw new NotFoundException("Order not found.");
      this.assertOutletAccess(user, order.outletId);

      // Collect orderItemIds already present in non-cancelled KOT snapshots
      const alreadyDispatchedItemIds = new Set<string>();
      for (const kot of order.kots) {
        if (kot.status === "CANCELLED") continue;
        const snap = Array.isArray(kot.itemsSnapshot)
          ? (kot.itemsSnapshot as Array<{ orderItemId?: string }>)
          : [];
        for (const s of snap) {
          if (s.orderItemId) alreadyDispatchedItemIds.add(s.orderItemId);
        }
      }

      const pendingItems = order.items.filter(
        (item) => !alreadyDispatchedItemIds.has(item.id),
      );

      if (pendingItems.length === 0) {
        return {
          outletId: order.outletId,
          orderId: order.id,
          dispatchedKots: [],
          alreadyDispatched: true,
        };
      }

      const productIds = Array.from(new Set(pendingItems.map((i) => i.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, kitchenStationId: true },
      });
      const stationByProduct = new Map(products.map((p) => [p.id, p.kitchenStationId]));

      const itemsByStation = new Map<string | null, typeof pendingItems>();
      for (const ci of pendingItems) {
        const stId = stationByProduct.get(ci.productId) ?? null;
        const list = itemsByStation.get(stId) ?? [];
        list.push(ci);
        itemsByStation.set(stId, list);
      }

      const batchNum = order.kots.length + 1;
      const createdKots = [];
      let stationIdx = 1;
      for (const [stationId, stItems] of itemsByStation.entries()) {
        const suffixPart = itemsByStation.size > 1 ? `-S${stationIdx++}` : "";
        const itemKeyPart = stItems.map((i) => i.id.slice(0, 6)).sort().join(",");
        const kot = await tx.kot.create({
          data: {
            tenantId: user.tenantId,
            outletId: order.outletId,
            orderId: order.id,
            stationId,
            kotNumber: `KOT-${order.orderNumber.slice(-6)}-B${batchNum}${suffixPart}`,
            idempotencyKey: `kot:${order.id}:${stationId ?? "default"}:${itemKeyPart}`,
            status: "NEW",
            itemsSnapshot: stItems.map((ci) => ({
              orderItemId: ci.id,
              productId: ci.productId,
              name: ci.productNameSnapshot,
              quantity: ci.quantity,
              notes: ci.kitchenNotes,
              status: "NEW",
            })),
          },
          include: {
            station: { select: { id: true, name: true, code: true } },
            order: {
              select: {
                id: true,
                orderNumber: true,
                orderType: true,
                table: { select: { tableNumber: true, sectionName: true } },
              },
            },
          },
        });
        createdKots.push(kot);
      }

      return {
        outletId: order.outletId,
        orderId: order.id,
        dispatchedKots: createdKots,
        alreadyDispatched: false,
      };
    });

    for (const kot of dispatched.dispatchedKots) {
      this.kitchenGateway?.emitKotCreated(
        user.tenantId,
        dispatched.outletId,
        kot.stationId,
        kot,
      );
    }

    if (dispatched.dispatchedKots.length > 0) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        outletId: dispatched.outletId,
        actorUserId: user.userId,
        action: "KOT_DISPATCHED",
        entityType: "order",
        entityId: orderId,
        afterState: {
          kotCount: dispatched.dispatchedKots.length,
          kotNumbers: dispatched.dispatchedKots.map((k) => k.kotNumber),
        },
        ipAddress,
      });
    }

    return dispatched;
  }

  /**
   * Cancels an unfinalized OPEN/HELD order with mandatory reason and immutable audit record.
   * Never deletes finalized bills.
   */
  async cancelOrder(
    user: AuthenticatedTenantUser,
    orderId: string,
    dto: CancelOrderDto,
    ipAddress?: string,
  ) {
    const reason = dto.reason.trim();
    if (reason.length < 3) {
      throw new BadRequestException("A deletion/cancellation reason (min 3 characters) is required.");
    }

    const cancelled = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId },
        include: { bill: true },
      });
      if (!order) throw new NotFoundException("Order not found.");
      this.assertOutletAccess(user, order.outletId);

      if (order.bill) {
        throw new ConflictException({
          code: "CANNOT_DELETE_FINALIZED_ORDER",
          message: "Cannot delete an order that already has a finalized bill. Use Void or Refund.",
        });
      }

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          status: "CANCELLED",
          notes: `Cancelled: ${reason}`,
        },
      });

      await tx.kot.updateMany({
        where: { orderId, status: { notIn: ["SERVED", "CANCELLED"] } },
        data: { status: "CANCELLED" },
      });

      if (order.tableId) {
        await tx.diningTable.updateMany({
          where: { id: order.tableId },
          data: { status: "AVAILABLE" },
        });
      }

      return updated;
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: cancelled.outletId,
      actorUserId: user.userId,
      action: "HELD_ORDER_DELETED",
      entityType: "order",
      entityId: orderId,
      afterState: { orderNumber: cancelled.orderNumber, reason },
      ipAddress,
    });

    return cancelled;
  }

  /**
   * Post-billing item replacement with automatic financial delta reconciliation
   * (additional payment if replacement costs more, partial refund if it costs less)
   * and recipe stock adjustment.
   */
  async replaceBillItem(
    user: AuthenticatedTenantUser,
    billId: string,
    dto: ReplaceBillItemDto,
    ipAddress?: string,
  ) {
    const result = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const bill = await tx.bill.findFirst({
        where: { id: billId },
        include: {
          order: { include: { items: true } },
          payments: true,
          refunds: true,
        },
      });
      if (!bill) throw new NotFoundException("Bill not found.");
      this.assertOutletAccess(user, bill.outletId);

      if (bill.status === "VOIDED" || bill.status === "REFUNDED") {
        throw new ConflictException("Cannot replace items on a voided or fully refunded bill.");
      }

      let approverId = user.userId;
      if (!user.permissions.includes(PERMISSIONS.POS_BILL_VOID)) {
        if (!dto.managerOverridePin) {
          throw new ForbiddenException({
            code: "MANAGER_PIN_REQUIRED_FOR_REPLACEMENT",
            message: "Manager PIN override required to replace an item on a finalized bill.",
          });
        }
        approverId = await this.verifyManagerOverridePin(
          tx,
          user.tenantId,
          bill.outletId,
          dto.managerOverridePin,
        );
      }

      const removedItem = bill.order.items.find(
        (i) => i.id === dto.removedOrderItemId && i.status === "ACTIVE",
      );
      if (!removedItem) {
        throw new NotFoundException("Original active order item not found on this bill.");
      }

      const replacementProd = await tx.product.findFirst({
        where: { id: dto.replacementProductId, deletedAt: null },
        include: {
          taxGroup: true,
          outletOverrides: { where: { outletId: bill.outletId } },
        },
      });
      if (!replacementProd) {
        throw new NotFoundException("Replacement product not found.");
      }

      const override = replacementProd.outletOverrides[0];
      if (override && !override.isAvailable) {
        throw new ConflictException("Replacement product is currently Out of Stock.");
      }

      const replUnitPricePaise = override?.priceOverridePaise ?? replacementProd.basePricePaise;
      const replGrossPaise = replUnitPricePaise * dto.replacementQuantity;
      const components =
        (replacementProd.taxGroup?.components as unknown as TaxComponentInput[]) ?? [];
      const replTax = calculateGst({
        amountRupees: paiseToRupees(replGrossPaise),
        isTaxInclusive: replacementProd.taxGroup?.isInclusive ?? false,
        components,
      });

      const oldTotalPaise = removedItem.lineTotalPaise;
      const newTotalPaise = replTax.grossTotalPaise;
      const deltaPaise = newTotalPaise - oldTotalPaise;

      // Mark old item CANCELLED (immutable audit trail) and create replacement item
      await tx.orderItem.update({
        where: { id: removedItem.id },
        data: { status: "CANCELLED" },
      });

      const nameMap = replacementProd.nameI18n as Record<string, string>;
      const replName = nameMap["en-IN"] ?? Object.values(nameMap)[0] ?? "Replacement";

      const newOrderItem = await tx.orderItem.create({
        data: {
          tenantId: user.tenantId,
          orderId: bill.orderId,
          productId: replacementProd.id,
          productNameSnapshot: replName,
          quantity: dto.replacementQuantity,
          unitPricePaise: replUnitPricePaise,
          taxPaise: replTax.taxTotalPaise,
          lineTotalPaise: newTotalPaise,
          kitchenNotes: `Replaced ${removedItem.productNameSnapshot}: ${dto.reason.trim()}`,
        },
      });

      let settlementType: "EVEN_EXCHANGE" | "ADDITIONAL_PAYMENT" | "PARTIAL_REFUND" =
        "EVEN_EXCHANGE";
      let settlementAmountPaise = 0;

      if (deltaPaise > 0) {
        settlementType = "ADDITIONAL_PAYMENT";
        settlementAmountPaise = deltaPaise;
        await tx.payment.create({
          data: {
            tenantId: user.tenantId,
            outletId: bill.outletId,
            billId: bill.id,
            shiftId: bill.order.shiftId ?? null,
            method: dto.paymentMethod,
            verificationStatus: "MANUAL_CONFIRMED",
            amountPaise: deltaPaise,
            amount: paiseToRupees(deltaPaise),
            referenceNumber: `REPLACEMENT:${newOrderItem.id.slice(0, 8)}`,
            idempotencyKey: `repl-pay:${bill.id}:${removedItem.id}:${newOrderItem.id}`,
          },
        });
      } else if (deltaPaise < 0) {
        settlementType = "PARTIAL_REFUND";
        settlementAmountPaise = Math.abs(deltaPaise);
        await tx.refund.create({
          data: {
            tenantId: user.tenantId,
            outletId: bill.outletId,
            billId: bill.id,
            amountPaise: settlementAmountPaise,
            amount: paiseToRupees(settlementAmountPaise),
            method: dto.paymentMethod,
            reason: `Item replacement (${removedItem.productNameSnapshot} → ${replName}): ${dto.reason.trim()}`,
            processedBy: user.userId,
            approvedBy: approverId,
          },
        });
      }

      // Inventory reconciliation: reverse removed item (or log prepared wastage) & deduct replacement item
      if (this.recipesService) {
        await this.recipesService.reverseForVoidedBillInTx(tx, {
          tenantId: user.tenantId,
          outletId: bill.outletId,
          billId: bill.id,
          foodAlreadyPrepared: dto.foodAlreadyPrepared ?? false,
          reason: `Item replaced: ${dto.reason.trim()}`,
          actorUserId: approverId,
        });
        await this.recipesService.deductForBillInTx(tx, {
          tenantId: user.tenantId,
          outletId: bill.outletId,
          billId: `${bill.id}:repl-add:${newOrderItem.id}`,
          orderType: bill.order.orderType,
          items: [
            {
              productId: replacementProd.id,
              quantity: dto.replacementQuantity,
            },
          ],
          actorUserId: approverId,
        });
      }

      return {
        billId: bill.id,
        outletId: bill.outletId,
        removedItem: {
          id: removedItem.id,
          name: removedItem.productNameSnapshot,
          totalRupees: paiseToRupees(oldTotalPaise),
        },
        replacementItem: {
          id: newOrderItem.id,
          name: replName,
          quantity: dto.replacementQuantity,
          totalRupees: paiseToRupees(newTotalPaise),
        },
        settlementType,
        settlementAmountRupees: paiseToRupees(settlementAmountPaise),
        approvedBy: approverId,
      };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: result.outletId,
      actorUserId: user.userId,
      action: "BILL_ITEM_REPLACED",
      entityType: "bill",
      entityId: billId,
      afterState: {
        removedItem: result.removedItem,
        replacementItem: result.replacementItem,
        settlementType: result.settlementType,
        settlementAmountRupees: result.settlementAmountRupees,
        reason: dto.reason.trim(),
        approvedBy: result.approvedBy,
      },
      ipAddress,
    });

    return result;
  }

  async listRecentOrders(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    return withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.order.findMany({
        where: { outletId },
        include: {
          table: { select: { id: true, tableNumber: true, sectionName: true } },
          items: true,
          kots: {
            select: {
              id: true,
              kotNumber: true,
              status: true,
              firedAt: true,
              itemsSnapshot: true,
            },
            orderBy: { firedAt: "asc" },
          },
          bill: { include: { payments: true, refunds: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
    );
  }
}
