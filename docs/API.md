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
