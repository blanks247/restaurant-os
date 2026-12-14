# RestaurantOS — Commercial-Terms-Compliant Free-Tier Deployment Guide (\$0/Month)

> **Zero-Spend Guarantee:** Uses **Neon Free** + **Upstash Free** + **Render Free** (zero Vercel Hobby dependency, zero credit card required). Never enable Auto-Upgrade or Pay-As-You-Go on any dashboard.

---

## Step 1: Provision Neon Free PostgreSQL 16 (\$0)
1. Sign in with GitHub at https://console.neon.tech (Free Plan).
2. Create project `restaurantos-staging` (PostgreSQL **16**, region **Singapore `ap-southeast-1`**).
3. Copy the **Direct** connection string (`NEON_ADMIN_URL`) and run our automated provisioning script locally:
   ```bash
   export NEON_ADMIN_URL="postgresql://<neondb_owner>:<pass>@<host>.neon.tech/neondb?sslmode=require"
   export APP_ROLE_PASSWORD="<strong-32-char-password>"
   bash infra/scripts/setup-neon-free.sh
   ```
   This creates non-superuser `restaurantos_app` (`rolsuper=f, rolbypassrls=f`), applies all 19 Prisma migrations + `FORCE RLS`, and seeds system plans/roles.
4. Build your runtime `DATABASE_URL` from Neon's **Pooled** URL (`-pooler`) using `restaurantos_app:<APP_ROLE_PASSWORD>` + `&schema=public`.

---

## Step 2: Provision Upstash Redis Free (\$0)
1. Sign in with GitHub at https://console.upstash.com (Free Plan).
2. Create database `restaurantos-staging-redis` (Region: **Singapore `ap-southeast-1`**, TLS **Enabled**).
3. Copy the TLS Redis URL (`rediss://default:<password>@<endpoint>.upstash.io:6379`).

---

## Step 3: Deploy API, Web & Admin via Render Blueprint (\$0)
1. Sign in with GitHub at https://dashboard.render.com (Free Plan).
2. Click **New → Blueprint** and select `blanks247/restaurant-os` (`render.yaml` provisions all 3 services: `restaurantos-api-staging`, `restaurantos-web-staging`, `restaurantos-admin-staging`).
3. Configure environment variables in Render Dashboard:
   - **`restaurantos-api-staging`:**
     - `DATABASE_URL` = Neon **pooled** URL (`restaurantos_app`)
     - `DATABASE_ADMIN_URL` = Neon **direct** URL
     - `REDIS_URL` = Upstash `rediss://...` URL
     - `COOKIE_SAME_SITE` = `none`
     - `WEB_APP_URL` = `https://restaurantos-web-staging.onrender.com`
     - `ADMIN_APP_URL` = `https://restaurantos-admin-staging.onrender.com`
     - `CORS_ORIGIN` = `https://restaurantos-web-staging.onrender.com,https://restaurantos-admin-staging.onrender.com`
   - **`restaurantos-web-staging` & `restaurantos-admin-staging`:**
     - `NEXT_PUBLIC_API_URL` = `https://restaurantos-api-staging.onrender.com`
4. Verify live health probes:
   - `GET https://restaurantos-api-staging.onrender.com/api/v1/health/live` → HTTP 200
   - `GET https://restaurantos-api-staging.onrender.com/api/v1/health/ready` → HTTP 200 (`database: UP`, `redis: UP`).

---

## Step 4: Connect Flutter Mobile App to Free Staging API
```bash
cd apps/mobile
flutter run --dart-define=API_BASE_URL=https://restaurantos-api-staging.onrender.com --dart-define=APP_ENV=staging
```
