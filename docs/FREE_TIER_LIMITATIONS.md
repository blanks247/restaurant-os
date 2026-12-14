# RestaurantOS — Free-Tier Limits, Terms & Monitoring (\$0/Month)

All limits & terms verified against official documentation. **Staging & QA only — NOT for live commercial CHAPTER restaurant operations.**

## 1. Provider Limit & Terms Matrix

| Provider | Commercial Terms | Free-Tier Limits | Sleep / Exhaustion Behavior |
| :--- | :--- | :--- | :--- |
| **Render Free** (`api`, `web`, `admin`) | Commercial demos/previews/testing **allowed**; not for live production | **750 free instance hrs/month shared across all 3 services** · 512 MB RAM · 0.1 shared CPU | Spins down after **15 min idle** (~50–60s cold start). With 3 staging services sleeping when unused, ~8 hrs/day testing uses ~240–450 hrs/mo (safe within 750 hrs). Exhausting 750 hrs suspends all free services until month reset. |
| **Neon Free** (PostgreSQL 16) | Commercial **allowed** | **1 GB storage** · **100 CU-hrs/mo** · 5 GB egress · **No 30-day expiry** | Scales to zero after 5 min idle (~0.5–2s wake-up). Compute suspends at 100 CU-hrs; writes block at 1 GB. Limited backup window (run manual `pg_dump`). |
| **Upstash Free** (Redis TLS) | Commercial **allowed** | **250 MB** · **500,000 cmds/mo** · **10 GB BW** · TCP Pub/Sub | Commands rejected at quota; never auto-billed without payment card. |

## 2. Why Other Free Providers Were Excluded
- **Vercel Hobby:** Explicitly restricted to **personal, non-commercial** projects — incompatible with RestaurantOS's commercial SaaS intent.
- **Cloudflare Workers Free (`@opennextjs/cloudflare`):** Allows commercial use, but enforces a strict **10 ms CPU limit per request** & 128 MB memory — Next.js 15 SSR pages reliably trigger CPU limit errors on the Free tier.
- **Render Free PostgreSQL:** Automatically **expires and deletes after 30 days** — rejected in favor of Neon Free PostgreSQL 16.

## 3. Monitoring & Zero-Spend Guardrails
- Do NOT enter credit card details or enable Pay-As-You-Go / Auto-Upgrade on Neon, Upstash, or Render.
- Enable free email usage alerts in Neon (80% of 100 CU-hrs / 1 GB) and check Render workspace hours weekly so the 3 shared services remain below 750 hrs/mo.
- Do NOT set up external 5-minute keep-alive pingers (they would burn through the 750-hour shared Render pool and Neon's 100 CU-hours).
