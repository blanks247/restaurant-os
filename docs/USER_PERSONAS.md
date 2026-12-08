# RestaurantOS — User Personas

**Document Status:** v1.0 (Phase 1 — Product Discovery)

---

## Persona 1: Restaurant Owner — "Ramesh" (Pilot Archetype: CHAPTER Owner)
- **Demographics:** 32–45 years old, operates a cafe & cloud kitchen in a Tier-2 town (Gudivada, AP), plans to expand to 2–3 outlets.
- **Language Preference:** Telugu (primary) / English (comfortable with numbers & business terms).
- **Devices:** Android smartphone (80% of daily checks), laptop (evening financial review).
- **Goals:**
  - Know real-time daily sales, cash vs. UPI split, and actual cash in the drawer without calling the cashier.
  - Understand which menu items actually make money after raw material and packaging costs.
  - Stop inventory pilferage and wastage.
  - Approve purchases and monitor staff accountability remotely.
- **Pain Points:** Complex software requiring a dedicated accountant; surprise cash shortages at shift close; rising chicken/dairy prices silently eating margins.
- **Primary Modules:** Owner Mobile Dashboard, Analytics, Recipes & Food Cost, Inventory, Finance/Expenses, AI Assistant.

---

## Persona 2: Counter Cashier — "Suresh"
- **Demographics:** 20–28 years old, high-school/graduate education, handles peak evening rushes solo.
- **Language Preference:** Hindi or Telugu.
- **Devices:** Windows/Android POS terminal or 10-inch tablet + 80mm thermal printer.
- **Goals:**
  - Punch a 4-item dine-in or takeaway order in under 15 seconds.
  - Handle split payments (e.g., ₹200 UPI + ₹150 Cash) without mental math errors.
  - Keep billing even when local broadband disconnects.
  - Close shift and reconcile cash cleanly in 3 minutes.
- **Pain Points:** Slow cloud screens with spinning loaders; accidental duplicate bills when tapping twice; confusing refund/cancel flows; English-only error messages.
- **Primary Modules:** Fast POS & Billing, Cash Register Shift Management, Order Queue.

---

## Persona 3: Kitchen Staff / Line Cook — "Venkatesh"
- **Demographics:** 22–40 years old, works in a hot, noisy, high-pressure kitchen with wet/oily hands.
- **Language Preference:** Telugu or Hindi.
- **Devices:** Wall-mounted 10–15" Android tablet (KDS) or printed thermal KOT slips.
- **Goals:**
  - See incoming orders immediately with large, high-contrast text and clear special instructions ("No Onion", "Extra Spicy").
  - Tap once to mark an order "Preparing" or "Ready" so waiters/counters pick it up fast.
  - Quickly mark an item "Out of Stock" when an ingredient runs out.
- **Pain Points:** Illegible handwritten KOTs; missed order modifications or cancellations; cluttered screens with tiny buttons.
- **Primary Modules:** KDS (Kitchen Display System), Station Filter, Item Availability Toggle.

---

## Persona 4: Outlet Manager — "Priya"
- **Demographics:** 26–38 years old, manages daily floor operations, inventory, and 8–15 staff.
- **Language Preference:** English (primary).
- **Devices:** Tablet + Desktop browser.
- **Goals:**
  - Manage menu availability, approve discounts/voids beyond cashier limits, and audit shift variances.
  - Record supplier deliveries (GRN), log daily wastage, and run weekly physical stock counts.
  - Manage staff shifts and attendance.
- **Pain Points:** Chasing paper supplier bills; manually reconciling Swiggy/Zomato payouts; no visibility into who gave unauthorized discounts.
- **Primary Modules:** Menu Management, Inventory & Purchases, Staff & Shifts, Void/Discount Approvals, Operational Reports.

---

## Persona 5: Waiter / Captain — "Kiran"
- **Demographics:** 19–26 years old, manages 6–10 dine-in tables.
- **Language Preference:** Telugu or Hindi.
- **Devices:** Personal or restaurant-provided Android phone.
- **Goals:**
  - Take table-side orders quickly and fire KOTs straight to the kitchen without walking back to the counter.
  - Get notified immediately when food is ready at the kitchen pass.
  - Add extra items to an open table bill effortlessly.
- **Primary Modules:** Mobile Staff App (Table Map, Table-Side Ordering, Ready Notifications).

---

## Persona 6: SaaS Super Admin — "Platform Operations Lead"
- **Demographics:** RestaurantOS internal team member (Support, Billing, Engineering Ops).
- **Language Preference:** English.
- **Devices:** Desktop browser.
- **Goals:**
  - Provision new restaurant tenants, manage subscription plans, handle renewals/suspensions, and monitor platform health/MRR.
  - Troubleshoot customer issues without unauthorized access to tenant financial data.
- **Primary Modules:** SaaS Super Admin Panel (`apps/admin`).
