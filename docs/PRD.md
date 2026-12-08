# RestaurantOS — Product Requirements Document (PRD)

**Product Name:** RestaurantOS  
**Tagline:** Complete Restaurant Operating System  
**Document Status:** Draft v1.0 (Phase 1 — Product Discovery)  
**Pilot Customer:** CHAPTER (Cafe & Cloud Kitchen, Gudivada, Andhra Pradesh) — used for 60-day real-world validation; architecture is strictly multi-tenant SaaS.

---

## 1. Executive Summary & Vision

RestaurantOS is a commercial-grade, multi-tenant Restaurant Management SaaS platform designed to run end-to-end restaurant operations from a single, unified system. While initially focused on the Indian F&B market (GST compliance, UPI/cash reconciliation, Swiggy/Zomato readiness, regional languages), its architecture supports international multi-currency and multi-timezone expansion.

### Target Segments
- Small independent restaurants & cafes
- Cloud kitchens & dark kitchens
- QSR outlets, bakeries, and food trucks
- Fine-dining restaurants
- Multi-outlet chains and franchise groups

### Core Product Principles
1. **Radical Simplicity:** Usable by non-technical owners, cashiers, and kitchen staff with minimal training.
2. **Real Functionality Only:** Zero mocked production metrics or dead buttons. Unbuilt features are explicitly flagged as unavailable/coming soon. Demo datasets are clearly isolated and labeled.
3. **Mobile-First & Cross-Device:** Full operational parity across mobile, tablet, and desktop.
4. **Speed & Offline Reliability:** Sub-second POS billing search and offline-first order/bill capture with safe idempotent synchronization.
5. **Strict Multi-Tenant Security:** Server-derived tenant isolation, RBAC enforcement on every endpoint, and immutable financial/inventory audit ledgers.
6. **Multilingual by Design:** Per-user language preferences (English default, Hindi, Telugu at launch) without losing unsaved form state.

---

## 2. Multilingual Requirements (Mandatory from Day 1)

| Requirement | Specification |
| :--- | :--- |
| **Launch Languages** | English (`en-IN`, default), Hindi (`hi-IN`), Telugu (`te-IN`) |
| **Extensibility** | Centralized i18n package (`packages/i18n`) with JSON namespaces; adding Tamil, Kannada, Marathi, Arabic, etc. requires zero component rewrites. |
| **Precedence** | Individual User Preference → Outlet Default → Tenant/Restaurant Default → System Default (`en-IN`). |
| **Concurrent Multi-Language** | Owner (Telugu), Cashier (Hindi), and Manager (English) operate the same outlet simultaneously in their respective UI languages. |
| **State Preservation** | Switching language updates UI strings reactively without clearing active POS carts or unsaved forms. |
| **Typography & Layout** | Bundled `Noto Sans`, `Noto Sans Devanagari`, and `Noto Sans Telugu`. UI containers designed for +35% text expansion. |
| **Regional Formatting** | `Intl.NumberFormat` (`₹1,25,000.00` Indian numbering system) and `Intl.DateTimeFormat` (`IST` default, timezone-aware). |
| **Customer-Facing Menu** | Menu items, categories, and modifiers support localized display names and descriptions. |

---

## 3. Functional Requirements by Module

All 18 modules form the long-term product roadmap and are sequenced across controlled release phases (see `MVP_SCOPE.md` and `ROADMAP.md`).

### Module 1: SaaS Super Admin Panel
- Dedicated admin authentication with MFA and strict IP/session controls.
- Tenant lifecycle management: create, edit, suspend, reactivate, soft-deactivate.
- Configurable Subscription Plans (names, pricing, billing cycles, outlet/employee limits, feature flags, trial periods, add-ons, discounts).
- Subscription billing, renewal tracking, MRR, and churn analytics.
- System-wide announcements, platform health monitoring, and immutable administrative audit logs.
- **Privacy Boundary:** Super admins cannot browse tenant operational/financial tables without an explicit, time-bound, logged support-impersonation consent token.

### Module 2: Restaurant Onboarding Wizard
- Guided self-serve flow: Account → Business & GSTIN → Outlet → Currency/Timezone & Default Language → Menu/Categories → Taxes → Payment Methods → Staff Accounts → Tables → Printer Setup → Basic Inventory.
- Progress indicator, save-and-resume, skip optional steps, one-click demo data import (clearly tagged), and contextual help tooltips.
- Target: A new single-outlet cafe accepts its first real order in under 30 minutes without support intervention.

### Module 3: POS & Billing (Offline-First)
- Order types: Dine-in, Takeaway, Delivery, Pickup.
- Fast product search (name, short code, barcode), category tabs, variants, add-ons, modifiers, and kitchen notes.
- Discounts (item-level, bill-level, coupons) with mandatory actor tracking and configurable role limits.
- Indian GST calculation (CGST/SGST/IGST, inclusive/exclusive tax modes, HSN/SAC support) with compliant thermal/A4 invoices.
- Bill operations: Hold, Resume, Split (by item or equal), Merge, Reprint (marked "DUPLICATE"), Void/Cancel, and Refund (mandatory reason codes).
- Payments: Cash, UPI, Card, Split payments across methods, exact change calculator.
- Cash Register Shifts: Open shift (opening float), Cash-in/Cash-out drops, Close shift (blind or guided reconciliation with variance log).
- Keyboard shortcuts for rapid counter billing and ESC/POS thermal printer support (USB/Network/Bluetooth).
- **Offline-First Engine:** Local SQLite transaction queue with client-generated UUIDv7 idempotency keys, offline sequential receipt numbering (prefixed by terminal ID), and conflict-safe background sync.

### Module 4: Kitchen Order Management (KOT & KDS)
- Automatic KOT generation on order placement and delta-KOTs for added/cancelled items.
- Multi-station routing (Main Kitchen, Grill, Bakery, Beverages, Desserts).
- Real-time Kitchen Display System (KDS) with high-contrast large typography, preparation timers, color-coded delay alerts, priority tagging, and one-tap status progression (`Queued → Preparing → Ready → Served`).
- Live 86'd / Out-of-Stock item toggle from kitchen that immediately disables ordering on POS.

### Module 5: Menu Management
- Categories, items, images, descriptions, veg/non-veg/egg dietary tags, variants, add-on groups, combos.
- Outlet-specific pricing and availability overrides; time-based menus (breakfast, happy hours, seasonal).
- Bulk CSV/Excel import & export with validation preview; menu cloning across outlets.

### Module 6: Inventory Management (Ledger-Based)
- Raw materials, semi-finished sub-recipes, and packaging materials.
- Unit conversion engine (e.g., purchase in `kg` / `box`, consume in `g` / `pcs`).
- **Immutable Stock Ledger:** Every change (opening stock, purchase GRN, recipe sale deduction, wastage, transfer, physical audit adjustment) writes an append-only ledger entry; direct balance overwrites are forbidden.
- Recipe-based automatic deduction triggered asynchronously/transactionally on bill completion.
- Theoretical vs. Actual stock variance reports, expiry/batch tracking, and minimum-stock alerts.

### Module 7: Recipe & Food Cost Management
- Multi-version recipes with ingredient quantities, yield/wastage factors, packaging items, and optional labor allocation.
- Dynamic cost recalculation when supplier purchase prices change, flagging affected menu items and margin erosion.
- Clear display of Food Cost %, Contribution Margin (`Selling Price - Variable Food & Packaging Cost`), and Suggested Selling Price. Never conflates contribution margin with net business profit.

### Module 8: Purchase & Supplier Management
- Supplier profiles, GSTIN, credit terms, ratings, and supplier ledger (payables & payments).
- Purchase Orders (PO) → Goods Received Notes (GRN) → Purchase Invoices → Purchase Returns.
- Approval workflows for high-value POs and data-driven reorder quantity suggestions (based on current stock, sales velocity, pending POs, and supplier lead time).

### Module 9: Online Order Management (Integration-Ready)
- Unified incoming order queue for direct web/QR orders, WhatsApp ordering, and third-party aggregators (Swiggy, Zomato, ONDC).
- **Strict Honesty Policy:** Aggregator adapters are built behind clean interfaces (`AggregatorAdapter`). No integration is marked "Active" until official API credentials/middleware agreements are verified in production.
- Channel profitability tracking: Gross order value minus aggregator commission, discounts, packaging cost, and food cost.

### Module 10: Customer Relationship Management (CRM)
- Customer directory keyed by phone number (with opt-in consent flags), order history, dietary preferences, and CLV.
- Loyalty points, coupons, memberships, birthday offers, and post-order feedback capture.

### Module 11: Employee Management
- Staff profiles, outlet assignments, PIN-based quick POS login (for shared terminals), and role-based permissions.
- Shift scheduling, attendance clock-in/out, leave requests, cashier performance, and immutable activity logs.

### Module 12: Finance & Expense Management
- Daily sales summaries, operating expenses (rent, electricity, salaries, petty cash, supplier payouts), and cash flow tracking.
- Tax summary reports (GSTR-1/GSTR-3B ready CSV/JSON exports) and accounting exports (Tally-compatible format).
- **Strict Accounting Separation:** Explicitly separates Gross Sales, Discounts, Net Sales, Taxes Collected, Refunds, COGS, Gross Profit, Operating Expenses, and **Estimated Operating Profit** (never labeled as audited accounting profit).

### Module 13: Business Analytics
- Real-time dashboards backed exclusively by live database queries/materialized aggregates.
- Reports: Daily/Weekly/Monthly/Yearly sales, item/category performance, payment mix, hourly heatmap, cashier variance, outlet comparison, food cost, wastage, and discount/refund audits.

### Module 14: AI Restaurant Assistant
- Natural-language Q&A in English, Hindi, and Telugu via a provider-independent LLM layer (`AIServiceProvider`).
- Tool-calling architecture: AI executes read-only, tenant-scoped, RBAC-validated backend analytics tools — never generates or guesses financial numbers.
- Every numerical response cites the exact date range, outlet scope, and underlying metric definition; estimates clearly disclose assumptions.

### Module 15: Multi-Outlet Management
- Centralized brand dashboard with outlet-scoped user permissions.
- Central menu push with local overrides, inter-outlet stock transfers, centralized purchasing, and cross-outlet benchmarking.

### Module 16: Customer-Facing Features
- Table QR digital menu, optional QR self-ordering, digital WhatsApp/web receipts, order status tracker, and feedback form.

### Module 17: Mobile Applications
- **Architectural Decision:** Single **Role-Based Flutter Mobile Application** (`apps/mobile`) that dynamically renders Owner, Staff/Waiter, or Kitchen/KDS workspaces based on the authenticated user's role and device mode (reduces maintenance overhead 3x while preserving offline SQLite capabilities).

### Module 18: Advanced Business Intelligence (Post-Pilot)
- Menu engineering matrix (Stars, Plowhorses, Puzzles, Dogs), demand/inventory forecasting, wastage anomaly detection, and weekly WhatsApp/email digests — activated only after ≥60 days of validated historical data per outlet.

---

## 4. Non-Functional Requirements (NFRs)

| Category | Target Specification |
| :--- | :--- |
| **POS Performance** | Product search < 50ms (local index); Add-to-cart < 16ms; Bill completion < 300ms (online) / < 100ms (offline). |
| **API Latency** | P95 < 250ms for core transactional APIs; P99 < 600ms. |
| **KDS Real-Time** | Order-to-KDS delivery < 1.5s via WebSockets (with automatic HTTP polling fallback). |
| **Availability** | 99.9% cloud API uptime; 100% local billing continuity during internet outages up to 72 hours. |
| **Security & Isolation** | Zero cross-tenant leakage (verified by automated integration tests); TLS 1.3 in transit; AES-256 at rest; Argon2id password hashing. |
| **Auditability** | 100% of bills, voids, refunds, discounts, stock movements, and permission changes recorded with actor, timestamp, and reason. |
| **Scalability** | Architecture supports 10,000+ tenants and 50,000+ concurrent terminals via horizontal API scaling and PostgreSQL read replicas/partitioning. |
| **Data Retention** | Financial invoices & tax records retained for ≥ 8 years (Indian GST statutory compliance). |

---

## 5. Success Metrics (60-Day CHAPTER Pilot)

1. **Billing Speed:** Average counter checkout time < 20 seconds for a 4-item order.
2. **Offline Resilience:** Zero lost or duplicated bills across simulated and real ISP outages in Gudivada.
3. **Inventory Accuracy:** Theoretical vs. physical stock variance reduced to < 3% for top 20 high-cost ingredients.
4. **Multilingual Adoption:** Staff complete full shifts in Telugu/Hindi without switching to English for core workflows.
5. **Financial Integrity:** 100% match between daily POS cash/UPI settlement totals and actual bank/cash drawer counts.
