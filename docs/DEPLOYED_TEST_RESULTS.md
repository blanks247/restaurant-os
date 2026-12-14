# RestaurantOS — Free-Tier Deployed Verification & Test Results

**Architecture:** Render Free (API + Web + Admin Docker) + Neon Free (PostgreSQL 16) + Upstash Free (Redis TLS) — **\$0.00/mo, 100% commercial-terms-compliant, zero Vercel Hobby dependency.**  
**Live Public Cloud Provisioning Status:** **BLOCKED — REQUIRES USER GITHUB OAUTH SIGN-IN** (Neon, Upstash, Render).

---

## 1. Pre-Deployment Verification (Executed Locally on `feat/free-cloud-deployment`)

| Check | Status | Details |
| :--- | :--- | :--- |
| Removed Vercel Hobby dependency | **COMPLETED** | Deleted `apps/web/vercel.json` & `apps/admin/vercel.json`; unified all 3 Docker services in `render.yaml` |
| Cross-origin cookie policy (`COOKIE_SAME_SITE=none` → forces `Secure=true`) | **COMPLETED** | Implemented & unit-tested in `auth.controller.ts` & `security-guards.spec.ts` |
| Exact-origin CORS wildcard rejection (`credentials: true`) | **COMPLETED** | Wildcard `*` explicitly filtered out in `services/api/src/main.ts` |
| Full Double-Submit `CsrfGuard` enforcement + login `csrfToken` wiring | **COMPLETED** | `CsrfGuard` untouched & unit-tested; `apps/web/src/app/page.tsx` passes `json.data.csrfToken` to `setSessionToken` |
| Neon Free provisioning script (`infra/scripts/setup-neon-free.sh`) | **COMPLETED** | Enforces `restaurantos_app` (`NOBYPASSRLS`), applies 19 migrations + `FORCE RLS` + seed |
| Full Build, Typecheck & Unit/Security/PWA Tests | **COMPLETED** | All 8/8 packages & security tests passing locally |

---

## 2. Post-Deployment Live Staging Checklist (Run Once Render + Neon + Upstash Are Connected)

| Workflow | Status | Target Verification |
| :--- | :--- | :--- |
| Neon PG16 + `FORCE RLS` + `restaurantos_app` | **BLOCKED (User OAuth)** | Run `setup-neon-free.sh` on Neon Free project |
| Upstash Redis TLS + Socket.IO Adapter + Rate Limiting | **BLOCKED (User OAuth)** | Verify `GET /api/v1/health/ready` → `redis.status: "UP"` |
| Render API (`restaurantos-api-staging.onrender.com`) | **BLOCKED (User OAuth)** | `/api/v1/health/live` & `/ready` HTTP 200 |
| Render Web (`restaurantos-web-staging.onrender.com`) — Full EN/HI/TE, POS, KDS, Inventory, Online/QR, CRM, Finance, BI, AI | **BLOCKED (User OAuth)** | Desktop + Mobile browser verification + cross-origin refresh & CSRF test |
| Render Admin (`restaurantos-admin-staging.onrender.com`) | **BLOCKED (User OAuth)** | Isolated Super Admin login & tenant dashboard |
| PWA Cold Offline Boot on Live HTTPS | **PENDING** | Chrome DevTools offline cold reload on `/pos` |
| Flutter Mobile App Connectivity | **PENDING** | `flutter run --dart-define=API_BASE_URL=https://restaurantos-api-staging.onrender.com` |
| Physical Thermal Printer & Physical Device | **PENDING HARDWARE** | Not claimed without physical hardware |
