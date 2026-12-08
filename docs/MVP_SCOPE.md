# RestaurantOS — MVP Scope & Release Boundaries

**Document Status:** v1.0 (Phase 1 — Product Discovery)  
**Guiding Rule:** Deliver a rock-solid, commercial-grade **MVP (v1.0)** capable of running **CHAPTER** (cafe & cloud kitchen in Gudivada) in live production for a 60-day pilot, while deferring non-essential modules cleanly to subsequent phases.

---

## 1. MVP v1.0 (Pilot-Ready Release — Phases 4, 5, 6 Core & 7 Core)

Everything required for a real cafe/restaurant/cloud kitchen to run daily operations reliably without external workarounds:

### Included in MVP v1.0
1. **Multi-Tenant Foundation & Security**
   - Tenant, Restaurant, Outlet hierarchy with strict server-side isolation.
   - Email/Phone + Password auth (JWT access + HttpOnly refresh rotation) + 4/6-digit Staff PIN quick switch for POS.
   - Configurable RBAC (Owner, Manager, Cashier, Waiter, Kitchen Staff, Inventory Manager, Accountant).
   - Immutable Audit Logs for financial & permission events.
2. **Multilingual Core (`en-IN`, `hi-IN`, `te-IN`)**
   - Full UI translation for all MVP screens, per-user language preference, zero-data-loss switching, proper Devanagari/Telugu font rendering.
3. **SaaS Super Admin Panel (Core)**
   - Super admin login, Tenant provisioning/suspension, Configurable Subscription Plans & Feature Flags, Basic Tenant Health & Audit Log viewer.
4. **Guided Restaurant Onboarding Wizard**
   - 7-step core setup (Business/GST, Outlet, Language, Menu/Sample Import, Taxes, Payment Modes, Staff) with save-and-resume.
5. **Menu Management (Core)**
   - Categories, Products, Variants, Add-ons, Modifiers, Veg/Non-Veg tags, Outlet pricing, Item availability toggle (86'd), Localized names.
6. **Offline-First POS & Billing**
   - Dine-in (with basic Table Map), Takeaway, Delivery, Pickup.
   - Fast search, Hold/Resume, Split/Merge bills, Item & Bill discounts (role-capped), GST invoice generation (CGST/SGST/IGST), Cash/UPI/Card/Split payments.
   - Voids & Refunds with mandatory reason codes and manager PIN approval.
   - Cash Register Shifts (Open/Close/Reconciliation).
   - 58mm/80mm ESC/POS thermal receipt & KOT printing.
   - Local offline queue (IndexedDB/SQLite) with UUIDv7 idempotency and conflict-safe sync.
7. **Kitchen Order Management (KOT & KDS)**
   - Auto-KOT generation, station routing, real-time WebSocket KDS with prep timers, delay alerts, status updates, and item out-of-stock toggle.
8. **Inventory, Recipes & Food Costing (Core)**
   - Raw materials & packaging items, unit conversions, append-only Stock Ledger.
   - Recipe mapping with automatic stock deduction on bill completion.
   - Suppliers, Purchase Entries / GRNs, Wastage logging, Physical stock count adjustments, Low-stock alerts.
   - Live Recipe Food Cost % & Contribution Margin calculation (recalculated on purchase price change).
9. **Daily Finance, Expenses & Core Analytics**
   - Operating expense logging (rent, utilities, petty cash, supplier payments).
   - Real-time Sales Summary (Gross, Discounts, Net, Taxes, Refunds, Payment Mix, Cashier Shift Report, Top Items, Food Cost vs. Sales, Estimated Operating Profit with clear disclaimer).
   - CSV/Excel export & GST tax summary export.

---

## 2. Explicitly Deferred to Post-MVP Releases

These features are **designed into the architecture and database schema** so they plug in cleanly later, but are **not built during MVP v1.0** (and will never be faked in the UI):

| Target Release | Deferred Modules & Features | Rationale for Deferral |
| :--- | :--- | :--- |
| **v1.1 (Phase 8)** | Flutter Role-Based Mobile App (Owner, Waiter, KDS native apps), Table QR Digital Menu & QR Self-Ordering, Digital Receipts, Basic CRM (Customer directory & order history). | Web app is mobile-responsive from Day 1, allowing CHAPTER pilot to run on tablets/phones immediately while native Flutter offline SQLite app is finalized. |
| **v1.2 (Phase 9)** | Approved External Integrations: Razorpay subscription/POS payments, Official WhatsApp Business API owner reports, Swiggy/Zomato/ONDC via certified partner API or middleware, Tally accounting sync. | External commercial approvals and API onboarding take 4–12 weeks and must not block the core POS/Inventory pilot. |
| **v1.3 (Phase 10)** | AI Restaurant Assistant (natural language Q&A via tool-calling), Multi-Outlet Centralized Purchasing & Stock Transfers, Loyalty Points & Campaigns, Advanced Payroll & Attendance. | Requires clean historical data from the 60-day pilot to validate AI query accuracy and forecasting baselines. |
| **v2.0 (Phase 10+)** | Advanced BI (Menu Engineering Matrix, Demand/Inventory Forecasting, Wastage Anomaly Detection, Franchise Royalties, International Tax Regimes). | Meaningful forecasting requires ≥ 60–90 days of clean operational history per outlet. |

---

## 3. MVP Acceptance Gate (Definition of Done for v1.0)

Before deploying MVP v1.0 to CHAPTER for the 60-day pilot, all of the following must pass automated and manual verification:
- [ ] Zero cross-tenant data leakage across automated multi-tenant isolation test suite.
- [ ] 100% pass rate on financial calculation unit tests (GST inclusive/exclusive, split payments, discounts, refunds, cash shift variance).
- [ ] Offline-to-online sync verified with 50+ queued offline orders, simulated network drops, and duplicate retry requests (zero duplicates).
- [ ] End-to-end flow verified in English, Hindi, and Telugu simultaneously across Owner, Cashier, and Kitchen roles.
- [ ] Recipe stock deduction and purchase price recalculation verified against manual ledger math.
- [ ] Automated daily PostgreSQL backups and restore drill verified.
