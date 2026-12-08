# RestaurantOS — Key UX Wireframes & Interaction Flows

**Document Status:** v1.0 (Phase 3 — UI/UX)

---

## 1. Fast POS Billing Screen Layout (Desktop & Tablet)

```text
+---------------------------------------------------------------------------------------------------+
| [CHAPTER - Gudivada v]  [🟢 Online]   [EN|हिं|తె]   [Shift #12: Suresh]   [Hold Bills (2)] [KDS]  |
+-------------------------------------------------------------------+-------------------------------+
| [Dine-In] [Takeaway] [Delivery] [Pickup]   | Table: [T-04 v]     | CURRENT ORDER (#1042)   [Clear]|
| [🔍 Search item, short code, or scan barcode (F2)...           ] |-------------------------------|
| [All] [Burgers] [Coffee] [Starters] [Combos] [Beverages]         | 1x Chicken Burger      ₹180.00|
|------------------------------------------------------------------|    + Extra Cheese (+₹30)      |
| +---------------+ +---------------+ +---------------+            |    Note: Less spicy   [- 1 +] |
| | 🟢 Veg        | | 🔴 Non-Veg    | | 🟢 Veg        |            | 2x Cold Coffee         ₹240.00|
| | Classic Cold  | | Chicken       | | Paneer Tikka  |            |                       [- 2 +] |
| | Coffee        | | Burger        | | Sandwich      |            |-------------------------------|
| | ₹120          | | ₹180          | | ₹150          |            | Subtotal               ₹450.00|
| +---------------+ +---------------+ +---------------+            | Discount [Add]          -₹0.00|
| +---------------+ +---------------+ +---------------+            | GST (5%: CGST+SGST)     ₹22.50|
| | 🟢 Veg        | | ⚪ OUT OF STK | | 🟢 Veg        |            |-------------------------------|
| | French Fries  | | Chocolate     | | Masala Chai   |            | GRAND TOTAL           ₹472.50 |
| | ₹90           | | Brownie (86'd)| | ₹40           |            |-------------------------------|
| +---------------+ +---------------+ +---------------+            | [Hold (F4)] [Split] [KOT (F8)]|
|                                                                  | [    COLLECT PAYMENT (F9)   ] |
+------------------------------------------------------------------+-------------------------------+
```

### Key POS UX Ergonomics
- **Keyboard-First & Touch-First:** `F2` focuses search, `Enter` adds top match, `F8` fires KOT, `F9` opens Payment modal, `Esc` closes modals.
- **2-Tap Checkout:** Tap `COLLECT PAYMENT` → Tap `Cash` / `UPI` / `Card` (or `Split`) → Auto-prints 80mm receipt & resets cart in `< 300ms`.
- **Mobile Responsive POS:** On phones (`< 768px`), the menu grid takes 100% width with a sticky bottom bar (`3 items · ₹472.50 · View Cart →`) that slides up as a bottom sheet for checkout.

---

## 2. Kitchen Display System (KDS) Layout (10"–15" Tablet)

```text
+---------------------------------------------------------------------------------------------------+
| KDS — MAIN KITCHEN  [All Stations v]   [Queued: 3] [Preparing: 2]   [86'd Items]   [🔊] [EN|हिं|తె]|
+--------------------------------+--------------------------------+---------------------------------+
| #1042 · DINE-IN (T-04)   04:12 | #1041 · TAKEAWAY         11:45 | #1040 · DELIVERY          16:02 |
| [QUEUED]                (GREEN)| [PREPARING]            (AMBER) | [PREPARING · DELAYED]     (RED) |
|--------------------------------|--------------------------------|---------------------------------|
| 1x Chicken Burger              | 2x Veg Club Sandwich           | 1x Peri Peri Fries              |
|    • + Extra Cheese            |    • No Onion                  | 2x Chicken Wrap                 |
|    • NOTE: Less spicy          | 1x Brownie Shake               |    ~~1x Mint Mojito~~ CANCELLED |
| 2x Cold Coffee                 |                                |                                 |
|--------------------------------|--------------------------------|---------------------------------|
| [     START PREPARING        ] | [        MARK READY          ] | [        MARK READY           ] |
+--------------------------------+--------------------------------+---------------------------------+
```

### KDS UX Rules
- Single oversized action button per card (no tiny dropdowns for wet/oily hands).
- Timer automatically shifts card header: Green (`0–10 min`) → Amber (`10–15 min`) → Red (`>15 min`).
- Cancelled items stay visible with red strike-through for 60 seconds with an audio cue so cooks don't waste ingredients.

---

## 3. Recipe & Food Cost Impact UX (Owner/Manager)
- When a manager records a GRN where Chicken Breast jumps from `₹240/kg` to `₹290/kg`:
  1. Toast confirms GRN saved & stock updated.
  2. An inline banner immediately surfaces: **"Price change affected 6 menu items — 2 items now exceed your 35% food cost target (View Affected Items)"**.
  3. Clicking opens a clean comparison table: `Item | Selling Price | Prev Food Cost | New Food Cost | Margin % | Suggested Price`.
