# RestaurantOS — API Design & Conventions

**Document Status:** v1.0 (Phase 2 — Architecture)  
**Base URL:** `/api/v1` (Tenant API) | `/admin-api/v1` (Super Admin API)

---

## 1. Core API Conventions

- **Protocol:** HTTPS (TLS 1.3), JSON request/response bodies (`application/json`).
- **Versioning:** URL path versioning (`/api/v1/...`). Breaking changes require a new major version.
- **Authentication:** `Authorization: Bearer <access_token>` header; refresh tokens stored in `HttpOnly; Secure; SameSite=Strict` cookies (web) or encrypted Keystore/Keychain (Flutter).
- **Outlet Context:** Multi-outlet requests pass `X-Outlet-Id: <uuid>`. Server validates that the authenticated user is authorized for that outlet inside their JWT-derived tenant. **Client never sends `tenant_id`.**
- **Localization:** `Accept-Language: te-IN` (or user's saved `preferred_locale`). Error messages return both a machine-readable `code` and a localized `message`.
- **Idempotency:** All mutating financial/sync endpoints (`POST /orders`, `POST /bills/:id/payments`, `POST /sync/push`) require an `Idempotency-Key: <UUIDv7>` header.

### Standard Success Envelope
```json
{
  "data": { ... },
  "meta": {
    "requestId": "req_01J...",
    "timestamp": "2026-12-08T12:45:00Z",
    "pagination": { "cursor": "...", "hasMore": true, "limit": 50 }
  }
}
```

### Standard Error Envelope
```json
{
  "error": {
    "code": "INSUFFICIENT_PERMISSION",
    "message": "Manager PIN required to apply discounts above 10%.",
    "details": [{ "field": "discountPct", "issue": "EXCEEDS_ROLE_LIMIT" }],
    "requestId": "req_01J..."
  }
}
```

---

## 2. Primary API Endpoints (MVP v1.0)

### Auth & Session
- `POST /api/v1/auth/register` — Create tenant, owner account, and initial trial subscription.
- `POST /api/v1/auth/login` — Email/Phone + Password login.
- `POST /api/v1/auth/pin-switch` — Fast cashier/manager switch on a registered POS terminal.
- `POST /api/v1/auth/refresh` — Rotate refresh token & issue new access token.
- `POST /api/v1/auth/logout` — Revoke refresh token session.
- `PATCH /api/v1/users/me/locale` — Update authenticated user's preferred language (`en-IN` / `hi-IN` / `te-IN`).

### Onboarding & Outlets
- `GET /api/v1/onboarding/status` & `PATCH /api/v1/onboarding/step`
- `POST /api/v1/onboarding/import-sample` & `DELETE /api/v1/onboarding/demo-data`
- `GET/POST /api/v1/outlets`, `PATCH /api/v1/outlets/:id`

### Menu & Tables
- `GET/POST/PATCH/DELETE /api/v1/categories`
- `GET/POST/PATCH/DELETE /api/v1/products`
- `PATCH /api/v1/outlets/:outletId/products/:productId/availability` — Instant 86'd toggle (broadcasts via WS).
- `GET/POST/PATCH /api/v1/tables`
- `GET /api/v1/pos/catalog-snapshot` — Compressed outlet catalog for offline POS local cache (supports `ETag` / `If-None-Match`).

### POS, Orders, Bills & Shifts
- `POST /api/v1/shifts/open`, `POST /api/v1/shifts/:id/cash-movement`, `POST /api/v1/shifts/:id/close`
- `POST /api/v1/orders` — Create order + fire initial KOT (`Idempotency-Key` required).
- `POST /api/v1/orders/:id/items` — Add items + fire delta KOT.
- `POST /api/v1/orders/:id/items/:itemId/cancel` — Cancel item (reason + optional Manager PIN).
- `POST /api/v1/orders/:id/finalize-bill` — Apply discounts/taxes, lock bill, generate GST invoice number.
- `POST /api/v1/bills/:id/payments` — Capture Cash/UPI/Card/Split payment (`Idempotency-Key` required).
- `POST /api/v1/bills/:id/void` & `POST /api/v1/bills/:id/refund` — Reason + audit logged.
- `POST /api/v1/bills/split` & `POST /api/v1/bills/merge`

### Offline Sync Engine
- `POST /api/v1/sync/push` — Batch ingest ordered offline events (`ORDER_CREATED`, `PAYMENT_CAPTURED`, `SHIFT_CLOSED`, etc.) with per-event `idempotencyKey`. Returns per-event status (`APPLIED`, `DUPLICATE_IGNORED`, `CONFLICT_FLAGGED`).
- `GET /api/v1/sync/pull?since=<timestamp>` — Incremental catalog, table, and KDS state updates.

### Kitchen (KDS)
- `GET /api/v1/kitchen/kots?stationId=...&status=...`
- `PATCH /api/v1/kitchen/kots/:id/status` — Transition `QUEUED → PREPARING → READY → SERVED`.

### Inventory, Recipes & Procurement
- `GET/POST/PATCH /api/v1/ingredients`
- `GET/POST/PATCH /api/v1/recipes` — Maps product/variant to ingredient quantities; returns live `foodCost` & `contributionMarginPct`.
- `GET /api/v1/inventory/stock` — Current outlet stock balances & low-stock flags.
- `GET /api/v1/inventory/ledger` — Paginated immutable stock movement history.
- `POST /api/v1/inventory/wastage` & `POST /api/v1/inventory/audit-count`
- `GET/POST /api/v1/suppliers`, `POST /api/v1/purchases/grn` (triggers stock ledger `+` and async recipe cost recalculation).

### Finance & Analytics
- `GET/POST /api/v1/expenses`
- `GET /api/v1/analytics/summary?from=...&to=...&outletId=...` — Real-time Gross/Net Sales, Discounts, Tax, Refunds, COGS, Operating Expenses, Estimated Operating Profit.
- `GET /api/v1/analytics/items`, `GET /api/v1/analytics/payments`, `GET /api/v1/analytics/gst-export`

### Super Admin (`/admin-api/v1`)
- `POST /admin-api/v1/auth/login`
- `GET/POST/PATCH /admin-api/v1/tenants`, `POST /admin-api/v1/tenants/:id/suspend`
- `GET/POST/PATCH /admin-api/v1/plans`
- `GET /admin-api/v1/metrics/mrr`, `GET /admin-api/v1/audit-logs`

---

## 3. WebSocket Events (`/ws`)

Authenticated via JWT during handshake; server joins socket to authorized `tenant:{id}:outlet:{id}` rooms.

| Event Name | Direction | Payload Summary |
| :--- | :--- | :--- |
| `kot.created` | Server → KDS | KOT ID, order number, table/type, station, items, notes, timestamp |
| `kot.status_updated` | Server → POS/Waiter/KDS | KOT ID, new status, updated by, timestamp |
| `kot.item_cancelled` | Server → KDS | KOT ID, item ID, quantity cancelled, reason |
| `menu.availability_changed` | Server → POS/Waiter | Product ID, outlet ID, `isAvailable` boolean |
| `table.status_changed` | Server → POS/Waiter | Table ID, status (`AVAILABLE`/`OCCUPIED`/`BILLED`), active order ID |

---

## 8. Phase 6.1 Inventory API & BigInt Precision Representation

### Exact Decimal-String Serialization (`BigInt` Safety)
To prevent IEEE-754 floating-point drift and `Number.MAX_SAFE_INTEGER` precision loss, all inventory quantities and BigInt monetary valuations are stored in PostgreSQL as `BIGINT` and serialized in JSON requests and responses as **exact decimal strings**:
- **`*Micro` fields** (e.g., `onHandMicro`, `inTransitOutMicro`, `deltaMicro`, `quantityMicro`, `minStockMicro`): Integer **micro-base units**, where **`1 base unit = 1000 micro-units`** (`1 g = "1000"`, `1 kg = "1000000"`, `1 ml = "1000"`, `1 L = "1000000"`, `1 pcs = "1000"`, `0.5 pcs = "500"`).
- **`*Paise` fields** (e.g., `weightedAvgCostPaise`, `unitCostPaise`, `totalCostPaise`, `totalValuePaise`): Integer **Indian paise** (`₹1.00 = "100"`).
- Clients must parse these fields with `BigInt(...)` or `@restaurant-os/utils` (`microUnitsToDisplay`, `quantityToMicroUnits`, `parseBigIntStrict`) and never perform raw floating-point accumulation.

### Milestone 6.1 Endpoints (`/api/v1/inventory`)
- `GET /api/v1/inventory/items?outletId=...&itemType=...` — Items, unit conversions, per-outlet live balances & low-stock flags.
- `POST /api/v1/inventory/items` / `PATCH /api/v1/inventory/items/:itemId` — Raw material & packaging master CRUD.
- `POST /api/v1/inventory/items/:itemId/unit-conversions` — Custom per-item unit conversion factors.
- `PATCH /api/v1/inventory/settings/negative-stock` — Toggle `allowNegativeStock` per restaurant (default `false`).
- `POST /api/v1/inventory/opening-stock` / `POST /api/v1/inventory/adjustments` — Idempotent stock entries & manager-approved adjustments.
- `GET /api/v1/inventory/batches` / `POST /api/v1/inventory/batches` — FEFO batch & expiry tracking.
- `GET /api/v1/inventory/wastage` / `POST /api/v1/inventory/wastage` — Wastage logging with mandatory reason codes and automatic FEFO deduction.
- `GET /api/v1/inventory/counts` / `POST /api/v1/inventory/counts` / `POST /api/v1/inventory/counts/:countId/approve` — Physical stock count & variance approval.
- `GET /api/v1/inventory/transfers` / `POST /api/v1/inventory/transfers` / `POST .../dispatch` / `POST .../receive` / `POST .../cancel` — Inter-outlet transfers with in-transit accounting, idempotency, and cancellation reversal.
- `GET /api/v1/inventory/movements` — Read-only append-only stock ledger (PostgreSQL trigger blocks `UPDATE` and `DELETE`), cursor-paginated (`cursor`, `limit`, `itemId`, `movementType`).
- `GET /api/v1/inventory/valuation` & `GET /api/v1/inventory/reconcile` — Moving WAC valuation summary & balance-vs-ledger reconciliation.

### Cursor-Based Pagination Contract (Phase 6 Procurement & Ledgers)
All procurement history endpoints (`GET /api/v1/purchase-orders`, `/grn`, `/supplier-invoices`, `/supplier-payments`, `/purchase-returns`), `GET /api/v1/inventory/movements`, and `GET /api/v1/suppliers/:supplierId/ledger` enforce bounded cursor-based pagination (default `limit=25`, max `limit=100`) with deterministic composite ordering `(timestamp DESC, id DESC)`:
- **Request Query Params:** `cursor` (opaque ID or `<isoTimestamp>|<uuid>` for unified supplier ledger), `limit` (`1..100`), plus resource filters (`status`, `supplierId`, `method`, `movementType`, `entryType`).
- **Response Metadata:** `pagination: { limit: number, hasMore: boolean, nextCursor: string | null }`.
- **Tenant & Outlet Isolation:** Cursors are validated within `withTenantContext()` under PostgreSQL `FORCE ROW LEVEL SECURITY` and outlet scope; supplying a cursor belonging to another tenant or outlet returns an empty page (`[]`, `hasMore: false`).

---

## Phase 7–9 API Surface Summary

- **Online Ordering & QR (`/api/v1/public/*`, `/api/v1/online-orders/*`, `/api/v1/integrations/*`):** Public storefront discovery, guest/customer auth, server-priced checkout, Razorpay HMAC-SHA256 verification & deduplicated webhooks, live order tracking, no-login QR table ordering & revocation, delivery zones, Swiggy/Zomato/ONDC adapters, WhatsApp localized logs, and Online Profitability (Contribution Margin != Net Profit).
- **Finance & Expenses (`/api/v1/finance/*`):** Idempotent expenses, soft-void with reason, cursor-paginated listing, real-data P&L Estimate (`isAuditedAccountingProfit: false`), Cash Flow, GST Summary, and Accounting CSV export (`text/csv`).
- **Business Analytics (`/api/v1/analytics/*`):** Overview (period growth, daily series, Online vs. POS), Product & Category performance, 24h IST Hourly Sales, Cashier accountability, and Multi-Outlet Comparison.
- **SaaS Super Admin (`/api/v1/admin/*`, `/api/v1/announcements/active`):** Isolated `SUPER_ADMIN` JWT authentication, Overview/MRR/Churn/Health, Tenant lifecycle & Subscriptions (without reading tenant business data), configurable Pricing Plans, System Announcements, and cursor-paginated append-only `platform_audit_logs`.
- **CRM, Staff Ops & Menu Schedules (`/api/v1/crm/*`, `/api/v1/staff-ops/*`, `/api/v1/menu/*`):** Customer directory & RFM segmentation, Loyalty Program, idempotent earn/redeem/birthday/referral ledger, Feedback, strictly consent-filtered Campaigns, Attendance clock-in/out, Leave Requests & approvals, Shift Rosters, Tasks, Payroll CSV export, IST Menu Schedules, Bulk Menu CSV import/export, and outlet menu duplication.
- **Business Intelligence, Forecasting & AI Restaurant Assistant (`/api/v1/bi/*`, `/api/v1/ai-assistant/*`):**
  - `GET /api/v1/bi/health-score` — 0–100 Restaurant Health Score & recommendations (`INSUFFICIENT_DATA` if `< 3` bills).
  - `GET /api/v1/bi/deep-insights` — Best-selling & slow-moving items, 7-day IST day-of-week sales, top wasted ingredients, supplier spend & price-spike anomalies.
  - `GET /api/v1/bi/forecast?horizonDays=7|14|30` — Explainable moving-average sales forecast with `dataSufficiency` & non-guarantee disclaimer.
  - `GET /api/v1/bi/executive-summary/pdf` — Server-side PDFKit Executive Business Summary (`application/pdf`).
  - `GET /api/v1/ai-assistant/status` — Provider mode (`DETERMINISTIC_VERIFIED`, `LIVE_GEMINI`, or `LIVE_OPENAI`).
  - `POST /api/v1/ai-assistant/ask` — Natural-language business Q&A in EN/HI/TE routed strictly through authorized server-side backend tools with tool citations and persisted conversation history.
  - `GET /api/v1/ai-assistant/conversations` — Tenant/user-scoped AI conversation history.
- **Flutter Mobile Devices, Push & ESC/POS Print Audit (`/api/v1/mobile/*`):**
  - `GET /api/v1/mobile/notifications/status` — FCM provider mode (`SANDBOX_LOG` or `LIVE_FCM`).
  - `POST /api/v1/mobile/devices/register` — Register or refresh Android/iOS FCM token & topic preferences.
  - `PATCH /api/v1/mobile/devices/:deviceId/preferences` — Update notification topics (`newOrders`, `kitchenUpdates`, `lowStockAlerts`, `businessAlerts`).
  - `POST /api/v1/mobile/devices/revoke` — Revoke FCM device token on logout.
  - `GET /api/v1/mobile/devices` — List active devices for the authenticated user.
  - `POST /api/v1/mobile/print-jobs` — Idempotent ESC/POS print-job creation & reprint audit logging (mandatory reason for reprints).
  - `PATCH /api/v1/mobile/print-jobs/:jobId/status` — Update print job status (`SENT` / `COMPLETED` / `FAILED`, attempt count & error message).
  - `GET /api/v1/mobile/print-jobs` — Outlet-scoped print-job history.

