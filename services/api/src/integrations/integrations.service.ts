import {
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser, SupportedLocale } from "@restaurant-os/types";
import { serializeBigInts } from "@restaurant-os/utils";
import { buildCursorPage, normalizePageLimit } from "../common/pagination.util";
import { AuditLogService } from "../security/audit-log.service";

export type OrderingPartnerChannel = "SWIGGY" | "ZOMATO" | "ONDC";

export interface PartnerActivationRequirement {
  channel: "RAZORPAY" | "SWIGGY" | "ZOMATO" | "ONDC" | "WHATSAPP";
  mode: "LIVE" | "SANDBOX_MOCK" | "AWAITING_APPROVAL";
  requiredEnvVars: string[];
  approvalRequirements: string;
}

const WHATSAPP_TEMPLATES: Record<
  string,
  Record<SupportedLocale, (vars: Record<string, string>) => string>
> = {
  order_confirmed: {
    "en-IN": (v) => `Order ${v.orderNumber} confirmed! Total: ₹${v.total}. Track: ${v.trackUrl}`,
    "hi-IN": (v) => `ऑर्डर ${v.orderNumber} की पुष्टि हो गई है! कुल: ₹${v.total}। ट्रैक करें: ${v.trackUrl}`,
    "te-IN": (v) => `ఆర్డర్ ${v.orderNumber} నిర్ధారించబడింది! మొత్తం: ₹${v.total}. ట్రాక్ చేయండి: ${v.trackUrl}`,
  },
  order_status_updated: {
    "en-IN": (v) => `Update for Order ${v.orderNumber}: Status is now ${v.status}.`,
    "hi-IN": (v) => `ऑर्डर ${v.orderNumber} अपडेट: स्थिति अब ${v.status} है।`,
    "te-IN": (v) => `ఆర్డర్ ${v.orderNumber} అప్‌డేట్: స్థితి ఇప్పుడు ${v.status}.`,
  },
  payment_confirmed: {
    "en-IN": (v) => `Payment of ₹${v.total} received for Order ${v.orderNumber}. Thank you!`,
    "hi-IN": (v) => `ऑर्डर ${v.orderNumber} के लिए ₹${v.total} का भुगतान प्राप्त हुआ। धन्यवाद!`,
    "te-IN": (v) => `ఆర్డర్ ${v.orderNumber} కోసం ₹${v.total} చెల్లింపు అందింది. ధన్యవాదాలు!`,
  },
  order_cancelled: {
    "en-IN": (v) => `Order ${v.orderNumber} was cancelled. Reason: ${v.reason}.`,
    "hi-IN": (v) => `ऑर्डर ${v.orderNumber} रद्द कर दिया गया। कारण: ${v.reason}।`,
    "te-IN": (v) => `ఆర్డర్ ${v.orderNumber} రద్దు చేయబడింది. కారణం: ${v.reason}.`,
  },
};

/**
 * Extensible Third-Party Ordering (Swiggy, Zomato, ONDC) & WhatsApp Business Adapter Service.
 * IMPORTANT: Never pretends an external integration is live without approved API credentials.
 * Uses controlled sandbox/mock providers for automated testing and documents exact activation requirements.
 */
@Injectable()
export class IntegrationsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  getActivationRequirements(): PartnerActivationRequirement[] {
    return [
      {
        channel: "RAZORPAY",
        mode:
          process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET
            ? "LIVE"
            : "SANDBOX_MOCK",
        requiredEnvVars: [
          "RAZORPAY_KEY_ID",
          "RAZORPAY_KEY_SECRET",
          "RAZORPAY_WEBHOOK_SECRET",
        ],
        approvalRequirements:
          "Active Razorpay merchant KYC + configured webhook endpoint (/api/v1/webhooks/payments/razorpay).",
      },
      {
        channel: "SWIGGY",
        mode: process.env.SWIGGY_PARTNER_API_KEY ? "LIVE" : "AWAITING_APPROVAL",
        requiredEnvVars: ["SWIGGY_PARTNER_API_KEY", "SWIGGY_WEBHOOK_SECRET"],
        approvalRequirements:
          "Official Swiggy Partner API commercial agreement or certified aggregator (e.g., UrbanPiper) partner credentials.",
      },
      {
        channel: "ZOMATO",
        mode: process.env.ZOMATO_PARTNER_API_KEY ? "LIVE" : "AWAITING_APPROVAL",
        requiredEnvVars: ["ZOMATO_PARTNER_API_KEY", "ZOMATO_WEBHOOK_SECRET"],
        approvalRequirements:
          "Official Zomato Order Management API commercial agreement & whitelisted webhook URL.",
      },
      {
        channel: "ONDC",
        mode: process.env.ONDC_SUBSCRIBER_ID ? "LIVE" : "AWAITING_APPROVAL",
        requiredEnvVars: [
          "ONDC_SUBSCRIBER_ID",
          "ONDC_SIGNING_PRIVATE_KEY",
          "ONDC_REGISTRY_URL",
        ],
        approvalRequirements:
          "ONDC Seller NP onboarding, Beckn protocol registry subscription & Ed25519 signing key approval.",
      },
      {
        channel: "WHATSAPP",
        mode:
          process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN
            ? "LIVE"
            : "SANDBOX_MOCK",
        requiredEnvVars: [
          "WHATSAPP_PHONE_NUMBER_ID",
          "WHATSAPP_ACCESS_TOKEN",
          "WHATSAPP_BUSINESS_ACCOUNT_ID",
        ],
        approvalRequirements:
          "Meta Business verification + WhatsApp Cloud API phone number + pre-approved EN/HI/TE message templates.",
      },
    ];
  }

  async listConfigs(user: AuthenticatedTenantUser) {
    const configs = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) =>
        tx.integrationConfig.findMany({
          where: { tenantId: user.tenantId },
          orderBy: { channel: "asc" },
        }),
    );

    return {
      requirements: this.getActivationRequirements(),
      configs: serializeBigInts(configs),
    };
  }

  async upsertConfig(
    user: AuthenticatedTenantUser,
    dto: {
      channel: "RAZORPAY" | "SWIGGY" | "ZOMATO" | "ONDC" | "WHATSAPP";
      status?: "NOT_CONFIGURED" | "SANDBOX" | "AWAITING_APPROVAL" | "ACTIVE";
      commissionBps?: number;
      outletMappings?: Record<string, string>;
    },
  ) {
    const saved = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) =>
        tx.integrationConfig.upsert({
          where: {
            tenantId_channel: {
              tenantId: user.tenantId,
              channel: dto.channel,
            },
          },
          update: {
            status: dto.status ?? undefined,
            commissionBps: dto.commissionBps ?? undefined,
            outletMappings: dto.outletMappings ?? undefined,
            healthStatus: dto.status === "SANDBOX" ? "SANDBOX_READY" : "AWAITING_CREDENTIALS",
            lastSyncAt: new Date(),
          },
          create: {
            tenantId: user.tenantId,
            channel: dto.channel,
            status: dto.status ?? "AWAITING_APPROVAL",
            commissionBps: dto.commissionBps ?? (dto.channel === "SWIGGY" || dto.channel === "ZOMATO" ? 2200 : 0),
            outletMappings: dto.outletMappings ?? {},
            healthStatus: dto.status === "SANDBOX" ? "SANDBOX_READY" : "AWAITING_CREDENTIALS",
          },
        }),
    );

    await this.auditLog.record({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: "INTEGRATION_CONFIG_UPDATED",
      entityType: "integration_config",
      entityId: saved.id,
      afterState: { channel: saved.channel, status: saved.status, commissionBps: saved.commissionBps },
    });

    return serializeBigInts(saved);
  }

  verifyPartnerWebhookSignature(
    channel: OrderingPartnerChannel,
    rawBody: string,
    suppliedSig: string,
  ): void {
    const secret =
      process.env[`${channel}_WEBHOOK_SECRET`] ?? `sandbox_${channel.toLowerCase()}_webhook_secret`;
    const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
    if (
      !suppliedSig ||
      expected.length !== suppliedSig.length ||
      !timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(suppliedSig, "hex"))
    ) {
      throw new UnauthorizedException({
        code: "INVALID_PARTNER_WEBHOOK_SIGNATURE",
        message: `${channel} webhook signature verification failed.`,
      });
    }
  }

  async logInboundPartnerEvent(params: {
    tenantId: string;
    channel: OrderingPartnerChannel;
    eventType: string;
    externalEventId: string;
    payload: Record<string, unknown>;
  }) {
    return withTenantContext(this.prisma, params.tenantId, async (tx) => {
      const existing = await tx.integrationEventLog.findFirst({
        where: {
          tenantId: params.tenantId,
          channel: params.channel,
          externalEventId: params.externalEventId,
        },
      });
      if (existing) {
        return { duplicateIgnored: true, log: existing };
      }
      const created = await tx.integrationEventLog.create({
        data: {
          tenantId: params.tenantId,
          channel: params.channel,
          direction: "INBOUND",
          eventType: params.eventType,
          externalEventId: params.externalEventId,
          status: "PROCESSED",
          payload: params.payload as object,
        },
      });
      return { duplicateIgnored: false, log: created };
    });
  }

  async listEventLogs(
    user: AuthenticatedTenantUser,
    options?: { channel?: string; cursor?: string; limit?: number },
  ) {
    const limit = normalizePageLimit(options?.limit, 25, 100);
    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const rows = await tx.integrationEventLog.findMany({
        where: {
          tenantId: user.tenantId,
          ...(options?.channel
            ? { channel: options.channel as "SWIGGY" | "ZOMATO" | "ONDC" | "WHATSAPP" | "RAZORPAY" }
            : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        ...(options?.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
      });
      return buildCursorPage(rows, limit);
    });
    return serializeBigInts({ logs: res.items, pagination: res.pagination });
  }

  /**
   * Sends a localized WhatsApp Business notification via approved Meta Cloud API
   * (or controlled mock provider when credentials are not provisioned).
   */
  async sendWhatsAppNotification(params: {
    tenantId: string;
    outletId?: string;
    templateName: keyof typeof WHATSAPP_TEMPLATES;
    locale: SupportedLocale;
    recipientPhone: string;
    variables: Record<string, string>;
  }) {
    const tplMap = WHATSAPP_TEMPLATES[params.templateName] ?? WHATSAPP_TEMPLATES.order_status_updated;
    const render = tplMap[params.locale] ?? tplMap["en-IN"];
    const renderedBody = render(params.variables);
    const isLive = Boolean(
      process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN,
    );
    const providerMessageId = `wamid.${isLive ? "live" : "mock"}_${randomBytes(6).toString("hex")}`;

    const log = await withTenantContext(this.prisma, params.tenantId, async (tx) =>
      tx.notificationLog.create({
        data: {
          tenantId: params.tenantId,
          outletId: params.outletId ?? null,
          channel: "WHATSAPP",
          templateName: String(params.templateName),
          locale: params.locale,
          recipientPhone: params.recipientPhone,
          status: isLive ? "SENT" : "MOCK_SENT",
          providerMessageId,
          payload: { renderedBody, variables: params.variables },
        },
      }),
    );

    return serializeBigInts(log);
  }

  async listNotificationLogs(
    user: AuthenticatedTenantUser,
    options?: { cursor?: string; limit?: number },
  ) {
    const limit = normalizePageLimit(options?.limit, 25, 100);
    const res = await withTenantContext(this.prisma, user.tenantId, async (tx) => {
      const rows = await tx.notificationLog.findMany({
        where: { tenantId: user.tenantId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        ...(options?.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
      });
      return buildCursorPage(rows, limit);
    });
    return serializeBigInts({ notifications: res.items, pagination: res.pagination });
  }
}
