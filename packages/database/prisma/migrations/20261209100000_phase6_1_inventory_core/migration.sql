-- CreateEnum
CREATE TYPE "InventoryItemType" AS ENUM ('RAW_MATERIAL', 'PACKAGING', 'SEMI_FINISHED');

-- CreateEnum
CREATE TYPE "BaseUnit" AS ENUM ('GRAM', 'MILLILITER', 'PIECE');

-- CreateEnum
CREATE TYPE "InventoryBatchStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'DEPLETED');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('OPENING', 'PURCHASE_GRN', 'PURCHASE_RETURN', 'RECIPE_SALE_DEDUCTION', 'RECIPE_VOID_REVERSAL', 'WASTAGE', 'MANUAL_ADJUSTMENT', 'PHYSICAL_COUNT_ADJ', 'TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_CANCEL_REVERSAL');

-- CreateEnum
CREATE TYPE "WastageReason" AS ENUM ('EXPIRED', 'SPOILED', 'BURNT', 'DROPPED', 'PREP_LOSS', 'OTHER');

-- CreateEnum
CREATE TYPE "StockCountStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StockTransferStatus" AS ENUM ('DRAFT', 'DISPATCHED', 'RECEIVED', 'CANCELLED');

-- AlterTable
ALTER TABLE "kots" ALTER COLUMN "status" SET DEFAULT 'NEW',
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "allow_negative_stock" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "inventory_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "sku" TEXT NOT NULL,
    "name_i18n" JSONB NOT NULL,
    "category_name" TEXT NOT NULL DEFAULT 'General',
    "item_type" "InventoryItemType" NOT NULL DEFAULT 'RAW_MATERIAL',
    "base_unit" "BaseUnit" NOT NULL DEFAULT 'GRAM',
    "purchase_unit" TEXT NOT NULL DEFAULT 'KG',
    "purchase_to_base_factor" BIGINT NOT NULL DEFAULT 1000,
    "min_stock_micro" BIGINT NOT NULL DEFAULT 0,
    "max_stock_micro" BIGINT NOT NULL DEFAULT 0,
    "track_batches" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_unit_conversions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "unit_name" TEXT NOT NULL,
    "to_base_factor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_unit_conversions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outlet_stock_balances" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "on_hand_micro" BIGINT NOT NULL DEFAULT 0,
    "in_transit_out_micro" BIGINT NOT NULL DEFAULT 0,
    "opening_stock_micro" BIGINT NOT NULL DEFAULT 0,
    "weighted_avg_cost_paise" BIGINT NOT NULL DEFAULT 0,
    "total_value_paise" BIGINT NOT NULL DEFAULT 0,
    "last_counted_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "outlet_stock_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_batches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "batch_number" TEXT NOT NULL,
    "manufactured_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "initial_micro" BIGINT NOT NULL,
    "remaining_micro" BIGINT NOT NULL,
    "unit_cost_paise" BIGINT NOT NULL,
    "status" "InventoryBatchStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inventory_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "batch_id" UUID,
    "movement_type" "StockMovementType" NOT NULL,
    "delta_micro" BIGINT NOT NULL,
    "balance_after_micro" BIGINT NOT NULL,
    "unit_cost_paise" BIGINT NOT NULL,
    "total_cost_paise" BIGINT NOT NULL,
    "reference_type" TEXT,
    "reference_id" TEXT,
    "reason_code" TEXT,
    "notes" TEXT,
    "idempotency_key" TEXT,
    "actor_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wastage_logs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "batch_id" UUID,
    "quantity_micro" BIGINT NOT NULL,
    "cost_paise" BIGINT NOT NULL,
    "reason" "WastageReason" NOT NULL,
    "notes" TEXT,
    "logged_by" UUID NOT NULL,
    "approved_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wastage_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_counts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "count_number" TEXT NOT NULL,
    "status" "StockCountStatus" NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "created_by" UUID NOT NULL,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_counts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_count_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "count_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "theoretical_micro" BIGINT NOT NULL,
    "counted_micro" BIGINT NOT NULL,
    "variance_micro" BIGINT NOT NULL,
    "variance_cost_paise" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_count_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "transfer_number" TEXT NOT NULL,
    "from_outlet_id" UUID NOT NULL,
    "to_outlet_id" UUID NOT NULL,
    "status" "StockTransferStatus" NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "dispatch_idempotency_key" TEXT,
    "receive_idempotency_key" TEXT,
    "cancel_idempotency_key" TEXT,
    "created_by" UUID NOT NULL,
    "dispatched_by" UUID,
    "dispatched_at" TIMESTAMPTZ(6),
    "received_by" UUID,
    "received_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity_micro" BIGINT NOT NULL,
    "unit_cost_paise" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_transfer_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inventory_items_tenant_id_item_type_is_active_idx" ON "inventory_items"("tenant_id", "item_type", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_items_tenant_id_id_key" ON "inventory_items"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_items_tenant_id_sku_key" ON "inventory_items"("tenant_id", "sku");

-- CreateIndex
CREATE INDEX "inventory_unit_conversions_tenant_id_item_id_idx" ON "inventory_unit_conversions"("tenant_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_unit_conversions_tenant_id_item_id_unit_name_key" ON "inventory_unit_conversions"("tenant_id", "item_id", "unit_name");

-- CreateIndex
CREATE INDEX "outlet_stock_balances_tenant_id_outlet_id_idx" ON "outlet_stock_balances"("tenant_id", "outlet_id");

-- CreateIndex
CREATE UNIQUE INDEX "outlet_stock_balances_tenant_id_id_key" ON "outlet_stock_balances"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "outlet_stock_balances_tenant_id_outlet_id_item_id_key" ON "outlet_stock_balances"("tenant_id", "outlet_id", "item_id");

-- CreateIndex
CREATE INDEX "inventory_batches_tenant_id_outlet_id_item_id_status_expire_idx" ON "inventory_batches"("tenant_id", "outlet_id", "item_id", "status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_batches_tenant_id_id_key" ON "inventory_batches"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_batches_tenant_id_outlet_id_item_id_batch_number_key" ON "inventory_batches"("tenant_id", "outlet_id", "item_id", "batch_number");

-- CreateIndex
CREATE INDEX "stock_movements_tenant_id_outlet_id_item_id_created_at_idx" ON "stock_movements"("tenant_id", "outlet_id", "item_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "stock_movements_tenant_id_outlet_id_created_at_idx" ON "stock_movements"("tenant_id", "outlet_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_tenant_id_idempotency_key_key" ON "stock_movements"("tenant_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "wastage_logs_tenant_id_outlet_id_created_at_idx" ON "wastage_logs"("tenant_id", "outlet_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "stock_counts_tenant_id_outlet_id_status_idx" ON "stock_counts"("tenant_id", "outlet_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_counts_tenant_id_id_key" ON "stock_counts"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_counts_tenant_id_outlet_id_count_number_key" ON "stock_counts"("tenant_id", "outlet_id", "count_number");

-- CreateIndex
CREATE INDEX "stock_count_items_tenant_id_count_id_idx" ON "stock_count_items"("tenant_id", "count_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_count_items_tenant_id_count_id_item_id_key" ON "stock_count_items"("tenant_id", "count_id", "item_id");

-- CreateIndex
CREATE INDEX "stock_transfers_tenant_id_from_outlet_id_status_idx" ON "stock_transfers"("tenant_id", "from_outlet_id", "status");

-- CreateIndex
CREATE INDEX "stock_transfers_tenant_id_to_outlet_id_status_idx" ON "stock_transfers"("tenant_id", "to_outlet_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_tenant_id_id_key" ON "stock_transfers"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_tenant_id_transfer_number_key" ON "stock_transfers"("tenant_id", "transfer_number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_tenant_id_dispatch_idempotency_key_key" ON "stock_transfers"("tenant_id", "dispatch_idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_tenant_id_receive_idempotency_key_key" ON "stock_transfers"("tenant_id", "receive_idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_tenant_id_cancel_idempotency_key_key" ON "stock_transfers"("tenant_id", "cancel_idempotency_key");

-- CreateIndex
CREATE INDEX "stock_transfer_items_tenant_id_transfer_id_idx" ON "stock_transfer_items"("tenant_id", "transfer_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfer_items_tenant_id_transfer_id_item_id_key" ON "stock_transfer_items"("tenant_id", "transfer_id", "item_id");

-- AddForeignKey
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_unit_conversions" ADD CONSTRAINT "inventory_unit_conversions_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "inventory_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outlet_stock_balances" ADD CONSTRAINT "outlet_stock_balances_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outlet_stock_balances" ADD CONSTRAINT "outlet_stock_balances_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "inventory_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "inventory_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "inventory_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_batch_id_fkey" FOREIGN KEY ("tenant_id", "batch_id") REFERENCES "inventory_batches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wastage_logs" ADD CONSTRAINT "wastage_logs_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wastage_logs" ADD CONSTRAINT "wastage_logs_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "inventory_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wastage_logs" ADD CONSTRAINT "wastage_logs_tenant_id_batch_id_fkey" FOREIGN KEY ("tenant_id", "batch_id") REFERENCES "inventory_batches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_tenant_id_count_id_fkey" FOREIGN KEY ("tenant_id", "count_id") REFERENCES "stock_counts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "inventory_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_from_outlet_id_fkey" FOREIGN KEY ("tenant_id", "from_outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_to_outlet_id_fkey" FOREIGN KEY ("tenant_id", "to_outlet_id") REFERENCES "outlets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_tenant_id_transfer_id_fkey" FOREIGN KEY ("tenant_id", "transfer_id") REFERENCES "stock_transfers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "inventory_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

