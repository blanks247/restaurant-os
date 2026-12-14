import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomBytes } from "crypto";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import {
  calculateLoyaltyEarnPoints,
  calculateLoyaltyRedeemPaise,
  classifyCustomerRfmSegment,
  parseBigIntStrict,
  serializeBigInts,
} from "@restaurant-os/utils";
import { buildCursorPage, normalizePageLimit } from "../common/pagination.util";
import { AuditLogService } from "../security/audit-log.service";
import type {
  CreateFeedbackDto,
  LaunchCampaignDto,
  LoyaltyEarnDto,
  LoyaltyRedeemDto,
  UpsertCustomerDto,
  UpsertLoyaltyProgramDto,
} from "./crm.dto";

function tierForSpend(totalSpendPaise: bigint): "NONE" | "SILVER" | "GOLD" | "PLATINUM" {
  if (totalSpendPaise >= 1000000n) return "PLATINUM"; // ₹10,000+
  if (totalSpendPaise >= 500000n) return "GOLD"; // ₹5,000+
  if (totalSpendPaise >= 150000n) return "SILVER"; // ₹1,500+
  return "NONE";
}

@Injectable()
export class CrmService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  private assertOutletAccess(user: AuthenticatedTenantUser, outletId: string) {
    if (!user.isAllOutlets && !user.allowedOutletIds.includes(outletId)) {
      throw new ForbiddenException({
        code: "OUTLET_ACCESS_DENIED",
        message: "Not authorized to access CRM data for this outlet.",
      });
    }
  }

  async getLoyaltyProgram(user: AuthenticatedTenantUser) {
    const program = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.loyaltyProgram.findUnique({
        where: { tenantId: user.tenantId },
      });
      if (existing) return existing;
      return tx.loyaltyProgram.create({
        data: { tenantId: user.tenantId },
      });
    });
    return serializeBigInts({ program });
  }

  async upsertLoyaltyProgram(
    user: AuthenticatedTenantUser,
    dto: UpsertLoyaltyProgramDto,
  ) {
    const program = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.loyaltyProgram.upsert({
        where: { tenantId: user.tenantId },
        update: {
          pointsPer100Rupees: dto.pointsPer100Rupees,
          paisePerPointRedeem: dto.paisePerPointRedeem,
          minRedeemPoints: dto.minRedeemPoints,
          birthdayBonusPoints: dto.birthdayBonusPoints,
          referralBonusPoints: dto.referralBonusPoints,
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        create: {
          tenantId: user.tenantId,
          pointsPer100Rupees: dto.pointsPer100Rupees,
          paisePerPointRedeem: dto.paisePerPointRedeem,
          minRedeemPoints: dto.minRedeemPoints,
          birthdayBonusPoints: dto.birthdayBonusPoints,
          referralBonusPoints: dto.referralBonusPoints,
          isActive: dto.isActive ?? true,
        },
      }),
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "LOYALTY_PROGRAM_UPDATED",
      entityType: "loyalty_program",
      entityId: program.id,
      afterState: dto as unknown as Record<string, unknown>,
    });

    return serializeBigInts({ program });
  }

  async upsertCustomer(user: AuthenticatedTenantUser, dto: UpsertCustomerDto) {
    const phone = dto.phone.trim();
    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.customerProfile.findUnique({
        where: { tenantId_phone: { tenantId: user.tenantId, phone } },
      });

      if (existing) {
        const updated = await tx.customerProfile.update({
          where: { id: existing.id },
          data: {
            name: dto.name.trim(),
            ...(dto.email !== undefined ? { email: dto.email.trim() } : {}),
            ...(dto.preferredLocale ? { preferredLocale: dto.preferredLocale } : {}),
            ...(dto.dateOfBirth ? { dateOfBirth: new Date(dto.dateOfBirth) } : {}),
            ...(dto.marketingConsent !== undefined
              ? { marketingConsent: dto.marketingConsent }
              : {}),
            ...(dto.whatsappOptIn !== undefined ? { whatsappOptIn: dto.whatsappOptIn } : {}),
            ...(dto.membershipTier ? { membershipTier: dto.membershipTier } : {}),
            ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          },
        });
        return { customer: updated, referralAwarded: false };
      }

      let referrerId: string | null = null;
      if (dto.referredByCode?.trim()) {
        const ref = await tx.customerProfile.findFirst({
          where: {
            tenantId: user.tenantId,
            referralCode: dto.referredByCode.trim().toUpperCase(),
          },
        });
        if (ref) referrerId = ref.id;
      }

      const referralCode = `REF-${randomBytes(3).toString("hex").toUpperCase()}`;
      const created = await tx.customerProfile.create({
        data: {
          tenantId: user.tenantId,
          name: dto.name.trim(),
          phone,
          email: dto.email?.trim() || null,
          preferredLocale: dto.preferredLocale ?? "en-IN",
          dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : null,
          marketingConsent: dto.marketingConsent ?? false,
          whatsappOptIn: dto.whatsappOptIn ?? false,
          membershipTier: dto.membershipTier ?? "NONE",
          referralCode,
          referredByCustomerId: referrerId,
          notes: dto.notes?.trim() || null,
        },
      });

      let referralAwarded = false;
      if (referrerId) {
        const prog = await tx.loyaltyProgram.findUnique({
          where: { tenantId: user.tenantId },
        });
        const bonus = prog?.referralBonusPoints ?? 100;
        if (bonus > 0) {
          const refUpdated = await tx.customerProfile.update({
            where: { id: referrerId },
            data: { loyaltyPointsBalance: { increment: bonus } },
          });
          await tx.loyaltyTransaction.create({
            data: {
              tenantId: user.tenantId,
              customerId: referrerId,
              txnType: "REFERRAL_BONUS",
              pointsDelta: bonus,
              balanceAfter: refUpdated.loyaltyPointsBalance,
              notes: `Referred ${created.name} (${created.phone})`,
              idempotencyKey: `ref:${referrerId}:${created.id}`,
              createdBy: user.userId,
            },
          });
          referralAwarded = true;
        }
      }

      return { customer: created, referralAwarded };
    });

    return serializeBigInts(res);
  }

  async listCustomers(
    user: AuthenticatedTenantUser,
    query: { search?: string; segment?: string; cursor?: string; limit?: number },
  ) {
    const limit = normalizePageLimit(query.limit ?? 30);
    const nowMs = Date.now();

    const page = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const rows = await tx.customerProfile.findMany({
        where: {
          tenantId: user.tenantId,
          ...(query.search
            ? {
                OR: [
                  { name: { contains: query.search, mode: "insensitive" } },
                  { phone: { contains: query.search, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      });
      return buildCursorPage(rows, limit);
    });

    const enriched = page.items
      .map((c) => {
        const daysSinceLastOrder = c.lastOrderAt
          ? Math.floor((nowMs - c.lastOrderAt.getTime()) / (24 * 60 * 60 * 1000))
          : null;
        const segment = classifyCustomerRfmSegment({
          daysSinceLastOrder,
          orderCount: c.orderCount,
          totalSpendPaise: c.totalSpendPaise,
        });
        return { ...c, rfmSegment: segment };
      })
      .filter((c) => !query.segment || query.segment === "ALL" || c.rfmSegment === query.segment);

    return serializeBigInts({
      customers: enriched,
      pagination: page.pagination,
    });
  }

  async earnLoyaltyPoints(
    user: AuthenticatedTenantUser,
    customerId: string,
    dto: LoyaltyEarnDto,
  ) {
    const netSpendPaise = parseBigIntStrict(dto.netSpendPaise, "netSpendPaise");
    if (netSpendPaise <= 0n) {
      throw new BadRequestException("netSpendPaise must be > 0");
    }

    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.loyaltyTransaction.findUnique({
        where: {
          tenantId_idempotencyKey: {
            tenantId: user.tenantId,
            idempotencyKey: dto.idempotencyKey,
          },
        },
      });
      if (existing) {
        return { transaction: existing, idempotentReplay: true };
      }

      const cust = await tx.customerProfile.findFirst({
        where: { id: customerId, tenantId: user.tenantId },
      });
      if (!cust) throw new NotFoundException("Customer not found.");

      const program =
        (await tx.loyaltyProgram.findUnique({ where: { tenantId: user.tenantId } })) ??
        (await tx.loyaltyProgram.create({ data: { tenantId: user.tenantId } }));

      const points = calculateLoyaltyEarnPoints({
        netSpendPaise,
        pointsPer100Rupees: program.pointsPer100Rupees,
      });

      const nextSpend = cust.totalSpendPaise + netSpendPaise;
      const nextTier = tierForSpend(nextSpend);
      const updatedCust = await tx.customerProfile.update({
        where: { id: cust.id },
        data: {
          loyaltyPointsBalance: { increment: points },
          totalSpendPaise: nextSpend,
          orderCount: { increment: 1 },
          lastOrderAt: new Date(),
          membershipTier: nextTier,
        },
      });

      const txn = await tx.loyaltyTransaction.create({
        data: {
          tenantId: user.tenantId,
          customerId: cust.id,
          txnType: "EARN",
          pointsDelta: points,
          balanceAfter: updatedCust.loyaltyPointsBalance,
          referenceOrder: dto.referenceOrder ?? null,
          idempotencyKey: dto.idempotencyKey,
          createdBy: user.userId,
        },
      });

      return {
        transaction: txn,
        membershipTier: updatedCust.membershipTier,
        balanceAfter: updatedCust.loyaltyPointsBalance,
        idempotentReplay: false,
      };
    });

    return serializeBigInts(res);
  }

  async redeemLoyaltyPoints(
    user: AuthenticatedTenantUser,
    customerId: string,
    dto: LoyaltyRedeemDto,
  ) {
    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.loyaltyTransaction.findUnique({
        where: {
          tenantId_idempotencyKey: {
            tenantId: user.tenantId,
            idempotencyKey: dto.idempotencyKey,
          },
        },
      });
      if (existing) {
        return { transaction: existing, idempotentReplay: true };
      }

      const cust = await tx.customerProfile.findFirst({
        where: { id: customerId, tenantId: user.tenantId },
      });
      if (!cust) throw new NotFoundException("Customer not found.");

      const program =
        (await tx.loyaltyProgram.findUnique({ where: { tenantId: user.tenantId } })) ??
        (await tx.loyaltyProgram.create({ data: { tenantId: user.tenantId } }));

      const evalRes = calculateLoyaltyRedeemPaise({
        pointsToRedeem: dto.pointsToRedeem,
        availablePoints: cust.loyaltyPointsBalance,
        paisePerPoint: program.paisePerPointRedeem,
        minRedeemPoints: program.minRedeemPoints,
      });
      if (!evalRes.eligible) {
        throw new BadRequestException(evalRes.reason ?? "Redemption not eligible.");
      }

      const updatedCust = await tx.customerProfile.update({
        where: { id: cust.id },
        data: { loyaltyPointsBalance: { decrement: dto.pointsToRedeem } },
      });

      const txn = await tx.loyaltyTransaction.create({
        data: {
          tenantId: user.tenantId,
          customerId: cust.id,
          txnType: "REDEEM",
          pointsDelta: -dto.pointsToRedeem,
          balanceAfter: updatedCust.loyaltyPointsBalance,
          referenceOrder: dto.referenceOrder ?? null,
          notes: `Redeemed ${dto.pointsToRedeem} pts for ₹${Number(evalRes.discountPaise) / 100}`,
          idempotencyKey: dto.idempotencyKey,
          createdBy: user.userId,
        },
      });

      return {
        transaction: txn,
        discountPaise: evalRes.discountPaise,
        balanceAfter: updatedCust.loyaltyPointsBalance,
        idempotentReplay: false,
      };
    });

    return serializeBigInts(res);
  }

  async awardBirthdayBonus(user: AuthenticatedTenantUser, customerId: string) {
    const year = new Date().getUTCFullYear();
    const idemKey = `bday:${customerId}:${year}`;

    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const existing = await tx.loyaltyTransaction.findUnique({
        where: { tenantId_idempotencyKey: { tenantId: user.tenantId, idempotencyKey: idemKey } },
      });
      if (existing) {
        return { transaction: existing, alreadyAwardedThisYear: true };
      }

      const cust = await tx.customerProfile.findFirst({
        where: { id: customerId, tenantId: user.tenantId },
      });
      if (!cust) throw new NotFoundException("Customer not found.");

      const program =
        (await tx.loyaltyProgram.findUnique({ where: { tenantId: user.tenantId } })) ??
        (await tx.loyaltyProgram.create({ data: { tenantId: user.tenantId } }));

      const bonus = program.birthdayBonusPoints;
      const updatedCust = await tx.customerProfile.update({
        where: { id: cust.id },
        data: { loyaltyPointsBalance: { increment: bonus } },
      });

      const txn = await tx.loyaltyTransaction.create({
        data: {
          tenantId: user.tenantId,
          customerId: cust.id,
          txnType: "BIRTHDAY_BONUS",
          pointsDelta: bonus,
          balanceAfter: updatedCust.loyaltyPointsBalance,
          notes: `Birthday bonus ${year}`,
          idempotencyKey: idemKey,
          createdBy: user.userId,
        },
      });

      return { transaction: txn, alreadyAwardedThisYear: false };
    });

    return serializeBigInts(res);
  }

  async getCustomerHistory(user: AuthenticatedTenantUser, customerId: string) {
    const data = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const customer = await tx.customerProfile.findFirst({
        where: { id: customerId, tenantId: user.tenantId },
      });
      if (!customer) throw new NotFoundException("Customer not found.");

      const [loyaltyTransactions, feedbacks, onlineOrders] = await Promise.all([
        tx.loyaltyTransaction.findMany({
          where: { tenantId: user.tenantId, customerId },
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
        tx.customerFeedback.findMany({
          where: { tenantId: user.tenantId, customerId },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
        tx.onlineOrder.findMany({
          where: { tenantId: user.tenantId, customerId },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { id: true, status: true, channel: true, grandTotalPaise: true, createdAt: true },
        }),
      ]);

      return { customer, loyaltyTransactions, feedbacks, onlineOrders };
    });
    return serializeBigInts(data);
  }

  async recordFeedback(user: AuthenticatedTenantUser, dto: CreateFeedbackDto) {
    this.assertOutletAccess(user, dto.outletId);
    const feedback = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.customerFeedback.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          customerId: dto.customerId,
          orderId: dto.orderId ?? null,
          rating: dto.rating,
          comment: dto.comment?.trim() || null,
          channel: dto.channel ?? "POS",
        },
      }),
    );
    return serializeBigInts({ feedback });
  }

  async listFeedbacks(user: AuthenticatedTenantUser, outletId?: string) {
    if (outletId) this.assertOutletAccess(user, outletId);
    const outletFilter = outletId
      ? [outletId]
      : user.isAllOutlets
        ? undefined
        : user.allowedOutletIds;

    const feedbacks = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.customerFeedback.findMany({
        where: {
          tenantId: user.tenantId,
          ...(outletFilter ? { outletId: { in: outletFilter } } : {}),
        },
        include: { customer: { select: { name: true, phone: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    );
    return serializeBigInts({ feedbacks });
  }

  /**
   * Launches a consent-checked CRM campaign.
   * STRICTLY filters to customers with marketingConsent === true.
   */
  async launchCampaign(user: AuthenticatedTenantUser, dto: LaunchCampaignDto) {
    const nowMs = Date.now();
    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const consentedCustomers = await tx.customerProfile.findMany({
        where: {
          tenantId: user.tenantId,
          marketingConsent: true,
        },
      });

      const matched = consentedCustomers.filter((c) => {
        if (dto.segmentFilter === "ALL") return true;
        const days = c.lastOrderAt
          ? Math.floor((nowMs - c.lastOrderAt.getTime()) / (24 * 60 * 60 * 1000))
          : null;
        return (
          classifyCustomerRfmSegment({
            daysSinceLastOrder: days,
            orderCount: c.orderCount,
            totalSpendPaise: c.totalSpendPaise,
          }) === dto.segmentFilter
        );
      });

      const campaign = await tx.crmCampaign.create({
        data: {
          tenantId: user.tenantId,
          name: dto.name.trim(),
          channel: dto.channel,
          segmentFilter: dto.segmentFilter,
          messageTemplate: dto.messageTemplate.trim(),
          targetCount: matched.length,
          sentCount: matched.length,
          status: "DISPATCHED_MOCK",
          createdBy: user.userId,
        },
      });

      for (const c of matched) {
        await tx.notificationLog.create({
          data: {
            tenantId: user.tenantId,
            channel: dto.channel,
            templateName: `crm_campaign:${campaign.id}`,
            locale: c.preferredLocale,
            recipientPhone: c.phone,
            status: "MOCK_SENT",
            payload: { campaignName: campaign.name, message: dto.messageTemplate },
          },
        });
      }

      return { campaign, consentedRecipients: matched.length };
    });

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "CRM_CAMPAIGN_LAUNCHED",
      entityType: "crm_campaign",
      entityId: res.campaign.id,
      afterState: {
        segmentFilter: dto.segmentFilter,
        consentedRecipients: res.consentedRecipients,
      },
    });

    return serializeBigInts(res);
  }

  async listCampaigns(user: AuthenticatedTenantUser) {
    const campaigns = await withTenantContext(this.prisma, user.tenantId, (tx) =>
      tx.crmCampaign.findMany({
        where: { tenantId: user.tenantId },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
    );
    return { campaigns };
  }
}
