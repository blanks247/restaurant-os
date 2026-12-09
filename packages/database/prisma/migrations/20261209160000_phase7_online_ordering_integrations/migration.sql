-- CreateEnum
CREATE TYPE "OnlineOrderStatus" AS ENUM ('RECEIVED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'ACCEPTED', 'PREPARING', 'READY', 'DISPATCHED', 'DELIVERED', 'CANCELLED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "OnlineChannel" AS ENUM ('WEBSITE', 'QR_TABLE', 'SWIGGY', 'ZOMATO', 'ONDC', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "CouponDiscountType" AS ENUM ('PERCENT', 'FLAT_PAISE');

-- CreateEnum
CREATE TYPE "GatewayPaymentStatus" AS ENUM ('INITIATED', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "IntegrationChannel" AS ENUM ('RAZORPAY', 'SWIGGY', 'ZOMATO', 'ONDC', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "IntegrationStatus" AS ENUM ('NOT_CONFIGURED', 'SANDBOX', 'AWAITING_APPROVAL', 'ACTIVE', 'ERROR');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('NOT_REQUIRED', 'UNASSIGNED', 'ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED');

-- CreateTable
CREATE TABLE "storefront_configs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "brand_title" TEXT NOT NULL,
    "tagline_i18n" JSONB NOT NULL DEFAULT '{}',
    "primary_color" TEXT NOT NULL DEFAULT '#EA580C',
    "banner_url" TEXT,
    "is_ordering_enabled" BOOLEAN NOT NULL DEFAULT true,
    "enable_delivery" BOOLEAN NOT NULL DEFAULT true,
    "enable_pickup" BOOLEAN NOT NULL DEFAULT true,
    "enable_takeaway" BOOLEAN NOT NULL DEFAULT true,
    "allow_guest_checkout" BOOLEAN NOT NULL DEFAULT true,
    "enable_online_payment" BOOLEAN NOT NULL DEFAULT true,
    "enable_cash_on_delivery" BOOLEAN NOT NULL DEFAULT true,
    "support_whatsapp_phone" TEXT,
    "default_packaging_paise" INTEGER NOT NULL DEFAULT 1500,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "storefront_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_profiles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "password_hash" TEXT,
    "preferred_locale" TEXT NOT NULL DEFAULT 'en-IN',
    "saved_addresses" JSONB NOT NULL DEFAULT '[]',
    "whatsapp_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupons" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "discount_type" "CouponDiscountType" NOT NULL,
    "discount_value" INTEGER NOT NULL,
    "min_order_paise" INTEGER NOT NULL DEFAULT 0,
    "max_discount_paise" INTEGER,
    "usage_limit" INTEGER,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "valid_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_until" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_zones" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "pincodes" JSONB NOT NULL DEFAULT '[]',
    "delivery_fee_paise" INTEGER NOT NULL DEFAULT 3000,
    "free_delivery_above_paise" INTEGER,
    "min_order_paise" INTEGER NOT NULL DEFAULT 15000,
    "estimated_minutes" INTEGER NOT NULL DEFAULT 35,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "delivery_zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "table_qr_sessions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "table_id" UUID NOT NULL,
    "session_token" TEXT NOT NULL,
    "is_revoked" BOOLEAN NOT NULL DEFAULT false,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "table_qr_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "online_orders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "customer_id" UUID,
    "delivery_zone_id" UUID,
    "channel" "OnlineChannel" NOT NULL DEFAULT 'WEBSITE',
    "external_order_id" TEXT,
    "tracking_token" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "status" "OnlineOrderStatus" NOT NULL DEFAULT 'RECEIVED',
    "customer_name" TEXT NOT NULL,
    "customer_phone" TEXT NOT NULL,
    "customer_locale" TEXT NOT NULL DEFAULT 'en-IN',
    "delivery_address" JSONB,
    "coupon_code" TEXT,
    "subtotal_paise" BIGINT NOT NULL DEFAULT 0,
    "discount_paise" BIGINT NOT NULL DEFAULT 0,
    "tax_paise" BIGINT NOT NULL DEFAULT 0,
    "delivery_fee_paise" BIGINT NOT NULL DEFAULT 0,
    "packaging_cost_paise" BIGINT NOT NULL DEFAULT 0,
    "platform_commission_paise" BIGINT NOT NULL DEFAULT 0,
    "gateway_fee_paise" BIGINT NOT NULL DEFAULT 0,
    "delivery_cost_paise" BIGINT NOT NULL DEFAULT 0,
    "refunded_paise" BIGINT NOT NULL DEFAULT 0,
    "grand_total_paise" BIGINT NOT NULL DEFAULT 0,
    "delivery_status" "DeliveryStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
    "delivery_partner_name" TEXT,
    "delivery_partner_phone" TEXT,
    "delivery_failure_reason" TEXT,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "online_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_transactions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "online_order_id" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'RAZORPAY',
    "gateway_order_id" TEXT NOT NULL,
    "gateway_payment_id" TEXT,
    "amount_paise" BIGINT NOT NULL,
    "refunded_paise" BIGINT NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "GatewayPaymentStatus" NOT NULL DEFAULT 'INITIATED',
    "idempotency_key" TEXT NOT NULL,
    "last_webhook_event_id" TEXT,
    "verified_at" TIMESTAMPTZ(6),
    "failure_reason" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_configs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "channel" "IntegrationChannel" NOT NULL,
    "status" "IntegrationStatus" NOT NULL DEFAULT 'NOT_CONFIGURED',
    "commission_bps" INTEGER NOT NULL DEFAULT 0,
    "outlet_mappings" JSONB NOT NULL DEFAULT '{}',
    "webhook_secret_hash" TEXT,
    "health_status" TEXT NOT NULL DEFAULT 'AWAITING_CREDENTIALS',
    "last_sync_at" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "integration_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_event_logs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "channel" "IntegrationChannel" NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'INBOUND',
    "event_type" TEXT NOT NULL,
    "external_event_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "next_retry_at" TIMESTAMPTZ(6),
    "error_message" TEXT,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_event_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_logs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID,
    "channel" TEXT NOT NULL DEFAULT 'WHATSAPP',
    "template_name" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'en-IN',
    "recipient_phone" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'MOCK_SENT',
    "provider_message_id" TEXT,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recipe_import_batches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "total_rows" INTEGER NOT NULL,
    "imported_rows" INTEGER NOT NULL,
    "failed_rows" INTEGER NOT NULL,
    "error_summary" JSONB NOT NULL DEFAULT '[]',
    "imported_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recipe_import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "storefront_configs_outlet_id_key" ON "storefront_configs"("outlet_id");

-- CreateIndex
CREATE UNIQUE INDEX "storefront_configs_slug_key" ON "storefront_configs"("slug");

-- CreateIndex
CREATE INDEX "storefront_configs_tenant_id_idx" ON "storefront_configs"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "storefront_configs_tenant_id_id_key" ON "storefront_configs"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "storefront_configs_tenant_id_outlet_id_key" ON "storefront_configs"("tenant_id", "outlet_id");

-- CreateIndex
CREATE INDEX "customer_profiles_tenant_id_phone_idx" ON "customer_profiles"("tenant_id", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profiles_tenant_id_id_key" ON "customer_profiles"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profiles_tenant_id_phone_key" ON "customer_profiles"("tenant_id", "phone");

-- CreateIndex
CREATE INDEX "coupons_tenant_id_is_active_idx" ON "coupons"("tenant_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "coupons_tenant_id_code_key" ON "coupons"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "delivery_zones_tenant_id_outlet_id_is_active_idx" ON "delivery_zones"("tenant_id", "outlet_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_zones_tenant_id_id_key" ON "delivery_zones"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "table_qr_sessions_session_token_key" ON "table_qr_sessions"("session_token");

-- CreateIndex
CREATE INDEX "table_qr_sessions_tenant_id_outlet_id_table_id_idx" ON "table_qr_sessions"("tenant_id", "outlet_id", "table_id");

-- CreateIndex
CREATE UNIQUE INDEX "online_orders_order_id_key" ON "online_orders"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "online_orders_tracking_token_key" ON "online_orders"("tracking_token");

-- CreateIndex
CREATE INDEX "online_orders_tenant_id_outlet_id_status_created_at_idx" ON "online_orders"("tenant_id", "outlet_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "online_orders_tenant_id_outlet_id_channel_idx" ON "online_orders"("tenant_id", "outlet_id", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "online_orders_tenant_id_id_key" ON "online_orders"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "online_orders_tenant_id_order_id_key" ON "online_orders"("tenant_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "online_orders_tenant_id_idempotency_key_key" ON "online_orders"("tenant_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "payment_transactions_tenant_id_outlet_id_status_idx" ON "payment_transactions"("tenant_id", "outlet_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactions_tenant_id_idempotency_key_key" ON "payment_transactions"("tenant_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactions_tenant_id_gateway_order_id_key" ON "payment_transactions"("tenant_id", "gateway_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactions_tenant_id_last_webhook_event_id_key" ON "payment_transactions"("tenant_id", "last_webhook_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "integration_configs_tenant_id_channel_key" ON "integration_configs"("tenant_id", "channel");

-- CreateIndex
CREATE INDEX "integration_event_logs_tenant_id_channel_status_created_at_idx" ON "integration_event_logs"("tenant_id", "channel", "status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "integration_event_logs_tenant_id_channel_external_event_id_key" ON "integration_event_logs"("tenant_id", "channel", "external_event_id");

-- CreateIndex
CREATE INDEX "notification_logs_tenant_id_created_at_idx" ON "notification_logs"("tenant_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "recipe_import_batches_tenant_id_created_at_idx" ON "recipe_import_batches"("tenant_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "storefront_configs" ADD CONSTRAINT "storefront_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "storefront_configs" ADD CONSTRAINT "storefront_configs_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_profiles" ADD CONSTRAINT "customer_profiles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_zones" ADD CONSTRAINT "delivery_zones_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "table_qr_sessions" ADD CONSTRAINT "table_qr_sessions_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_orders" ADD CONSTRAINT "online_orders_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_orders" ADD CONSTRAINT "online_orders_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_orders" ADD CONSTRAINT "online_orders_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customer_profiles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_orders" ADD CONSTRAINT "online_orders_tenant_id_delivery_zone_id_fkey" FOREIGN KEY ("tenant_id", "delivery_zone_id") REFERENCES "delivery_zones"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_tenant_id_online_order_id_fkey" FOREIGN KEY ("tenant_id", "online_order_id") REFERENCES "online_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_configs" ADD CONSTRAINT "integration_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_import_batches" ADD CONSTRAINT "recipe_import_batches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

