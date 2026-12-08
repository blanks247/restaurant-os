# RestaurantOS — Technology Stack Evaluation & Selection

**Document Status:** v1.0 (Phase 2 — Architecture)  
**Architectural Philosophy:** Start as a cleanly bounded **Modular Monolith** with strong domain boundaries, strict TypeScript end-to-end, and PostgreSQL as the single source of truth. Avoid premature microservices.

---

## 1. Selected Stack Summary

| Layer | Selection | Rationale & Evaluation |
| :--- | :--- | :--- |
| **Monorepo Tooling** | **pnpm Workspaces + Turborepo** | Fast incremental builds, strict dependency isolation, shared TypeScript types (`packages/types`), shared i18n (`packages/i18n`), and shared UI (`packages/ui`). |
| **Web Frontend (Tenant App & POS)** | **Next.js (App Router) + React 19 + TypeScript + Tailwind CSS + Radix UI / shadcn/ui** | Fast SSR/CSR hybrid, accessible primitives (WCAG AA), zero-runtime CSS overhead, strong PWA + IndexedDB (Dexie.js) support for offline-first web POS. |
| **Super Admin Frontend** | **Next.js + React + TypeScript** (`apps/admin`) | Separate deployable app on an isolated subdomain (`admin.restaurantos.in`) with its own auth cookie scope and zero shared bundle with tenant POS. |
| **Backend API** | **Node.js (LTS 22) + NestJS + TypeScript** (`services/api`) | Opinionated modular monolith structure (Modules, Guards, Interceptors, Pipes), first-class Dependency Injection, WebSockets (`@nestjs/websockets` + Socket.IO/Redis adapter), OpenAPI/Swagger auto-generation. |
| **Primary Database** | **PostgreSQL 16** | Battle-tested ACID transactions, native Row-Level Security (RLS) for defense-in-depth tenant isolation, `NUMERIC(12,2)` exact financial arithmetic, JSONB for localized labels/metadata, table partitioning for future scale. |
| **ORM & Migrations** | **Prisma ORM** (or Drizzle — **Prisma selected** for mature migrations + strict schema typing; raw SQL used for heavy analytics/RLS setup) | Deterministic SQL migrations (`prisma migrate`), strong TypeScript client, transaction interactive APIs, easy seed scripts. |
| **Caching, Pub/Sub & Job Queue** | **Redis 7 + BullMQ** | Distributed rate limiting, session/permission caching, WebSocket horizontal fan-out (KDS real-time updates), and reliable background queues (recipe stock deduction, WhatsApp/FCM notifications, report exports). |
| **Mobile Application** | **Flutter (Android-first, iOS-compatible) + Drift (SQLite)** (`apps/mobile`) | Single role-based app (Owner, Staff/Waiter, Kitchen/KDS). Native ESC/POS Bluetooth/Wi-Fi thermal printer libraries and rock-solid local SQLite (`drift`) for offline-first POS/waiter workflows. |
| **Offline Local Storage** | **Web:** IndexedDB (`Dexie.js`) / **Mobile:** SQLite (`Drift`) | Structured local tables mirroring menu catalog, active orders, and an append-only `sync_outbox` queue with UUIDv7 idempotency keys. |
| **Internationalization (i18n)** | **i18next / next-intl + Flutter `intl`** sharing canonical JSON files from `packages/i18n` | Single source of truth for `en-IN`, `hi-IN`, `te-IN` keys; CI check verifies zero missing keys across locales. |
| **Authentication** | **Custom JWT (short-lived 15m access + 30d HttpOnly rotated refresh tokens) + Argon2id hashing** | Full control over multi-tenant claims, outlet switching, Staff PIN quick-login, session revocation, and offline-signed terminal authorization tokens. |
| **Cloud & Infrastructure** | **AWS (`ap-south-1` Mumbai)** — ECS Fargate / EC2 Docker, RDS PostgreSQL Multi-AZ, ElastiCache Redis, S3 + CloudFront, GitHub Actions CI/CD | Low latency across India (including Andhra Pradesh), Indian data residency compliance, automated RDS point-in-time recovery (PITR), predictable cost scaling. |
| **Payments (India)** | **Razorpay** (Subscriptions API for SaaS billing + optional POS UPI QR/Payment Links) | Leading Indian SaaS subscription & UPI support, mature webhook verification, GST invoicing compatibility. |
| **Notifications** | **Firebase Cloud Messaging (FCM)** + **AWS SES / Resend** (Email) + **Meta Official WhatsApp Cloud API** (Phase 9) | Reliable mobile push for KDS/Owner alerts; approved WhatsApp Business API only (no unofficial scrapers). |
| **AI Service Layer** | **Provider-Independent Adapter (`AIServiceProvider`)** supporting Gemini / OpenAI / Anthropic via tool-calling | Zero vendor lock-in; strict read-only tool execution against NestJS analytics services. |
| **Observability** | **Pino (structured JSON logs with PII redaction) + Sentry + OpenTelemetry / Grafana Cloud** | Fast incident triage without ever logging passwords, tokens, or raw customer PII. |

---

## 2. Key Architectural Trade-offs Resolved

1. **Modular Monolith vs. Microservices:** Chosen **Modular Monolith** in NestJS (`AuthModule`, `TenantModule`, `MenuModule`, `PosModule`, `KitchenModule`, `InventoryModule`, `RecipeModule`, `FinanceModule`, `AnalyticsModule`, `SyncModule`, `AdminModule`). Each module communicates via well-defined service interfaces or internal domain events (`EventEmitter2` / BullMQ), allowing any high-load module (e.g., Analytics or Aggregator Sync) to be extracted later without upfront distributed-systems overhead.
2. **Single Role-Based Mobile App vs. 3 Separate Apps:** Chosen **Single Flutter App** with role-driven shell routing (Owner, Waiter/Staff, Kitchen KDS). Cuts build, QA, and Play Store release overhead by 66% while sharing offline SQLite, auth, and i18n layers.
3. **Money Representation:** All monetary amounts stored as `NUMERIC(12, 2)` in PostgreSQL (or integer paise in POS calculations) — **never IEEE-754 floating-point `FLOAT`/`DOUBLE`**.
