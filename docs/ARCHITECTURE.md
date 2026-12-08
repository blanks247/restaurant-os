# RestaurantOS — System Architecture

**Document Status:** v1.0 (Phase 2 — Architecture)

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        WEB["Web App & Offline POS\n(Next.js PWA + IndexedDB)"]
        ADMIN["SaaS Super Admin\n(Next.js — admin.restaurantos.in)"]
        MOB["Mobile App — Owner / Staff / KDS\n(Flutter + Local SQLite)"]
        PRN["Thermal Printers\n(ESC/POS USB / LAN / BT)"]
    end

    subgraph Edge["Edge & Ingress"]
        CF["CloudFront CDN + WAF"]
        ALB["Application Load Balancer (TLS 1.3)"]
    end

    subgraph Backend["NestJS Modular Monolith (ECS / Docker)"]
        API["REST API + Rate Limiter + Tenant Context"]
        WS["WebSocket Gateway (KDS & Live Orders)"]
        SYNC["Offline Sync Engine (Idempotent Ingestion)"]
        WORKER["BullMQ Background Workers\n(Stock Deduction, Cost Recalc, Reports, Alerts)"]
    end

    subgraph Data["Data & State Layer (AWS ap-south-1)"]
        PG[("PostgreSQL 16 (RDS)\nPrimary + RLS + PITR Backups")]
        REDIS[("Redis 7\nCache, Sessions, BullMQ, WS Adapter")]
        S3[("Amazon S3\nMenu Images, Invoice PDFs, Exports")]
    end

    subgraph External["Approved External Services (Phase 9+)"]
        RZP["Razorpay (SaaS Billing / UPI)"]
        FCM["Firebase Cloud Messaging"]
        WA["WhatsApp Cloud API (Official)"]
        AGG["Swiggy / Zomato / ONDC\n(Certified Partner / Middleware)"]
        AI["LLM Provider Adapter\n(Gemini / OpenAI / Claude)"]
    end

    WEB --> CF --> ALB --> API
    ADMIN --> CF
    MOB --> ALB
    WEB -.-> PRN
    MOB -.-> PRN
    WEB <--> WS
    MOB <--> WS
    WEB --> SYNC
    MOB --> SYNC

    API --> PG
    API --> REDIS
    API --> S3
    WS --> REDIS
    SYNC --> PG
    SYNC --> REDIS
    WORKER --> PG
    WORKER --> REDIS
    WORKER --> S3

    WORKER --> RZP
    WORKER --> FCM
    WORKER --> WA
    API --> AGG
    API --> AI
```

---

## 2. Multi-Tenant Isolation Architecture

RestaurantOS uses a **Shared Database, Shared Schema with Mandatory `tenant_id` + PostgreSQL Row-Level Security (RLS)** model:

1. **Zero Trust in Client-Supplied Tenant IDs:** Every API request authenticates via JWT. `tenant_id`, `user_id`, `role_id`, and `allowed_outlet_ids` are extracted exclusively from the verified server-side token/session store — never from request body, query params, or headers.
2. **Defense-in-Depth Request Lifecycle:**
   - **Layer 1 (Auth & Tenant Guard):** Verifies JWT, checks tenant status (`ACTIVE`), checks subscription feature flags & limits, and validates requested `outlet_id` is in the user's authorized outlet list.
   - **Layer 2 (Prisma Client Extension / Repository Scope):** Automatically injects `WHERE tenant_id = :ctxTenantId` on all queries.
   - **Layer 3 (PostgreSQL RLS):** Each database transaction executes `SET LOCAL app.current_tenant_id = '<uuid>';`. PostgreSQL RLS policies reject any row read/write where `tenant_id != current_setting('app.current_tenant_id')::uuid`. Even a developer bug omitting a `WHERE` clause cannot leak cross-tenant data.
3. **Super Admin Separation:** Super Admin routes authenticate against a separate `super_admins` table with a distinct JWT signing secret and bypass tenant RLS *only* for platform metadata tables (`tenants`, `plans`, `subscriptions`, `platform_audit_logs`).

---

## 3. Offline-First POS & Synchronization Architecture

Internet interruptions are common in Indian Tier-2/3 towns (including Gudivada). POS billing must never stall.

### Local Terminal Architecture
- **Catalog Snapshot:** On login and periodically (every 15m or on WebSocket `menu.updated`), the POS downloads a compressed outlet snapshot (Categories, Items, Variants, Add-ons, Taxes, Discounts, Tables) into local IndexedDB (Web) or SQLite (Flutter).
- **Offline Authorization:** Authorized terminals receive a signed short-lived **Terminal Offline Lease** (valid up to 72 hours) permitting offline billing for authenticated staff PINs.
- **Local Sequence Numbers:** Each terminal registers a `terminal_code` (e.g., `T1`, `T2`). Offline bills use deterministic offline numbers (`T1-OFF-0001`, `T1-OFF-0002`) so two offline counters never collide.
- **Append-Only Outbox (`sync_outbox`):** Every offline order, KOT, payment, void, or shift event is saved atomically with a client-generated **UUIDv7 `idempotency_key`** and `client_timestamp`.

### Conflict Resolution & Idempotent Sync
1. When connectivity returns, the Sync Worker batches outbox events chronologically (`POST /api/v1/sync/push`).
2. Server checks `idempotency_keys(tenant_id, key)`:
   - If already processed → returns the stored response (`200 OK`, `status: "DUPLICATE_IGNORED"`).
   - If new → validates business rules, commits inside a PostgreSQL transaction, assigns the official GST invoice sequence (`INV-2026-00412`), records `offline_bill_ref = T1-OFF-0001`, and enqueues the recipe stock deduction job.
3. **Conflict Policy:**
   - **Completed Bills & Payments:** Append-only financial facts — never overwritten; always accepted and flagged for manager review only if an item was subsequently deleted or price changed drastically.
   - **Menu / Settings:** Server-wins (Last-Write-Wins from authoritative cloud catalog).
   - **Inventory Stock:** Append-only delta movements (`-1 patty`, `+5 kg chicken`) — never overwrite absolute stock counts, eliminating lost-update conflicts completely.

---

## 4. Real-Time Kitchen (KDS) & Notification Architecture

- **WebSockets (`Socket.IO` + `@socket.io/redis-adapter`):**
  - Rooms scoped strictly to `tenant:{tenantId}:outlet:{outletId}:station:{stationId}`.
  - Events: `kot.created`, `kot.item_cancelled`, `kot.status_updated`, `menu.availability_changed`.
  - Fallback: Clients poll `GET /api/v1/kitchen/kots?updatedAfter=...` every 15s if WebSocket disconnects.
- **Background Jobs (BullMQ):**
  - `inventory.deduct_recipe`: Triggered on bill completion; writes immutable stock ledger entries.
  - `recipe.recalculate_costs`: Triggered on GRN / supplier price update; flags low-margin items.
  - `alerts.dispatch`: Sends FCM push, Email, or (Phase 9) WhatsApp alerts for low stock, high shift variance, or daily owner summary.
  - `exports.generate`: Streams large CSV/GST reports to S3 and notifies user with a time-limited signed download URL.

---

## 5. Integration-Ready Adapter Layer

External services are isolated behind TypeScript interfaces in `services/api/src/integrations/`:
- `PaymentGatewayAdapter` (Razorpay implementation)
- `MessagingAdapter` (FCM, Email, Official WhatsApp Cloud API)
- `AggregatorAdapter` (Swiggy, Zomato, ONDC — returns `NOT_CONFIGURED` until certified credentials are provisioned)
- `AIServiceProvider` (Gemini / OpenAI / Anthropic — tool-calling interface strictly bound to read-only `AnalyticsQueryService` methods)
