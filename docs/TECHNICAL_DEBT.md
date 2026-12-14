# RestaurantOS — Consolidated Production Readiness & Technical Debt Register

| Area | Status | Evidence / Next Action Required |
| :--- | :--- | :--- |
| **Core SaaS Platform (Phases 4–11)** | **IMPLEMENTED & CI-VERIFIED** | 49/49 live PostgreSQL 16 `FORCE RLS` & load tests, 13/13 Flutter tests, 8/8 workspace builds green. |
| **PWA Cold Offline Boot (`/sw.js`, manifest)** | **IMPLEMENTED & CONTRACT-TESTED** | Manifest + Service Worker verified HTTP 200 live + automated SW contract tests; full offline browser toggle (`setOffline(true)`) requires standalone Playwright/Chrome verification outside webview sandbox. |
| **Redis Socket.IO Horizontal Scaling** | **IMPLEMENTED & CI-VERIFIED** | `@socket.io/redis-adapter` + `ioredis` wired in `main.ts`; multi-instance KDS Pub/Sub sync verified live against `redis:7-alpine` in GitHub Actions CI. |
| **AWS `ap-south-1` Production Infrastructure** | **IAC READY — WAITING_FOR_OWNER_AUTHORIZATION** | Terraform (`infra/aws/terraform/`) & production Dockerfiles (`infra/docker/`) ready; awaiting AWS account credentials & budget sign-off. |
| **PostgreSQL Backup & DR Restore** | **TESTED LOCALLY (100% MATCH)** | `pg_dump` (0.76s) & restore (6.22s) verified 89/89 tables & exact row counts via `infra/scripts/dr-backup-restore-verify.ps1`. |
| **Razorpay Live Payments** | **WAITING_FOR_CREDENTIALS** | HMAC-SHA256 verification, webhooks & refunds implemented & tested in `SANDBOX_MOCK`; set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` to activate. |
| **Swiggy / Zomato / ONDC** | **WAITING_FOR_PARTNER_APPROVAL** | Official adapter contracts, webhook validation & audit logs implemented (`AWAITING_APPROVAL`); requires partner API onboarding. |
| **WhatsApp Business API** | **WAITING_FOR_CREDENTIALS** | Official Meta adapter & localized templates implemented (`SANDBOX`); requires Meta Business approval & `WHATSAPP_ACCESS_TOKEN`. |
| **Firebase Cloud Messaging (FCM)** | **WAITING_FOR_CREDENTIALS** | Device registration, preferences, revocation & `FORCE RLS` live in `SANDBOX_LOG`; add `google-services.json`, `GoogleService-Info.plist`, and `FCM_SERVICE_ACCOUNT_JSON`. |
| **Android Physical Device & ESC/POS Hardware** | **WAITING_FOR_HARDWARE** | Debug APK built in CI; LAN TCP 9100 verified on local TCP simulator. Requires physical Android device + physical LAN/Bluetooth/USB ESC/POS printer validation. |
| **iOS Build & Physical iPhone Verification** | **WAITING_FOR_MACOS_XCODE** | iOS project & `Info.plist` permissions configured; requires macOS + Xcode + Apple Developer certificate. |
| **Transitive `npm audit` Advisories** | **TRACKED (NON-BLOCKING)** | Runtime `ws` fixed via `npm audit fix`; remaining advisories are dev-only (`vitest`/`tinypool`/`esbuild`) and Next.js 15→16 major upgrade (`postcss`), scheduled for post-pilot framework upgrade. |
| **CHAPTER 60-Day Live Pilot** | **PREPARED — NOT STARTED** | Runbook, KPIs & seed script ready; starts Day 0 only after owner go-live approval. |
