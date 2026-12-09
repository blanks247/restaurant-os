-- =============================================================================
-- RestaurantOS — Phase 5.4 KDS Enhancements (Additive-Only)
-- Adds NEW & ACCEPTED KOT statuses, idempotency_key, accepted_at, and updated_at
-- for multi-station routing, duplicate prevention, and HTTP polling recovery.
-- =============================================================================

ALTER TYPE "KotStatus" ADD VALUE IF NOT EXISTS 'NEW';
ALTER TYPE "KotStatus" ADD VALUE IF NOT EXISTS 'ACCEPTED';

ALTER TABLE "kots"
  ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT,
  ADD COLUMN IF NOT EXISTS "accepted_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS "kots_tenant_id_idempotency_key_key"
  ON "kots"("tenant_id", "idempotency_key");

CREATE INDEX IF NOT EXISTS "kots_tenant_id_outlet_id_updated_at_idx"
  ON "kots"("tenant_id", "outlet_id", "updated_at");
