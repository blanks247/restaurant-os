# RestaurantOS — Phased Development Roadmap

**Document Status:** v1.0  
**Delivery Strategy:** Controlled sequential phases with strict verification gates. Pilot launch on **CHAPTER (Gudivada, AP)** after Phase 7/11 QA for a mandatory 60-day real-world validation before broad commercial launch.

---

## Milestone Overview

```mermaid
flowchart LR
    P13["Phases 1-3\nDiscovery, Arch & UI/UX\n(Complete)"] --> P4["Phase 4\nMonorepo, Auth, RLS, i18n\n(2-3 Weeks)"]
    P4 --> P5["Phase 5\nOnboarding, Menu, POS, KOT/KDS\n(4-5 Weeks)"]
    P5 --> P6["Phase 6\nInventory Ledger, Recipes & PO/GRN\n(3-4 Weeks)"]
    P6 --> P7["Phase 7\nFinance, Expenses, Reports & Admin\n(2-3 Weeks)"]
    P7 --> P11["Phase 11 & 12a\nQA, Hardening & CHAPTER 60-Day Pilot"]
    P11 --> P8["Phase 8\nFlutter Mobile App & QR Ordering\n(4-5 Weeks)"]
    P8 --> P9["Phase 9\nApproved External Integrations\n(3-4 Weeks)"]
    P9 --> P10["Phase 10\nAI Assistant & Advanced BI\n(4+ Weeks)"]
```

---

## Detailed Phase Breakdown & Dependencies

| Phase | Scope & Key Deliverables | Dependencies | Exit Gate |
| :--- | :--- | :--- | :--- |
| **Phases 1–3** *(Done)* | Product discovery, competitor research, MVP scope, system/DB/API/security architecture, RBAC matrix, UI/UX system, roadmap, risk register. | User review & sign-off | Plan approved by product owner. |
| **Phase 4: Foundation** *(Done — Merged)* | npm workspaces + Turborepo setup, Docker Compose (PostgreSQL 16 + Redis 7), Prisma schema + FORCE RLS policies, NestJS Auth (JWT + PIN) + RBAC guards, Next.js `apps/web` & `apps/admin` shells, `packages/i18n` (`en`/`hi`/`te`), structured logging, GitHub Actions CI. | Phase 1–3 approval | CI green; automated cross-tenant isolation test passes. |
| **Phase 5: Core Operations** *(Done — Merged)* | Self-serve onboarding wizard, Outlets/Staff/Tables, Menu (localized, variants, add-ons, GST), Offline-first POS (IndexedDB + UUIDv7 sync; direct billing works offline while server-coordinated Hold/Split/Merge require connectivity and display explicit offline notices), Cash register shifts, Real-time WebSocket KDS. | Phase 4 | End-to-end offline-to-online billing & KDS tests pass in EN/HI/TE. |
| **Phase 6: Inventory & Procurement** *(Done — Merged)* | Ingredients, packaging, unit conversions, append-only `stock_movements` ledger, versioned recipes, automatic FEFO stock deduction on POS billing/void/offline sync, food costing, Suppliers, POs, GRNs, invoices, returns, payments, cursor-based pagination, smart reorder intelligence. | Phase 5 (Bills) | Stock ledger math, FEFO deduction, WAC cascade, pagination & FORCE RLS verified. |
| **Phase 7: Online Ordering & Integrations** *(Done — Merged)* | Customer-facing restaurant-branded Online Ordering Website (`/order/[slug]`), no-login QR Table Ordering (`/qr/[qrToken]`, regeneration & revocation), Online Order Lifecycle (`RECEIVED → DELIVERED/CANCELLED/REFUNDED`) integrated with POS/KOT/KDS & FEFO inventory deduction, Delivery Zones & assignment, Online Order Profitability (Contribution Margin != Net Profit), Provider-independent Payment Gateway (Razorpay HMAC-SHA256 verification, webhook deduplication & refunds — `SANDBOX_MOCK` until live keys are configured), Extensible Swiggy/Zomato/ONDC & WhatsApp Business adapters (`AWAITING_APPROVAL` / `SANDBOX` until partner credentials are provisioned), **drag-and-drop Bulk Recipe CSV/Excel mapping UI** (`/recipes`), and **dedicated server-side PDFKit GST Purchase Order PDF** (`GET /api/v1/purchase-orders/:poId/pdf`). | Phase 5 & 6 | Merged into `main` (`524578f`), CI green. |
| **Phase 8: Finance, Business Analytics & SaaS Super Admin** *(Done — Ready for Merge Review)* | Operating Expenses (`expenses` with FORCE RLS & soft-void immutability), Real-data P&L Estimate Engine (explicitly distinct from audited accounting profit), Cash Flow summary, GST tax summary & Tally/Accounting CSV export (`/finance`), Business Analytics & Multi-Outlet Comparisons (Sales Overview, Products/Categories, 24h IST Hourly, Cashiers, Outlet Comparisons at `/analytics`), and isolated **SaaS Super Admin Console** (`apps/admin`: isolated `SUPER_ADMIN` JWT guard, MRR/ARR/Churn & Platform Health, Tenant lifecycle & Subscriptions, Configurable Pricing Plans, System Announcements, and append-only `platform_audit_logs`). | Phase 5, 6 & 7 | 36/36 live PG16 RLS tests + live desktop/mobile EN/HI/TE & Super Admin browser verification + green CI. |
| **Phase 9: CRM, Loyalty, Extended Staff Ops & Menu Schedules** *(Done — Ready for Merge Review)* | Customer directory & LTV, RFM segmentation (`CHAMPION`/`LOYAL`/`NEW`/`AT_RISK`/`HIBERNATING`), Loyalty Points earn/redeem with append-only `loyalty_transactions` ledger, membership tiers, referrals, annual birthday bonuses, customer feedback, strictly consent-gated campaigns (`/crm`), Staff Attendance clock-in/out, Leave Requests & approvals, Shift Rosters, Staff Tasks & attendance-backed Payroll CSV export (`/staff-ops`), Time-based/Happy-Hour/Seasonal menu schedules with IST live-window evaluation, bulk menu CSV import/export & multi-outlet menu duplication (`/menu`). | Phase 8 | 40/40 live PG16 RLS tests + live desktop/mobile EN/HI/TE browser verification + green CI. |
| **Phase 10: Business Analytics, Forecasting & AI Restaurant Assistant** *(Done — Ready for Merge Review)* | Restaurant Health Score (0–100 composite + grade + actionable recommendations, `INSUFFICIENT_DATA` guard when `< 3` bills), Deep BI Insights (best-selling & slow-moving products, 7-day IST day-of-week sales, top wasted ingredients, supplier spend & supplier price-spike anomaly detection), Explainable 7/14/30-day Sales Forecasting (explicit `dataSufficiency`, historical basis & non-guarantee disclaimer), Server-Side PDFKit Executive Business Summary (`GET /api/v1/bi/executive-summary/pdf`), and Provider-Independent AI Restaurant Assistant (`DETERMINISTIC_VERIFIED` default / `LIVE_GEMINI` / `LIVE_OPENAI` via env vars; strictly server-side validated tool routing, zero unrestricted SQL, EN/HI/TE localized answers, numerical citations, persisted `ai_conversations` & `ai_messages` under `FORCE RLS`) at `/intelligence` and `/assistant`. | Phase 8 & 9 | 43/43 live PG16 RLS tests + live desktop/mobile EN/HI/TE & PDF browser verification + green CI. |
| **Phase 11: Role-Based Flutter Mobile App & Hardware Bridge** *(Planned)* | Single role-based Flutter app (`apps/mobile`, Owner/Staff/Kitchen) with Drift SQLite offline sync, FCM push notifications, and Bluetooth/LAN ESC/POS thermal receipt & KOT printer bridge. | Phase 8–10 | Mobile offline sync & printer bridge verified. |
| **Phase 12: QA Hardening, Production Infra & CHAPTER 60-Day Pilot** *(Planned)* | E2E Playwright tests, k6 concurrency/load tests, security/tenant-isolation audit, Redis Socket.IO horizontal adapter, AWS `ap-south-1` production deploy, automated RDS PITR backups, monitoring, **mandatory PWA Cold Offline Boot** (Service Worker registration, static asset precaching, offline app shell, cache versioning & update management + cold-boot acceptance test), live Razorpay/Swiggy/Zomato/ONDC/WhatsApp activation with approved credentials, and **60-day live pilot at CHAPTER (Gudivada).** | Phase 8–11 | Zero P0/P1 bugs; cold-boot offline acceptance test green; 60 days of reconciled live operations. |
