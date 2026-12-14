# CHAPTER (Gudivada, AP) — 60-Day Pilot Onboarding & Operations Runbook

**Pilot Status:** **PREPARED — WAITING_FOR_OWNER_AUTHORIZATION & PHYSICAL HARDWARE VERIFICATION** (60-day pilot has NOT started yet).

## Day 0 — Go-Live Readiness Checklist
- [ ] AWS `ap-south-1` production environment provisioned & `/api/v1/health/ready` green.
- [ ] CHAPTER restaurant & Gudivada outlet configured (IST `Asia/Kolkata`, INR, GST 5% CGST/SGST, EN/HI/TE locales).
- [ ] Staff accounts created with least-privilege roles (Owner, Manager, Cashier, Kitchen, Inventory) + PINs set.
- [ ] Full CHAPTER menu, variants, add-ons, recipes, suppliers & opening inventory loaded.
- [ ] Physical ESC/POS 80mm thermal printer paired & verified on Counter & Kitchen (receipt + KOT + reprint).
- [ ] Physical Android tablet/phone verified for POS/KDS/Inventory & offline sync recovery.
- [ ] Live Razorpay keys configured & verified with ₹1 test payment + refund reconciliation.
- [ ] Automated RDS daily backups & CloudWatch error/latency alerts active.
- [ ] Staff training completed in preferred language (Telugu / Hindi / English).

## Real-World Acceptance Tests (Must Pass Before Opening Doors)
1. Cashier logs in, opens cash shift with opening float, creates Dine-In & Takeaway bills, accepts Cash & UPI, prints 80mm receipt.
2. KOT routes immediately to Kitchen Display (`/kds` / mobile KDS); Kitchen advances `NEW → ACCEPTED → PREPARING → READY → SERVED`.
3. Recipe ingredients & takeaway packaging deduct automatically via FEFO; low-stock alert appears when below threshold.
4. Manager PIN override tested for discount, void (with mandatory reason), and refund.
5. Internet disconnected mid-shift → offline bills queued on POS → internet restored → zero duplicate invoices & accurate totals.
6. QR table ordering & online storefront order tested end-to-end.
7. Owner verifies `/analytics`, `/finance`, `/intelligence`, `/assistant`, and Executive Summary PDF.

## 60-Day Monitoring Cadence
- **Days 1–7 (Initial Stability):** Daily evening reconciliation of cash shift variance, KOT delivery, printer failures, payment settlement, and offline sync logs. P0/P1 bugs hotfixed immediately.
- **Days 8–30 (Operational Validation):** Weekly inventory physical count vs. system ledger variance audit, food-cost & P&L estimate review, staff adoption check.
- **Days 31–60 (Reliability & Business Validation):** 30-day uptime & latency review, owner business ROI assessment, backlog prioritization for commercial multi-customer launch.
