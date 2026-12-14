#!/usr/bin/env bash
# Neon Free PostgreSQL 16 One-Time Provisioning Script (Zero Secrets Committed)
# Usage:
#   export NEON_ADMIN_URL="postgresql://<neondb_owner>:<pass>@<host>.neon.tech/neondb?sslmode=require"
#   export APP_ROLE_PASSWORD="<strong-random-password>"
#   bash infra/scripts/setup-neon-free.sh
set -euo pipefail

: "${NEON_ADMIN_URL:?Set NEON_ADMIN_URL to your Neon direct connection string}"
: "${APP_ROLE_PASSWORD:?Set APP_ROLE_PASSWORD to a strong random password for restaurantos_app}"

echo "[Neon] 1. Creating non-superuser restaurantos_app role (NOBYPASSRLS)..."
psql "$NEON_ADMIN_URL" -v ON_ERROR_STOP=1 -f packages/database/sql/init-roles.sql
psql "$NEON_ADMIN_URL" -v ON_ERROR_STOP=1 -v app_pw="$APP_ROLE_PASSWORD" <<'SQL'
SELECT format('ALTER ROLE restaurantos_app WITH PASSWORD %L', :'app_pw') \gexec
SQL

echo "[Neon] 2. Verifying non-superuser & NOBYPASSRLS enforcement..."
psql "$NEON_ADMIN_URL" -v ON_ERROR_STOP=1 -tAc \
  "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'restaurantos_app';" | grep -qx "f|f"

echo "[Neon] 3. Generating Prisma client & applying all 19 deterministic migrations + FORCE RLS..."
DATABASE_URL="${NEON_ADMIN_URL}&schema=public" npm --workspace=@restaurant-os/database run generate
DATABASE_URL="${NEON_ADMIN_URL}&schema=public" npm --workspace=@restaurant-os/database run migrate:deploy

echo "[Neon] 4. Seeding system plans, permissions, 7 roles & Super Admin..."
DATABASE_URL="${NEON_ADMIN_URL}&schema=public" npm --workspace=@restaurant-os/database run seed

echo "[Neon] DONE! Set DATABASE_URL in Render to the Neon POOLED URL using role 'restaurantos_app'."
