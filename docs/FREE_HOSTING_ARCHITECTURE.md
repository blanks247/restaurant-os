# RestaurantOS — Free-Tier Cloud Hosting Architecture (\$0/Month)

**Target Monthly Cost:** **\$0.00 / month** (strictly no credit card / no automatic paid upgrades).  
**Purpose:** Online staging & functional testing of RestaurantOS (Phases 1–12) before AWS `ap-south-1` commercial deployment.

---

## Architecture Diagram

```mermaid
flowchart TB
    User["Desktop / Mobile Browser\n(EN / HI / TE + PWA Offline Shell)"]
    Flutter["Flutter Mobile App\n(Android / iOS + SQLite Offline)"]

    subgraph Vercel["Vercel Hobby Free ($0/mo)"]
        Web["apps/web\nNext.js 15 App Router + SSR\n(/pos, /kds, /order/[slug], /qr/[qrToken])"]
        Admin["apps/admin\nNext.js 15 Super Admin Console"]
    end

    subgraph Render["Render Free Web Service ($0/mo · 750 hrs/mo)"]
        Api["services/api\nNestJS REST API + Socket.IO WebSockets\n(infra/docker/api.Dockerfile)"]
    end

    subgraph Data["Managed Free Data Tier ($0/mo)"]
        Neon["Neon Free PostgreSQL 16\n(1 GB storage · 100 CU-hrs/mo\nFORCE RLS + restaurantos_app NOBYPASSRLS)"]
        Upstash["Upstash Free Redis TLS\n(250 MB · 500k cmds/mo · 10 GB BW\nSocket.IO Adapter + Distributed Rate Limit)"]
    end

    User -->|HTTPS| Web
    User -->|HTTPS| Admin
    Web -->|HTTPS REST + WSS + SameSite=None Secure Cookies| Api
    Admin -->|HTTPS REST| Api
    Flutter -->|HTTPS REST + Bearer JWT| Api
    Api -->|TLS Pooled Connection (restaurantos_app)| Neon
    Api -->|TLS rediss:// TCP Pub/Sub| Upstash
```

---

## Provider Selection & Architectural Rationale

1. **PostgreSQL 16 → Neon Free (\$0/mo):**
   - Permanent free tier (**no 30-day database expiry**, unlike Render Free PostgreSQL which expires after 30 days).
   - Full PostgreSQL 16 compatibility supporting all 19 Prisma migrations, custom triggers, `ENABLE` + `FORCE ROW LEVEL SECURITY`, and non-superuser `restaurantos_app` (`NOBYPASSRLS`) role isolation.
   - Provides both a **direct connection URL** (for `prisma migrate deploy` & `init-roles.sql`) and a **PgBouncer pooled URL** (for runtime API traffic).
2. **Redis 7 → Upstash Redis Free (\$0/mo):**
   - Supports TLS (`rediss://`) and standard Redis TCP Pub/Sub (`PUBLISH`/`SUBSCRIBE`) required by `@socket.io/redis-adapter` + `ioredis`, plus distributed sliding-window rate limiting.
   - 250 MB storage, 500,000 commands/month, 10 GB bandwidth — zero credit card required.
3. **NestJS API + Socket.IO → Render Free Web Service (\$0/mo):**
   - Runs directly from our production multi-stage `infra/docker/api.Dockerfile` via `render.yaml` Blueprint.
   - Dedicating Render exclusively to the single API container preserves the entire **750 free hours/month** pool (covering 100% of a 31-day month).
   - Supports WebSockets (active WS traffic keeps the instance warm; spins down after 15 minutes of complete inactivity).
4. **Next.js 15 Frontends (`apps/web` & `apps/admin`) → Vercel Hobby Free (\$0/mo):**
   - `apps/web` uses Next.js 15 App Router with dynamic server-rendered routes (`/order/[slug]` and `/qr/[qrToken]`), so it **cannot** be exported as a static-only HTML bundle.
   - Vercel Hobby natively runs Next.js 15 SSR + static routes + custom PWA headers (`/sw.js`, `/manifest.webmanifest`) with zero adapter hacks and 100 GB/month free bandwidth.
5. **Cross-Origin Security Preservation (`*.vercel.app` ↔ `*.onrender.com`):**
   - `COOKIE_SAME_SITE=none` (automatically forcing `Secure=true` over HTTPS) in `services/api/src/auth/auth.controller.ts` enables HTTP-only refresh-token rotation across origins.
   - `apps/web/src/lib/api.ts` preserves Double-Submit CSRF (`X-CSRF-Token`) across origins while keeping `CsrfGuard`, `TenantAuthGuard`, `PermissionsGuard`, and PostgreSQL `FORCE RLS` 100% enforced.
