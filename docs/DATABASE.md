# RestaurantOS — Database Architecture & Entity Relationships

**Document Status:** v1.0 (Phase 2 — Architecture)  
**Engine:** PostgreSQL 16  
**Key Principles:**
1. Every tenant-owned table includes `tenant_id UUID NOT NULL` and is protected by PostgreSQL Row-Level Security (RLS).
2. Financial records (`orders`, `bills`, `payments`, `refunds`, `expenses`) and inventory records (`stock_ledger`) are **append-only / immutable** — never hard-deleted or silently overwritten.
3. Soft deletion (`deleted_at TIMESTAMPTZ`) is used for master entities (`products`, `categories`, `ingredients`, `suppliers`, `users`).
4. All monetary values use `NUMERIC(12, 2)`; all quantities use `NUMERIC(12, 4)` to support gram/milliliter recipe precision.
5. All timestamps are stored as `TIMESTAMPTZ` (UTC) and rendered in the outlet's configured timezone (`Asia/Kolkata` default).

---

## 1. Entity Relationship Diagram (Core Domain)

```mermaid
erDiagram
    PLANS ||--o{ SUBSCRIPTIONS : defines
    TENANTS ||--o{ SUBSCRIPTIONS : has
    TENANTS ||--o{ RESTAURANTS : owns
    RESTAURANTS ||--o{ OUTLETS : operates
    TENANTS ||--o{ USERS : employs
    ROLES ||--o{ USER_OUTLET_ROLES : grants
    USERS ||--o{ USER_OUTLET_ROLES : assigned
    OUTLETS ||--o{ USER_OUTLET_ROLES : scoped_to

    OUTLETS ||--o{ DINING_TABLES : contains
    OUTLETS ||--o{ KITCHEN_STATIONS : has
    TENANTS ||--o{ CATEGORIES : organizes
    CATEGORIES ||--o{ PRODUCTS : contains
    PRODUCTS ||--o{ PRODUCT_VARIANTS : has
    PRODUCTS ||--o{ PRODUCT_ADDON_GROUPS : links

    OUTLETS ||--o{ REGISTER_SHIFTS : tracks
    REGISTER_SHIFTS ||--o{ ORDERS : groups
    OUTLETS ||--o{ ORDERS : receives
    ORDERS ||--o{ ORDER_ITEMS : contains
    ORDERS ||--o{ KOTS : generates
    ORDERS ||--o| BILLS : produces
    BILLS ||--o{ PAYMENTS : settled_by
    BILLS ||--o{ REFUNDS : reversed_by

    TENANTS ||--o{ INGREDIENTS : defines
    PRODUCTS ||--o{ RECIPES : uses
    RECIPES ||--o{ RECIPE_ITEMS : specifies
    INGREDIENTS ||--o{ RECIPE_ITEMS : consumed_in
    OUTLETS ||--o{ STOCK_LEDGER : records
    INGREDIENTS ||--o{ STOCK_LEDGER : tracks

    TENANTS ||--o{ SUPPLIERS : buys_from
    SUPPLIERS ||--o{ PURCHASE_ORDERS : receives
    PURCHASE_ORDERS ||--o{ GOODS_RECEIVED_NOTES : fulfilled_by
    OUTLETS ||--o{ EXPENSES : incurs
    TENANTS ||--o{ CUSTOMERS : serves
    TENANTS ||--o{ AUDIT_LOGS : audits
```

---

## 2. Core Schema Groups & Table Specifications

### A. SaaS Platform & Tenancy (Global / Super Admin Scope)
- `super_admins`: `id`, `email` (unique), `password_hash`, `mfa_secret`, `role`, `is_active`, `created_at`.
- `plans`: `id`, `code` (unique), `name`, `monthly_price`, `annual_price`, `currency`, `max_outlets`, `max_employees`, `trial_days`, `feature_flags` (JSONB), `is_active`.
- `tenants`: `id`, `name`, `slug` (unique), `status` (`TRIAL`, `ACTIVE`, `SUSPENDED`, `DEACTIVATED`), `default_locale` (`en-IN`), `onboarding_step`, `onboarding_completed_at`, `created_at`.
- `subscriptions`: `id`, `tenant_id`, `plan_id`, `status` (`TRIALING`, `ACTIVE`, `PAST_DUE`, `CANCELLED`), `billing_cycle`, `current_period_start`, `current_period_end`, `custom_limits` (JSONB), `razorpay_subscription_id`.
- `platform_audit_logs`: `id`, `super_admin_id`, `action`, `target_tenant_id`, `metadata` (JSONB), `ip_address`, `created_at`.

### B. Restaurant, Outlet & Access Control (Tenant-Scoped)
- `restaurants`: `id`, `tenant_id`, `legal_name`, `brand_name`, `business_type` (`CAFE`, `CLOUD_KITCHEN`, `QSR`, `FINE_DINE`, `BAKERY`, `FOOD_TRUCK`), `gstin`, `fssai_number`, `logo_url`.
- `outlets`: `id`, `tenant_id`, `restaurant_id`, `name`, `code`, `address` (JSONB), `phone`, `gstin_override`, `currency` (`INR`), `timezone` (`Asia/Kolkata`), `default_locale`, `is_active`.
- `users`: `id`, `tenant_id`, `full_name`, `email`, `phone`, `password_hash`, `pin_hash` (for fast POS terminal switching), `preferred_locale` (`en-IN`, `hi-IN`, `te-IN`), `is_active`, `deleted_at`.
- `roles`: `id`, `tenant_id` (NULL for system default templates), `name`, `code` (`OWNER`, `MANAGER`, `CASHIER`, `WAITER`, `KITCHEN`, `INVENTORY_MGR`, `ACCOUNTANT`), `is_system`.
- `permissions`: `id`, `code` (unique, e.g., `pos.bill.create`, `pos.bill.refund`, `inventory.adjust`), `module`, `description`.
- `role_permissions`: `role_id`, `permission_id` (composite PK).
- `user_outlet_roles`: `id`, `tenant_id`, `user_id`, `outlet_id` (NULL = all outlets for Owner), `role_id`.

### C. Menu, Taxes & Tables
- `tax_groups`: `id`, `tenant_id`, `name` (e.g., "GST 5%"), `is_inclusive`, `components` (JSONB: `[{name:"CGST", rate:2.5}, {name:"SGST", rate:2.5}]`).
- `categories`: `id`, `tenant_id`, `name_i18n` (JSONB: `{"en":"Burgers","hi":"बर्गर","te":"బర్గర్లు"}`), `sort_order`, `is_active`, `deleted_at`.
- `products`: `id`, `tenant_id`, `category_id`, `sku`, `barcode`, `name_i18n` (JSONB), `description_i18n` (JSONB), `dietary_type` (`VEG`, `NON_VEG`, `EGG`), `base_price`, `tax_group_id`, `kitchen_station_id`, `image_url`, `is_demo`, `is_active`, `deleted_at`.
- `product_variants`: `id`, `tenant_id`, `product_id`, `name_i18n` (JSONB), `price_delta` / `price_override`.
- `addon_groups` & `addon_items`: Modifiers/extras with `min_select`, `max_select`, `price`.
- `outlet_product_overrides`: `tenant_id`, `outlet_id`, `product_id`, `price_override`, `is_available` (86'd toggle), `updated_at`.
- `dining_tables`: `id`, `tenant_id`, `outlet_id`, `section_name`, `table_number`, `capacity`, `status` (`AVAILABLE`, `OCCUPIED`, `BILLED`), `qr_token`.
- `kitchen_stations`: `id`, `tenant_id`, `outlet_id`, `name`, `printer_config` (JSONB).

### D. POS, Orders, Billing, Payments & Shifts (Immutable Financial Core)
- `terminals`: `id`, `tenant_id`, `outlet_id`, `terminal_code` (`T1`, `T2`), `device_name`, `last_sync_at`.
- `register_shifts`: `id`, `tenant_id`, `outlet_id`, `terminal_id`, `cashier_user_id`, `opened_at`, `closed_at`, `opening_float`, `expected_cash`, `actual_cash`, `variance`, `variance_note`, `status` (`OPEN`, `CLOSED`).
- `orders`: `id`, `tenant_id`, `outlet_id`, `shift_id`, `table_id`, `customer_id`, `order_number`, `offline_ref`, `idempotency_key` (unique per tenant), `order_type` (`DINE_IN`, `TAKEAWAY`, `DELIVERY`, `PICKUP`), `source` (`POS`, `QR`, `WEB`, `SWIGGY`, `ZOMATO`, `WHATSAPP`), `status` (`OPEN`, `CONFIRMED`, `PREPARING`, `READY`, `COMPLETED`, `CANCELLED`), `created_by`, `created_at`.
- `order_items`: `id`, `tenant_id`, `order_id`, `product_id`, `variant_id`, `product_name_snapshot`, `quantity`, `unit_price`, `addons_snapshot` (JSONB), `discount_amount`, `tax_amount`, `line_total`, `kitchen_notes`, `status` (`ACTIVE`, `CANCELLED`), `cancel_reason`, `cancelled_by`.
- `kots`: `id`, `tenant_id`, `outlet_id`, `order_id`, `station_id`, `kot_number`, `status` (`QUEUED`, `PREPARING`, `READY`, `SERVED`, `CANCELLED`), `priority`, `fired_at`, `prep_started_at`, `ready_at`, `served_at`.
- `bills`: `id`, `tenant_id`, `outlet_id`, `order_id`, `invoice_number` (sequential per outlet/FY), `subtotal`, `discount_total`, `discount_reason`, `discount_by`, `tax_total`, `tax_breakdown` (JSONB), `round_off`, `grand_total`, `status` (`UNPAID`, `PARTIAL`, `PAID`, `VOIDED`, `REFUNDED`), `is_demo`, `finalized_at`.
- `payments`: `id`, `tenant_id`, `outlet_id`, `bill_id`, `shift_id`, `method` (`CASH`, `UPI`, `CARD`, `WALLET`, `OTHER`), `amount`, `reference_number`, `status` (`CAPTURED`, `FAILED`), `idempotency_key`, `paid_at`.
- `refunds`: `id`, `tenant_id`, `outlet_id`, `bill_id`, `payment_id`, `amount`, `method`, `reason`, `approved_by`, `processed_by`, `created_at`.

### E. Inventory, Recipes & Procurement (Immutable Stock Ledger)
- `ingredients`: `id`, `tenant_id`, `name_i18n` (JSONB), `category` (`RAW_MATERIAL`, `PACKAGING`, `SUB_RECIPE`), `base_unit` (`g`, `ml`, `pcs`), `purchase_unit` (`kg`, `L`, `box`), `conversion_factor`, `current_avg_cost`, `min_stock_level`, `deleted_at`.
- `recipes`: `id`, `tenant_id`, `product_id`, `variant_id`, `version`, `is_active`, `packaging_cost`, `labor_cost_alloc`, `calculated_food_cost`, `updated_at`.
- `recipe_items`: `id`, `tenant_id`, `recipe_id`, `ingredient_id`, `quantity_in_base_unit`, `wastage_pct`.
- `stock_ledger`: `id`, `tenant_id`, `outlet_id`, `ingredient_id`, `movement_type` (`OPENING`, `PURCHASE_GRN`, `SALE_DEDUCTION`, `WASTAGE`, `AUDIT_ADJUSTMENT`, `TRANSFER_IN`, `TRANSFER_OUT`, `RETURN`), `quantity_delta` (signed `NUMERIC(12,4)`), `unit_cost`, `reference_type`, `reference_id`, `batch_number`, `expiry_date`, `notes`, `created_by`, `created_at`.
- `outlet_stock_balances` (materialized/transactional cache updated alongside `stock_ledger`): `tenant_id`, `outlet_id`, `ingredient_id`, `current_qty`, `last_ledger_id`, `updated_at`.
- `suppliers`: `id`, `tenant_id`, `name`, `phone`, `email`, `gstin`, `payment_terms_days`, `rating`, `deleted_at`.
- `purchase_orders`, `purchase_order_items`, `goods_received_notes`, `grn_items`, `supplier_payments`.

### F. Finance, CRM & Audit
- `expenses`: `id`, `tenant_id`, `outlet_id`, `category` (`RENT`, `UTILITIES`, `SALARIES`, `SUPPLIES`, `MAINTENANCE`, `MARKETING`, `OTHER`), `amount`, `payment_method`, `vendor_name`, `expense_date`, `receipt_url`, `notes`, `recorded_by`, `created_at`.
- `customers`: `id`, `tenant_id`, `phone`, `name`, `email`, `marketing_opt_in`, `loyalty_points`, `total_orders`, `total_spent`, `created_at`.
- `audit_logs`: `id`, `tenant_id`, `outlet_id`, `actor_user_id`, `action`, `entity_type`, `entity_id`, `before_state` (JSONB), `after_state` (JSONB), `ip_address`, `created_at`.
- `idempotency_keys`: `tenant_id`, `key`, `endpoint`, `response_status`, `response_body` (JSONB), `created_at` (TTL 30 days).

---

## 3. Indexing & Partitioning Strategy
- **Composite Tenant-First Indexes:** All indexes lead with `tenant_id` (e.g., `(tenant_id, outlet_id, created_at DESC)` on `orders`, `bills`, `stock_ledger`) to keep B-tree scans narrow and cache-friendly.
- **Unique Constraints:**
  - `UNIQUE (tenant_id, idempotency_key)` on `orders` and `payments`.
  - `UNIQUE (tenant_id, outlet_id, invoice_number)` on `bills`.
  - `UNIQUE (tenant_id, phone)` on `customers`.
- **Future Partitioning (Post-10M rows):** Range-partition `stock_ledger`, `audit_logs`, and `orders` by `created_at` (monthly/quarterly) without changing application queries.
