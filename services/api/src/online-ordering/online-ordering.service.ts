import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { randomBytes } from "crypto";
import {
  PrismaClient,
  resolveOnlineOrderTrackingTenant,
  resolveStorefrontTenant,
  resolveTableQrTenant,
  withTenantContext,
} from "@restaurant-os/database";
import {
  PERMISSIONS,
  RoleCode,
  type AuthenticatedTenantUser,
  type SupportedLocale,
} from "@restaurant-os/types";
import {
  calculateCouponDiscountPaise,
  calculateDeliveryChargePaise,
  calculateGst,
  calculateOnlineOrderProfitability,
  isValidOnlineOrderTransition,
  paiseToRupees,
  parseBigIntStrict,
  serializeBigInts,
  type OnlineOrderLifecycleStatus,
  type TaxComponentInput,
} from "@restaurant-os/utils";
import { buildCursorPage, normalizePageLimit } from "../common/pagination.util";
import {
  IntegrationsService,
  type OrderingPartnerChannel,
} from "../integrations/integrations.service";
import { KitchenGateway } from "../kitchen/kitchen.gateway";
import { PaymentGatewayService } from "../payments/payment-gateway.service";
import { PosBillingService } from "../pos/pos-billing.service";
import { AuditLogService } from "../security/audit-log.service";
import { hashSecret, verifySecret } from "../security/password.util";
import type {
  AssignDeliveryDto,
  CreateCouponDto,
  CreateDeliveryZoneDto,
  CustomerAuthDto,
  PlacePublicOrderDto,
  PlaceQrOrderDto,
  RefundOnlineOrderDto,
  UpdateOnlineOrderStatusDto,
  UpsertStorefrontConfigDto,
  VerifyOnlinePaymentDto,
} from "./online-ordering.dto";

@Injectable()
export class OnlineOrderingService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly posBilling: PosBillingService,
    private readonly paymentGateway: PaymentGatewayService,
    private readonly integrations: IntegrationsService,
    private readonly kitchenGateway: KitchenGateway,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string): void {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "You are not authorized to manage online orders for this outlet.",
      });
    }
  }

  private async resolveSystemActorForTenant(
    tenantId: string,
    outletId: string,
  ): Promise<AuthenticatedTenantUser> {
    return withTenantContext(this.prisma, tenantId, async (tx) => {
      const owner = await tx.user.findFirst({
        where: { tenantId, isActive: true },
        orderBy: { createdAt: "asc" },
      });
      if (!owner) {
        throw new NotFoundException("No active staff user found for tenant.");
      }
      return {
        userId: owner.id,
        tenantId,
        email: owner.email,
        fullName: owner.fullName,
        preferredLocale: (owner.preferredLocale as SupportedLocale) || "en-IN",
        roleCode: RoleCode.OWNER,
        isAllOutlets: true,
        allowedOutletIds: [outletId],
        permissions: Object.values(PERMISSIONS),
        maxDiscountPct: 100,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // 1. Storefront Config, Coupons & Delivery Zones (Staff Management)
  // ---------------------------------------------------------------------------

  async upsertStorefrontConfig(
    user: AuthenticatedTenantUser,
    dto: UpsertStorefrontConfigDto,
  ) {
    this.assertOutletAccess(user, dto.outletId);
    const slug = dto.slug.trim().toLowerCase();

    const saved = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      return tx.storefrontConfig.upsert({
        where: { outletId: dto.outletId },
        update: {
          slug,
          brandTitle: dto.brandTitle.trim(),
          taglineI18n: dto.taglineI18n ?? undefined,
          primaryColor: dto.primaryColor ?? undefined,
          isOrderingEnabled: dto.isOrderingEnabled ?? undefined,
          enableDelivery: dto.enableDelivery ?? undefined,
          enablePickup: dto.enablePickup ?? undefined,
          enableTakeaway: dto.enableTakeaway ?? undefined,
          allowGuestCheckout: dto.allowGuestCheckout ?? undefined,
          enableOnlinePayment: dto.enableOnlinePayment ?? undefined,
          enableCashOnDelivery: dto.enableCashOnDelivery ?? undefined,
          supportWhatsappPhone: dto.supportWhatsappPhone ?? undefined,
          defaultPackagingPaise: dto.defaultPackagingPaise ?? undefined,
        },
        create: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          slug,
          brandTitle: dto.brandTitle.trim(),
          taglineI18n: dto.taglineI18n ?? {},
          primaryColor: dto.primaryColor ?? "#EA580C",
          isOrderingEnabled: dto.isOrderingEnabled ?? true,
          enableDelivery: dto.enableDelivery ?? true,
          enablePickup: dto.enablePickup ?? true,
          enableTakeaway: dto.enableTakeaway ?? true,
          allowGuestCheckout: dto.allowGuestCheckout ?? true,
          enableOnlinePayment: dto.enableOnlinePayment ?? true,
          enableCashOnDelivery: dto.enableCashOnDelivery ?? true,
          supportWhatsappPhone: dto.supportWhatsappPhone ?? null,
          defaultPackagingPaise: dto.defaultPackagingPaise ?? 1500,
        },
      });
    });

    return serializeBigInts(saved);
  }

  async getStorefrontConfigForStaff(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    const cfg = await withTenantContext(this.prisma, user.tenantId, async (tx) =>
      tx.storefrontConfig.findFirst({
        where: { tenantId: user.tenantId, outletId },
      }),
    );
    return serializeBigInts(cfg);
  }

  async createCoupon(user: AuthenticatedTenantUser, dto: CreateCouponDto) {
    const code = dto.code.trim().toUpperCase();
    const saved = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const dup = await tx.coupon.findFirst({
        where: { tenantId: user.tenantId, code },
      });
      if (dup) throw new ConflictException(`Coupon ${code} already exists.`);
      return tx.coupon.create({
        data: {
          tenantId: user.tenantId,
          code,
          discountType: dto.discountType,
          discountValue: dto.discountValue,
          minOrderPaise: dto.minOrderPaise ?? 0,
          maxDiscountPaise: dto.maxDiscountPaise ?? null,
          usageLimit: dto.usageLimit ?? null,
        },
      });
    });
    return serializeBigInts(saved);
  }

  async listCoupons(user: AuthenticatedTenantUser) {
    const coupons = await withTenantContext(this.prisma, user.tenantId, async (tx) =>
      tx.coupon.findMany({
        where: { tenantId: user.tenantId },
        orderBy: { createdAt: "desc" },
      }),
    );
    return serializeBigInts({ coupons });
  }

  async createDeliveryZone(
    user: AuthenticatedTenantUser,
    dto: CreateDeliveryZoneDto,
  ) {
    this.assertOutletAccess(user, dto.outletId);
    const zone = await withTenantContext(this.prisma, user.tenantId, async (tx) =>
      tx.deliveryZone.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          name: dto.name.trim(),
          pincodes: dto.pincodes ?? [],
          deliveryFeePaise: dto.deliveryFeePaise,
          freeDeliveryAbovePaise: dto.freeDeliveryAbovePaise ?? null,
          minOrderPaise: dto.minOrderPaise ?? 0,
          estimatedMinutes: dto.estimatedMinutes ?? 35,
        },
      }),
    );
    return serializeBigInts(zone);
  }

  async listDeliveryZones(user: AuthenticatedTenantUser, outletId: string) {
    this.assertOutletAccess(user, outletId);
    const zones = await withTenantContext(this.prisma, user.tenantId, async (tx) =>
      tx.deliveryZone.findMany({
        where: { tenantId: user.tenantId, outletId, isActive: true },
        orderBy: { deliveryFeePaise: "asc" },
      }),
    );
    return serializeBigInts({ zones });
  }

  // ---------------------------------------------------------------------------
  // 2. Public Customer-Facing Storefront, Guest/Customer Auth & Checkout
  // ---------------------------------------------------------------------------

  async getPublicStorefront(slug: string) {
    const routed = await resolveStorefrontTenant(this.prisma, slug);
    if (!routed) {
      throw new NotFoundException({
        code: "STOREFRONT_NOT_FOUND",
        message: "Restaurant storefront not found or online ordering is disabled.",
      });
    }

    const data = await withTenantContext(this.prisma, routed.tenantId, async (tx) => {
      const [config, outlet, categories, products, zones] = await Promise.all([
        tx.storefrontConfig.findFirstOrThrow({
          where: { id: routed.configId, tenantId: routed.tenantId },
        }),
        tx.outlet.findFirstOrThrow({
          where: { id: routed.outletId, tenantId: routed.tenantId },
          select: { id: true, name: true, code: true, phone: true, address: true },
        }),
        tx.category.findMany({
          where: { tenantId: routed.tenantId, isActive: true, deletedAt: null },
          orderBy: { sortOrder: "asc" },
        }),
        tx.product.findMany({
          where: { tenantId: routed.tenantId, isActive: true, deletedAt: null },
          include: {
            taxGroup: true,
            variants: { where: { isActive: true, deletedAt: null } },
            outletOverrides: {
              where: { tenantId: routed.tenantId, outletId: routed.outletId },
            },
          },
          orderBy: { createdAt: "asc" },
        }),
        tx.deliveryZone.findMany({
          where: { tenantId: routed.tenantId, outletId: routed.outletId, isActive: true },
          orderBy: { deliveryFeePaise: "asc" },
        }),
      ]);

      return {
        config,
        outlet,
        categories,
        products: products.map((p) => {
          const ov = p.outletOverrides[0];
          return {
            id: p.id,
            categoryId: p.categoryId,
            nameI18n: p.nameI18n,
            descriptionI18n: p.descriptionI18n,
            dietaryType: p.dietaryType,
            imageUrl: p.imageUrl,
            pricePaise: ov?.priceOverridePaise ?? p.basePricePaise,
            isAvailable: ov ? ov.isAvailable : true,
            variants: p.variants.map((v) => ({
              id: v.id,
              nameI18n: v.nameI18n,
              pricePaise: v.pricePaise,
            })),
          };
        }),
        deliveryZones: zones,
      };
    });

    return serializeBigInts(data);
  }

  async customerAuth(slug: string, dto: CustomerAuthDto) {
    const routed = await resolveStorefrontTenant(this.prisma, slug);
    if (!routed) throw new NotFoundException("Storefront not found.");

    const phone = dto.phone.trim();
    const res = await withTenantContext(this.prisma, routed.tenantId, async (tx) => {
      const existing = await tx.customerProfile.findFirst({
        where: { tenantId: routed.tenantId, phone },
      });

      if (existing) {
        if (!existing.passwordHash || !verifySecret(dto.password, existing.passwordHash)) {
          throw new UnauthorizedException("Invalid phone or password.");
        }
        const orders = await tx.onlineOrder.findMany({
          where: { tenantId: routed.tenantId, customerId: existing.id },
          orderBy: { createdAt: "desc" },
          take: 20,
        });
        return {
          customer: {
            id: existing.id,
            name: existing.name,
            phone: existing.phone,
            savedAddresses: existing.savedAddresses,
          },
          orders,
        };
      }

      const created = await tx.customerProfile.create({
        data: {
          tenantId: routed.tenantId,
          phone,
          name: dto.name?.trim() || "Guest Customer",
          passwordHash: await hashSecret(dto.password),
          savedAddresses: (dto.address ? [dto.address] : []) as never,
        },
      });
      return {
        customer: {
          id: created.id,
          name: created.name,
          phone: created.phone,
          savedAddresses: created.savedAddresses,
        },
        orders: [],
      };
    });

    return serializeBigInts(res);
  }

  /**
   * Places a customer-facing online order with strict server-side price, tax, coupon & delivery calculation.
   * NEVER trusts client-supplied prices, taxes, or payment status.
   */
  async placePublicOrder(slug: string, dto: PlacePublicOrderDto) {
    const routed = await resolveStorefrontTenant(this.prisma, slug);
    if (!routed) throw new NotFoundException("Storefront not found.");

    const actor = await this.resolveSystemActorForTenant(
      routed.tenantId,
      routed.outletId,
    );

    // Check idempotency first
    const existing = await withTenantContext(this.prisma, routed.tenantId, async (tx) =>
      tx.onlineOrder.findFirst({
        where: { tenantId: routed.tenantId, idempotencyKey: dto.idempotencyKey },
        include: { transactions: true, order: { include: { items: true } } },
      }),
    );
    if (existing) {
      return serializeBigInts({
        idempotentReplay: true,
        onlineOrder: existing,
        payment: existing.transactions[0] ?? null,
      });
    }

    // Server-side pricing, availability, coupon & delivery validation
    const pricing = await withTenantContext(this.prisma, routed.tenantId, async (tx) => {
      const config = await tx.storefrontConfig.findFirstOrThrow({
        where: { id: routed.configId, tenantId: routed.tenantId },
      });

      const products = await tx.product.findMany({
        where: {
          tenantId: routed.tenantId,
          id: { in: dto.items.map((i) => i.productId) },
          isActive: true,
          deletedAt: null,
        },
        include: {
          taxGroup: true,
          variants: true,
          outletOverrides: {
            where: { tenantId: routed.tenantId, outletId: routed.outletId },
          },
        },
      });
      const prodMap = new Map(products.map((p) => [p.id, p]));

      let subtotalPaise = 0;
      let taxPaise = 0;

      for (const item of dto.items) {
        const prod = prodMap.get(item.productId);
        if (!prod) {
          throw new BadRequestException(`Product ${item.productId} is unavailable.`);
        }
        const ov = prod.outletOverrides[0];
        if (ov && !ov.isAvailable) {
          throw new BadRequestException(
            `Product ${(prod.nameI18n as Record<string, string>)["en-IN"] ?? prod.id} is currently out of stock.`,
          );
        }
        const variant = item.variantId
          ? prod.variants.find((v) => v.id === item.variantId)
          : null;
        const unitPrice = variant?.pricePaise ?? ov?.priceOverridePaise ?? prod.basePricePaise;
        const lineBase = unitPrice * item.quantity;
        subtotalPaise += lineBase;

        const taxRes = calculateGst({
          amountRupees: paiseToRupees(lineBase),
          isTaxInclusive: prod.taxGroup?.isInclusive ?? false,
          components:
            (prod.taxGroup?.components as unknown as TaxComponentInput[]) ?? [],
        });
        taxPaise += taxRes.taxTotalPaise;
      }

      // Coupon validation
      let discountPaise = 0;
      let appliedCouponId: string | null = null;
      if (dto.couponCode) {
        const coupon = await tx.coupon.findFirst({
          where: {
            tenantId: routed.tenantId,
            code: dto.couponCode.trim().toUpperCase(),
            isActive: true,
          },
        });
        if (!coupon) {
          throw new BadRequestException("Invalid or inactive coupon code.");
        }
        if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
          throw new BadRequestException("Coupon usage limit reached.");
        }
        const cRes = calculateCouponDiscountPaise({
          subtotalPaise,
          discountType: coupon.discountType,
          discountValue: coupon.discountValue,
          minOrderPaise: coupon.minOrderPaise,
          maxDiscountPaise: coupon.maxDiscountPaise,
        });
        if (!cRes.eligible) {
          throw new BadRequestException(cRes.reason ?? "Coupon not eligible.");
        }
        discountPaise = cRes.discountPaise;
        appliedCouponId = coupon.id;
      }

      // Delivery fee calculation
      let deliveryFeePaise = 0;
      if (dto.orderType === "DELIVERY") {
        const zone = dto.deliveryZoneId
          ? await tx.deliveryZone.findFirst({
              where: {
                id: dto.deliveryZoneId,
                tenantId: routed.tenantId,
                outletId: routed.outletId,
                isActive: true,
              },
            })
          : await tx.deliveryZone.findFirst({
              where: {
                tenantId: routed.tenantId,
                outletId: routed.outletId,
                isActive: true,
              },
              orderBy: { deliveryFeePaise: "asc" },
            });
        if (zone) {
          const dRes = calculateDeliveryChargePaise({
            orderType: "DELIVERY",
            subtotalPaise,
            zoneFeePaise: zone.deliveryFeePaise,
            freeDeliveryAbovePaise: zone.freeDeliveryAbovePaise,
            minOrderPaise: zone.minOrderPaise,
          });
          if (!dRes.eligible) {
            throw new BadRequestException(dRes.reason ?? "Below delivery minimum.");
          }
          deliveryFeePaise = dRes.deliveryFeePaise;
        }
      }

      if (appliedCouponId) {
        await tx.coupon.update({
          where: { id: appliedCouponId },
          data: { usedCount: { increment: 1 } },
        });
      }

      // Upsert lightweight customer profile for history
      const customer = await tx.customerProfile.upsert({
        where: {
          tenantId_phone: {
            tenantId: routed.tenantId,
            phone: dto.customerPhone.trim(),
          },
        },
        update: { name: dto.customerName.trim() },
        create: {
          tenantId: routed.tenantId,
          phone: dto.customerPhone.trim(),
          name: dto.customerName.trim(),
          preferredLocale: dto.customerLocale ?? "en-IN",
          savedAddresses: (dto.deliveryAddress ? [dto.deliveryAddress] : []) as never,
        },
      });

      const packagingCostPaise = config.defaultPackagingPaise;
      const grandTotalPaise =
        subtotalPaise - discountPaise + taxPaise + deliveryFeePaise;

      return {
        customerId: customer.id,
        subtotalPaise,
        discountPaise,
        taxPaise,
        deliveryFeePaise,
        packagingCostPaise,
        grandTotalPaise,
      };
    });

    // Reuse PosBillingService.createOrder so KOTs route & broadcast to KDS automatically!
    const posOrd = await this.posBilling.createOrder(actor, {
      outletId: routed.outletId,
      idempotencyKey: `pos-online:${dto.idempotencyKey}`,
      orderType: dto.orderType,
      notes: `Online (${dto.paymentMode}) - ${dto.customerName}`,
      items: dto.items.map((i) => ({
        productId: i.productId,
        variantId: i.variantId,
        quantity: i.quantity,
        kitchenNotes: i.kitchenNotes,
      })),
    });

    const trackingToken = `trk_${randomBytes(12).toString("hex")}`;
    const initialStatus: OnlineOrderLifecycleStatus =
      dto.paymentMode === "ONLINE" ? "PAYMENT_PENDING" : "RECEIVED";

    const onlineOrder = await withTenantContext(
      this.prisma,
      routed.tenantId,
      async (tx) =>
        tx.onlineOrder.create({
          data: {
            tenantId: routed.tenantId,
            outletId: routed.outletId,
            orderId: posOrd.order.id,
            customerId: pricing.customerId,
            deliveryZoneId: dto.deliveryZoneId ?? null,
            channel: "WEBSITE",
            trackingToken,
            idempotencyKey: dto.idempotencyKey,
            status: initialStatus,
            customerName: dto.customerName.trim(),
            customerPhone: dto.customerPhone.trim(),
            customerLocale: dto.customerLocale ?? "en-IN",
            deliveryAddress: (dto.deliveryAddress as object) ?? undefined,
            couponCode: dto.couponCode?.trim().toUpperCase() ?? null,
            subtotalPaise: BigInt(pricing.subtotalPaise),
            discountPaise: BigInt(pricing.discountPaise),
            taxPaise: BigInt(pricing.taxPaise),
            deliveryFeePaise: BigInt(pricing.deliveryFeePaise),
            packagingCostPaise: BigInt(pricing.packagingCostPaise),
            gatewayFeePaise:
              dto.paymentMode === "ONLINE"
                ? BigInt(Math.round((pricing.grandTotalPaise * 200) / 10000)) // ~2% gateway estimate
                : 0n,
            grandTotalPaise: BigInt(pricing.grandTotalPaise),
            deliveryStatus:
              dto.orderType === "DELIVERY" ? "UNASSIGNED" : "NOT_REQUIRED",
          },
          include: { order: { include: { items: true } } },
        }),
    );

    let payment = null;
    if (dto.paymentMode === "ONLINE") {
      payment = await this.paymentGateway.initiatePayment({
        tenantId: routed.tenantId,
        outletId: routed.outletId,
        onlineOrderId: onlineOrder.id,
        amountPaise: BigInt(pricing.grandTotalPaise),
        idempotencyKey: `pay-init:${dto.idempotencyKey}`,
      });
    }

    this.kitchenGateway.emitOnlineOrderEvent(
      routed.tenantId,
      routed.outletId,
      "online_order.created",
      serializeBigInts(onlineOrder),
    );

    await this.integrations.sendWhatsAppNotification({
      tenantId: routed.tenantId,
      outletId: routed.outletId,
      templateName: "order_confirmed",
      locale: (dto.customerLocale as SupportedLocale) ?? "en-IN",
      recipientPhone: dto.customerPhone.trim(),
      variables: {
        orderNumber: posOrd.order.orderNumber,
        total: (pricing.grandTotalPaise / 100).toFixed(2),
        trackUrl: `/order/${slug}?track=${trackingToken}`,
      },
    });

    return serializeBigInts({
      idempotentReplay: false,
      onlineOrder,
      payment,
    });
  }

  async verifyOnlinePayment(dto: VerifyOnlinePaymentDto) {
    const res = (await this.paymentGateway.verifyCheckoutPayment(dto)) as {
      idempotentReplay: boolean;
      transaction: { onlineOrderId: string; tenantId: string; outletId: string };
    };

    // Automatically finalize POS bill & deduct recipe inventory idempotently once payment is confirmed
    const actor = await this.resolveSystemActorForTenant(
      res.transaction.tenantId,
      res.transaction.outletId,
    );
    const onlineOrd = await withTenantContext(
      this.prisma,
      res.transaction.tenantId,
      async (tx) =>
        tx.onlineOrder.findFirstOrThrow({
          where: { id: res.transaction.onlineOrderId },
        }),
    );

    await this.posBilling.finalizeBill(actor, onlineOrd.orderId, {
      discountRupees: Number(onlineOrd.discountPaise) / 100,
      discountReason: onlineOrd.couponCode
        ? `Online coupon ${onlineOrd.couponCode}`
        : undefined,
    });

    this.kitchenGateway.emitOnlineOrderEvent(
      res.transaction.tenantId,
      res.transaction.outletId,
      "online_order.updated",
      serializeBigInts(onlineOrd),
    );

    return res;
  }

  async trackPublicOrder(trackingToken: string) {
    const routed = await resolveOnlineOrderTrackingTenant(
      this.prisma,
      trackingToken,
    );
    if (!routed) {
      throw new NotFoundException("Order tracking token not found.");
    }
    const order = await withTenantContext(this.prisma, routed.tenantId, async (tx) =>
      tx.onlineOrder.findFirstOrThrow({
        where: { id: routed.onlineOrderId, tenantId: routed.tenantId },
        include: {
          order: { include: { items: true, kots: true } },
          outlet: { select: { id: true, name: true, phone: true } },
        },
      }),
    );
    return serializeBigInts(order);
  }

  // ---------------------------------------------------------------------------
  // 3. QR Table Ordering (No mandatory login, Multi-order per table, QR Revocation)
  // ---------------------------------------------------------------------------

  async regenerateTableQr(user: AuthenticatedTenantUser, tableId: string) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const table = await tx.diningTable.findFirst({
        where: { id: tableId, tenantId: user.tenantId, deletedAt: null },
      });
      if (!table) throw new NotFoundException("Dining table not found.");
      this.assertOutletAccess(user, table.outletId);

      // Revoke previous QR sessions
      await tx.tableQrSession.updateMany({
        where: { tenantId: user.tenantId, tableId: table.id, isRevoked: false },
        data: { isRevoked: true },
      });

      const nextQrToken = `qr_${randomBytes(12).toString("hex")}`;
      return tx.diningTable.update({
        where: { id: table.id },
        data: { qrToken: nextQrToken },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: updated.outletId,
      actorUserId: user.userId,
      action: "TABLE_QR_REGENERATED",
      entityType: "dining_table",
      entityId: updated.id,
    });

    return serializeBigInts({ tableId: updated.id, qrToken: updated.qrToken });
  }

  async revokeTableQr(user: AuthenticatedTenantUser, tableId: string) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const table = await tx.diningTable.findFirst({
        where: { id: tableId, tenantId: user.tenantId, deletedAt: null },
      });
      if (!table) throw new NotFoundException("Dining table not found.");
      this.assertOutletAccess(user, table.outletId);

      await tx.tableQrSession.updateMany({
        where: { tenantId: user.tenantId, tableId: table.id, isRevoked: false },
        data: { isRevoked: true },
      });

      return tx.diningTable.update({
        where: { id: table.id },
        data: { qrToken: null },
      });
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: updated.outletId,
      actorUserId: user.userId,
      action: "TABLE_QR_REVOKED",
      entityType: "dining_table",
      entityId: updated.id,
    });

    return { tableId: updated.id, revoked: true };
  }

  async getPublicQrMenu(qrToken: string) {
    const routed = await resolveTableQrTenant(this.prisma, qrToken);
    if (!routed) {
      throw new NotFoundException({
        code: "QR_INVALID_OR_REVOKED",
        message: "This table QR code is invalid or has been revoked.",
      });
    }

    const data = await withTenantContext(this.prisma, routed.tenantId, async (tx) => {
      const [table, outlet, categories, products, session] = await Promise.all([
        tx.diningTable.findFirstOrThrow({
          where: { id: routed.tableId, tenantId: routed.tenantId },
        }),
        tx.outlet.findFirstOrThrow({
          where: { id: routed.outletId, tenantId: routed.tenantId },
          select: { id: true, name: true, code: true },
        }),
        tx.category.findMany({
          where: { tenantId: routed.tenantId, isActive: true, deletedAt: null },
          orderBy: { sortOrder: "asc" },
        }),
        tx.product.findMany({
          where: { tenantId: routed.tenantId, isActive: true, deletedAt: null },
          include: {
            variants: { where: { isActive: true, deletedAt: null } },
            outletOverrides: {
              where: { tenantId: routed.tenantId, outletId: routed.outletId },
            },
          },
          orderBy: { createdAt: "asc" },
        }),
        tx.tableQrSession.create({
          data: {
            tenantId: routed.tenantId,
            outletId: routed.outletId,
            tableId: routed.tableId,
            sessionToken: `qrs_${randomBytes(10).toString("hex")}`,
            expiresAt: new Date(Date.now() + 4 * 3600_000),
          },
        }),
      ]);

      return {
        table: {
          id: table.id,
          tableNumber: table.tableNumber,
          sectionName: table.sectionName,
          status: table.status,
        },
        outlet,
        sessionToken: session.sessionToken,
        categories,
        products: products.map((p) => {
          const ov = p.outletOverrides[0];
          return {
            id: p.id,
            categoryId: p.categoryId,
            nameI18n: p.nameI18n,
            descriptionI18n: p.descriptionI18n,
            dietaryType: p.dietaryType,
            pricePaise: ov?.priceOverridePaise ?? p.basePricePaise,
            isAvailable: ov ? ov.isAvailable : true,
            variants: p.variants.map((v) => ({
              id: v.id,
              nameI18n: v.nameI18n,
              pricePaise: v.pricePaise,
            })),
          };
        }),
      };
    });

    return serializeBigInts(data);
  }

  async placeQrTableOrder(qrToken: string, dto: PlaceQrOrderDto) {
    const routed = await resolveTableQrTenant(this.prisma, qrToken);
    if (!routed) {
      throw new NotFoundException({
        code: "QR_INVALID_OR_REVOKED",
        message: "This table QR code is invalid or has been revoked.",
      });
    }

    const existing = await withTenantContext(this.prisma, routed.tenantId, async (tx) =>
      tx.onlineOrder.findFirst({
        where: { tenantId: routed.tenantId, idempotencyKey: dto.idempotencyKey },
        include: { order: { include: { items: true, kots: true } } },
      }),
    );
    if (existing) {
      return serializeBigInts({ idempotentReplay: true, onlineOrder: existing });
    }

    const actor = await this.resolveSystemActorForTenant(
      routed.tenantId,
      routed.outletId,
    );

    const posOrd = await this.posBilling.createOrder(actor, {
      outletId: routed.outletId,
      tableId: routed.tableId,
      idempotencyKey: `pos-qr:${dto.idempotencyKey}`,
      orderType: "DINE_IN",
      notes: `QR Table Order (${dto.customerName?.trim() || "Table Guest"})`,
      items: dto.items.map((i) => ({
        productId: i.productId,
        variantId: i.variantId,
        quantity: i.quantity,
        kitchenNotes: i.kitchenNotes,
      })),
    });

    const subtotalPaise = posOrd.order.items.reduce(
      (s, i) => s + i.lineTotalPaise,
      0,
    );

    const onlineOrder = await withTenantContext(
      this.prisma,
      routed.tenantId,
      async (tx) =>
        tx.onlineOrder.create({
          data: {
            tenantId: routed.tenantId,
            outletId: routed.outletId,
            orderId: posOrd.order.id,
            channel: "QR_TABLE",
            trackingToken: `trk_${randomBytes(12).toString("hex")}`,
            idempotencyKey: dto.idempotencyKey,
            status: "ACCEPTED",
            customerName: dto.customerName?.trim() || "Table Guest",
            customerPhone: dto.customerPhone?.trim() || "0000000000",
            customerLocale: dto.customerLocale ?? "en-IN",
            subtotalPaise: BigInt(subtotalPaise),
            grandTotalPaise: BigInt(subtotalPaise),
            deliveryStatus: "NOT_REQUIRED",
          },
          include: { order: { include: { items: true, kots: true } } },
        }),
    );

    this.kitchenGateway.emitOnlineOrderEvent(
      routed.tenantId,
      routed.outletId,
      "online_order.created",
      serializeBigInts(onlineOrder),
    );

    return serializeBigInts({ idempotentReplay: false, onlineOrder });
  }

  // ---------------------------------------------------------------------------
  // 4. Staff Order Lifecycle, Delivery Assignment, Refunds & Online Profitability
  // ---------------------------------------------------------------------------

  async listOnlineOrders(
    user: AuthenticatedTenantUser,
    outletId: string,
    options?: { status?: string; channel?: string; cursor?: string; limit?: number },
  ) {
    this.assertOutletAccess(user, outletId);
    const limit = normalizePageLimit(options?.limit, 25, 100);

    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const rows = await tx.onlineOrder.findMany({
        where: {
          tenantId: user.tenantId,
          outletId,
          ...(options?.status
            ? { status: options.status as OnlineOrderLifecycleStatus }
            : {}),
          ...(options?.channel
            ? {
                channel: options.channel as
                  | "WEBSITE"
                  | "QR_TABLE"
                  | "SWIGGY"
                  | "ZOMATO"
                  | "ONDC"
                  | "WHATSAPP",
              }
            : {}),
        },
        include: {
          order: { include: { items: true, kots: true, bill: true } },
          transactions: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        ...(options?.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
      });
      return buildCursorPage(rows, limit);
    });

    return serializeBigInts({
      onlineOrders: res.items,
      pagination: res.pagination,
    });
  }

  async updateOnlineOrderStatus(
    user: AuthenticatedTenantUser,
    onlineOrderId: string,
    dto: UpdateOnlineOrderStatusDto,
  ) {
    const current = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const ord = await tx.onlineOrder.findFirst({
        where: { id: onlineOrderId, tenantId: user.tenantId },
        include: { order: { include: { bill: true } } },
      });
      if (!ord) throw new NotFoundException("Online order not found.");
      this.assertOutletAccess(user, ord.outletId);
      return ord;
    });

    if (
      !isValidOnlineOrderTransition(
        current.status as OnlineOrderLifecycleStatus,
        dto.status,
      )
    ) {
      throw new ConflictException({
        code: "INVALID_ORDER_STATUS_TRANSITION",
        message: `Cannot transition online order from ${current.status} to ${dto.status}.`,
      });
    }

    // On ACCEPTED, ensure POS bill is finalized & FEFO recipe inventory deducted (idempotent!)
    if (dto.status === "ACCEPTED" && !current.order.bill) {
      await this.posBilling.finalizeBill(user, current.orderId, {
        discountRupees: Number(current.discountPaise) / 100,
        discountReason: current.couponCode
          ? `Online coupon ${current.couponCode}`
          : undefined,
      });
    }

    // On CANCELLED, void POS bill (with compensating inventory reversal or prepared wastage)
    if (dto.status === "CANCELLED" && current.order.bill && current.order.bill.status !== "VOIDED") {
      await this.posBilling.voidBill(user, current.order.bill.id, {
        reason: dto.reason?.trim() || "Online order cancelled",
        foodAlreadyPrepared: dto.foodAlreadyPrepared ?? false,
      });
    }

    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) =>
      tx.onlineOrder.update({
        where: { id: current.id },
        data: {
          status: dto.status,
          cancelReason:
            dto.status === "CANCELLED" ? dto.reason?.trim() || "Cancelled" : undefined,
          ...(dto.status === "DISPATCHED" ? { deliveryStatus: "OUT_FOR_DELIVERY" } : {}),
          ...(dto.status === "DELIVERED" ? { deliveryStatus: "DELIVERED" } : {}),
        },
        include: { order: true },
      }),
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      outletId: updated.outletId,
      actorUserId: user.userId,
      action: "ONLINE_ORDER_STATUS_UPDATED",
      entityType: "online_order",
      entityId: updated.id,
      beforeState: { status: current.status },
      afterState: { status: dto.status, reason: dto.reason ?? null },
    });

    this.kitchenGateway.emitOnlineOrderEvent(
      user.tenantId,
      updated.outletId,
      "online_order.updated",
      serializeBigInts(updated),
    );

    await this.integrations.sendWhatsAppNotification({
      tenantId: user.tenantId,
      outletId: updated.outletId,
      templateName: dto.status === "CANCELLED" ? "order_cancelled" : "order_status_updated",
      locale: (updated.customerLocale as SupportedLocale) || "en-IN",
      recipientPhone: updated.customerPhone,
      variables: {
        orderNumber: updated.order.orderNumber,
        status: dto.status,
        reason: dto.reason ?? "Cancelled",
      },
    });

    return serializeBigInts(updated);
  }

  async assignDelivery(
    user: AuthenticatedTenantUser,
    onlineOrderId: string,
    dto: AssignDeliveryDto,
  ) {
    const updated = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const ord = await tx.onlineOrder.findFirst({
        where: { id: onlineOrderId, tenantId: user.tenantId },
      });
      if (!ord) throw new NotFoundException("Online order not found.");
      this.assertOutletAccess(user, ord.outletId);

      return tx.onlineOrder.update({
        where: { id: ord.id },
        data: {
          deliveryPartnerName: dto.deliveryPartnerName?.trim() ?? ord.deliveryPartnerName,
          deliveryPartnerPhone: dto.deliveryPartnerPhone?.trim() ?? ord.deliveryPartnerPhone,
          deliveryStatus: dto.deliveryStatus,
          deliveryCostPaise:
            dto.deliveryCostPaise !== undefined
              ? BigInt(dto.deliveryCostPaise)
              : undefined,
          deliveryFailureReason: dto.deliveryFailureReason?.trim() ?? undefined,
          ...(dto.deliveryStatus === "DELIVERED" ? { status: "DELIVERED" } : {}),
        },
      });
    });

    return serializeBigInts(updated);
  }

  async refundOnlineOrder(
    user: AuthenticatedTenantUser,
    onlineOrderId: string,
    dto: RefundOnlineOrderDto,
  ) {
    const ord = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const found = await tx.onlineOrder.findFirst({
        where: { id: onlineOrderId, tenantId: user.tenantId },
      });
      if (!found) throw new NotFoundException("Online order not found.");
      this.assertOutletAccess(user, found.outletId);
      return found;
    });

    return this.paymentGateway.refundTransaction({
      tenantId: user.tenantId,
      outletId: ord.outletId,
      onlineOrderId: ord.id,
      amountPaise: parseBigIntStrict(dto.amountPaise, "amountPaise"),
      reason: dto.reason.trim(),
      actorUserId: user.userId,
    });
  }

  /**
   * Third-party partner webhook ingestion (Swiggy / Zomato / ONDC).
   * Validates HMAC signature, deduplicates externalEventId, computes configured platform commission,
   * and feeds directly into OnlineOrder + POS/KOT/KDS!
   */
  async ingestPartnerOrderWebhook(
    user: AuthenticatedTenantUser,
    channel: OrderingPartnerChannel,
    params: {
      rawBody: string;
      signature: string;
      outletId: string;
      externalOrderId: string;
      customerName: string;
      customerPhone: string;
      items: Array<{ productId: string; quantity: number }>;
    },
  ) {
    this.assertOutletAccess(user, params.outletId);
    this.integrations.verifyPartnerWebhookSignature(
      channel,
      params.rawBody,
      params.signature,
    );

    const logRes = await this.integrations.logInboundPartnerEvent({
      tenantId: user.tenantId,
      channel,
      eventType: "ORDER_CREATED",
      externalEventId: params.externalOrderId,
      payload: {
        outletId: params.outletId,
        externalOrderId: params.externalOrderId,
        itemCount: params.items.length,
      },
    });
    if (logRes.duplicateIgnored) {
      return { duplicateIgnored: true };
    }

    const posOrd = await this.posBilling.createOrder(user, {
      outletId: params.outletId,
      idempotencyKey: `partner-${channel}:${params.externalOrderId}`,
      orderType: "DELIVERY",
      notes: `${channel} #${params.externalOrderId}`,
      items: params.items,
    });

    const subtotalPaise = posOrd.order.items.reduce((s, i) => s + i.lineTotalPaise, 0);

    const onlineOrder = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const cfg = await tx.integrationConfig.findFirst({
          where: { tenantId: user.tenantId, channel },
        });
        const commissionBps = cfg?.commissionBps ?? 2200; // Default 22% Swiggy/Zomato estimate
        const commissionPaise = BigInt(
          Math.round((subtotalPaise * commissionBps) / 10000),
        );

        return tx.onlineOrder.create({
          data: {
            tenantId: user.tenantId,
            outletId: params.outletId,
            orderId: posOrd.order.id,
            channel,
            externalOrderId: params.externalOrderId,
            trackingToken: `trk_${randomBytes(12).toString("hex")}`,
            idempotencyKey: `partner-${channel}:${params.externalOrderId}`,
            status: "RECEIVED",
            customerName: params.customerName,
            customerPhone: params.customerPhone,
            subtotalPaise: BigInt(subtotalPaise),
            platformCommissionPaise: commissionPaise,
            packagingCostPaise: 1500n,
            grandTotalPaise: BigInt(subtotalPaise),
            deliveryStatus: "UNASSIGNED",
          },
        });
      },
    );

    this.kitchenGateway.emitOnlineOrderEvent(
      user.tenantId,
      params.outletId,
      "online_order.created",
      serializeBigInts(onlineOrder),
    );

    return serializeBigInts({ duplicateIgnored: false, onlineOrder });
  }

  /**
   * Online Order Profitability Report (Outlet-wise & Platform-wise).
   * Explicitly distinguishes Contribution Margin from Net Business Profit.
   */
  async getOnlineProfitabilityReport(
    user: AuthenticatedTenantUser,
    outletId: string,
  ) {
    this.assertOutletAccess(user, outletId);

    const report = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const orders = await tx.onlineOrder.findMany({
          where: { tenantId: user.tenantId, outletId },
          select: {
            channel: true,
            subtotalPaise: true,
            discountPaise: true,
            taxPaise: true,
            platformCommissionPaise: true,
            gatewayFeePaise: true,
            packagingCostPaise: true,
            deliveryCostPaise: true,
            refundedPaise: true,
          },
        });

        const byChannel = new Map<
          string,
          {
            orderCount: number;
            grossItemSalesPaise: bigint;
            discountsPaise: bigint;
            gstCollectedPaise: bigint;
            platformCommissionPaise: bigint;
            gatewayFeePaise: bigint;
            packagingCostPaise: bigint;
            deliveryCostPaise: bigint;
            refundsPaise: bigint;
          }
        >();

        for (const o of orders) {
          const cur = byChannel.get(o.channel) ?? {
            orderCount: 0,
            grossItemSalesPaise: 0n,
            discountsPaise: 0n,
            gstCollectedPaise: 0n,
            platformCommissionPaise: 0n,
            gatewayFeePaise: 0n,
            packagingCostPaise: 0n,
            deliveryCostPaise: 0n,
            refundsPaise: 0n,
          };
          cur.orderCount += 1;
          cur.grossItemSalesPaise += o.subtotalPaise;
          cur.discountsPaise += o.discountPaise;
          cur.gstCollectedPaise += o.taxPaise;
          cur.platformCommissionPaise += o.platformCommissionPaise;
          cur.gatewayFeePaise += o.gatewayFeePaise;
          cur.packagingCostPaise += o.packagingCostPaise;
          cur.deliveryCostPaise += o.deliveryCostPaise;
          cur.refundsPaise += o.refundedPaise;
          byChannel.set(o.channel, cur);
        }

        const platforms = Array.from(byChannel.entries()).map(([channel, agg]) => ({
          channel,
          ...agg,
          ...calculateOnlineOrderProfitability(agg),
        }));

        return {
          outletId,
          disclaimer:
            "Contribution Margin = Net Item Sales − (Platform Commissions + Payment Gateway Fees + Packaging + Delivery Costs + Refunds). This is NOT audited Net Business Profit; gateway fees and commissions without live partner settlement files are clearly marked estimates.",
          platforms,
        };
      },
    );

    return serializeBigInts(report);
  }
}
