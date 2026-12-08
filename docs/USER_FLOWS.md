# RestaurantOS — Core User Flows

**Document Status:** v1.0 (Phase 1 — Product Discovery)

---

## Flow 1: Restaurant Registration & Self-Serve Onboarding
```mermaid
flowchart LR
    A[Sign Up: Phone/Email + Password] --> B[Select Language: EN / HI / TE]
    B --> C[Business Profile & Optional GSTIN]
    C --> D[Create First Outlet + Currency/TZ]
    D --> E{Menu Setup}
    E -->|Quick Start| F[Import Sample Cafe/Restaurant Menu]
    E -->|Manual / CSV| G[Add Categories, Items & Taxes]
    F --> H[Configure Payment Modes: Cash/UPI/Card]
    G --> H
    H --> I[Optional: Add Staff, Tables, Printer]
    I --> J[Launch POS Ready State]
```
- **Save & Resume:** Progress is persisted after every step (`onboarding_step` on tenant).
- **Guardrail:** Sample data is flagged `is_demo = true` and can be wiped with one click before going live.

---

## Flow 2: Fast Counter / Dine-In POS Billing & KOT
```mermaid
flowchart TD
    A[Cashier Opens Shift with Opening Float] --> B[Select Order Type: Dine-In / Takeaway / Delivery]
    B --> C[Select Table if Dine-In]
    C --> D[Search/Tap Items + Variants/Add-ons/Notes]
    D --> E[Confirm Order -> Generate KOT]
    E --> F[KDS Receives Order via WebSocket + Thermal KOT Prints]
    F --> G{More Items?}
    G -->|Yes| D
    G -->|No| H[Apply Discount/Coupon if Authorized]
    H --> I[Calculate GST & Grand Total]
    I --> J[Collect Payment: Cash / UPI / Card / Split]
    J --> K[Finalize Bill + Issue Receipt]
    K --> L[Async: Deduct Recipe Ingredients from Stock Ledger]
```
- **Idempotency:** Each order submission and payment capture carries a client-generated `UUIDv7` `idempotency_key` so double-taps never double-charge or print duplicate bills.

---

## Flow 3: Offline Billing & Safe Synchronization
```mermaid
flowchart TD
    A[Internet Disconnects] --> B[POS Shows Subtle Amber 'Offline Mode' Banner]
    B --> C[Cashier Continues Billing Normally]
    C --> D[Transactions Written to Local SQLite Queue]
    D --> E[Offline Receipt Issued with Terminal-Prefixed Number e.g. T1-OFF-0042]
    E --> F[Connectivity Restored]
    F --> G[Sync Worker Pushes Queued Events in Chronological Order]
    G --> H{Server Validates Idempotency Key}
    H -->|New| I[Commit to PostgreSQL + Assign Official Sequence + Deduct Inventory]
    H -->|Duplicate| J[Return Existing Committed Record — No Duplicate Created]
    I --> K[Mark Local Record Synced + Update UI Badge]
    J --> K
```

---

## Flow 4: Kitchen Display System (KDS) Lifecycle
```mermaid
flowchart LR
    A[New KOT Arrives] --> B[Audible Chime + Card in 'Queued' Column]
    B --> C[Cook Taps 'Start Preparing']
    C --> D[Prep Timer Counts Up; Turns Amber >10m, Red >15m]
    D --> E[Cook Taps 'Mark Ready']
    E --> F[Waiter/Cashier Notified Instantly]
    F --> G[Waiter Taps 'Served' -> Card Archived]
```
- **Cancellations:** If a cashier cancels an item after KOT firing (with manager PIN if already preparing), the KDS highlights the cancelled item in red with a strike-through and alert sound so the cook stops preparing immediately.

---

## Flow 5: Recipe-Based Inventory Deduction & Purchase Price Impact
```mermaid
flowchart TD
    A[Supplier Delivers Goods] --> B[Manager Logs GRN with New Unit Price]
    B --> C[Append-Only Stock Ledger +Quantity]
    C --> D[Weighted Average / Latest Cost Recalculated]
    D --> E[Affected Recipes Recalculate Food Cost %]
    E --> F{Margin Below Target Threshold?}
    F -->|Yes| G[Flag Menu Item on Owner Dashboard with Suggested Price]
    F -->|No| H[Update Cost History Quietly]
```

---

## Flow 6: End-of-Shift Cash Reconciliation
1. Cashier taps **Close Shift**.
2. System prompts for physical cash count by denomination (blind count option configurable by owner so cashier cannot "match" expected cash without counting).
3. System computes: `Expected Cash = Opening Float + Cash Sales + Cash In - Cash Out - Cash Refunds`.
4. Variance (`Actual - Expected`) is logged immutably. If variance exceeds threshold (e.g., ±₹50), a mandatory note is required and the owner receives a push/WhatsApp alert.

---

## Flow 7: Mid-Session Language Switching
1. Cashier (using Hindi) has 3 items in an active POS cart.
2. Manager steps up to inspect an issue and switches language to English from the top bar.
3. I18n context updates all labels, buttons, and menu names immediately.
4. Active cart items, quantities, modifiers, and unsaved notes remain 100% intact.
