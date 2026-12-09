import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import {
  calculateSmartReorderMicro,
  computeStockLineValuePaise,
  microUnitsToDisplay,
  parseBigIntStrict,
  serializeBigInts,
} from "@restaurant-os/utils";
import {
  buildCursorPage,
  normalizePageLimit,
} from "../common/pagination.util";
import { InventoryService } from "../inventory/inventory.service";
import { getIndianFinancialYear } from "../pos/pos-billing.service";
import { RecipesService } from "../recipes/recipes.service";
import { AuditLogService } from "../security/audit-log.service";
import type {
  CancelPurchaseOrderDto,
  CreateGrnDto,
  CreatePurchaseOrderDto,
  CreatePurchaseReturnDto,
  CreateSupplierDto,
  CreateSupplierInvoiceDto,
  MapSupplierItemDto,
  RecordSupplierPaymentDto,
} from "./procurement.dto";

@Injectable()
export class ProcurementService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly inventoryService: InventoryService,
    private readonly recipesService: RecipesService,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string): void {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "You are not authorized to access procurement for this outlet.",
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 1. Suppliers, Item Mapping, Price Comparisons & Supplier Ledger
  // ---------------------------------------------------------------------------

  async createSupplier(user: AuthenticatedTenantUser, dto: CreateSupplierDto) {
    const supplier = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const dup = await tx.supplier.findFirst({
          where: { tenantId: user.tenantId, code: dto.code.trim().toUpperCase() },
        });
        if (dup) {
          throw new ConflictException({
            code: "SUPPLIER_CODE_EXISTS",
            message: `Supplier code ${dto.code} already exists.`,
          });
        }
        return tx.supplier.create({
          data: {
            tenantId: user.tenantId,
            code: dto.code.trim().toUpperCase(),
            name: dto.name.trim(),
            contactName: dto.contactName?.trim() ?? null,
            phone: dto.phone?.trim() ?? null,
            email: dto.email?.trim() ?? null,
            gstin: dto.gstin?.trim().toUpperCase() ?? null,
            billingAddress: dto.billingAddress?.trim() ?? null,
            paymentTermsDays: dto.paymentTermsDays ?? 15,
            leadTimeDays: dto.leadTimeDays ?? 2,
          },
        });
      },
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "SUPPLIER_CREATED",
      entityType: "supplier",
      entityId: supplier.id,
      afterState: { code: supplier.code, name: supplier.name },
    });

    return serializeBigInts(supplier);
  }

  async listSuppliers(user: AuthenticatedTenantUser) {
    const suppliers = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const list = await tx.supplier.findMany({
          where: { tenantId: user.tenantId, isActive: true },
          include: {
            items: {
              include: {
                item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
              },
            },
            invoices: {
              select: { totalPaise: true, debitAdjustmentPaise: true, paidPaise: true },
            },
            _count: { select: { purchaseOrders: true, grns: true } },
          },
          orderBy: { name: "asc" },
        });

        return list.map((s) => {
          let totalBilledPaise = 0n;
          let totalDebitPaise = 0n;
          let totalPaidPaise = 0n;
          for (const inv of s.invoices) {
            totalBilledPaise += inv.totalPaise;
            totalDebitPaise += inv.debitAdjustmentPaise;
            totalPaidPaise += inv.paidPaise;
          }
          const outstandingPaise = totalBilledPaise - totalDebitPaise - totalPaidPaise;
          return {
            ...s,
            outstandingPaise: outstandingPaise > 0n ? outstandingPaise : 0n,
            totalBilledPaise,
            totalPaidPaise,
            totalDebitPaise,
          };
        });
      },
    );

    return serializeBigInts({ suppliers });
  }

  async mapSupplierItem(
    user: AuthenticatedTenantUser,
    supplierId: string,
    dto: MapSupplierItemDto,
  ) {
    const unitCost = parseBigIntStrict(dto.unitCostPaise, "unitCostPaise");
    const minOrder = dto.minOrderMicro
      ? parseBigIntStrict(dto.minOrderMicro, "minOrderMicro")
      : 0n;

    const mapped = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const existing = await tx.supplierItem.findFirst({
          where: { tenantId: user.tenantId, supplierId, itemId: dto.itemId },
        });
        const record = await tx.supplierItem.upsert({
          where: {
            tenantId_supplierId_itemId: {
              tenantId: user.tenantId,
              supplierId,
              itemId: dto.itemId,
            },
          },
          update: {
            supplierSku: dto.supplierSku?.trim() ?? undefined,
            lastUnitCostPaise: unitCost,
            isPreferred: dto.isPreferred ?? undefined,
            minOrderMicro: minOrder,
          },
          create: {
            tenantId: user.tenantId,
            supplierId,
            itemId: dto.itemId,
            supplierSku: dto.supplierSku?.trim() ?? null,
            lastUnitCostPaise: unitCost,
            isPreferred: dto.isPreferred ?? false,
            minOrderMicro: minOrder,
          },
        });

        if (!existing || existing.lastUnitCostPaise !== unitCost) {
          await tx.supplierPriceHistory.create({
            data: {
              tenantId: user.tenantId,
              supplierId,
              itemId: dto.itemId,
              previousUnitCostPaise: existing?.lastUnitCostPaise ?? 0n,
              newUnitCostPaise: unitCost,
              recordedBy: user.userId,
            },
          });
        }
        return record;
      },
    );

    return serializeBigInts(mapped);
  }

  async compareSupplierPrices(user: AuthenticatedTenantUser, itemId: string) {
    const data = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const mappings = await tx.supplierItem.findMany({
          where: { tenantId: user.tenantId, itemId },
          include: {
            supplier: {
              select: { id: true, code: true, name: true, leadTimeDays: true, ratingTenths: true },
            },
          },
          orderBy: { lastUnitCostPaise: "asc" },
        });
        const history = await tx.supplierPriceHistory.findMany({
          where: { tenantId: user.tenantId, itemId },
          include: { supplier: { select: { id: true, code: true, name: true } } },
          orderBy: { effectiveAt: "desc" },
          take: 25,
        });
        return { itemId, suppliers: mappings, priceHistory: history };
      },
    );
    return serializeBigInts(data);
  }

  async getSupplierLedger(
    user: AuthenticatedTenantUser,
    supplierId: string,
    options?: {
      outletId?: string;
      entryType?: "INVOICE" | "PAYMENT" | "RETURN";
      cursor?: string;
      limit?: number;
    },
  ) {
    if (options?.outletId) {
      this.assertOutletAccess(user, options.outletId);
    }
    const limit = normalizePageLimit(options?.limit, 25, 100);

    // Parse optional composite cursor "<isoTimestamp>|<uuid>"
    let cursorTime: Date | null = null;
    let cursorId: string | null = null;
    if (options?.cursor) {
      const parts = options.cursor.split("|");
      if (parts.length !== 2 || !/^[0-9a-f-]{36}$/i.test(parts[1])) {
        throw new BadRequestException({
          code: "INVALID_CURSOR",
          message: "Invalid supplier ledger pagination cursor.",
        });
      }
      const parsedDate = new Date(parts[0]);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new BadRequestException({
          code: "INVALID_CURSOR",
          message: "Invalid timestamp in pagination cursor.",
        });
      }
      cursorTime = parsedDate;
      cursorId = parts[1];
    }

    const ledger = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const supplier = await tx.supplier.findFirst({
          where: { id: supplierId, tenantId: user.tenantId },
        });
        if (!supplier) {
          throw new NotFoundException({
            code: "SUPPLIER_NOT_FOUND",
            message: "Supplier not found.",
          });
        }

        const outletFilter = options?.outletId
          ? { outletId: options.outletId }
          : !user.isAllOutlets
            ? { outletId: { in: user.allowedOutletIds } }
            : {};

        // Exact DB-level sums (never loads unbounded history into memory)
        const [invAgg, payAgg, retAgg] = await Promise.all([
          tx.supplierInvoice.aggregate({
            where: { tenantId: user.tenantId, supplierId, ...outletFilter },
            _sum: { totalPaise: true },
          }),
          tx.supplierPayment.aggregate({
            where: { tenantId: user.tenantId, supplierId, ...outletFilter },
            _sum: { amountPaise: true },
          }),
          tx.purchaseReturn.aggregate({
            where: { tenantId: user.tenantId, supplierId, ...outletFilter },
            _sum: { totalDebitPaise: true },
          }),
        ]);

        const totalInvoicedPaise = invAgg._sum.totalPaise ?? 0n;
        const totalPaidPaise = payAgg._sum.amountPaise ?? 0n;
        const totalReturnsDebitPaise = retAgg._sum.totalDebitPaise ?? 0n;
        const netOutstandingPaise =
          totalInvoicedPaise - totalReturnsDebitPaise - totalPaidPaise;

        // Unified chronologically ordered ledger stream with stable (event_time DESC, id DESC) cursor pagination
        const allowedOutletIds = options?.outletId
          ? [options.outletId]
          : user.isAllOutlets
            ? null
            : user.allowedOutletIds;

        const rawRows = await tx.$queryRaw<
          Array<{
            id: string;
            entry_type: string;
            reference_number: string;
            outlet_id: string;
            amount_paise: bigint;
            direction: string;
            status_or_method: string;
            event_time: Date;
          }>
        >`
          WITH combined AS (
            SELECT
              id,
              'INVOICE'::text AS entry_type,
              invoice_number AS reference_number,
              outlet_id,
              total_paise AS amount_paise,
              'CREDIT'::text AS direction,
              status::text AS status_or_method,
              invoice_date AS event_time
            FROM public.supplier_invoices
            WHERE tenant_id = ${user.tenantId}::uuid
              AND supplier_id = ${supplierId}::uuid
            UNION ALL
            SELECT
              id,
              'PAYMENT'::text AS entry_type,
              COALESCE(reference_number, 'PAYMENT') AS reference_number,
              outlet_id,
              amount_paise,
              'DEBIT'::text AS direction,
              method::text AS status_or_method,
              paid_at AS event_time
            FROM public.supplier_payments
            WHERE tenant_id = ${user.tenantId}::uuid
              AND supplier_id = ${supplierId}::uuid
            UNION ALL
            SELECT
              id,
              'RETURN'::text AS entry_type,
              return_number AS reference_number,
              outlet_id,
              total_debit_paise AS amount_paise,
              'DEBIT'::text AS direction,
              'PURCHASE_RETURN'::text AS status_or_method,
              created_at AS event_time
            FROM public.purchase_returns
            WHERE tenant_id = ${user.tenantId}::uuid
              AND supplier_id = ${supplierId}::uuid
          )
          SELECT id, entry_type, reference_number, outlet_id, amount_paise, direction, status_or_method, event_time
          FROM combined
          WHERE (${allowedOutletIds === null}::boolean OR outlet_id = ANY(${allowedOutletIds ?? []}::uuid[]))
            AND (${options?.entryType ?? null}::text IS NULL OR entry_type = ${options?.entryType ?? null}::text)
            AND (
              ${cursorTime === null}::boolean
              OR (event_time, id) < (${cursorTime ?? new Date(0)}::timestamptz, ${cursorId ?? "00000000-0000-0000-0000-000000000000"}::uuid)
            )
          ORDER BY event_time DESC, id DESC
          LIMIT ${limit + 1}
        `;

        const hasMore = rawRows.length > limit;
        const pageRows = hasMore ? rawRows.slice(0, limit) : rawRows;
        const last = pageRows[pageRows.length - 1];
        const nextCursor =
          hasMore && last
            ? `${last.event_time.toISOString()}|${last.id}`
            : null;

        return {
          supplier,
          summary: {
            totalInvoicedPaise,
            totalReturnsDebitPaise,
            totalPaidPaise,
            netOutstandingPaise:
              netOutstandingPaise > 0n ? netOutstandingPaise : 0n,
          },
          entries: pageRows.map((r) => ({
            id: r.id,
            entryType: r.entry_type,
            referenceNumber: r.reference_number,
            outletId: r.outlet_id,
            amountPaise: r.amount_paise,
            direction: r.direction,
            statusOrMethod: r.status_or_method,
            eventTime: r.event_time,
          })),
          pagination: {
            limit,
            hasMore,
            nextCursor,
          },
        };
      },
    );
    return serializeBigInts(ledger);
  }

  // ---------------------------------------------------------------------------
  // 2. Purchase Orders (DRAFT -> PENDING_APPROVAL -> APPROVED -> PARTIALLY_RECEIVED -> RECEIVED / CANCELLED)
  // ---------------------------------------------------------------------------

  async createPurchaseOrder(
    user: AuthenticatedTenantUser,
    dto: CreatePurchaseOrderDto,
  ) {
    this.assertOutletAccess(user, dto.outletId);

    const po = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const outlet = await tx.outlet.findFirst({
          where: { id: dto.outletId, tenantId: user.tenantId },
          select: { id: true, code: true },
        });
        if (!outlet) {
          throw new NotFoundException({
            code: "OUTLET_NOT_FOUND",
            message: "Outlet not found.",
          });
        }

        const fy = getIndianFinancialYear();
        const existingCount = await tx.purchaseOrder.count({
          where: { tenantId: user.tenantId, outletId: dto.outletId, financialYear: fy },
        });
        const poNumber = `PO-${outlet.code}-${fy}-${String(existingCount + 1).padStart(4, "0")}`;

        let subtotalPaise = 0n;
        let taxTotalPaise = 0n;

        const computedLines = dto.items.map((line) => {
          const orderedMicro = parseBigIntStrict(line.orderedMicro, "orderedMicro");
          const unitCostPaise = parseBigIntStrict(line.unitCostPaise, "unitCostPaise");
          if (orderedMicro <= 0n) {
            throw new BadRequestException({
              code: "INVALID_QUANTITY",
              message: "Ordered quantity must be positive.",
            });
          }
          const taxRateBps = line.taxRateBps ?? 0;
          const lineSub = computeStockLineValuePaise(orderedMicro, unitCostPaise);
          const taxPaise =
            taxRateBps > 0
              ? (lineSub * BigInt(taxRateBps) + 5000n) / 10000n
              : 0n;
          const lineTotalPaise = lineSub + taxPaise;
          subtotalPaise += lineSub;
          taxTotalPaise += taxPaise;
          return {
            itemId: line.itemId,
            orderedMicro,
            unitCostPaise,
            taxRateBps,
            taxPaise,
            lineTotalPaise,
          };
        });

        const grandTotalPaise = subtotalPaise + taxTotalPaise;

        return tx.purchaseOrder.create({
          data: {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            supplierId: dto.supplierId,
            poNumber,
            financialYear: fy,
            status: "DRAFT",
            expectedDeliveryAt: dto.expectedDeliveryAt
              ? new Date(dto.expectedDeliveryAt)
              : null,
            subtotalPaise,
            taxTotalPaise,
            grandTotalPaise,
            notes: dto.notes ?? null,
            createdBy: user.userId,
            items: { create: computedLines },
          },
          include: {
            supplier: { select: { id: true, code: true, name: true, gstin: true } },
            outlet: { select: { id: true, code: true, name: true } },
            items: {
              include: {
                item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
              },
            },
          },
        });
      },
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: dto.outletId,
      actorUserId: user.userId,
      action: "PURCHASE_ORDER_CREATED",
      entityType: "purchase_order",
      entityId: po.id,
      afterState: { poNumber: po.poNumber, grandTotalPaise: po.grandTotalPaise.toString() },
    });

    return serializeBigInts(po);
  }

  async submitPurchaseOrder(user: AuthenticatedTenantUser, poId: string) {
    const updated = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const po = await tx.purchaseOrder.findFirst({
          where: { id: poId, tenantId: user.tenantId },
        });
        if (!po) throw new NotFoundException("Purchase Order not found.");
        this.assertOutletAccess(user, po.outletId);
        if (po.status !== "DRAFT") {
          throw new ConflictException(`Cannot submit PO in status ${po.status}.`);
        }
        return tx.purchaseOrder.update({
          where: { id: po.id },
          data: { status: "PENDING_APPROVAL" },
        });
      },
    );
    return serializeBigInts(updated);
  }

  async approvePurchaseOrder(user: AuthenticatedTenantUser, poId: string) {
    const updated = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const po = await tx.purchaseOrder.findFirst({
          where: { id: poId, tenantId: user.tenantId },
        });
        if (!po) throw new NotFoundException("Purchase Order not found.");
        this.assertOutletAccess(user, po.outletId);
        if (po.status !== "DRAFT" && po.status !== "PENDING_APPROVAL") {
          throw new ConflictException(`Cannot approve PO in status ${po.status}.`);
        }
        return tx.purchaseOrder.update({
          where: { id: po.id },
          data: {
            status: "APPROVED",
            approvedBy: user.userId,
            approvedAt: new Date(),
          },
        });
      },
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: updated.outletId,
      actorUserId: user.userId,
      action: "PURCHASE_ORDER_APPROVED",
      entityType: "purchase_order",
      entityId: updated.id,
      afterState: { poNumber: updated.poNumber, status: "APPROVED" },
    });

    return serializeBigInts(updated);
  }

  async cancelPurchaseOrder(
    user: AuthenticatedTenantUser,
    poId: string,
    dto: CancelPurchaseOrderDto,
  ) {
    const updated = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const po = await tx.purchaseOrder.findFirst({
          where: { id: poId, tenantId: user.tenantId },
        });
        if (!po) throw new NotFoundException("Purchase Order not found.");
        this.assertOutletAccess(user, po.outletId);
        if (po.status === "RECEIVED" || po.status === "PARTIALLY_RECEIVED") {
          throw new ConflictException(
            "Cannot cancel a PO that already has received deliveries.",
          );
        }
        return tx.purchaseOrder.update({
          where: { id: po.id },
          data: {
            status: "CANCELLED",
            cancelledBy: user.userId,
            cancelReason: dto.reason.trim(),
          },
        });
      },
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: updated.outletId,
      actorUserId: user.userId,
      action: "PURCHASE_ORDER_CANCELLED",
      entityType: "purchase_order",
      entityId: updated.id,
      afterState: { poNumber: updated.poNumber, reason: dto.reason.trim() },
    });

    return serializeBigInts(updated);
  }

  async listPurchaseOrders(
    user: AuthenticatedTenantUser,
    outletId: string,
    options?: {
      status?: string;
      supplierId?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    this.assertOutletAccess(user, outletId);
    const limit = normalizePageLimit(options?.limit, 25, 100);
    const result = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        if (options?.cursor) {
          const exists = await tx.purchaseOrder.findFirst({
            where: { id: options.cursor, tenantId: user.tenantId, outletId },
            select: { id: true },
          });
          if (!exists) {
            return { items: [], pagination: { limit, hasMore: false, nextCursor: null } };
          }
        }
        const rows = await tx.purchaseOrder.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            ...(options?.status
              ? {
                  status:
                    options.status as Prisma.PurchaseOrderUncheckedCreateInput["status"],
                }
              : {}),
            ...(options?.supplierId ? { supplierId: options.supplierId } : {}),
          },
          include: {
            supplier: { select: { id: true, code: true, name: true, gstin: true } },
            outlet: { select: { id: true, code: true, name: true } },
            items: {
              include: {
                item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
              },
            },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(options?.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
        });
        return buildCursorPage(rows, limit);
      },
    );
    return serializeBigInts({
      purchaseOrders: result.items,
      pagination: result.pagination,
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Goods Received Notes (GRN) -> Atomic Stock + FEFO Batch + WAC + Price History + Recipe Cost Cascade
  // ---------------------------------------------------------------------------

  async createGrn(user: AuthenticatedTenantUser, dto: CreateGrnDto) {
    this.assertOutletAccess(user, dto.outletId);

    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const existing = await tx.goodsReceivedNote.findFirst({
          where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
          include: { items: true },
        });
        if (existing) {
          return { idempotentReplay: true, grn: existing, recalculatedRecipes: 0 };
        }

        if (dto.purchaseOrderId) {
          const po = await tx.purchaseOrder.findFirst({
            where: { id: dto.purchaseOrderId, tenantId: user.tenantId },
          });
          if (!po) throw new NotFoundException("Purchase Order not found.");
          if (po.status !== "APPROVED" && po.status !== "PARTIALLY_RECEIVED") {
            throw new ConflictException({
              code: "PO_NOT_RECEIVABLE",
              message: `PO must be APPROVED before receiving goods (current: ${po.status}).`,
            });
          }
        }

        const outlet = await tx.outlet.findFirst({
          where: { id: dto.outletId, tenantId: user.tenantId },
          select: { code: true },
        });
        const grnCount = await tx.goodsReceivedNote.count({
          where: { tenantId: user.tenantId, outletId: dto.outletId },
        });
        const grnNumber = `GRN-${outlet?.code ?? "OUT"}-${String(grnCount + 1).padStart(5, "0")}`;

        let subtotalPaise = 0n;
        let taxTotalPaise = 0n;

        const preparedLines = dto.items.map((line) => {
          const receivedMicro = parseBigIntStrict(line.receivedMicro, "receivedMicro");
          const rejectedMicro = line.rejectedMicro
            ? parseBigIntStrict(line.rejectedMicro, "rejectedMicro")
            : 0n;
          const unitCostPaise = parseBigIntStrict(line.unitCostPaise, "unitCostPaise");
          const taxRateBps = line.taxRateBps ?? 0;

          const lineSub = computeStockLineValuePaise(receivedMicro, unitCostPaise);
          const taxPaise =
            taxRateBps > 0
              ? (lineSub * BigInt(taxRateBps) + 5000n) / 10000n
              : 0n;
          const lineTotalPaise = lineSub + taxPaise;
          subtotalPaise += lineSub;
          taxTotalPaise += taxPaise;

          return {
            poItemId: line.poItemId ?? null,
            itemId: line.itemId,
            receivedMicro,
            rejectedMicro,
            unitCostPaise,
            taxRateBps,
            taxPaise,
            lineTotalPaise,
            batchNumber: line.batchNumber?.trim() || null,
            expiresAt: line.expiresAt ? new Date(line.expiresAt) : null,
          };
        });

        const grandTotalPaise = subtotalPaise + taxTotalPaise;

        const grn = await tx.goodsReceivedNote.create({
          data: {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            supplierId: dto.supplierId,
            purchaseOrderId: dto.purchaseOrderId ?? null,
            grnNumber,
            idempotencyKey: dto.idempotencyKey,
            subtotalPaise,
            taxTotalPaise,
            grandTotalPaise,
            notes: dto.notes ?? null,
            receivedBy: user.userId,
          },
        });

        const affectedItemIds: string[] = [];

        for (const line of preparedLines) {
          let batchId: string | null = null;

          if (line.receivedMicro > 0n) {
            if (line.batchNumber) {
              const batch = await tx.inventoryBatch.create({
                data: {
                  tenantId: user.tenantId,
                  outletId: dto.outletId,
                  itemId: line.itemId,
                  batchNumber: line.batchNumber,
                  expiresAt: line.expiresAt,
                  initialMicro: line.receivedMicro,
                  remainingMicro: line.receivedMicro,
                  unitCostPaise: line.unitCostPaise,
                  status: "ACTIVE",
                },
              });
              batchId = batch.id;
            }

            // 1. Atomic stock + WAC update + immutable PURCHASE_GRN ledger entry
            await this.inventoryService.applyStockDeltaInTx(tx, {
              tenantId: user.tenantId,
              outletId: dto.outletId,
              itemId: line.itemId,
              deltaMicro: line.receivedMicro,
              movementType: "PURCHASE_GRN",
              explicitUnitCostPaise: line.unitCostPaise,
              batchId: batchId ?? undefined,
              referenceType: "GRN",
              referenceId: grn.id,
              reasonCode: "GOODS_RECEIVED",
              notes: `GRN ${grnNumber}`,
              idempotencyKey: `grn:${dto.idempotencyKey}:${line.itemId}`,
              actorUserId: user.userId,
            });

            affectedItemIds.push(line.itemId);

            // 2. Update supplier item mapping & immutable supplier_price_history
            const prevMap = await tx.supplierItem.findFirst({
              where: {
                tenantId: user.tenantId,
                supplierId: dto.supplierId,
                itemId: line.itemId,
              },
            });
            await tx.supplierItem.upsert({
              where: {
                tenantId_supplierId_itemId: {
                  tenantId: user.tenantId,
                  supplierId: dto.supplierId,
                  itemId: line.itemId,
                },
              },
              update: { lastUnitCostPaise: line.unitCostPaise },
              create: {
                tenantId: user.tenantId,
                supplierId: dto.supplierId,
                itemId: line.itemId,
                lastUnitCostPaise: line.unitCostPaise,
              },
            });

            if (!prevMap || prevMap.lastUnitCostPaise !== line.unitCostPaise) {
              await tx.supplierPriceHistory.create({
                data: {
                  tenantId: user.tenantId,
                  supplierId: dto.supplierId,
                  itemId: line.itemId,
                  previousUnitCostPaise: prevMap?.lastUnitCostPaise ?? 0n,
                  newUnitCostPaise: line.unitCostPaise,
                  sourceGrnId: grn.id,
                  recordedBy: user.userId,
                },
              });
            }
          }

          await tx.grnItem.create({
            data: {
              tenantId: user.tenantId,
              grnId: grn.id,
              poItemId: line.poItemId,
              itemId: line.itemId,
              receivedMicro: line.receivedMicro,
              rejectedMicro: line.rejectedMicro,
              unitCostPaise: line.unitCostPaise,
              taxRateBps: line.taxRateBps,
              taxPaise: line.taxPaise,
              lineTotalPaise: line.lineTotalPaise,
              batchNumber: line.batchNumber,
              expiresAt: line.expiresAt,
              batchId,
            },
          });

          // 3. Update PO line received/rejected progress
          if (dto.purchaseOrderId) {
            const poLine = line.poItemId
              ? await tx.purchaseOrderItem.findFirst({
                  where: { id: line.poItemId, tenantId: user.tenantId },
                })
              : await tx.purchaseOrderItem.findFirst({
                  where: {
                    purchaseOrderId: dto.purchaseOrderId,
                    itemId: line.itemId,
                    tenantId: user.tenantId,
                  },
                });
            if (poLine) {
              await tx.purchaseOrderItem.update({
                where: { id: poLine.id },
                data: {
                  receivedMicro: poLine.receivedMicro + line.receivedMicro,
                  rejectedMicro: poLine.rejectedMicro + line.rejectedMicro,
                },
              });
            }
          }
        }

        // 4. Advance PO status to PARTIALLY_RECEIVED or RECEIVED
        if (dto.purchaseOrderId) {
          const allPoItems = await tx.purchaseOrderItem.findMany({
            where: { purchaseOrderId: dto.purchaseOrderId, tenantId: user.tenantId },
          });
          const allComplete =
            allPoItems.length > 0 &&
            allPoItems.every((i) => i.receivedMicro >= i.orderedMicro);
          await tx.purchaseOrder.update({
            where: { id: dto.purchaseOrderId },
            data: { status: allComplete ? "RECEIVED" : "PARTIALLY_RECEIVED" },
          });
        }

        // 5. Cascade: Automatically recalculate & snapshot all affected recipes!
        const recalculatedRecipes =
          await this.recipesService.recalculateAffectedRecipesInTx(
            tx,
            user.tenantId,
            dto.outletId,
            affectedItemIds,
          );

        const fullGrn = await tx.goodsReceivedNote.findFirstOrThrow({
          where: { id: grn.id },
          include: {
            supplier: { select: { id: true, code: true, name: true } },
            items: {
              include: {
                item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
              },
            },
          },
        });

        return { idempotentReplay: false, grn: fullGrn, recalculatedRecipes };
      },
    );

    if (!res.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        outletId: dto.outletId,
        actorUserId: user.userId,
        action: "GRN_POSTED",
        entityType: "goods_received_note",
        entityId: res.grn.id,
        afterState: {
          grnNumber: res.grn.grnNumber,
          recalculatedRecipes: res.recalculatedRecipes,
        },
      });
    }

    return serializeBigInts(res);
  }

  async listGrns(
    user: AuthenticatedTenantUser,
    outletId: string,
    options?: {
      supplierId?: string;
      purchaseOrderId?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    this.assertOutletAccess(user, outletId);
    const limit = normalizePageLimit(options?.limit, 25, 100);
    const result = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        if (options?.cursor) {
          const exists = await tx.goodsReceivedNote.findFirst({
            where: { id: options.cursor, tenantId: user.tenantId, outletId },
            select: { id: true },
          });
          if (!exists) {
            return { items: [], pagination: { limit, hasMore: false, nextCursor: null } };
          }
        }
        const rows = await tx.goodsReceivedNote.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            ...(options?.supplierId ? { supplierId: options.supplierId } : {}),
            ...(options?.purchaseOrderId
              ? { purchaseOrderId: options.purchaseOrderId }
              : {}),
          },
          include: {
            supplier: { select: { id: true, code: true, name: true } },
            purchaseOrder: { select: { id: true, poNumber: true, status: true } },
            items: {
              include: {
                item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
              },
            },
          },
          orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(options?.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
        });
        return buildCursorPage(rows, limit);
      },
    );
    return serializeBigInts({
      grns: result.items,
      pagination: result.pagination,
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Supplier Invoices, Payments & Purchase Returns
  // ---------------------------------------------------------------------------

  async createSupplierInvoice(
    user: AuthenticatedTenantUser,
    dto: CreateSupplierInvoiceDto,
  ) {
    this.assertOutletAccess(user, dto.outletId);
    const subtotalPaise = parseBigIntStrict(dto.subtotalPaise, "subtotalPaise");
    const taxTotalPaise = parseBigIntStrict(dto.taxTotalPaise, "taxTotalPaise");
    const totalPaise = subtotalPaise + taxTotalPaise;

    const invoice = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const dup = await tx.supplierInvoice.findFirst({
          where: {
            tenantId: user.tenantId,
            supplierId: dto.supplierId,
            invoiceNumber: dto.invoiceNumber.trim(),
          },
        });
        if (dup) {
          throw new ConflictException({
            code: "DUPLICATE_SUPPLIER_INVOICE",
            message: `Supplier invoice ${dto.invoiceNumber} already exists for this supplier.`,
          });
        }

        const supplier = await tx.supplier.findFirst({
          where: { id: dto.supplierId, tenantId: user.tenantId },
        });
        if (!supplier) throw new NotFoundException("Supplier not found.");

        const invDate = dto.invoiceDate ? new Date(dto.invoiceDate) : new Date();
        const dueDate = dto.dueDate
          ? new Date(dto.dueDate)
          : new Date(invDate.getTime() + supplier.paymentTermsDays * 86400_000);

        return tx.supplierInvoice.create({
          data: {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            supplierId: dto.supplierId,
            grnId: dto.grnId ?? null,
            invoiceNumber: dto.invoiceNumber.trim(),
            invoiceDate: invDate,
            dueDate,
            subtotalPaise,
            taxTotalPaise,
            totalPaise,
            createdBy: user.userId,
          },
          include: {
            supplier: { select: { id: true, code: true, name: true } },
            grn: { select: { id: true, grnNumber: true } },
          },
        });
      },
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: dto.outletId,
      actorUserId: user.userId,
      action: "SUPPLIER_INVOICE_CREATED",
      entityType: "supplier_invoice",
      entityId: invoice.id,
      afterState: { invoiceNumber: invoice.invoiceNumber, totalPaise: totalPaise.toString() },
    });

    return serializeBigInts(invoice);
  }

  async listSupplierInvoices(
    user: AuthenticatedTenantUser,
    outletId: string,
    options?: {
      status?: string;
      supplierId?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    this.assertOutletAccess(user, outletId);
    const limit = normalizePageLimit(options?.limit, 25, 100);
    const result = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        if (options?.cursor) {
          const exists = await tx.supplierInvoice.findFirst({
            where: { id: options.cursor, tenantId: user.tenantId, outletId },
            select: { id: true },
          });
          if (!exists) {
            return { items: [], pagination: { limit, hasMore: false, nextCursor: null } };
          }
        }
        const rows = await tx.supplierInvoice.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            ...(options?.status
              ? {
                  status:
                    options.status as Prisma.SupplierInvoiceUncheckedCreateInput["status"],
                }
              : {}),
            ...(options?.supplierId ? { supplierId: options.supplierId } : {}),
          },
          include: {
            supplier: { select: { id: true, code: true, name: true } },
            grn: { select: { id: true, grnNumber: true } },
          },
          orderBy: [{ invoiceDate: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(options?.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
        });
        return buildCursorPage(rows, limit);
      },
    );
    return serializeBigInts({
      invoices: result.items,
      pagination: result.pagination,
    });
  }

  async recordSupplierPayment(
    user: AuthenticatedTenantUser,
    dto: RecordSupplierPaymentDto,
  ) {
    const amountPaise = parseBigIntStrict(dto.amountPaise, "amountPaise");
    if (amountPaise <= 0n) {
      throw new BadRequestException("Payment amount must be positive.");
    }

    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const existing = await tx.supplierPayment.findFirst({
          where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
        });
        if (existing) {
          const inv = await tx.supplierInvoice.findFirstOrThrow({
            where: { id: existing.invoiceId },
          });
          return { idempotentReplay: true, payment: existing, invoice: inv };
        }

        const invoice = await tx.supplierInvoice.findFirst({
          where: { id: dto.invoiceId, tenantId: user.tenantId },
        });
        if (!invoice) throw new NotFoundException("Supplier invoice not found.");
        this.assertOutletAccess(user, invoice.outletId);

        const netPayable = invoice.totalPaise - invoice.debitAdjustmentPaise;
        const remaining = netPayable - invoice.paidPaise;
        if (amountPaise > remaining) {
          throw new BadRequestException({
            code: "PAYMENT_EXCEEDS_OUTSTANDING",
            message: "Payment amount exceeds remaining invoice balance.",
          });
        }

        const payment = await tx.supplierPayment.create({
          data: {
            tenantId: user.tenantId,
            outletId: invoice.outletId,
            supplierId: invoice.supplierId,
            invoiceId: invoice.id,
            amountPaise,
            method: dto.method,
            referenceNumber: dto.referenceNumber?.trim() ?? null,
            idempotencyKey: dto.idempotencyKey,
            notes: dto.notes ?? null,
            paidBy: user.userId,
          },
        });

        const nextPaid = invoice.paidPaise + amountPaise;
        const nextStatus = nextPaid >= netPayable ? "PAID" : "PARTIAL";

        const updatedInvoice = await tx.supplierInvoice.update({
          where: { id: invoice.id },
          data: { paidPaise: nextPaid, status: nextStatus },
        });

        return { idempotentReplay: false, payment, invoice: updatedInvoice };
      },
    );

    if (!res.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        outletId: res.invoice.outletId,
        actorUserId: user.userId,
        action: "SUPPLIER_PAYMENT_RECORDED",
        entityType: "supplier_payment",
        entityId: res.payment.id,
        afterState: {
          invoiceId: dto.invoiceId,
          amountPaise: amountPaise.toString(),
          method: dto.method,
        },
      });
    }

    return serializeBigInts(res);
  }

  async listSupplierPayments(
    user: AuthenticatedTenantUser,
    outletId: string,
    options?: {
      supplierId?: string;
      method?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    this.assertOutletAccess(user, outletId);
    const limit = normalizePageLimit(options?.limit, 25, 100);
    const result = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        if (options?.cursor) {
          const exists = await tx.supplierPayment.findFirst({
            where: { id: options.cursor, tenantId: user.tenantId, outletId },
            select: { id: true },
          });
          if (!exists) {
            return { items: [], pagination: { limit, hasMore: false, nextCursor: null } };
          }
        }
        const rows = await tx.supplierPayment.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            ...(options?.supplierId ? { supplierId: options.supplierId } : {}),
            ...(options?.method
              ? {
                  method:
                    options.method as Prisma.SupplierPaymentUncheckedCreateInput["method"],
                }
              : {}),
          },
          include: {
            supplier: { select: { id: true, code: true, name: true } },
            invoice: { select: { id: true, invoiceNumber: true, status: true } },
          },
          orderBy: [{ paidAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(options?.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
        });
        return buildCursorPage(rows, limit);
      },
    );
    return serializeBigInts({
      payments: result.items,
      pagination: result.pagination,
    });
  }

  async createPurchaseReturn(
    user: AuthenticatedTenantUser,
    dto: CreatePurchaseReturnDto,
  ) {
    this.assertOutletAccess(user, dto.outletId);

    const res = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const existing = await tx.purchaseReturn.findFirst({
          where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
          include: { items: true },
        });
        if (existing) {
          return { idempotentReplay: true, purchaseReturn: existing };
        }

        let totalDebitPaise = 0n;
        const lines = dto.items.map((i) => {
          const qty = parseBigIntStrict(i.quantityMicro, "quantityMicro");
          const cost = parseBigIntStrict(i.unitCostPaise, "unitCostPaise");
          if (qty <= 0n) throw new BadRequestException("Return quantity must be positive.");
          const totalPaise = computeStockLineValuePaise(qty, cost);
          totalDebitPaise += totalPaise;
          return { itemId: i.itemId, quantityMicro: qty, unitCostPaise: cost, totalPaise };
        });

        const retCount = await tx.purchaseReturn.count({
          where: { tenantId: user.tenantId, outletId: dto.outletId },
        });
        const returnNumber = `PRET-${String(retCount + 1).padStart(5, "0")}`;

        const ret = await tx.purchaseReturn.create({
          data: {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            supplierId: dto.supplierId,
            grnId: dto.grnId ?? null,
            invoiceId: dto.invoiceId ?? null,
            returnNumber,
            idempotencyKey: dto.idempotencyKey,
            totalDebitPaise,
            reason: dto.reason.trim(),
            createdBy: user.userId,
            approvedBy: user.userId,
            items: { create: lines },
          },
          include: { items: true },
        });

        // Deduct returned stock via immutable PURCHASE_RETURN movements
        for (const line of lines) {
          await this.inventoryService.applyStockDeltaInTx(tx, {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            itemId: line.itemId,
            deltaMicro: -line.quantityMicro,
            movementType: "PURCHASE_RETURN",
            explicitUnitCostPaise: line.unitCostPaise,
            referenceType: "PURCHASE_RETURN",
            referenceId: ret.id,
            reasonCode: "PURCHASE_RETURN",
            notes: dto.reason.trim(),
            idempotencyKey: `pret:${dto.idempotencyKey}:${line.itemId}`,
            actorUserId: user.userId,
          });
        }

        // Apply debit adjustment to linked supplier invoice
        if (dto.invoiceId) {
          const inv = await tx.supplierInvoice.findFirst({
            where: { id: dto.invoiceId, tenantId: user.tenantId },
          });
          if (inv) {
            const nextDebit = inv.debitAdjustmentPaise + totalDebitPaise;
            const netPayable = inv.totalPaise - nextDebit;
            const nextStatus =
              inv.paidPaise >= netPayable
                ? "PAID"
                : inv.paidPaise > 0n
                  ? "PARTIAL"
                  : "UNPAID";
            await tx.supplierInvoice.update({
              where: { id: inv.id },
              data: { debitAdjustmentPaise: nextDebit, status: nextStatus },
            });
          }
        }

        return { idempotentReplay: false, purchaseReturn: ret };
      },
    );

    if (!res.idempotentReplay) {
      await this.auditLog.record({
        tenantId: user.tenantId,
        outletId: dto.outletId,
        actorUserId: user.userId,
        action: "PURCHASE_RETURN_CREATED",
        entityType: "purchase_return",
        entityId: res.purchaseReturn.id,
        afterState: {
          returnNumber: res.purchaseReturn.returnNumber,
          totalDebitPaise: res.purchaseReturn.totalDebitPaise.toString(),
        },
      });
    }

    return serializeBigInts(res);
  }

  async listPurchaseReturns(
    user: AuthenticatedTenantUser,
    outletId: string,
    options?: {
      supplierId?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    this.assertOutletAccess(user, outletId);
    const limit = normalizePageLimit(options?.limit, 25, 100);
    const result = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        if (options?.cursor) {
          const exists = await tx.purchaseReturn.findFirst({
            where: { id: options.cursor, tenantId: user.tenantId, outletId },
            select: { id: true },
          });
          if (!exists) {
            return { items: [], pagination: { limit, hasMore: false, nextCursor: null } };
          }
        }
        const rows = await tx.purchaseReturn.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            ...(options?.supplierId ? { supplierId: options.supplierId } : {}),
          },
          include: {
            supplier: { select: { id: true, code: true, name: true } },
            invoice: { select: { id: true, invoiceNumber: true } },
            items: {
              include: {
                item: { select: { id: true, sku: true, nameI18n: true, baseUnit: true } },
              },
            },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(options?.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
        });
        return buildCursorPage(rows, limit);
      },
    );
    return serializeBigInts({
      returns: result.items,
      pagination: result.pagination,
    });
  }

  // ---------------------------------------------------------------------------
  // 5. Explainable Smart Reorder Intelligence
  // ---------------------------------------------------------------------------

  async getReorderSuggestions(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);

    const report = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const items = await tx.inventoryItem.findMany({
          where: { tenantId: user.tenantId, isActive: true },
          include: {
            balances: { where: { tenantId: user.tenantId, outletId } },
            supplierItems: {
              include: { supplier: true },
              orderBy: [{ isPreferred: "desc" }, { lastUnitCostPaise: "asc" }],
            },
          },
        });

        // Pending PO quantities for this outlet
        const pendingPoItems = await tx.purchaseOrderItem.findMany({
          where: {
            tenantId: user.tenantId,
            purchaseOrder: {
              outletId,
              status: { in: ["APPROVED", "PARTIALLY_RECEIVED"] },
            },
          },
        });
        const pendingMap = new Map<string, bigint>();
        for (const pi of pendingPoItems) {
          const rem = pi.orderedMicro - pi.receivedMicro;
          if (rem > 0n) {
            pendingMap.set(pi.itemId, (pendingMap.get(pi.itemId) ?? 0n) + rem);
          }
        }

        // Last 30 days consumption & wastage
        const since = new Date(Date.now() - 30 * 86400_000);
        const movements = await tx.stockMovement.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            createdAt: { gte: since },
            movementType: { in: ["RECIPE_SALE_DEDUCTION", "WASTAGE"] },
          },
          select: { itemId: true, movementType: true, deltaMicro: true },
        });
        const consMap = new Map<string, bigint>();
        const wastMap = new Map<string, bigint>();
        for (const m of movements) {
          const abs = m.deltaMicro < 0n ? -m.deltaMicro : 0n;
          if (m.movementType === "RECIPE_SALE_DEDUCTION") {
            consMap.set(m.itemId, (consMap.get(m.itemId) ?? 0n) + abs);
          } else {
            wastMap.set(m.itemId, (wastMap.get(m.itemId) ?? 0n) + abs);
          }
        }

        const suggestions = [];
        for (const item of items) {
          const bal = item.balances[0];
          const onHandMicro = bal?.onHandMicro ?? 0n;
          const pendingPoMicro = pendingMap.get(item.id) ?? 0n;
          const dailyConsumptionMicro = (consMap.get(item.id) ?? 0n) / 30n;
          const dailyWastageMicro = (wastMap.get(item.id) ?? 0n) / 30n;
          const pref = item.supplierItems[0];
          const leadTimeDays = pref?.supplier.leadTimeDays ?? 2;
          const unitCostPaise =
            pref?.lastUnitCostPaise ?? bal?.weightedAvgCostPaise ?? 0n;

          const calc = calculateSmartReorderMicro({
            onHandMicro,
            pendingPoMicro,
            minStockMicro: item.minStockMicro,
            maxStockMicro: item.maxStockMicro,
            dailyConsumptionMicro,
            dailyWastageMicro,
            leadTimeDays,
          });

          if (calc.recommendedMicro > 0n) {
            const estimatedCostPaise = computeStockLineValuePaise(
              calc.recommendedMicro,
              unitCostPaise,
            );
            const expectedStockAfterMicro =
              calc.effectiveAvailableMicro + calc.recommendedMicro;

            suggestions.push({
              itemId: item.id,
              sku: item.sku,
              nameI18n: item.nameI18n,
              baseUnit: item.baseUnit,
              onHandMicro,
              pendingPoMicro,
              minStockMicro: item.minStockMicro,
              maxStockMicro: item.maxStockMicro,
              dailyConsumptionMicro,
              dailyWastageMicro,
              leadTimeDays,
              recommendedMicro: calc.recommendedMicro,
              expectedStockAfterMicro,
              estimatedUnitCostPaise: unitCostPaise,
              estimatedCostPaise,
              preferredSupplier: pref
                ? {
                    id: pref.supplier.id,
                    code: pref.supplier.code,
                    name: pref.supplier.name,
                    leadTimeDays: pref.supplier.leadTimeDays,
                  }
                : null,
              reason: `Effective stock (${microUnitsToDisplay(calc.effectiveAvailableMicro)}) is below minimum (${microUnitsToDisplay(item.minStockMicro)}) or ${leadTimeDays}-day projected demand (${microUnitsToDisplay(calc.projectedLeadTimeDemandMicro)}).`,
            });
          }
        }

        return {
          outletId,
          disclaimer:
            "Reorder quantities are operational estimates derived from current stock, pending POs, par levels, lead times, and recent 30-day consumption/wastage — not guaranteed demand predictions.",
          suggestions,
        };
      },
    );

    return serializeBigInts(report);
  }
}
