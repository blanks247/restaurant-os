# RestaurantOS — Free-Tier Deployed Verification & Test Results

**Deployment Preparation Status:** **COMPLETED** (branch `feat/free-cloud-deployment`)  
**Live Public Cloud Provisioning Status:** **BLOCKED — REQUIRES USER ACCOUNT OAUTH SIGN-IN** (Neon, Upstash, Render, Vercel accounts require the owner's GitHub OAuth sign-in in their browser; no provider CLI/plugin tokens are connected in this environment).

---

## 1. Pre-Deployment Verification (Executed Locally)

| Check | Status | Details |
| :--- | :--- | :--- |
| Cross-origin cookie policy (`COOKIE_SAME_SITE=none` → `Secure=true`) | **COMPLETED** | Implemented in `services/api/src/auth/auth.controller.ts`; preserves `strict` default locally |
| Cross-origin Double-Submit CSRF fallback (`sessionStorage`) | **COMPLETED** | Implemented in `apps/web/src/lib/api.ts`; preserves full `CsrfGuard` protection |
| Render Free API Blueprint (`render.yaml`) | **COMPLETED** | Single Docker web service (`api.Dockerfile`), 750 hrs/mo dedicated, `/api/v1/health/live` |
| Vercel Next.js 15 configs (`apps/web/vercel.json`, `apps/admin/vercel.json`) | **COMPLETED** | Preserves SSR routes (`/order/[slug]`, `/qr/[qrToken]`) + PWA `/sw.js` headers |
| Neon Free provisioning script (`infra/scripts/setup-neon-free.sh`) | **COMPLETED** | Enforces `restaurantos_app` (`NOBYPASSRLS`), applies 19 migrations + `FORCE RLS` + seed |
| Monorepo Build, Typecheck, Unit & PG16 RLS Regression | **COMPLETED** | Verified locally after deployment config updates (see final report) |

---

## 2. Post-Deployment Live Staging Checklist (Run Once URLs Are Live)

| Workflow | Status | Target Staging URL / Verification |
| :--- | :--- | :--- |
| Neon PostgreSQL 16 + `FORCE RLS` + `restaurantos_app` | **BLOCKED (User OAuth)** | Run `setup-neon-free.sh` after creating Neon Free project |
| Upstash Redis TLS + Socket.IO Adapter + Rate Limiting | **BLOCKED (User OAuth)** | Verify `GET /api/v1/health/ready` shows `redis.status: "UP"` |
| Render API (`/api/v1/health/live` & `/ready`) | **BLOCKED (User OAuth)** | `https://<api>.onrender.com/api/v1/health/ready` |
| Vercel Web (`apps/web`) — Login, Onboarding, POS, KDS, Inventory, Recipes, Procurement, Online/QR, CRM, Finance, Analytics, BI, AI (EN/HI/TE) | **BLOCKED (User OAuth)** | `https://<web>.vercel.app` |
| Vercel Admin (`apps/admin`) — Super Admin Portal | **BLOCKED (User OAuth)** | `https://<admin>.vercel.app` |
| PWA Cold Offline Boot on Live HTTPS Origin | **PENDING** | Test in Chrome DevTools (`Offline` checkbox + hard reload on `https://<web>.vercel.app/pos`) |
| Flutter Mobile App Connectivity | **PENDING** | `flutter run --dart-define=API_BASE_URL=https://<api>.onrender.com` |
| Physical Thermal Printer & Physical Device | **PENDING HARDWARE** | Not claimed without physical hardware |
