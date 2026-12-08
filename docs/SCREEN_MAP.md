# RestaurantOS — Application Navigation & Screen Map

**Document Status:** v1.0 (Phase 3 — UI/UX)

---

## 1. Tenant Web App (`apps/web`) — Navigation Structure

Top bar (always visible, compact 56px height):
- **Outlet Switcher** (if user has access to >1 outlet)
- **Sync / Connection Pill** (`Online` / `Offline (N queued)`)
- **Language Switcher** (`EN` / `हिं` / `తె` — instant switch without losing form/cart state)
- **Quick Staff PIN Switch** (on POS terminals) + **User Profile**

### Left Sidebar (Collapsible on Desktop / Bottom Nav on Mobile, RBAC-Filtered)

| Section | Route | Primary Purpose | Visible To |
| :--- | :--- | :--- | :--- |
| **Dashboard** | `/dashboard` | Live sales KPIs, payment split, active orders, low-stock & margin alerts | Owner, Manager, Accountant |
| **POS Billing** | `/pos` | Split-screen fast billing, order types, hold/resume, split/merge, checkout | Owner, Manager, Cashier |
| **Tables** | `/tables` | Interactive floor plan (Available / Occupied / Billed) | Owner, Manager, Cashier, Waiter |
| **Kitchen (KDS)** | `/kds` | Full-screen live KOT board with station filter, timers, 86'd toggle | Owner, Manager, Kitchen |
| **Orders & Bills** | `/orders` | Searchable order/invoice history, reprints, voids, refunds | Owner, Manager, Cashier, Accountant |
| **Cash Shifts** | `/shifts` | Open/close register, cash drops, shift variance reconciliation | Owner, Manager, Cashier, Accountant |
| **Menu** | `/menu` | Categories, items, localized names, variants, add-ons, taxes, outlet overrides | Owner, Manager |
| **Inventory** | `/inventory` | Current stock, immutable stock ledger, wastage, physical stock audit | Owner, Manager, Inventory Mgr |
| **Recipes & Cost** | `/recipes` | Ingredient mapping, live food cost %, contribution margin, price alerts | Owner, Manager, Inventory Mgr, Kitchen *(steps only)* |
| **Purchases** | `/purchases` | Suppliers, Purchase Orders, GRNs, vendor payables | Owner, Manager, Inventory Mgr, Accountant |
| **Expenses & Finance** | `/finance` | Daily expenses, P&L estimate (clearly labeled), GST tax summary & exports | Owner, Accountant, Manager *(petty cash)* |
| **Reports** | `/reports` | Sales, item/category performance, cashier report, food cost, wastage | Owner, Manager, Accountant |
| **Staff & Roles** | `/staff` | Employee profiles, PIN setup, outlet assignments, permissions, activity logs | Owner, Manager |
| **Settings** | `/settings` | Business/GSTIN, outlets, printers, payment modes, language defaults, subscription | Owner |
| **Onboarding** | `/onboarding` | Guided 7-step setup wizard (auto-shown for new tenants until completed/skipped) | Owner |
| **AI Assistant** *(v1.3)* | `/assistant` | Marked "Coming Soon" in MVP v1.0; natural language Q&A in Phase 10 | Owner, Manager |

---

## 2. SaaS Super Admin Panel (`apps/admin`)

| Section | Route | Primary Purpose |
| :--- | :--- | :--- |
| **Platform Overview** | `/` | Active tenants, MRR, trial conversions, churn, system health |
| **Tenants** | `/tenants` | Create, edit, suspend, reactivate restaurants; view subscription & usage limits |
| **Plans & Pricing** | `/plans` | Configure plan names, prices, outlet/staff limits, trial days, feature flags |
| **Subscriptions & Billing** | `/subscriptions` | Renewals, payment status, invoices, discounts/coupons |
| **Announcements** | `/announcements` | Broadcast maintenance or feature notices to tenant dashboards |
| **Audit Logs** | `/audit-logs` | Immutable super-admin action trail |

---

## 3. Role-Based Flutter Mobile App (`apps/mobile` — Phase 8)

Single installable app; login role determines the bottom navigation shell:
- **Owner Shell:** `Live Sales` · `Orders` · `Inventory` · `Expenses` · `Reports`
- **Staff / Waiter Shell:** `Tables` · `Take Order` · `Active KOTs` · `Ready Alerts`
- **Kitchen Shell:** Full-screen landscape `KDS Board` + `86'd Item Toggle`
