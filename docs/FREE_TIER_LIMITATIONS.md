# RestaurantOS — Free-Tier Limits, Cold Starts & Monitoring

All limits below were verified against official provider documentation. **Do NOT use this free-tier stack for live commercial CHAPTER operations** — use it exclusively for online staging and functional QA.

## 1. Provider Limit Matrix (\$0/Month)

| Provider | Resource | Free-Tier Limit | Behavior When Exhausted |
| :--- | :--- | :--- | :--- |
| **Render Free** (`services/api`) | Compute Hours | **750 instance hrs / month** (workspace-wide) | All free web services suspend until next month |
| **Render Free** | RAM / CPU | 512 MB RAM / 0.1 shared CPU | OOM restarts if memory spikes (keep only API on Render) |
| **Render Free** | Idle Spin-Down | Spins down after **15 min** of zero HTTP/WS traffic | **~50–60s cold-start delay** on first request after idle; ephemeral filesystem wiped |
| **Neon Free** (PostgreSQL 16) | Storage | **1 GB** per project | Writes blocked until space freed |
| **Neon Free** | Compute | **100 CU-hours / month** (autoscales up to 2 CU, scale-to-zero after 5 min idle) | Compute suspends until next billing cycle (~0.5–2s cold wake-up) |
| **Neon Free** | Egress / Backups | 5 GB egress/mo; limited short-window history | No 14-day production PITR (use manual `pg_dump` backups) |
| **Upstash Free** (Redis TLS) | Storage / Commands / BW | **250 MB** / **500,000 cmds/mo** / **10 GB/mo** | Commands rejected with quota error (never auto-billed if no card added) |
| **Upstash Free** | Pub/Sub | TCP `PUBLISH`/`SUBSCRIBE` supported via `rediss://` | Ephemeral fire-and-forget; PostgreSQL remains source of truth on reconnect |
| **Vercel Hobby Free** (`web` & `admin`) | Bandwidth / Builds | 100 GB/mo bandwidth; non-commercial hobby terms | Throttled/paused at quota; move to AWS ECS for commercial CHAPTER pilot |

## 2. Free-Tier Monitoring & Zero-Spend Guardrails
- **No Credit Card Rule:** Do not attach payment cards to Neon, Upstash, Render, or Vercel so surprise overage charges are impossible.
- **Usage Alerts (Free Built-in):**
  - Neon Dashboard → Project Settings → email alerts at 80% of 100 CU-hours / 1 GB storage.
  - Upstash Console → Usage tab → monitor daily command burn rate (keep KDS polling fallback at ≥10s so idle tabs don't burn Redis commands).
  - Render Dashboard → Logs & Metrics → monitor memory stays comfortably below 512 MB.
- **External Uptime Check (Optional Free):** Do NOT ping Render every 5 minutes if you want to conserve Neon CU-hours — let both sleep overnight when nobody is testing.
