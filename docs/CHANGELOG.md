# Changelog

All notable changes to **RestaurantOS** will be documented in this file.  
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and Semantic Versioning.

## [Unreleased]

### Added — Phase 11 (Role-Based Flutter Mobile App, SQLite Offline Sync, FCM & ESC/POS Thermal Printer Bridge)
- Added 2 tenant-scoped Phase 11 tables (`20261214144000_phase11_mobile_devices_and_print_jobs`): `mobile_device_tokens` and `print_jobs`, with `20261214144001_phase11_rls_and_immutability` enforcing `ENABLE` + `FORCE ROW LEVEL SECURITY` on both tables and a `BEFORE DELETE` immutability trigger protecting `print_jobs` audit history.
- Implemented `MobileService` & `MobileController` (`/api/v1/mobile/*`) for FCM device token registration/refresh/preferences/logout-revocation (`SANDBOX_LOG` until `FCM_SERVICE_ACCOUNT_JSON` is configured) and idempotent ESC/POS print-job & reprint audit logging (requiring mandatory reprint reasons).
- Built the complete role-based Flutter mobile application (`apps/mobile` with Android & iOS project scaffolding, Android network/Bluetooth/USB-host manifest permissions, and iOS local-network/Bluetooth Info.plist descriptions):
  - Centralized EN/HI/TE localization (`AppLocalizations`, 100% key parity, cart preserved across language switches).
  - Hardware-backed secure session storage (`FlutterSecureStorage`) + centralized `RestaurantOsApiClient` with automatic 401 refresh-token rotation and `X-Outlet-Id` scoping.
  - Real SQLite offline database (`OfflineDatabase`) & `MobileSyncEngine` integrating with `/api/v1/sync/push` & `/api/v1/sync/pull` (crash-safe cart recovery, UUIDv7 idempotency, conflict flagging, exponential backoff retry, logout preservation of unsynced bills).
  - ESC/POS thermal printer engine (`EscPosEncoder` for 58mm/80mm GST receipts & KOTs, `LanTcpEscPosTransport` real TCP port 9100 socket, `PlatformChannelEscPosTransport` for Android/iOS Bluetooth & Android USB-OTG with explicit iOS USB rejection, and idempotent `PrintJobQueueService`).
  - Role-based workflows strictly gated by server-issued RBAC permissions (`OwnerDashboardScreen`, `AiAssistantScreen`, `MobilePosScreen`, `KdsScreen`, `InventoryScreen`, `PrinterSettingsScreen`, `SettingsScreen`).
- Added `flutter-mobile` CI job (`flutter analyze`, `flutter test`, `flutter build apk --debug`) and documentation (`docs/MOBILE_SETUP.md`, `docs/PRINTER_COMPATIBILITY.md`).
- Verified with 13/13 Flutter tests (including real SQLite restart & real TCP 9100 simulated printer tests), `flutter analyze` (0 issues), 8/8 TypeScript workspace builds/typechecks, and 45/45 live PostgreSQL 16 `FORCE RLS` tests (Phases 4–11).

### Added — Phase 10 (Business Analytics, Forecasting, Executive PDF & AI Restaurant Assistant)
- Added 2 tenant-scoped Phase 10 tables (`20261209190000_phase10_ai_assistant`): `ai_conversations` and `ai_messages`, with `20261209190001_phase10_rls` enforcing `ENABLE` + `FORCE ROW LEVEL SECURITY` and least-privilege grants to `restaurantos_app`.
- Added pure integer-paise BI, Forecasting & Anomaly math (`calculateRestaurantHealthScore`, `calculateSalesForecast`, `detectSupplierPriceAnomalies`) with unit tests to `@restaurant-os/utils`.
- Implemented `BiService` & `BiController` (`/api/v1/bi/*`):
  - `GET /api/v1/bi/health-score` (0–100 composite score, grade, component breakdown, recommendations, `INSUFFICIENT_DATA` guard when `< 3` bills).
  - `GET /api/v1/bi/deep-insights` (best-selling & slow-moving products, 7-day IST day-of-week sales, top wasted ingredients, supplier spend, and supplier price-spike anomaly detection).
  - `GET /api/v1/bi/forecast` (explainable 7/14/30-day moving-average sales forecast with `dataSufficiency`, historical basis & non-guarantee disclaimer).
  - `GET /api/v1/bi/executive-summary/pdf` (real server-side PDFKit Executive Business Summary returning `application/pdf`).
- Implemented `AiAssistantService` & `AiAssistantController` (`/api/v1/ai-assistant/*`):
  - `GET /api/v1/ai-assistant/status` (`DETERMINISTIC_VERIFIED` default; optional `LIVE_GEMINI` / `LIVE_OPENAI` via `AI_PROVIDER` + `AI_API_KEY` env vars — zero hardcoded keys).
  - `POST /api/v1/ai-assistant/ask` (RBAC `FINANCE_REPORTS_READ`, outlet-authorized, rate-limited, strictly server-side validated tool routing with zero unrestricted SQL, localized EN/HI/TE answers, exact date ranges & tool citations, persisted under `FORCE RLS`).
  - `GET /api/v1/ai-assistant/conversations` (tenant & user scoped conversation history).
- Added full `en-IN`, `hi-IN`, and `te-IN` localization parity (`bi.*`, `ai.*`) and responsive `/intelligence` & `/assistant` screens; verified with unit tests (17/17 `@restaurant-os/utils`), 43/43 live PostgreSQL 16 RLS tests (Phases 4–10), and live desktop + mobile browser verification (including Executive PDF HTTP 200 `application/pdf` and EN/HI/TE AI responses).

### Added — Phase 9 (CRM & Loyalty, Extended Staff Operations & Time-Based Menu Schedules / Bulk CSV)
- Added 9 tenant-scoped Phase 9 tables (`20261209180000_phase9_crm_staff_menu`): `loyalty_programs`, `loyalty_transactions`, `customer_feedbacks`, `crm_campaigns`, `staff_attendances`, `staff_leave_requests`, `staff_shift_rosters`, `staff_tasks`, and `menu_schedules`, extending `customer_profiles` (LTV, loyalty balance, membership tier, referral code, marketing consent) and `users` (hourly/monthly compensation rates).
- Added `20261209180001_phase9_rls_and_immutability` enforcing `ENABLE` + `FORCE ROW LEVEL SECURITY` on all 9 tables and installing `trg_prevent_loyalty_transactions_mutation` blocking both `UPDATE` and `DELETE` on the append-only `loyalty_transactions` ledger.
- Added pure integer-paise math in `@restaurant-os/utils` (`classifyCustomerRfmSegment`, `calculateLoyaltyEarnPoints`, `calculateLoyaltyRedeemPaise`, `calculateStaffPayrollPaise`, `isMenuScheduleActiveNow`) with unit tests.
- Implemented `CrmService` & `CrmController` (`/api/v1/crm/*`) for customer directory & RFM segmentation, configurable loyalty program, idempotent earn/redeem & annual birthday bonuses, referral rewards, 1–5 star feedback, and strictly consent-filtered campaigns (`marketingConsent === true`).
- Implemented `StaffOpsService` & `StaffOpsController` (`/api/v1/staff-ops/*`) for attendance clock-in/out (with duplicate active clock-in guard), leave requests & manager approval, shift rosters, staff tasks, compensation rates, and attendance-backed payroll summary & CSV export.
- Implemented `MenuSchedulesService` & `MenuSchedulesController` (`/api/v1/menu/*`) for Happy-Hour/Breakfast/Seasonal IST schedules, bulk localized menu CSV import/export, and outlet override duplication.
- Added full `en-IN`, `hi-IN`, and `te-IN` localization parity and responsive `/crm`, `/staff-ops`, and enhanced `/menu` screens; verified with unit tests, 40/40 live PostgreSQL 16 RLS tests (Phases 4–9), and live desktop + mobile browser verification.

### Added — Phase 8 (Finance & Expense Management, Business Analytics & Multi-Outlet Comparisons, SaaS Super Admin Console)
- Added Phase 8 Prisma models (`Expense`, `SystemAnnouncement`, `SubscriptionPayment`) and deterministic SQL migrations (`20261209170000_phase8_finance_analytics_admin`, `20261209170001_phase8_rls_and_immutability`) enforcing `ENABLE` + `FORCE ROW LEVEL SECURITY` on `expenses`, `BEFORE DELETE` immutability triggers on `expenses` and `subscription_payments`, and an append-only `BEFORE UPDATE OR DELETE` trigger on `platform_audit_logs`.
- Updated `packages/database/src/seed.ts` to seed the platform Super Admin account (`scrypt`-hashed) alongside plans, permissions, and system roles.
- Added pure integer-paise financial math (`calculatePnlEstimate`, `calculateCashFlowSummary`, `calculateSaasMrrAndChurn`) with unit tests to `@restaurant-os/utils`.
- Implemented `FinanceService` & `FinanceController` (`/api/v1/finance/*`) for idempotent operating expenses, soft-void with mandatory reason codes, cursor pagination, real-data P&L Estimate (explicitly distinct from audited actual accounting profit), Cash Flow summary, GST Summary (Output GST vs. Input GST Credit), and downloadable Accounting CSV export.
- Implemented `AnalyticsService` & `AnalyticsController` (`/api/v1/analytics/*`) for Sales Overview (period growth, daily series, Online vs. POS, payment mix, wastage, repeat rate), Product & Category performance, 24-hour IST Hourly Sales, Cashier accountability, and consolidated Multi-Outlet Comparison.
- Implemented isolated SaaS Super Admin backend (`SuperAdminAuthGuard` rejecting restaurant tenant JWTs, `SuperAdminService`, `SuperAdminController`, `PublicAnnouncementsController`) and full `apps/admin` Next.js Portal (Overview/MRR/Churn/Health, Tenants & Subscriptions, Pricing Plans, System Announcements, Immutable Platform Audit Logs).
- Added full `en-IN`, `hi-IN`, and `te-IN` localization parity and responsive `/finance` & `/analytics` screens in `apps/web`; verified with unit tests, 36/36 live PostgreSQL 16 RLS tests (Phases 4–8), and live browser verification across both `apps/web` and `apps/admin`.

### Added — Phase 7 (Online Ordering, QR Table Ordering, Payments, Third-Party Integrations, Bulk Recipe CSV Import UI & Server-Side GST PO PDF)
- Added 11 tenant-scoped Phase 7 tables (`20261209160000_phase7_online_ordering_integrations`): `storefront_configs`, `customer_profiles`, `coupons`, `delivery_zones`, `table_qr_sessions`, `online_orders`, `payment_transactions`, `integration_configs`, `integration_event_logs`, `notification_logs`, and `recipe_import_batches`.
- Added `20261209160001_phase7_rls_and_lookups` enforcing `ENABLE` + `FORCE ROW LEVEL SECURITY` on all 11 tables, `BEFORE DELETE` immutability triggers blocking hard deletion on `online_orders`, `payment_transactions`, `integration_event_logs`, and `notification_logs`, and 4 narrow `SECURITY DEFINER` routing lookup functions (`resolve_storefront_tenant`, `resolve_table_qr_tenant`, `resolve_online_order_tracking_tenant`, `resolve_payment_gateway_order_tenant`) returning only IDs with zero PII.
- Implemented customer-facing Online Ordering Website (`/order/[slug]`, responsive desktop & mobile-first, guest/customer checkout, server-side pricing/GST/coupon/delivery fee calculation, live order tracking) and no-login QR Table Ordering (`/qr/[qrToken]`, multi-order per table, QR regeneration & revocation) integrated directly with `PosBillingService` (POS Order + KOT + KDS WebSocket broadcast + Bill + FEFO inventory deduction with zero duplicates).
- Implemented provider-independent `PaymentGatewayService` (Razorpay HMAC-SHA256 payment & webhook signature verification, forged signature rejection, duplicate webhook deduplication, partial/full refunds; runs in `SANDBOX_MOCK` when live env keys are unset).
- Implemented extensible `IntegrationsService` & `IntegrationsController` (`/integrations`) for Swiggy, Zomato, ONDC (HMAC webhook validation, idempotent event logs, honest `AWAITING_APPROVAL`/`SANDBOX` status badges) and WhatsApp Business API (localized `en-IN`/`hi-IN`/`te-IN` notifications, controlled mock mode until Meta Business approval).
- Implemented Online Order Profitability reporting (`GET /api/v1/online-orders/profitability`) breaking down channel sales, discounts, GST, platform commissions, gateway fees, packaging/delivery costs, refunds, and Contribution Margin (explicitly marked NOT audited Net Business Profit).
- Completed Phase 6 Carryover 1: Drag-and-drop Bulk Recipe CSV/Excel Import UI on `/recipes` with column mapping, ingredient SKU & unit conversion validation, duplicate detection, row-level errors, confirmation via `POST /api/v1/recipes/bulk`, and persistent import batch history (`GET /api/v1/recipes/import-history`).
- Completed Phase 6 Carryover 2: Dedicated server-side GST Purchase Order PDF generator (`PoPdfService` using `pdfkit`, `GET /api/v1/purchase-orders/:poId/pdf` returning real `application/pdf` with GSTIN, CGST/SGST breakdown, terms, and signature block), wired into `/purchase-orders`.
- Added full `en-IN`, `hi-IN`, and `te-IN` localization parity and verified with unit tests (`@restaurant-os/utils`), 31/31 live PostgreSQL 16 RLS/integration tests (Phases 4–7), and live desktop + mobile browser verification.

### Added — Phase 6 Combined Milestone 6.2 + 6.3 (Recipes, POS Auto-Deduction, Food Costing, Suppliers, PO, GRN, Invoices, Payments, Returns & Smart Reorder)
- Added 16 tenant-scoped tables (`20261209120000_phase6_2_3_recipes_procurement`) covering versioned recipes, wastage buffers, order-type packaging rules (`DINE_IN_ONLY` / `TAKEAWAY_DELIVERY_PICKUP` / `ALL_ORDERS`), substitutions, cost snapshots, suppliers, item mappings, price history, POs, GRNs, supplier invoices, payments, and purchase returns.
- Added `20261209120001_phase6_2_3_rls_and_immutability` applying `ENABLE` + `FORCE ROW LEVEL SECURITY` to all 16 tables, blocking `UPDATE`/`DELETE` on append-only tables (`goods_received_notes`, `supplier_payments`, `supplier_price_history`, `recipe_cost_snapshots`), and blocking `DELETE` on `supplier_invoices` and `purchase_returns`.
- Integrated transactional, idempotent automatic FEFO recipe & packaging deduction into `PosBillingService.finalizeBill()`, `PosBillingService.voidBill()` (with `RECIPE_VOID_REVERSAL` or non-returnable prepared-food wastage), and `SyncService.pushBatch()` (preserving paid offline bills and recording `NEGATIVE_STOCK_EXCEPTION` audit logs on shortages).
- Implemented `RecipesService` & `ProcurementService` with GRN → WAC → `supplier_price_history` → automatic affected-recipe cost snapshot cascade, duplicate invoice prevention, purchase return debit adjustments, partial/full supplier payments, supplier ledger reconciliation, Menu Engineering reports (clearly distinguishing Contribution Margin from Net Business Profit), and explainable Smart Reorder Intelligence.
- Added full `en-IN`, `hi-IN`, and `te-IN` localization parity and 9 responsive Next.js routes (`/recipes`, `/food-costing`, `/suppliers`, `/purchase-orders`, `/grn`, `/supplier-invoices`, `/supplier-payments`, `/purchase-returns`, `/reorder-suggestions`).
- Implemented stable cursor-based pagination (`cursor`, `limit`, `hasMore`, `nextCursor`, deterministic `(timestamp DESC, id DESC)` ordering, max 100 per page) with filtering and tenant/outlet cursor isolation across `stock_movements`, `purchase_orders`, `grn`, `supplier_invoices`, `supplier_payments`, `purchase_returns`, and the unified `supplier_ledger` (plus `Load More` pagination controls in the UI and live PG16 boundary/isolation tests).
- Documented dedicated server-side GST-compliant PO PDF generation (Phase 7/12 production requirement) and Bulk Recipe CSV/Excel mapping UI (Phase 7) in `docs/ROADMAP.md`.

### Added — Phase 6 Milestone 6.1 (Inventory, Packaging, Units, Batches/FEFO, Wastage, Counts, Transfers & Immutable Ledger)
- Added 10 tenant-scoped Phase 6.1 inventory tables (`20261209100000_phase6_1_inventory_core`) with composite `(tenant_id, id)` foreign keys, `BigInt` micro-base unit quantities (`1 base unit = 1000 micro-units`), Moving Weighted Average Cost (WAC) valuation, in-transit transfer accounting, and `restaurants.allow_negative_stock` (default `false`).
- Added `20261209100001_phase6_1_inventory_rls_and_immutability` applying `ENABLE` + `FORCE ROW LEVEL SECURITY` to all 10 tables and installing `trg_prevent_stock_movements_mutation` blocking both `UPDATE` and `DELETE` on `stock_movements` at the PostgreSQL trigger level.
- Added pure BigInt inventory math (`quantityToMicroUnits`, `microUnitsToDisplay`, `computeStockLineValuePaise`, `computeWeightedAverageCost`, `parseBigIntStrict`, `serializeBigInts`) in `@restaurant-os/utils` with unit tests, documented exact decimal-string BigInt API representation in `docs/API.md`, and added `INVENTORY_APPROVE` RBAC permission.
- Implemented `InventoryService` & `InventoryController` (`/api/v1/inventory/*`) with `SELECT ... FOR UPDATE` row locking, negative-stock prevention, FEFO batch consumption & expiry flagging, wastage logging, physical stock count approvals, idempotent inter-outlet transfer dispatch/receive/cancel-reversal accounting, and `GET /api/v1/inventory/reconcile` balance-vs-ledger verification.
- Added full `en-IN`, `hi-IN`, and `te-IN` localization parity and responsive `/inventory` UI (6 tabs: Stock & Alerts, Batches & Expiry, Wastage, Stock Counts, Transfers, Stock Ledger).

### Added — Phase 5 Milestone 5.4 (Real-Time Kitchen Order Management — KOT & KDS)
- Added additive Prisma migration `20261209000000_phase5_4_kds_enhancements` extending `KotStatus` with `NEW` and `ACCEPTED`, adding `idempotency_key`, `accepted_at`, and `updated_at` on `kots`, and enforcing unique `(tenant_id, idempotency_key)` deduplication.
- Implemented `KitchenGateway` (`/ws/kds` Socket.IO namespace) with strict server-side JWT verification, client `tenantId` override rejection, PostgreSQL RLS outlet ownership verification (even for `isAllOutlets` users), `KDS_VIEW`/`POS_ORDER_CREATE` permission enforcement, tenant/outlet/station room scoping (`tenant:{t}:outlet:{o}` & `...:station:{s}`), and UUIDv7 `eventId` envelopes for `kot.created`, `kot.updated`, and `menu.availability_changed`.
- Implemented `KitchenService` & `KitchenController` (`GET /api/v1/kds/kots` with station filtering and `updatedAfter` HTTP polling fallback, idempotent `PATCH /api/v1/kds/kots/:id/status` for `NEW → ACCEPTED → PREPARING → READY → SERVED`, `PATCH /api/v1/kds/kots/:id/priority`, and item-level `PATCH /api/v1/kds/kots/:id/items/:orderItemId` with partial completion and automatic KOT `READY` advancement), all audited in `audit_logs`.
- Integrated station-based KOT routing into `PosBillingService.createOrder()` (grouping items by `product.kitchenStationId` into persistent idempotent station KOTs and broadcasting live) and live 86'd availability broadcasts into `MenuService.toggleOutletAvailability()`.
- Built responsive multilingual `/kds` screen (`en-IN`, `hi-IN`, `te-IN`) with live Socket.IO updates, 10s HTTP polling fallback, automatic zero-loss reconnect recovery from PostgreSQL, 1s prep timers with delayed-order alerts (`>10m` amber, `>15m` red), Rush priority toggles, item-level partial completion, Dark/Light KDS toggle, and 86'd drawer; wired live 86'd Socket.IO updates into `/pos`.
- Verified with 32/32 unit/i18n/offline/GST/security tests and 17/17 live PostgreSQL 16 + live Socket.IO WebSocket RLS tests (including multi-station routing, concurrent POS terminals, cross-tenant WebSocket rejection, live KOT & 86'd broadcasts, and disconnect/reconnect recovery).

### Added — Phase 5 Milestone 5.3 (Offline-First POS Billing, Crash-Safe Carts & Multi-Terminal Sync Engine)
- Upgraded `@restaurant-os/offline` (`RestaurantOsDexieDb` v2) with local catalog snapshot caching (`ETag`), crash-safe `draftCarts` persistence, collision-free terminal code generation (`T-XXXX`) and monotonic offline bill numbering (`T-XXXX-OFF-0001`), and `resetFailedBackoff()` retry controls.
- Implemented `SyncService` & `SyncController` (`POST /api/v1/sync/push`, `GET /api/v1/sync/pull`) with UUIDv7 idempotency deduplication (`idempotency_keys`), atomic concurrency-safe GST invoice allocation across simultaneous terminals, strict offline payment safety (unverified UPI/Card remains `OFFLINE_RECORDED`/`UNPAID`), conflict preservation (`CONFLICT_FLAGGED` + `SYNC_CONFLICT_FLAGGED` audit log), and `ETag`-optimized pull updates.
- Wired offline catalog caching, crash-safe cart recovery, seamless offline billing on network loss, auto-sync on reconnect, and localized (`en-IN`, `hi-IN`, `te-IN`) Offline Sync Queue modal into `/pos`.
- Verified with 32/32 unit/55-bill-chaos/browser-restart tests, 14/14 live PostgreSQL 16 RLS tests (including 54 simultaneous offline bills across 3 terminals + duplicate replay), and live browser outage-to-reconnect verification.

### Added — Phase 5 Milestone 5.2 Completion (Hold/Resume UI, Split & Merge Bills, Full PG16 Coverage)
- Implemented transactional, idempotent `POST /api/v1/orders/:id/split` (Split Bills) and transactional `POST /api/v1/orders/merge` (Merge Bills, marking source orders `CANCELLED` without hard-deletion and releasing unused tables) with outlet authorization and immutable audit logs.
- Added Hold Bill (`F4`), Held/Open Bills Drawer, Resume Order, Split Bill item selector, and Merge Bills controls to `/pos` with full `en-IN`, `hi-IN`, and `te-IN` localization.
- Expanded unit tests (`@restaurant-os/utils`: exclusive/inclusive 18% IGST) and live PostgreSQL 16 RLS tests (`pos-billing.rls.spec.ts`: Hold/Resume, Split Bills + idempotency, Merge Bills, `voidBill` with Manager PIN + paid-bill void guard, `CASH_IN`, `DELIVERY`, `PICKUP`, and `IGST 18%`).

### Added — Phase 5 Milestone 5.2 (Fast POS, Concurrent GST Invoicing, Split Payments, Refunds & Cash Shifts)
- Implemented `RegisterShiftService` & `PosController` shift endpoints (`/shifts/open`, `/shifts/:id/cash-movement`, `/shifts/:id/close`) with blind-count reconciliation, automatic expected cash computation, and mandatory variance notes.
- Implemented `PosBillingService` (`/orders`, `/orders/:id/hold`, `/orders/:id/resume`, `/orders/:id/finalize-bill`, `/bills/:id/payments`, `/bills/:id/void`, `/bills/:id/refund`):
  - Concurrency-safe atomic outlet/FY invoice numbering (`outlet_invoice_sequences` UPSERT row lock).
  - Exact integer-paise GST calculation (`CGST`/`SGST`/`IGST`, inclusive/exclusive) via `@restaurant-os/utils`.
  - Split/partial/failed payment handling with strict UPI/Card verification (unverified `PENDING_CONFIRMATION`/`FAILED`/`OFFLINE_RECORDED` never advance bill to `PAID`) and idempotency deduplication.
  - Role-capped discounts + rate-limited Manager PIN override for discounts, voids, and refunds with mandatory reason codes and immutable audit logs.
- Fixed Owner `allowedOutletIds` population on `login()`/`refresh()` and added `ensureActiveOutletId()` fallback in `apps/web` (caught during live browser verification).
- Built responsive multilingual `/pos` (split-screen POS, `F2`/`F9` shortcuts, mid-cart `EN`/`HI`/`TE` switching with zero cart loss, split-payment modal, 80mm thermal receipt preview) and `/shifts` screens.
- Verified with 29/29 unit tests, 11/11 live PostgreSQL 16 RLS/concurrent-billing tests, and live browser end-to-end POS verification in English and Telugu.

### Added — Phase 5 Milestone 5.1 (Schema, FORCE RLS, Onboarding, Menu, Tables, Stations & Staff)
- Added 20 tenant-scoped Phase 5 tables to `schema.prisma` and deterministic SQL migration `20261208100000_phase5_core_operations` with composite `(tenant_id, id)` foreign keys, concurrency-safe `outlet_invoice_sequences`, `PaymentVerificationStatus`, and `is_demo` separation flags.
- Added `20261208100001_phase5_rls_policies` enabling `FORCE ROW LEVEL SECURITY` on all 20 new tables plus `prevent_financial_hard_delete()` PostgreSQL trigger blocking hard deletion of non-demo `orders`/`bills`.
- Implemented NestJS `OnboardingModule` (status, step save/resume, localized `EN`/`HI`/`TE` sample import, and guarded demo-data reset requiring `DELETE_DEMO_DATA` confirmation and refusing if real transactions exist), `OperationsModule` (outlets, tables, kitchen stations, staff with `scrypt`-hashed PINs), and `MenuModule` (tax groups, localized categories/products, 86'd availability toggle, and `ETag`-cached `/api/v1/pos/catalog-snapshot`).
- Expanded `@restaurant-os/i18n` (`en-IN`, `hi-IN`, `te-IN`) with 100% key parity and built responsive Next.js screens (`/onboarding`, `/menu`, `/tables`, `/staff`) inside a shared multilingual `AppShell`.
- Verified with 29/29 unit tests and 9/9 live PostgreSQL 16 RLS/composite-FK/immutability integration tests.

### Fixed & Verified — Phase 4 Pre-Merge Security & Live PostgreSQL 16 Hardening
- Added initial deterministic Prisma SQL migrations (`20261208000000_init_phase4_foundation` and `20261208000001_enable_rls_and_auth_lookups`) so `prisma migrate deploy` creates all tables, enables `FORCE ROW LEVEL SECURITY`, and installs narrow `SECURITY DEFINER` auth routing functions (`auth_email_exists`, `auth_resolve_login_tenant`, `auth_resolve_refresh_token_tenant`) with fixed `search_path = pg_catalog, public` and least-privilege `EXECUTE` grants (never exposing password hashes or PII).
- Updated `AuthService` (`register`, `login`, `refresh`, `logout`) to route via narrow lookup functions and execute all password, role, and token operations strictly inside `withTenantContext()` under PostgreSQL RLS.
- Fixed cross-outlet PIN probing in `AuthService.pinSwitch()` with server-side outlet authorization (`isAllOutlets || allowedOutletIds.includes(outletId)`) and negative/positive automated tests.
- Fixed rate-limiter double-counting in `RateLimiterService` by separating `assertNotLocked()` from `recordFailure()` (each failed attempt counted exactly once).
- Aligned CI non-superuser `restaurantos_app` password setup in `.github/workflows/ci.yml` and removed committed `*.tsbuildinfo` files from Git tracking.
- **Live PostgreSQL 16.16 Verification Passed:** Verified fresh DB creation, `init-roles.sql`, `prisma migrate deploy`, `db:seed`, and 4/4 live RLS & auth integration tests as non-superuser `restaurantos_app` (`NOBYPASSRLS`).

### Added — Phase 4 Milestone 2 (Auth, CSRF, Rate Limiting, PIN Switch, Offline Outbox & Web/Admin Shells)
- Implemented full Auth & Audit module in `@restaurant-os/api`: `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh` (with rotation & family-wide reuse detection), `POST /auth/logout`, `POST /auth/pin-switch` (authenticated, rate-limited, audit-logged, strict identity/role binding), and `PATCH /users/me/locale`.
- Added `HttpOnly; SameSite=Strict` refresh cookies, Double-Submit Cookie `CsrfGuard`, `RateLimiterService` (sliding window + lockout), `StructuredLogger` (automatic PII/secret redaction), and `AuditLogService`.
- Built `@restaurant-os/offline` (Dexie.js IndexedDB outbox) with forbidden-field payload guard, UUIDv7 idempotency deduplication, exponential backoff retry preserving failed transactions, and safe logout/retention cleanup.
- Scaffolded Next.js App Router + Tailwind CSS shells for `apps/web` (with bundled `Inter`, `Noto Sans Devanagari`, `Noto Sans Telugu`, live `EN`/`हिं`/`తె` switcher preserving form state, and Offline Status Pill) and isolated `apps/admin`.
- Documented browser offline storage security policy & limitations in `docs/SECURITY.md`.

### Added — Phase 4 Milestone 1 (Monorepo, Database RLS, Security Guards & Shared Packages)
- Configured npm workspaces + Turborepo (`package.json`, `turbo.json`, `tsconfig.base.json`), `docker-compose.yml` (PostgreSQL 16, Redis 7, MinIO), and GitHub Actions CI (`.github/workflows/ci.yml`) with live PostgreSQL RLS verification.
- Implemented `@restaurant-os/types` (roles, permissions, server-derived `AuthenticatedTenantUser`, offline sync event contracts).
- Implemented `@restaurant-os/utils` (exact integer-paise Indian GST inclusive/exclusive engine, round-off, shift cash reconciliation, `en-IN` currency formatter) with 7 passing Vitest unit tests.
- Implemented `@restaurant-os/i18n` (`en-IN`, `hi-IN`, `te-IN` dictionaries + `t()` helper) with automated key-parity tests.
- Implemented `@restaurant-os/database` (Prisma schema, non-superuser `restaurantos_app` role with `NOBYPASSRLS`, fail-closed PostgreSQL RLS policies `sql/rls.sql`, `withTenantContext()` transaction helper, and 7-role/plans seed script).
- Implemented `@restaurant-os/api` NestJS foundation (`TenantAuthGuard` rejecting client `x-tenant-id` spoofing, `PermissionsGuard`, salted `crypto.scrypt` hashing) with 5 passing security unit tests and live PostgreSQL RLS integration test suite (`tenant-isolation.rls.spec.ts`).

### Added — Phases 1–3 (Discovery, Architecture & UI/UX Planning)
- Initialized `restaurant-os` monorepo directory structure and local Git repository.
- Created Phase 1 Product Discovery documentation: `PRD.md`, `COMPETITOR_ANALYSIS.md`, `USER_PERSONAS.md`, `USER_FLOWS.md`, `MVP_SCOPE.md`.
- Created Phase 2 Architecture documentation: `TECH_STACK.md`, `ARCHITECTURE.md`, `DATABASE.md` (with ER diagram), `API.md`, `SECURITY.md` (with RBAC permission matrix).
- Created Phase 3 UI/UX documentation: `DESIGN_SYSTEM.md`, `SCREEN_MAP.md`, `UX_FLOWS.md`.
- Created operational planning documentation: `ROADMAP.md`, `RISKS.md`, `TESTING.md`, `.env.example`, and `README.md`.
