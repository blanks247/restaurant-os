# RestaurantOS — UI/UX Design System

**Document Status:** v1.0 (Phase 3 — UI/UX)  
**Design Philosophy:** Commercial-grade, light-first, ultra-fast, zero-clutter operational interface tailored for real restaurant environments (bright sunlit counters, greasy kitchen tablets, budget Android phones).

---

## 1. Visual Language & Color Palette (Light-First Theme)

| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F8FAFC` | Primary page background (clean slate tint, reduces glare vs pure white) |
| `--bg-surface` | `#FFFFFF` | Cards, POS item tiles, modals, data tables |
| `--border-subtle` | `#E2E8F0` | Dividers, input borders, card outlines |
| `--text-primary` | `#0F172A` | Primary headings, prices, item names (WCAG AAA contrast ≥ 12:1) |
| `--text-secondary` | `#475569` | Labels, metadata, timestamps |
| `--brand-primary` | `#EA580C` *(Warm Terracotta Orange)* | Primary CTAs (`Charge Bill`, `Fire KOT`, `Save`) — appetizing, unmistakable, high visibility |
| `--brand-primary-hover` | `#C2410C` | Hover/active state for primary actions |
| `--status-success` | `#16A34A` | Paid bills, Veg indicator, Online synced badge, Ready KOT |
| `--status-warning` | `#D97706` | Offline mode banner, Low stock alert, KOT >10 min warning |
| `--status-danger` | `#DC2626` | Non-Veg indicator, Delayed KOT >15 min, Void/Refund, High cash variance |
| `--status-info` | `#2563EB` | Dine-in occupied tables, Hold bills, Info callouts |

> **KDS Exception:** The Kitchen Display System (`KDS`) offers a toggleable **High-Contrast Dark/Light mode** so cooks can read orders from 2–3 meters away under bright kitchen hoods.

---

## 2. Typography & Multilingual Rendering

### Font Stack
- **Latin / Numbers:** `Inter` (with `tabular-nums` enabled for all prices, bills, timers, and financial tables so decimal points align vertically).
- **Hindi (Devanagari):** `Noto Sans Devanagari` (bundled locally — never reliant on external Google Fonts CDN when offline).
- **Telugu:** `Noto Sans Telugu` (bundled locally; generous line-height `1.6` to prevent vertical clipping of Telugu ottulu/gunintalu diacritics).

### Type Scale & Touch Targets
- **Minimum Touch Target:** `44px × 44px` on mobile/tablet; `48px × 48px` on POS item tiles and KDS status buttons.
- **Multilingual Expansion Rule:** Every button, tab, and table header must accommodate **+35% horizontal text growth** (Hindi/Telugu translations are often longer than English) using flexible wrapping (`min-w-0`, `line-clamp-2` on POS tiles) without breaking layouts.

---

## 3. Role-First Workspace Architecture

Different roles land directly in their job-specific workspace upon login:
1. **Cashier:** Lands directly on **POS Billing Screen** (with Shift Open prompt if no shift is active). No clutter from Finance/Inventory menus.
2. **Kitchen Staff:** Lands directly on **Full-Screen KDS** filtered to their assigned kitchen station.
3. **Waiter / Captain:** Lands directly on **Table Map & Active Orders**.
4. **Owner / Manager:** Lands on **Executive Operations Dashboard** (Today's Net Sales, Active Orders, Cash vs. UPI Split, Low Stock Alerts, Margin Warnings).
5. **Super Admin:** Separate app (`apps/admin`) with Tenant Management, Plans, MRR, and Platform Health.

---

## 4. Core Component Standards
- **Empty States:** Always explain *why* it's empty and provide a single clear primary action (e.g., *"No recipes mapped yet — Link ingredients to calculate your food cost"*).
- **Destructive Confirmations:** Voiding a bill, issuing a refund, deleting a menu item, or wiping demo data requires an explicit confirmation dialog (and reason code / Manager PIN where applicable).
- **Offline & Sync Indicator:** Persistent compact pill in top bar:
  - 🟢 `Online` (subtle, hidden on hover-less mobile unless tapped)
  - 🟡 `Offline — 4 bills queued` (tappable to inspect sync queue)
  - 🔄 `Syncing 4 bills...`
- **No Fake Skeletons / Spinners on POS:** POS catalog is served from local IndexedDB/SQLite for instant `<50ms` search and zero spinner stalls during billing.
