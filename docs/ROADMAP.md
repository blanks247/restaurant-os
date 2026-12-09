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
| **Phase 7: Online Ordering & Integrations** *(Done — Ready for Merge Review)* | Customer-facing restaurant-branded Online Ordering Website (`/order/[slug]`), no-login QR Table Ordering (`/qr/[qrToken]`, regeneration & revocation), Online Order Lifecycle (`RECEIVED → DELIVERED/CANCELLED/REFUNDED`) integrated with POS/KOT/KDS & FEFO inventory deduction, Delivery Zones & assignment, Online Order Profitability (Contribution Margin != Net Profit), Provider-independent Payment Gateway (Razorpay HMAC-SHA256 verification, webhook deduplication & refunds — `SANDBOX_MOCK` until live keys are configured), Extensible Swiggy/Zomato/ONDC & WhatsApp Business adapters (`AWAITING_APPROVAL` / `SANDBOX` until partner credentials are provisioned), **drag-and-drop Bulk Recipe CSV/Excel mapping UI** (`/recipes`), and **dedicated server-side PDFKit GST Purchase Order PDF** (`GET /api/v1/purchase-orders/:poId/pdf`). | Phase 5 & 6 | 37/37 unit + 31/31 live PG16 RLS tests + live desktop/mobile EN/HI/TE browser verification + green CI. |
| **Phase 8: Finance, Reports, Super Admin & Mobile** *(Planned)* | Expenses, Daily/Monthly Sales & P&L estimate, GST summary CSV export, Super Admin tenant/plan/subscription management, and single role-based Flutter app (Owner, Waiter, Kitchen KDS) with Drift SQLite offline engine + Bluetooth/LAN ESC/POS thermal printing. | Phase 7 | Financial accuracy & Flutter offline sync verified. |
| **Phase 10: AI Assistant & Advanced BI** *(Planned)* | Provider-independent AI Assistant (EN/HI/TE tool-calling over verified analytics queries), Multi-outlet central purchasing, Loyalty campaigns, Menu engineering & demand forecasting (post ≥60d data). | Phase 8 + ≥60d clean data | AI financial citation accuracy 100% verified against DB truth. |
| **Phase 11 & 12: QA, Hardening & CHAPTER 60-Day Pilot** *(Planned)* | E2E Playwright tests, concurrency/load tests, security/tenant-isolation audit, Redis Socket.IO horizontal adapter, AWS `ap-south-1` production deploy, automated RDS PITR backups, monitoring, **mandatory PWA Cold Offline Boot** (Service Worker registration, static asset precaching, offline app shell, cache versioning & update management + cold-boot acceptance test), live Razorpay/Swiggy/Zomato/ONDC/WhatsApp activation with approved credentials, and **60-day live pilot at CHAPTER (Gudivada).** | Phase 7–10 | Zero P0/P1 bugs; cold-boot offline acceptance test green; 60 days of reconciled live operations. |
