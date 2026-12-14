# CHAPTER 60-Day Pilot — Pre-Defined Success Metrics & Issue Register

*(Targets defined strictly BEFORE pilot launch. Actual values will be recorded only after owner-authorized Day 0 go-live.)*

## Measurable Pilot Success Targets

| Metric | Target | Measurement Source | Current Status |
| :--- | :--- | :--- | :--- |
| **API Availability (Uptime)** | ≥ 99.5% during operating hours | CloudWatch `/api/v1/health/ready` | Pilot Not Started |
| **Successful Bill Creation Rate** | ≥ 99.9% (zero duplicate invoices) | PostgreSQL `bills` & `audit_logs` | Pilot Not Started |
| **Payment Reconciliation Accuracy** | 100% match with Razorpay & Cash Shifts | `payments`, `register_shifts` | Pilot Not Started |
| **ESC/POS Print Delivery Rate** | ≥ 99.0% first-attempt / 100% with retry | PostgreSQL `print_jobs` | Pilot Not Started |
| **KOT Delivery Latency (p95)** | ≤ 2.0 seconds | KDS WebSocket / `kots` timestamps | Pilot Not Started |
| **Offline Sync Zero-Loss Rate** | 100% queued bills reconciled, 0 duplicates | `idempotency_keys` & sync logs | Pilot Not Started |
| **Inventory Variance (Weekly Count)** | ≤ 2.0% unexplained variance | `stock_counts` vs `stock_movements` | Pilot Not Started |
| **Critical (P0) Incidents (Days 31–60)** | 0 unresolved P0 incidents | Pilot Issue Register | Pilot Not Started |

## Pilot Issue Register Template
| ID | Date | Severity | Module | Summary | Root Cause | Fix Commit | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| *(None — pilot not started)* | — | — | — | — | — | — | — |
