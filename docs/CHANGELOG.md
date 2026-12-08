# Changelog

All notable changes to **RestaurantOS** will be documented in this file.  
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and Semantic Versioning.

## [Unreleased]

### Added — Phase 4 Milestone 1 (Monorepo, Database RLS, Security Guards & Shared Packages)
- Configured npm workspaces + Turborepo (`package.json`, `turbo.json`, `tsconfig.base.json`), `docker-compose.yml` (PostgreSQL 16, Redis 7, MinIO), and GitHub Actions CI (`.github/workflows/ci.yml`) with live PostgreSQL RLS verification.
- Implemented `@restaurant-os/types` (roles, permissions, server-derived `AuthenticatedTenantUser`, offline sync event contracts).
- Implemented `@restaurant-os/utils` (exact integer-paise Indian GST inclusive/exclusive engine, round-off, shift cash reconciliation, `en-IN` currency formatter) with 7 passing Vitest unit tests.
- Implemented `@restaurant-os/i18n` (`en-IN`, `hi-IN`, `te-IN` dictionaries + `t()` helper) with automated key-parity tests.
- Implemented `@restaurant-os/database` (Prisma schema, non-superuser `restaurantos_app` role with `NOBYPASSRLS`, fail-closed PostgreSQL RLS policies `sql/rls.sql`, `withTenantContext()` transaction helper, and 7-role/plans seed script).
- Implemented `@restaurant-os/api` NestJS foundation (`TenantAuthGuard` rejecting client `x-tenant-id` spoofing, `PermissionsGuard`, salted `crypto.scrypt` hashing) with 5 passing security unit tests and live PostgreSQL RLS integration test suite (`tenant-isolation.rls.spec.ts`).

### Added — Phases 1–3 (Discovery, Architecture & UI/UX Planning)
- Initialized `restaurant-os` monorepo directory structure and local Git repository.
- Created Phase 1 Product Discovery documentation: `PRD.md`, `COMPETITOR_ANALYSIS.md`, `USER_PERSONAS.md`, `USER_FLOWS.md`, `MVP_SCOPE.md`.
- Created Phase 2 Architecture documentation: `TECH_STACK.md`, `ARCHITECTURE.md`, `DATABASE.md` (with ER diagram), `API.md`, `SECURITY.md` (with RBAC permission matrix).
- Created Phase 3 UI/UX documentation: `DESIGN_SYSTEM.md`, `SCREEN_MAP.md`, `UX_FLOWS.md`.
- Created operational planning documentation: `ROADMAP.md`, `RISKS.md`, `TESTING.md`, `.env.example`, and `README.md`.
