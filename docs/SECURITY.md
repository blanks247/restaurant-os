# RestaurantOS — Security Architecture & RBAC Permission Matrix

**Document Status:** v1.0 (Phase 2 — Architecture)

---

## 1. Security Controls & Threat Mitigation

| Area | Implementation Standard |
| :--- | :--- |
| **Tenant Isolation** | Server-side JWT tenant derivation + Prisma tenant middleware + PostgreSQL Row-Level Security (RLS) on every tenant table. Explicitly verified by automated cross-tenant penetration tests in CI. |
| **Authentication** | Passwords hashed with `Argon2id` (memory-hard). Short-lived JWT Access Tokens (15 min) + Rotating Refresh Tokens (30 days, reuse detection revokes entire token family). Staff POS PINs hashed per-outlet with brute-force lockout (5 failed attempts → 5 min cooldown). |
| **Authorization** | Deny-by-default NestJS `@RequirePermissions(...)` guard on every controller method, plus outlet-scope validation (`OutletAccessGuard`). Frontend hides UI only for UX; backend enforces all rules. |
| **Input Validation** | Strict DTO validation via `class-validator` / `zod` with `whitelist: true` and `forbidNonWhitelisted: true`. Parameterized queries only (zero string-interpolated SQL). |
| **Rate Limiting** | Redis-backed sliding window rate limits: Auth endpoints (10 req/min/IP), Standard API (300 req/min/user), POS Sync (120 req/min/terminal). |
| **Data Protection** | TLS 1.3 in transit; AWS RDS AES-256 encryption at rest; S3 server-side encryption (SSE-S3) with private buckets and short-lived pre-signed URLs. |
| **Audit & Logging** | Structured JSON logs with automatic redaction of `password`, `pin`, `token`, `authorization`, `gstin`, and `phone` PII. Immutable `audit_logs` table records actor, before/after JSON diffs, and IP for all sensitive operations. |
| **Secrets Management** | Zero secrets in Git. Local dev uses `.env` (gitignored); staging/prod use AWS Secrets Manager. |
| **Super Admin Privacy** | Super admins manage tenant lifecycle/billing without access to tenant sales/customer tables. Support access requires an explicit owner-approved, time-limited (2 hr) impersonation session logged in both `platform_audit_logs` and tenant `audit_logs`. |

---

## 2. User Roles & Permission Matrix (Task 7)

Permissions are granular and configurable per tenant. Below are the 7 system-seeded default roles:

**Legend:** `✅ Full` | `🔒 Scoped / Approval` | `👁️ Read-Only` | `❌ Denied`

| Module / Capability | Owner | Manager | Cashier | Waiter | Kitchen | Inventory Mgr | Accountant |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Tenant & Billing Settings** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | 👁️ |
| **Multi-Outlet Management** | ✅ | 🔒 *(Assigned)* | ❌ | ❌ | ❌ | 🔒 *(Assigned)* | 👁️ |
| **Staff & Role Management** | ✅ | 🔒 *(Non-Owner)* | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Menu & Pricing Edit** | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | 👁️ |
| **Item Out-of-Stock (86'd) Toggle** | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ | ❌ |
| **POS: Create Order & Fire KOT** | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| **POS: Finalize Bill & Take Payment** | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| **POS: Apply Discount (≤ Role Cap)** | ✅ *(100%)* | ✅ *(25%)* | 🔒 *(10%)* | ❌ | ❌ | ❌ | ❌ |
| **POS: Void Bill / Issue Refund** | ✅ | ✅ *(Logged)* | 🔒 *(Mgr PIN)* | ❌ | ❌ | ❌ | ❌ |
| **Cash Register Shift Open/Close** | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | 👁️ |
| **KDS: View & Update Prep Status** | ✅ | ✅ | 👁️ | 👁️ | ✅ | ❌ | ❌ |
| **Inventory: View Stock & Ledger** | ✅ | ✅ | ❌ | ❌ | 👁️ | ✅ | 👁️ |
| **Inventory: GRN / Wastage / Audit** | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |
| **Recipes & Food Costing** | ✅ | ✅ | ❌ | ❌ | 👁️ *(Steps only)* | ✅ | 👁️ |
| **Suppliers & Purchase Orders** | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ | 👁️ |
| **Expenses & Vendor Payments** | ✅ | 🔒 *(Petty cash)* | ❌ | ❌ | ❌ | ❌ | ✅ |
| **Financial & GST Reports / Export** | ✅ | 🔒 *(Outlet)* | ❌ | ❌ | ❌ | ❌ | ✅ |
| **AI Business Assistant** | ✅ | 🔒 *(Outlet)* | ❌ | ❌ | ❌ | 🔒 *(Inv only)* | 🔒 *(Fin only)* |
| **Audit Logs** | ✅ | 👁️ *(Outlet)* | ❌ | ❌ | ❌ | ❌ | 👁️ |

> **Note:** Kitchen staff viewing Recipes see **preparation instructions and portion quantities only** — ingredient unit costs and profit margins are stripped at the API DTO layer so sensitive financial data is never exposed to unauthorized roles.

---

## 3. Browser Offline Storage Security Policy & Limitations

### What May Be Stored in IndexedDB (`@restaurant-os/offline`)
- Outlet menu catalog snapshot (categories, products, prices, GST tax rates, table numbers).
- Append-only offline POS outbox events (`ORDER_CREATED`, `BILL_FINALIZED`, `PAYMENT_CAPTURED` with payment method label + amount + non-sensitive reference ID) keyed by UUIDv7 `idempotencyKey`.

### Strictly Forbidden in IndexedDB (Enforced in Code)
- `assertNoSensitiveOfflinePayload()` recursively rejects any payload containing `cardNumber`, `cvv`, `cvc`, `cardExpiry`, `pan`, `password`, `passwordHash`, `pin`, `pinHash`, `accessToken`, `refreshToken`, `authorization`, or `secret`.
- Refresh tokens are stored exclusively in `HttpOnly; SameSite=Strict` cookies (never accessible to browser JS or IndexedDB).

### Retention & Logout Cleanup Policy
- **Synced Records:** Automatically pruned after **7 days** (`pruneSyncedRecords(7)`).
- **Logout Cleanup (`cleanupOnLogout()`):** Immediately clears cached menu catalogs and all `SYNCED` outbox records, while **preserving `PENDING`/`FAILED` unsynced financial bills** so an accidental logout during an internet outage never destroys revenue records (UI warns the cashier before sign-out if unsynced bills exist).

### Inherent Limitations of Browser-Based Offline Storage
- IndexedDB is origin-scoped but **unencrypted at the browser profile level** if an attacker gains physical OS-level access to an unlocked POS terminal.
- Mitigation for pilot & production terminals: use dedicated OS user accounts with screen lock, full-disk encryption (BitLocker / FileVault / Android FBE), and strict HTTPS + CSP headers to prevent XSS.


---

## Phase 7–9 Security Controls

- **Public Storefront / QR / Webhook Routing:** Uses narrow `SECURITY DEFINER` PostgreSQL lookup functions (`resolve_storefront_tenant`, `resolve_table_qr_tenant`, `resolve_online_order_tracking_tenant`, `resolve_payment_gateway_order_tenant`) with fixed `search_path = pg_catalog, public` returning only routing IDs (zero PII), followed by full execution inside `withTenantContext()`.
- **Isolated SaaS Super Admin Plane:** `SuperAdminAuthGuard` enforces `scope: "SUPER_ADMIN"` and `audience: "restaurantos-super-admin"` signed with an isolated secret (`SUPER_ADMIN_JWT_SECRET`), rejecting restaurant tenant JWTs. `platform_audit_logs` is protected by a PostgreSQL `BEFORE UPDATE OR DELETE` immutability trigger.
- **Financial & Loyalty Ledger Immutability:** PostgreSQL `BEFORE DELETE` triggers protect `online_orders`, `payment_transactions`, `expenses`, and `subscription_payments`; `BEFORE UPDATE OR DELETE` triggers protect `loyalty_transactions` and `platform_audit_logs`.
- **Consent Enforcement:** CRM campaigns strictly filter `marketing_consent = true` at the database query level.
- **Phase 10 AI Assistant & BI Safety:**
  - `ai_conversations` and `ai_messages` enforce `ENABLE` + `FORCE ROW LEVEL SECURITY` with composite `(tenant_id, id)` isolation.
  - All `/api/v1/bi/*` and `/api/v1/ai-assistant/*` routes require `FINANCE_REPORTS_READ` RBAC permission and server-side outlet authorization (`assertOutletAccess`).
  - Zero unrestricted SQL execution: the AI assistant strictly invokes validated server-side NestJS services (`AnalyticsService`, `FinanceService`, `BiService`, `ProcurementService`) within `withTenantContext()`, never trusts client/AI-supplied tenant IDs, applies per-user rate limiting, masks PII, and requires explicit environment variables (`AI_PROVIDER`, `AI_API_KEY`) for external LLM phrasing (zero hardcoded secrets).
- **Phase 11 Flutter Mobile & ESC/POS Printer Security:**
  - `mobile_device_tokens` and `print_jobs` enforce `ENABLE` + `FORCE ROW LEVEL SECURITY`; `print_jobs` additionally enforces a `BEFORE DELETE` trigger preventing hard deletion of print/reprint audit records.
  - Tokens are persisted in Android Keystore / iOS Keychain (`flutter_secure_storage`), never in plain SQLite or SharedPreferences; card details are never stored locally.
  - Mobile role tabs are strictly derived from server-issued RBAC permission codes (`pos.order.create`, `kds.view`, `inventory.read`, `finance.reports.read`), and every API call is re-validated server-side with `X-Outlet-Id` authorization.
  - Logout revokes both the backend refresh session and the registered FCM device token while preserving unsynced offline bills so paid transactions are never silently lost.
- **Phase 12 Production Hardening & Infrastructure Security:**
  - API responses enforce `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Strict-Transport-Security` (production), and disable `X-Powered-By`.
  - `/api/v1/health/ready` reports live DB/Redis status & latency while never exposing connection strings, passwords, or secrets.
  - AWS `ap-south-1` Terraform places RDS PostgreSQL 16 and ElastiCache Redis 7 strictly in private subnets (`publicly_accessible = false`, encryption at rest & in transit, AWS Secrets Manager for credentials, S3 `block_public_acls = true`).
