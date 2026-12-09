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
| **Phase 4: Foundation** | pnpm + Turborepo setup, Docker Compose (PostgreSQL 16 + Redis 7), Prisma schema + RLS policies, NestJS Auth (JWT + PIN) + RBAC guards, Next.js `apps/web` & `apps/admin` shells, `packages/i18n` (`en`/`hi`/`te`), Pino logging, GitHub Actions CI. | Phase 1–3 approval | CI green; automated cross-tenant isolation test passes. |
| **Phase 5: Core Operations** | Self-serve onboarding wizard, Outlets/Staff/Tables, Menu (localized, variants, add-ons, GST), Offline-first POS (IndexedDB + UUIDv7 sync; note: direct billing works offline while server-coordinated Hold/Split/Merge require connectivity and display explicit offline notices), Cash register shifts, Thermal printing (ESC/POS), Real-time WebSocket KDS. | Phase 4 | End-to-end offline-to-online billing & KDS tests pass in EN/HI/TE. |
| **Phase 6: Inventory & Recipes** | Ingredients, unit conversions, append-only `stock_ledger`, Recipe mapping, async automatic stock deduction, Suppliers, POs, GRNs, live recipe cost recalculation, wastage & physical stock audits. | Phase 5 (Bills) | Stock ledger math & recipe cost recalculation verified by automated tests. |
| **Phase 7: Finance, Reports & Super Admin** | Expenses, Daily/Monthly Sales & P&L estimate (clearly labeled), GST summary CSV export, Cashier shift audit reports, Super Admin tenant/plan/subscription management, **drag-and-drop Bulk Recipe CSV/Excel mapping UI** (building on the validated Phase 6 `POST /api/v1/recipes/bulk` endpoint), and **dedicated server-side GST-compliant Purchase Order PDF generation** (branded letterhead, replacing browser print-to-PDF; mandatory by Phase 12 production launch). | Phase 5 & 6 | Financial accuracy test suite 100% green; zero hardcoded figures. |
| **Phase 11 & 12a: QA & CHAPTER Pilot** | E2E Playwright tests, concurrency/load tests, security/tenant-isolation audit, AWS `ap-south-1` production deploy, automated RDS PITR backups, monitoring (Sentry/logs), **mandatory PWA Cold Offline Boot** (Service Worker registration, static asset precaching, offline app shell, cache versioning & update management, plus acceptance test proving cold-boot with zero internet after initial online install). **60-day live pilot at CHAPTER (Gudivada).** | Phase 7 | Zero P0/P1 bugs; cold-boot offline acceptance test green; 60 days of reconciled live operations. |
| **Phase 8: Mobile & Customer Experience** | Single role-based Flutter app (Owner, Waiter, Kitchen KDS) with Drift SQLite offline engine + Bluetooth/LAN thermal printing; Table QR digital menu & self-ordering; Customer directory & digital receipts. | Pilot feedback | Play Store internal/beta release; mobile offline sync verified. |
| **Phase 9: Approved Integrations** | Razorpay subscriptions & UPI, Official WhatsApp Business API owner digests, Tally export/sync, Swiggy/Zomato/ONDC via certified partner API or middleware (e.g., UrbanPiper). | Commercial partner approvals | Each integration verified live with real sandbox/production credentials. |
| **Phase 10: AI Assistant & Advanced BI** | Provider-independent AI Assistant (EN/HI/TE tool-calling over verified analytics queries), Multi-outlet transfers/central purchasing, Loyalty campaigns, Menu engineering & demand forecasting (post ≥60d data). | Phase 7–9 + ≥60d clean data | AI financial citation accuracy 100% verified against DB truth. |
