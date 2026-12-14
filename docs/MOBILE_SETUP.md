# RestaurantOS — Flutter Mobile Setup Guide (`apps/mobile`)

## Prerequisites
- Flutter SDK `>=3.24` (tested with Flutter `3.47.6` / Dart `3.13.5`)
- Android Studio / Android SDK (API 24+ min, API 34+ target) for Android builds
- macOS + Xcode 15+ & CocoaPods for iOS builds

## Environment Configuration
Pass runtime environment variables via `--dart-define` (never hardcode secrets):

```bash
cd apps/mobile
flutter pub get

# Android Emulator against local NestJS API
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:4000 --dart-define=APP_ENV=development

# Production build
flutter build apk --release \
  --dart-define=API_BASE_URL=https://api.restaurantos.in \
  --dart-define=APP_ENV=production \
  --dart-define=SENTRY_DSN=<optional-sentry-dsn>
```

## Offline Capabilities & Connectivity Matrix
| Workflow | Offline Support | Notes |
| :--- | :--- | :--- |
| Menu browsing & search | **Yes** | Cached in local SQLite (`catalog_cache`) via `/api/v1/sync/pull` |
| Cart creation & draft persistence | **Yes** | Persisted in SQLite (`draft_carts`); survives app crashes & language switches |
| Direct POS billing & Cash recording | **Yes** | Queued in `offline_outbox` with UUIDv7 idempotency & synced via `/api/v1/sync/push` |
| Unverified UPI / Card while offline | **Recorded as `OFFLINE_RECORDED`** | Never marked gateway-confirmed without live verification |
| Hold / Split / Merge Bills | **Requires Internet** | Explicitly indicated in POS UI; server-coordinated |
| Live KDS status updates, AI Assistant, Owner BI | **Requires Internet** | Real-time server queries |

## Firebase Cloud Messaging (FCM) Activation
Device registration and topic preferences work immediately against `/api/v1/mobile/devices/*` in `SANDBOX_LOG` mode. To activate live push notifications in Phase 12:
1. Add `google-services.json` to `apps/mobile/android/app/`.
2. Add `GoogleService-Info.plist` to `apps/mobile/ios/Runner/`.
3. Configure `FCM_SERVICE_ACCOUNT_JSON` in the backend API environment.

## Running Automated Tests
```bash
cd apps/mobile
flutter analyze
flutter test -r expanded
```
