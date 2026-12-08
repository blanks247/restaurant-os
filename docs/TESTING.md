# RestaurantOS — Testing & Quality Assurance Strategy

**Document Status:** v1.0  
**Core Rule:** A feature is complete only when its end-to-end business workflow is verified. Never skip failing tests or hide errors.

---

## 1. Testing Pyramid & Tooling

| Layer | Tools | Mandatory Coverage Focus |
| :--- | :--- | :--- |
| **Unit Tests** | Vitest / Jest | GST tax engine (CGST/SGST/IGST, inclusive/exclusive), discount caps, split payment rounding, recipe unit conversions, food cost recalculation, cash shift variance formulas. |
| **API & Integration Tests** | Jest + Supertest + Ephemeral Test PostgreSQL (Docker) | Full NestJS module flows against real PostgreSQL with RLS enabled: auth, RBAC enforcement, order/bill/payment transactions, stock ledger deductions, idempotency replay. |
| **Tenant Isolation Suite** | Dedicated Security Test Suite (CI Blocking) | Provisions Tenant A & Tenant B; attempts cross-tenant reads, updates, deletes, outlet header spoofing, and WebSocket room joins — **100% must fail with 403/404**. |
| **Offline Sync & Concurrency Tests** | Automated Sync Harness | Simulates 50+ offline orders across 2 terminals, network drop mid-POST, duplicate retry replay, and concurrent bill finalization on the same table. |
| **End-to-End (E2E) Tests** | Playwright | Onboarding wizard, POS billing (Dine-in & Takeaway), KDS status progression, Inventory GRN → Recipe Cost update, Shift Close, and Mid-session Language Switching (`EN → HI → TE`) verifying zero cart loss. |
| **Mobile Tests** | Flutter `flutter_test` + Integration Driver | Local Drift SQLite persistence, offline sync queue, role-based shell routing. |

---

## 2. Mandatory Business Scenarios (Release Gate)

Every release candidate must pass automated verification for:
1. Restaurant registration, onboarding save/resume, and demo-data cleanup.
2. Login, refresh token rotation, logout, and Staff PIN terminal switching.
3. Role permission enforcement (e.g., Cashier blocked from >10% discount or viewing financial P&L; Kitchen blocked from viewing recipe costs).
4. Cross-tenant isolation across REST and WebSocket endpoints.
5. Complete POS order → KOT → KDS Ready → Split Payment → GST Invoice → Automatic Recipe Stock Deduction.
6. Void & Refund workflows with mandatory reason codes and immutable audit trail.
7. Offline order creation → reconnect → idempotent sync with zero duplicates.
8. Live language switching (`en-IN`, `hi-IN`, `te-IN`) with active POS cart preserved.
