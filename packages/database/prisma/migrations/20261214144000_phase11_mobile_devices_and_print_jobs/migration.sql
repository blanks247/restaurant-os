-- Phase 11: Mobile Device Tokens (FCM) & ESC/POS Print Job Audit Trail

CREATE TABLE "mobile_device_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "outlet_id" UUID,
    "platform" TEXT NOT NULL,
    "device_name" TEXT NOT NULL,
    "fcm_token" TEXT NOT NULL,
    "enabled_topics" JSONB NOT NULL DEFAULT '{"newOrders":true,"kitchenUpdates":true,"lowStockAlerts":true,"businessAlerts":true}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobile_device_tokens_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "print_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "printer_name" TEXT NOT NULL,
    "transport" TEXT NOT NULL,
    "job_type" TEXT NOT NULL,
    "paper_width_mm" INTEGER NOT NULL DEFAULT 80,
    "reference_id" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "is_reprint" BOOLEAN NOT NULL DEFAULT false,
    "reprint_reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempt_count" INTEGER NOT NULL DEFAULT 1,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "print_jobs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mobile_device_tokens_tenant_id_fcm_token_key" ON "mobile_device_tokens"("tenant_id", "fcm_token");
CREATE INDEX "mobile_device_tokens_tenant_id_user_id_is_active_idx" ON "mobile_device_tokens"("tenant_id", "user_id", "is_active");

CREATE UNIQUE INDEX "print_jobs_tenant_id_idempotency_key_key" ON "print_jobs"("tenant_id", "idempotency_key");
CREATE INDEX "print_jobs_tenant_id_outlet_id_created_at_idx" ON "print_jobs"("tenant_id", "outlet_id", "created_at" DESC);

ALTER TABLE "mobile_device_tokens" ADD CONSTRAINT "mobile_device_tokens_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
