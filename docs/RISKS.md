# RestaurantOS — Risks, External Dependencies, Costs & Deployment Requirements

**Document Status:** v1.0 (Task 10 — Risk & Operations Register)

---

## 1. Technical & Business Risk Register

| Risk | Likelihood | Impact | Mitigation Strategy |
| :--- | :---: | :---: | :--- |
| **Cross-Tenant Data Leak** | Low | Critical | Triple-layer defense: server-derived JWT context + Prisma tenant scoping + PostgreSQL Row-Level Security (RLS). Mandatory cross-tenant negative integration tests on every PR. |
| **Offline Sync Duplicates or Lost Bills** | Medium | Critical | Client-generated UUIDv7 `idempotency_key` enforced via `UNIQUE (tenant_id, idempotency_key)`. Append-only outbox + automated chaos tests simulating mid-request network drops. |
| **GST / Financial Rounding Discrepancies** | Medium | High | Strict `NUMERIC(12,2)` / integer paise arithmetic everywhere; comprehensive unit test matrix covering inclusive/exclusive GST, split discounts, partial refunds, and Indian rounding rules. |
| **Inventory Drift (Theoretical vs. Actual)** | High | High | Append-only stock ledger (never overwrite balances); mandatory weekly physical stock count workflow; wastage logging with reason codes; unit-conversion validation. |
| **Thermal Printer Hardware Fragmentation** | High | Medium | Support standard 58mm/80mm ESC/POS over USB (WebUSB/local bridge), LAN TCP/IP (`:9100`), and Bluetooth (Flutter), plus browser print fallback. Test on popular Indian models (Epson, TVSE, Rugtek, Everycom). |
| **Swiggy / Zomato API Access Delays** | High | Medium | Direct partner API approval takes months and requires outlet scale. Architecture uses an `AggregatorAdapter` interface; MVP launches cleanly without faking integrations; Phase 9 evaluates UrbanPiper middleware vs. direct partner onboarding. |
| **Multilingual UI Overflow (Telugu/Hindi)** | Medium | Medium | Design system mandates +35% container flexibility, bundled `Noto Sans Devanagari` & `Noto Sans Telugu` fonts, and Playwright visual checks in all 3 locales. |
| **AI Hallucinating Financial Numbers** | Medium | Critical | AI Assistant (Phase 10) never reads raw unvalidated text for math; it invokes strict read-only NestJS analytics tools and formats verified JSON outputs with explicit date ranges and disclaimers. |

---

## 2. External Dependencies & Commercial Approval Requirements

| Service | Purpose | Prerequisite / Commercial Requirement | Target Phase |
| :--- | :--- | :--- | :---: |
| **Razorpay** | SaaS subscription billing & optional UPI | Indian registered business entity (Proprietorship/Pvt Ltd), PAN, GSTIN, bank account KYC (3–7 days). | Phase 7 / 9 |
| **Meta WhatsApp Cloud API** | Daily owner summaries & digital receipts | Verified Facebook Business Manager, dedicated phone number, approved message templates (1–2 weeks). Per-conversation Meta fees apply. | Phase 9 |
| **Swiggy / Zomato / ONDC** | Unified online order sync | Commercial POS partner agreement or middleware contract (e.g., UrbanPiper Hub). Cannot be self-provisioned. | Phase 9 |
| **Google Play & Apple App Store** | Mobile app distribution | Google Play Developer account (US\$25 one-time); Apple Developer account (US\$99/yr). | Phase 8 |
| **SMS / OTP Provider (MSG91 / AWS SNS)** | Phone OTP login (India) | Mandatory TRAI DLT entity & template registration in India (5–10 business days). | Phase 4 / 5 |

---

## 3. Indicative Infrastructure & Operating Cost Estimate (AWS `ap-south-1` Mumbai)

> Estimates below are planning baselines for early pilot vs. commercial scale and exclude GST.

| Environment | AWS / Cloud Components | Est. Monthly Cost (USD / INR) |
| :--- | :--- | :--- |
| **Development / Local** | Docker Compose (local PostgreSQL 16 + Redis 7), GitHub Actions (free tier) | **\$0 / ₹0** |
| **Pilot Stage (1–25 Outlets, incl. CHAPTER)** | 1× ECS Fargate / EC2 (`t4g.medium`) API + Web, RDS PostgreSQL (`db.t4g.small` Single-AZ + daily snapshots), ElastiCache Redis (`cache.t4g.micro`), S3 + CloudFront, SES, Sentry Free | **~\$65–\$95 / mo** (~₹5,500–₹8,000/mo) |
| **Growth Stage (100–500 Outlets)** | Auto-scaling ECS Fargate (2–4 tasks), RDS PostgreSQL (`db.m6g.large` Multi-AZ + PITR), Redis Cluster, WAF, CloudWatch/Grafana, Automated offsite backups | **~\$350–\$550 / mo** (~₹30,000–₹46,000/mo) |
| **Scale Stage (2,000+ Outlets)** | Horizontal ECS cluster, RDS Primary + Read Replicas (analytics offloaded), partitioned ledgers, dedicated BullMQ workers | **~\$1,200–\$2,000 / mo** (~₹1L–₹1.7L/mo; < ₹85/outlet/mo COGS) |

---

## 4. Production Deployment & Operations Checklist (Phase 12)

- **Domain & SSL:** Primary domain (`app.restaurantos.in`), Super Admin (`admin.restaurantos.in`), API (`api.restaurantos.in`), QR Menu (`menu.restaurantos.in`) with ACM TLS 1.3 certificates.
- **Database Backups:** Automated daily RDS snapshots (35-day retention) + Point-In-Time Recovery (PITR) + monthly automated restore drill to staging.
- **CI/CD Pipeline:** GitHub Actions — Lint → Typecheck → Unit Tests → Integration & Tenant-Isolation Tests → Build Docker Images → Deploy Staging → Manual Approval Gate → Zero-Downtime Rolling Deploy to Production.
- **Monitoring & Alerting:** Health check endpoints (`/health/live`, `/health/ready`), Sentry error alerts, high-latency/5xx alarms, RDS CPU/storage alarms, and dead-letter queue (DLQ) alerts for failed BullMQ jobs.
- **PWA Cold Offline Boot (Mandatory Phase 12 Gate):** Production web build must register a versioned Service Worker precaching the offline POS application shell and static assets (including local fonts), with controlled update prompts and an automated acceptance test proving cold-boot without internet after initial online installation.
- **Offline Operation Boundaries:** Direct counter billing (`OFFLINE_BILL_COMPLETED`), catalog search, and crash-safe cart persistence operate fully offline; server-coordinated multi-terminal actions (**Hold/Resume**, **Split Bills**, **Merge Bills**) require active connectivity and explicitly inform cashiers when offline.
