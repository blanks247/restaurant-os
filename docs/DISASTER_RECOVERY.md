# RestaurantOS — Database Backup & Disaster Recovery Plan

## 1. Recovery Objectives (Targets)
- **RPO (Recovery Point Objective):** ≤ 5 minutes (AWS RDS automated 14-day Point-in-Time Recovery / continuous WAL archiving to S3).
- **RTO (Recovery Time Objective):** ≤ 30 minutes for full RDS PITR restore + ECS API reconnection.

## 2. Actual Tested Backup & Restoration Evidence (Phase 12)
Executed locally via non-destructive script `infra/scripts/dr-backup-restore-verify.ps1` against PostgreSQL 16 (`restaurantos_test` → temporary `restaurantos_dr_verify`):
- **Dump Method:** `pg_dump -F p`
- **Backup Size & Duration:** `437.98 KB` completed in **0.76 seconds**
- **Fresh Database Restoration Time:** **6.22 seconds**
- **Data Integrity Verification:** **100% Match** (`tables: 89/89`, `tenants: 17/17`, `bills: 3/3`)
- **Cleanup:** Temporary verification database `restaurantos_dr_verify` and temp dump file removed cleanly; source database untouched.

## 3. Redis Recovery Strategy
Redis holds ephemeral WebSocket Pub/Sub subscriptions and sliding-window rate-limit counters — **PostgreSQL is always the single source of truth** for orders, bills, KOTs, and inventory. If Redis restarts, KDS clients automatically reconnect and reconcile state via `GET /api/v1/kds/kots?updatedAfter=...`.

## 4. Migration Safety Rules
- Never run destructive `DROP TABLE` / `DROP COLUMN` migrations without a verified pre-deploy RDS snapshot.
- Always run `prisma migrate deploy` inside a dedicated release step before routing traffic to new API containers.
