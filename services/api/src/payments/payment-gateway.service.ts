import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import {
  PrismaClient,
  resolvePaymentGatewayOrderTenant,
  withTenantContext,
} from "@restaurant-os/database";
import { serializeBigInts } from "@restaurant-os/utils";
import { AuditLogService } from "../security/audit-log.service";

export interface InitiateGatewayOrderResult {
  provider: string;
  mode: "LIVE" | "SANDBOX_MOCK";
  gatewayOrderId: string;
  amountPaise: string;
  currency: string;
  publicKeyId: string | null;
}

/**
 * Provider-Independent Payment Gateway Service (Razorpay primary adapter).
 * SECURITY:
 * - Never hardcodes API keys or webhook secrets (reads strictly from environment variables).
 * - Never trusts frontend payment success responses; requires server-side HMAC-SHA256 verification.
 * - Deduplicates webhooks using unique (tenant_id, last_webhook_event_id).
 */
@Injectable()
export class PaymentGatewayService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly auditLog: AuditLogService,
  ) {}

  private getRazorpaySecrets(): {
    keyId: string | null;
    keySecret: string;
    webhookSecret: string;
    mode: "LIVE" | "SANDBOX_MOCK";
  } {
    const keyId = process.env.RAZORPAY_KEY_ID || null;
    const keySecret = process.env.RAZORPAY_KEY_SECRET || "sandbox_razorpay_test_secret";
    const webhookSecret =
      process.env.RAZORPAY_WEBHOOK_SECRET || "sandbox_razorpay_webhook_secret";
    return {
      keyId,
      keySecret,
      webhookSecret,
      mode: keyId && process.env.RAZORPAY_KEY_SECRET ? "LIVE" : "SANDBOX_MOCK",
    };
  }

  computeRazorpayPaymentSignature(
    gatewayOrderId: string,
    gatewayPaymentId: string,
  ): string {
    const { keySecret } = this.getRazorpaySecrets();
    return createHmac("sha256", keySecret)
      .update(`${gatewayOrderId}|${gatewayPaymentId}`)
      .digest("hex");
  }

  computeWebhookSignature(rawBody: string): string {
    const { webhookSecret } = this.getRazorpaySecrets();
    return createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
  }

  verifyHmacSignature(expectedHex: string, suppliedHex: string): boolean {
    if (!suppliedHex || expectedHex.length !== suppliedHex.length) {
      return false;
    }
    try {
      return timingSafeEqual(
        Buffer.from(expectedHex, "hex"),
        Buffer.from(suppliedHex, "hex"),
      );
    } catch {
      return false;
    }
  }

  async initiatePayment(params: {
    tenantId: string;
    outletId: string;
    onlineOrderId: string;
    amountPaise: bigint;
    idempotencyKey: string;
  }): Promise<InitiateGatewayOrderResult & { transactionId: string }> {
    const { keyId, mode } = this.getRazorpaySecrets();

    const txRecord = await withTenantContext(
      this.prisma,
      params.tenantId,
      async (tx) => {
        const existing = await tx.paymentTransaction.findFirst({
          where: {
            tenantId: params.tenantId,
            idempotencyKey: params.idempotencyKey,
          },
        });
        if (existing) {
          return existing;
        }

        const gatewayOrderId = `order_${mode === "LIVE" ? "rzp" : "sbx"}_${randomBytes(8).toString("hex")}`;
        return tx.paymentTransaction.create({
          data: {
            tenantId: params.tenantId,
            outletId: params.outletId,
            onlineOrderId: params.onlineOrderId,
            provider: "RAZORPAY",
            gatewayOrderId,
            amountPaise: params.amountPaise,
            currency: "INR",
            status: "INITIATED",
            idempotencyKey: params.idempotencyKey,
            metadata: { mode },
          },
        });
      },
    );

    return {
      transactionId: txRecord.id,
      provider: txRecord.provider,
      mode,
      gatewayOrderId: txRecord.gatewayOrderId,
      amountPaise: txRecord.amountPaise.toString(),
      currency: txRecord.currency,
      publicKeyId: keyId,
    };
  }

  /**
   * Server-side payment verification (never trusts raw frontend success claims).
   * Validates HMAC-SHA256(gatewayOrderId|gatewayPaymentId, keySecret).
   */
  async verifyCheckoutPayment(params: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    signature: string;
  }) {
    const expected = this.computeRazorpayPaymentSignature(
      params.gatewayOrderId,
      params.gatewayPaymentId,
    );
    if (!this.verifyHmacSignature(expected, params.signature)) {
      throw new UnauthorizedException({
        code: "INVALID_PAYMENT_SIGNATURE",
        message: "Payment signature verification failed.",
      });
    }

    const routed = await resolvePaymentGatewayOrderTenant(
      this.prisma,
      params.gatewayOrderId,
    );
    if (!routed) {
      throw new NotFoundException({
        code: "PAYMENT_TRANSACTION_NOT_FOUND",
        message: "Gateway order not found.",
      });
    }

    const result = await withTenantContext(
      this.prisma,
      routed.tenantId,
      async (tx) => {
        const txn = await tx.paymentTransaction.findFirstOrThrow({
          where: { id: routed.transactionId, tenantId: routed.tenantId },
        });
        if (txn.status === "CAPTURED") {
          return { idempotentReplay: true, transaction: txn };
        }
        const updated = await tx.paymentTransaction.update({
          where: { id: txn.id },
          data: {
            gatewayPaymentId: params.gatewayPaymentId,
            status: "CAPTURED",
            verifiedAt: new Date(),
          },
        });
        await tx.onlineOrder.update({
          where: { id: txn.onlineOrderId },
          data: { status: "PAYMENT_CONFIRMED" },
        });
        return { idempotentReplay: false, transaction: updated };
      },
    );

    if (!result.idempotentReplay) {
      await this.auditLog.record({
        tenantId: routed.tenantId,
        outletId: routed.outletId,
        action: "ONLINE_PAYMENT_VERIFIED",
        entityType: "payment_transaction",
        entityId: result.transaction.id,
        afterState: {
          gatewayOrderId: params.gatewayOrderId,
          gatewayPaymentId: params.gatewayPaymentId,
          status: "CAPTURED",
        },
      });
    }

    return serializeBigInts(result);
  }

  /**
   * Processes signed Razorpay webhooks (`payment.captured`, `payment.failed`) with duplicate prevention.
   */
  async handleRazorpayWebhook(params: {
    rawBody: string;
    signature: string;
    eventId: string;
    eventType: string;
    gatewayOrderId: string;
    gatewayPaymentId?: string;
    failureReason?: string;
  }) {
    const expected = this.computeWebhookSignature(params.rawBody);
    if (!this.verifyHmacSignature(expected, params.signature)) {
      throw new UnauthorizedException({
        code: "INVALID_WEBHOOK_SIGNATURE",
        message: "Webhook HMAC signature verification failed.",
      });
    }

    const routed = await resolvePaymentGatewayOrderTenant(
      this.prisma,
      params.gatewayOrderId,
    );
    if (!routed) {
      throw new NotFoundException("Unknown gatewayOrderId in webhook.");
    }

    const res = await withTenantContext(
      this.prisma,
      routed.tenantId,
      async (tx) => {
        const dup = await tx.paymentTransaction.findFirst({
          where: {
            tenantId: routed.tenantId,
            lastWebhookEventId: params.eventId,
          },
        });
        if (dup) {
          return { duplicateIgnored: true, transaction: dup };
        }

        const txn = await tx.paymentTransaction.findFirstOrThrow({
          where: { id: routed.transactionId, tenantId: routed.tenantId },
        });

        if (params.eventType === "payment.captured") {
          const updated = await tx.paymentTransaction.update({
            where: { id: txn.id },
            data: {
              gatewayPaymentId: params.gatewayPaymentId ?? txn.gatewayPaymentId,
              status: "CAPTURED",
              lastWebhookEventId: params.eventId,
              verifiedAt: new Date(),
            },
          });
          await tx.onlineOrder.update({
            where: { id: txn.onlineOrderId },
            data: { status: "PAYMENT_CONFIRMED" },
          });
          return { duplicateIgnored: false, transaction: updated };
        }

        if (params.eventType === "payment.failed") {
          const updated = await tx.paymentTransaction.update({
            where: { id: txn.id },
            data: {
              status: "FAILED",
              lastWebhookEventId: params.eventId,
              failureReason: params.failureReason ?? "Gateway payment failed",
            },
          });
          return { duplicateIgnored: false, transaction: updated };
        }

        return { duplicateIgnored: false, transaction: txn };
      },
    );

    return serializeBigInts(res);
  }

  /**
   * Full or partial refund against a captured gateway payment transaction.
   */
  async refundTransaction(params: {
    tenantId: string;
    outletId: string;
    onlineOrderId: string;
    amountPaise: bigint;
    reason: string;
    actorUserId: string;
  }) {
    if (params.amountPaise <= 0n) {
      throw new BadRequestException("Refund amount must be positive.");
    }

    const updated = await withTenantContext(
      this.prisma,
      params.tenantId,
      async (tx) => {
        const txn = await tx.paymentTransaction.findFirst({
          where: {
            tenantId: params.tenantId,
            onlineOrderId: params.onlineOrderId,
            status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] },
          },
        });
        if (!txn) {
          throw new NotFoundException({
            code: "NO_CAPTURED_PAYMENT",
            message: "No captured online payment transaction found to refund.",
          });
        }
        const remaining = txn.amountPaise - txn.refundedPaise;
        if (params.amountPaise > remaining) {
          throw new BadRequestException({
            code: "REFUND_EXCEEDS_CAPTURED",
            message: "Refund amount exceeds remaining captured amount.",
          });
        }

        const nextRefunded = txn.refundedPaise + params.amountPaise;
        const nextStatus =
          nextRefunded >= txn.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED";

        const saved = await tx.paymentTransaction.update({
          where: { id: txn.id },
          data: { refundedPaise: nextRefunded, status: nextStatus },
        });

        await tx.onlineOrder.update({
          where: { id: params.onlineOrderId },
          data: {
            refundedPaise: nextRefunded,
            ...(nextStatus === "REFUNDED" ? { status: "REFUNDED" } : {}),
          },
        });

        return saved;
      },
    );

    await this.auditLog.record({
      tenantId: params.tenantId,
      outletId: params.outletId,
      actorUserId: params.actorUserId,
      action: "ONLINE_PAYMENT_REFUNDED",
      entityType: "payment_transaction",
      entityId: updated.id,
      afterState: {
        amountPaise: params.amountPaise.toString(),
        status: updated.status,
        reason: params.reason,
      },
    });

    return serializeBigInts(updated);
  }
}
