# RestaurantOS — Commercial-Terms-Compliant Free-Tier Cloud Architecture (\$0/Month)

**Target Monthly Cost:** **\$0.00 / month** (zero credit card required; no automatic paid upgrades).  
**Purpose:** Online staging & functional QA of RestaurantOS (Phases 1–12) under commercial-permitted free terms before AWS `ap-south-1` commercial launch.

---

## Architecture Diagram

```mermaid
flowchart TB
    User["Desktop / Mobile Browser\n(EN / HI / TE + PWA Offline Shell)"]
    Flutter["Flutter Mobile App\n(Android / iOS + SQLite Offline)"]

    subgraph Render["Render Free Web Services ($0/mo · Commercial Testing Permitted · 750 hrs/mo Shared Pool)"]
        Web["restaurantos-web-staging\nNext.js 15 SSR + App Router\n(infra/docker/web.Dockerfile)"]
        Admin["restaurantos-admin-staging\nNext.js 15 Super Admin Console\n(infra/docker/admin.Dockerfile)"]
        Api["restaurantos-api-staging\nNestJS REST API + Socket.IO\n(infra/docker/api.Dockerfile)"]
    end

    subgraph Data["Managed Free Data Tier ($0/mo)"]
        Neon["Neon Free PostgreSQL 16\n(1 GB storage · 100 CU-hrs/mo\nFORCE RLS + restaurantos_app NOBYPASSRLS)"]
        Upstash["Upstash Free Redis TLS\n(250 MB · 500k cmds/mo · 10 GB BW\nSocket.IO Adapter + Distributed Rate Limit)"]
    end

    User -->|HTTPS| Web
    User -->|HTTPS| Admin
    Web -->|HTTPS REST + WSS + SameSite=None Secure Cookies + Double-Submit CSRF| Api
    Admin -->|HTTPS REST| Api
    Flutter -->|HTTPS REST + Bearer JWT| Api
    Api -->|TLS Pooled Connection (restaurantos_app)| Neon
    Api -->|TLS rediss:// TCP Pub/Sub| Upstash
```

---

## Provider Evaluation Matrix (Verified Against Official Docs & Terms)

| Provider | Commercial Use Allowed on Free Tier? | Next.js 15 SSR Support | Free-Tier Constraints | Decision |
| :--- | :--- | :--- | :--- | :--- |
| **Vercel Hobby** | **NO** (strictly personal / non-commercial projects) | Native | Violates RestaurantOS commercial SaaS terms | **REJECTED** |
| **Cloudflare Workers Free (`@opennextjs/cloudflare`)** | **YES** | Requires OpenNext adapter | **10 ms CPU time limit per invocation** & 128 MB isolate RAM — Next.js 15 SSR pages frequently hit CPU limit errors on Free (viable only on \$5/mo Paid) | **REJECTED for Free Tier** |
| **Render Free Web Services** (`web`, `admin`, `api`) | **YES** (commercial demos, previews & early-stage testing permitted; not for live production) | **100% Native** (unmodified Node 22 Docker containers; zero disabled Next.js features) | 750 free instance hrs/mo shared across workspace; 15-min idle spin-down (~50–60s cold start); 512 MB RAM | **SELECTED** |
| **Neon Free (PostgreSQL 16)** | **YES** | Full PG16 + `FORCE RLS` + `NOBYPASSRLS` | 1 GB storage, 100 CU-hrs/mo, 5 GB egress, **no 30-day expiry** (unlike Render Free PG) | **SELECTED** |
| **Upstash Free (Redis TLS)** | **YES** | TCP `rediss://` Pub/Sub + Rate Limit | 250 MB storage, 500,000 cmds/mo, 10 GB BW | **SELECTED** |

---

## Cross-Origin Authentication & CSRF Security Architecture
Because `restaurantos-web-staging.onrender.com` and `restaurantos-api-staging.onrender.com` are distinct origins (and `onrender.com` is on the Public Suffix List, making them cross-site), authentication is hardened as follows without weakening any security control:
1. **`SameSite=None; Secure; HttpOnly` Refresh Cookies:** Controlled strictly via `COOKIE_SAME_SITE=none` in `services/api/src/auth/auth.controller.ts`, which **automatically forces `Secure=true`** (HTTPS only). Local dev defaults to `sameSite: "strict"`.
2. **Strict Exact-Origin CORS:** `services/api/src/main.ts` enforces an explicit origin allowlist (`WEB_APP_URL`, `ADMIN_APP_URL`, `CORS_ORIGIN`) with `credentials: true` and **programmatically strips any wildcard `*`** or non-HTTP(S) origin.
3. **Full Double-Submit CSRF Enforcement (`CsrfGuard` Untouched):** `CsrfGuard` continues enforcing constant-time `timingSafeEqual(req.cookies['ros_csrf'], req.headers['x-csrf-token'])` on `/api/v1/auth/refresh` and `/api/v1/auth/logout`. On login/register, the API sets the `ros_csrf` cookie AND returns `csrfToken` in the JSON body; `apps/web` stores it in `sessionStorage` and sends it in `X-CSRF-Token`, satisfying strict Double-Submit verification across origins.
4. **Logout & Session Expiration:** `clearAuthCookies()` sends matching `sameSite` and `secure` attributes so browsers reliably delete cookies on logout, while backend refresh-token family revocation invalidates sessions server-side.
