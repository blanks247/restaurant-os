# RestaurantOS — Step-by-Step Free-Tier Cloud Deployment Guide (\$0/Month)

> **Zero-Spend Guarantee:** None of the steps below require entering a credit card or enabling paid plans. Never enable "Auto-Upgrade" or "Pay-As-You-Go" on any provider dashboard.

---

## Step 1: Provision Neon Free PostgreSQL 16 (\$0)
1. Sign in with GitHub at https://console.neon.tech (Free Plan — no card required).
2. Click **New Project**:
   - Name: `restaurantos-staging`
   - Postgres version: **16**
   - Region: **AWS Asia Pacific (Singapore) `ap-southeast-1`** (closest free region to India & Render Singapore).
3. Copy the **Direct connection string** (`NEON_ADMIN_URL`, without `-pooler`) and the **Pooled connection string** (with `-pooler`).
4. From your local terminal (with `psql` and Node 22), run our automated provisioning script to create the non-superuser `restaurantos_app` role (`NOBYPASSRLS`), verify `rolsuper=f, rolbypassrls=f`, apply all 19 migrations + `FORCE RLS`, and seed plans/roles:
   ```bash
   export NEON_ADMIN_URL="postgresql://<neondb_owner>:<pass>@<host>.neon.tech/neondb?sslmode=require"
   export APP_ROLE_PASSWORD="<generate-strong-32-char-password>"
   bash infra/scripts/setup-neon-free.sh
   ```
5. Construct your runtime `DATABASE_URL` by taking the **Pooled** Neon URL and replacing the user/password with `restaurantos_app:<APP_ROLE_PASSWORD>` and appending `&schema=public`.

---

## Step 2: Provision Upstash Redis Free (\$0)
1. Sign in with GitHub at https://console.upstash.com (Free Plan — no card required).
2. Click **Create Database**:
   - Name: `restaurantos-staging-redis`
   - Region: **ap-southeast-1 (Singapore)**
   - TLS: **Enabled** (default)
   - Eviction: Disabled
3. Copy the **Redis URL** (`rediss://default:<password>@<endpoint>.upstash.io:6379`).

---

## Step 3: Deploy NestJS API on Render Free (\$0)
1. Sign in with GitHub at https://dashboard.render.com (Free Plan — no card required).
2. Click **New → Blueprint**, select `blanks247/restaurant-os` (this repo includes `render.yaml`).
3. Set the required secret environment variables in Render Dashboard:
   - `DATABASE_URL` = Neon **pooled** URL using `restaurantos_app`
   - `DATABASE_ADMIN_URL` = Neon **direct** URL (only if running admin tasks)
   - `REDIS_URL` = Upstash `rediss://...` URL
   - `COOKIE_SAME_SITE` = `none`
   - `WEB_APP_URL` = `https://<your-web>.vercel.app` (update after Step 4)
   - `ADMIN_APP_URL` = `https://<your-admin>.vercel.app` (update after Step 4)
   - `CORS_ORIGIN` = `https://<your-web>.vercel.app,https://<your-admin>.vercel.app`
4. Deploy and verify health check:
   - `GET https://<your-api>.onrender.com/api/v1/health/live` → HTTP 200
   - `GET https://<your-api>.onrender.com/api/v1/health/ready` → HTTP 200 with `database: UP` and `redis: UP`.

---

## Step 4: Deploy Web & Super Admin on Vercel Hobby Free (\$0)
1. Sign in with GitHub at https://vercel.com (Hobby Free Plan — no card required).
2. **Project 1 (`restaurantos-web`):**
   - Import `blanks247/restaurant-os`
   - Root Directory: `apps/web` (`apps/web/vercel.json` is auto-detected)
   - Environment Variable: `NEXT_PUBLIC_API_URL=https://<your-api>.onrender.com`
   - Deploy → copy URL (e.g. `https://restaurantos-web.vercel.app`).
3. **Project 2 (`restaurantos-admin`):**
   - Import `blanks247/restaurant-os`
   - Root Directory: `apps/admin` (`apps/admin/vercel.json` is auto-detected)
   - Environment Variable: `NEXT_PUBLIC_API_URL=https://<your-api>.onrender.com`
   - Deploy → copy URL (e.g. `https://restaurantos-admin.vercel.app`).
4. Return to Render Dashboard → update `WEB_APP_URL`, `ADMIN_APP_URL`, and `CORS_ORIGIN` with the two exact Vercel URLs and trigger a redeploy.

---

## Step 5: Connect Flutter Mobile App to Free Staging API
```bash
cd apps/mobile
flutter run --dart-define=API_BASE_URL=https://<your-api>.onrender.com --dart-define=APP_ENV=staging
```
