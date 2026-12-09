import { ForbiddenException, Injectable, Optional } from "@nestjs/common";
import { Prisma, PrismaClient, withTenantContext } from "@restaurant-os/database";
import type {
  AuthenticatedTenantUser,
  OfflineSyncStatus,
} from "@restaurant-os/types";
import {
  calculateGst,
  calculateRoundOffPaise,
  paiseToRupees,
  rupeesToPaise,
  type TaxComponentInput,
} from "@restaurant-os/utils";
import { MenuService } from "../menu/menu.service";
import { getIndianFinancialYear } from "../pos/pos-billing.service";
import { RecipesService } from "../recipes/recipes.service";
import { AuditLogService } from "../security/audit-log.service";
import type { SyncEventDto, SyncPushDto } from "./sync.dto";

const CONFIRMED_PAYMENT_STATUSES = new Set([
  "MANUAL_CONFIRMED",
  "GATEWAY_CONFIRMED",
]);

export interface SyncEventResult {
  idempotencyKey: string;
  status: OfflineSyncStatus;
  serverOrderId?: string;
  serverInvoiceNumber?: string;
  error?: string;
}

interface OfflineBillItemPayload {
  productId: string;
  productName?: string;
  quantity: number;
  unitPricePaise?: number;
  kitchenNotes?: string;
}

interface OfflinePaymentPayload {
  idempotencyKey: string;
  method: "CASH" | "UPI" | "CARD" | "WALLET" | "OTHER";
  amountRupees: number;
  verificationStatus?:
    | "OFFLINE_RECORDED"
    | "MANUAL_CONFIRMED"
    | "GATEWAY_CONFIRMED"
    | "PENDING_CONFIRMATION"
    | "FAILED";
  referenceNumber?: string;
}

interface OfflineBillPayload {
  offlineRef: string;
  orderType: "DINE_IN" | "TAKEAWAY" | "DELIVERY" | "PICKUP";
  tableId?: string;
  shiftId?: string;
  discountRupees?: number;
  discountReason?: string;
  items: OfflineBillItemPayload[];
  payments?: OfflinePaymentPayload[];
}

@Injectable()
export class SyncService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly menuService: MenuService,
    private readonly auditLog: AuditLogService,
    @Optional() private readonly recipesService?: RecipesService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string): void {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "Not authorized to synchronize the requested outlet.",
      });
    }
  }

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

  /**
   * Batch-ingests ordered offline POS events with strict UUIDv7 idempotency,
   * concurrency-safe GST invoice allocation, payment safety, and conflict flagging.
   */
  async pushEvents(
    user: AuthenticatedTenantUser,
    dto: SyncPushDto,
    ipAddress?: string,
  ): Promise<{ terminalCode: string; results: SyncEventResult[] }> {
    this.assertOutletAccess(user, dto.outletId);

    // Register / heartbeat terminal
    await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      await tx.terminal.upsert({
        where: {
          tenantId_outletId_terminalCode: {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            terminalCode: dto.terminalCode,
          },
        },
        update: { lastSyncAt: new Date(), isActive: true },
        create: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          terminalCode: dto.terminalCode,
          deviceName: `Web POS (${dto.terminalCode})`,
          lastSyncAt: new Date(),
        },
      });
    });

    const ordered = [...dto.events].sort((a, b) =>
      a.clientTimestamp.localeCompare(b.clientTimestamp),
    );

    const results: SyncEventResult[] = [];
    for (const ev of ordered) {
      if (ev.outletId !== dto.outletId) {
        results.push({
          idempotencyKey: ev.idempotencyKey,
          status: "REJECTED",
          error: "Event outletId does not match batch outletId.",
        });
        continue;
      }
      const res = await this.processSingleEvent(user, ev, ipAddress);
      results.push(res);
    }

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: dto.outletId,
      actorUserId: user.userId,
      action: "OFFLINE_SYNC_PUSH",
      entityType: "terminal",
      entityId: dto.terminalCode,
      afterState: {
        total: results.length,
        applied: results.filter((r) => r.status === "APPLIED").length,
        duplicates: results.filter((r) => r.status === "DUPLICATE_IGNORED").length,
        conflicts: results.filter((r) => r.status === "CONFLICT_FLAGGED").length,
        rejected: results.filter((r) => r.status === "REJECTED").length,
      },
      ipAddress,
    });

    return { terminalCode: dto.terminalCode, results };
  }

  private async processSingleEvent(
    user: AuthenticatedTenantUser,
    ev: SyncEventDto,
    ipAddress?: string,
  ): Promise<SyncEventResult> {
    if (ev.eventType !== "OFFLINE_BILL_COMPLETED") {
      return {
        idempotencyKey: ev.idempotencyKey,
        status: "REJECTED",
        error: `Unsupported offline sync eventType: ${ev.eventType}`,
      };
    }

    const payload = ev.payload as unknown as OfflineBillPayload;
    if (!payload.items || payload.items.length === 0 || !payload.offlineRef) {
      return {
        idempotencyKey: ev.idempotencyKey,
        status: "REJECTED",
        error: "Offline bill payload must include offlineRef and at least one item.",
      };
    }

    try {
      const txResult = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
        // 1. Idempotency key check — prevents duplicate orders, bills & payments
        const existingKey = await tx.idempotencyKey.findUnique({
          where: {
            tenantId_key: { tenantId: user.tenantId, key: ev.idempotencyKey },
          },
        });
        if (existingKey) {
          const body = existingKey.responseBody as Record<string, string>;
          return {
            idempotencyKey: ev.idempotencyKey,
            status: "DUPLICATE_IGNORED" as const,
            serverOrderId: body.serverOrderId,
            serverInvoiceNumber: body.serverInvoiceNumber,
          };
        }

        const outlet = await tx.outlet.findFirstOrThrow({
          where: { id: ev.outletId },
        });

        const productIds = Array.from(new Set(payload.items.map((i) => i.productId)));
        const products = await tx.product.findMany({
          where: { id: { in: productIds } },
          include: {
            taxGroup: true,
            outletOverrides: { where: { outletId: ev.outletId } },
          },
        });
        const prodById = new Map(products.map((p) => [p.id, p]));

        const conflicts: string[] = [];

        const order = await tx.order.create({
          data: {
            tenantId: user.tenantId,
            outletId: ev.outletId,
            shiftId: payload.shiftId ?? null,
            tableId: payload.tableId ?? null,
            orderNumber: payload.offlineRef,
            offlineRef: payload.offlineRef,
            idempotencyKey: ev.idempotencyKey,
            orderType: payload.orderType ?? "TAKEAWAY",
            source: "POS",
            status: "OPEN",
            notes: `Synced from ${ev.terminalCode}`,
            createdBy: user.userId,
          },
        });

        const discountPaise = rupeesToPaise(payload.discountRupees ?? 0);
        const lineSpecs: Array<{
          productId: string;
          name: string;
          quantity: number;
          unitPricePaise: number;
          isInclusive: boolean;
          components: TaxComponentInput[];
          kitchenNotes?: string;
        }> = [];

        for (const item of payload.items) {
          const prod = prodById.get(item.productId);
          if (!prod || prod.deletedAt) {
            conflicts.push(`Product ${item.productName ?? item.productId} was deleted on server.`);
          }
          const ov = prod?.outletOverrides[0];
          if (ov && !ov.isAvailable) {
            conflicts.push(
              `Product ${item.productName ?? item.productId} was marked Out-of-Stock (86'd) on server.`,
            );
          }

          const unitPricePaise =
            item.unitPricePaise ??
            ov?.priceOverridePaise ??
            prod?.basePricePaise ??
            0;
          const nameMap = (prod?.nameI18n as Record<string, string>) ?? {};
          const name =
            item.productName ?? nameMap["en-IN"] ?? Object.values(nameMap)[0] ?? "Item";

          lineSpecs.push({
            productId: item.productId,
            name,
            quantity: item.quantity,
            unitPricePaise,
            isInclusive: prod?.taxGroup?.isInclusive ?? false,
            components:
              (prod?.taxGroup?.components as unknown as TaxComponentInput[]) ?? [],
            kitchenNotes: item.kitchenNotes,
          });
        }

        const rawSubtotalPaise = lineSpecs.reduce(
          (sum, l) => sum + l.unitPricePaise * l.quantity,
          0,
        );
        const safeDiscountPaise = Math.min(rawSubtotalPaise, discountPaise);

        const taxTotals = new Map<
          string,
          { name: string; ratePct: number; amountPaise: number }
        >();
        let totalTaxablePaise = 0;
        let totalTaxPaise = 0;
        let remainingDisc = safeDiscountPaise;

        for (let idx = 0; idx < lineSpecs.length; idx++) {
          const l = lineSpecs[idx];
          const lineBase = l.unitPricePaise * l.quantity;
          const isLast = idx === lineSpecs.length - 1;
          const lineDisc =
            rawSubtotalPaise === 0
              ? 0
              : isLast
                ? remainingDisc
                : Math.round((safeDiscountPaise * lineBase) / rawSubtotalPaise);
          remainingDisc -= lineDisc;

          const taxRes = calculateGst({
            amountRupees: paiseToRupees(lineBase),
            discountRupees: paiseToRupees(lineDisc),
            isTaxInclusive: l.isInclusive,
            components: l.components,
          });

          totalTaxablePaise += taxRes.taxablePaise;
          totalTaxPaise += taxRes.taxTotalPaise;

          for (const comp of taxRes.breakdown) {
            const key = `${comp.name}:${comp.ratePct}`;
            const prev = taxTotals.get(key);
            taxTotals.set(key, {
              name: comp.name,
              ratePct: comp.ratePct,
              amountPaise: (prev?.amountPaise ?? 0) + comp.amountPaise,
            });
          }

          await tx.orderItem.create({
            data: {
              tenantId: user.tenantId,
              orderId: order.id,
              productId: l.productId,
              productNameSnapshot: l.name,
              quantity: l.quantity,
              unitPricePaise: l.unitPricePaise,
              discountPaise: lineDisc,
              taxPaise: taxRes.taxTotalPaise,
              lineTotalPaise: taxRes.grossTotalPaise,
              kitchenNotes: l.kitchenNotes ?? null,
            },
          });
        }

        await tx.kot.create({
          data: {
            tenantId: user.tenantId,
            outletId: ev.outletId,
            orderId: order.id,
            kotNumber: `KOT-${payload.offlineRef}`,
            status: "QUEUED",
            itemsSnapshot: lineSpecs.map((l) => ({
              name: l.name,
              quantity: l.quantity,
              notes: l.kitchenNotes ?? null,
            })),
          },
        });

        const { roundOffPaise, payablePaise } = calculateRoundOffPaise(
          totalTaxablePaise + totalTaxPaise,
        );
        const invoiceNumber = await this.allocateInvoiceNumber(
          tx,
          user.tenantId,
          ev.outletId,
          outlet.code,
        );

        const taxBreakdown = Array.from(taxTotals.values()).map((c) => ({
          ...c,
          amountRupees: paiseToRupees(c.amountPaise),
        }));

        const bill = await tx.bill.create({
          data: {
            tenantId: user.tenantId,
            outletId: ev.outletId,
            orderId: order.id,
            invoiceNumber,
            offlineBillRef: payload.offlineRef,
            subtotalPaise: totalTaxablePaise,
            discountPaise: safeDiscountPaise,
            discountReason: payload.discountReason ?? null,
            discountBy: safeDiscountPaise > 0 ? user.userId : null,
            taxTotalPaise: totalTaxPaise,
            taxBreakdown,
            roundOffPaise,
            grandTotalPaise: payablePaise,
            grandTotal: paiseToRupees(payablePaise),
            status: "UNPAID",
          },
        });

        // Phase 6.2: Automatic recipe deduction on offline bill sync (never drops paid bill; logs negative-stock exception if short)
        if (this.recipesService) {
          const dedRes = await this.recipesService.deductForBillInTx(tx, {
            tenantId: user.tenantId,
            outletId: ev.outletId,
            billId: bill.id,
            orderType: payload.orderType,
            items: lineSpecs.map((l) => ({
              productId: l.productId,
              quantity: l.quantity,
            })),
            actorUserId: user.userId,
          });
          if (dedRes.negativeStockExceptions.length > 0) {
            conflicts.push(
              `Offline bill synced with negative stock exception on ${dedRes.negativeStockExceptions.length} ingredient(s).`,
            );
          }
        }

        // Process offline payments with strict payment safety
        let confirmedPaidPaise = 0;
        for (const p of payload.payments ?? []) {
          const pAmountPaise = rupeesToPaise(p.amountRupees);
          // CRITICAL: Offline UPI/Card without explicit confirmation stays OFFLINE_RECORDED (never auto-settled)
          const verificationStatus =
            p.verificationStatus ??
            (p.method === "CASH" ? "MANUAL_CONFIRMED" : "OFFLINE_RECORDED");

          await tx.payment.create({
            data: {
              tenantId: user.tenantId,
              outletId: ev.outletId,
              billId: bill.id,
              shiftId: payload.shiftId ?? null,
              method: p.method,
              verificationStatus,
              amountPaise: pAmountPaise,
              amount: paiseToRupees(pAmountPaise),
              referenceNumber: p.referenceNumber ?? null,
              idempotencyKey: p.idempotencyKey,
            },
          });

          if (CONFIRMED_PAYMENT_STATUSES.has(verificationStatus)) {
            confirmedPaidPaise += pAmountPaise;
          }
        }

        const finalBillStatus =
          confirmedPaidPaise >= payablePaise
            ? "PAID"
            : confirmedPaidPaise > 0
              ? "PARTIAL"
              : "UNPAID";

        if (finalBillStatus !== "UNPAID") {
          await tx.bill.update({
            where: { id: bill.id },
            data: { status: finalBillStatus },
          });
        }
        if (finalBillStatus === "PAID") {
          await tx.order.update({
            where: { id: order.id },
            data: { status: "COMPLETED" },
          });
        }

        const status: OfflineSyncStatus =
          conflicts.length > 0 ? "CONFLICT_FLAGGED" : "APPLIED";

        await tx.idempotencyKey.create({
          data: {
            tenantId: user.tenantId,
            key: ev.idempotencyKey,
            endpoint: "/api/v1/sync/push",
            responseStatus: 200,
            responseBody: {
              status,
              serverOrderId: order.id,
              serverInvoiceNumber: invoiceNumber,
              conflicts,
            },
          },
        });

        return {
          idempotencyKey: ev.idempotencyKey,
          status,
          serverOrderId: order.id,
          serverInvoiceNumber: invoiceNumber,
          ...(conflicts.length > 0 ? { error: conflicts.join(" ") } : {}),
        };
      });

      if (txResult.status === "CONFLICT_FLAGGED") {
        await this.auditLog.record({
          tenantId: user.tenantId,
          outletId: ev.outletId,
          actorUserId: user.userId,
          action: "SYNC_CONFLICT_FLAGGED",
          entityType: "order",
          entityId: txResult.serverOrderId ?? ev.idempotencyKey,
          afterState: {
            offlineRef: payload.offlineRef,
            serverInvoiceNumber: txResult.serverInvoiceNumber,
            conflict: txResult.error,
          },
          ipAddress,
        });
      }

      return txResult;
    } catch (err) {
      return {
        idempotencyKey: ev.idempotencyKey,
        status: "REJECTED",
        error: err instanceof Error ? err.message : "Failed to ingest offline event.",
      };
    }
  }

  async pullUpdates(
    user: AuthenticatedTenantUser,
    outletId: string,
    since?: string,
    clientEtag?: string,
  ) {
    this.assertOutletAccess(user, outletId);

    const { snapshot, etag } = await this.menuService.getCatalogSnapshot(
      user,
      outletId,
    );
    const catalogChanged = !clientEtag || clientEtag !== etag;

    const sinceDate = since ? new Date(since) : new Date(Date.now() - 24 * 3600_000);
    const recentOrders = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.order.findMany({
        where: {
          outletId,
          updatedAt: { gte: sinceDate },
        },
        include: {
          bill: { select: { id: true, invoiceNumber: true, status: true, offlineBillRef: true } },
        },
        orderBy: { updatedAt: "desc" },
        take: 50,
      }),
    );

    return {
      serverTime: new Date().toISOString(),
      etag,
      catalogChanged,
      catalog: catalogChanged ? snapshot : null,
      recentOrders,
    };
  }
}
