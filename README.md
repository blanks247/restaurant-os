# RestaurantOS

**Complete Restaurant Operating System** — A commercial-grade, multi-tenant, offline-first, multilingual (English, Hindi, Telugu) Restaurant Management SaaS platform.

> **Current Project Stage:** Phases 1–3 Complete (Product Discovery, System Architecture, Database Design, Security/RBAC, UI/UX System, Roadmap & Risk Register). Ready for review prior to Phase 4 foundation implementation.

---

## Documentation Index

### Phase 1 — Product Discovery
- [Product Requirements Document (PRD)](docs/PRD.md)
- [Competitor Analysis & Differentiation](docs/COMPETITOR_ANALYSIS.md)
- [User Personas](docs/USER_PERSONAS.md)
- [Core User Flows](docs/USER_FLOWS.md)
- [MVP Scope & Release Boundaries](docs/MVP_SCOPE.md)

### Phase 2 — Architecture & Security
- [Technology Stack](docs/TECH_STACK.md)
- [System Architecture](docs/ARCHITECTURE.md)
- [Database Schema & ER Diagram](docs/DATABASE.md)
- [API Design & WebSocket Conventions](docs/API.md)
- [Security Architecture & RBAC Permission Matrix](docs/SECURITY.md)

### Phase 3 — UI/UX Design
- [Design System & Multilingual Typography](docs/DESIGN_SYSTEM.md)
- [Application Navigation & Screen Map](docs/SCREEN_MAP.md)
- [Key UX Wireframes & Flows](docs/UX_FLOWS.md)

### Delivery & Operations
- [Development Roadmap](docs/ROADMAP.md)
- [Risks, Integrations, Costs & Deployment](docs/RISKS.md)
- [Testing & QA Strategy](docs/TESTING.md)
- [Changelog](docs/CHANGELOG.md)

---

## Repository Structure

```text
restaurant-os/
├── apps/
│   ├── web/          # Next.js Tenant Web App & Offline-First POS (Phase 4+)
│   ├── admin/        # Next.js SaaS Super Admin Panel (Phase 4+)
│   └── mobile/       # Flutter Role-Based Mobile App: Owner / Staff / KDS (Phase 8)
├── services/
│   └── api/          # NestJS Modular Monolith API, WebSockets & Workers (Phase 4+)
├── packages/
│   ├── ui/           # Shared React UI primitives & design tokens
│   ├── database/     # Prisma schema, migrations, RLS SQL & seed scripts
│   ├── types/        # Shared TypeScript DTOs & domain contracts
│   ├── utils/        # Pure financial, GST, unit-conversion & validation helpers
│   └── i18n/         # Canonical translation files (en-IN, hi-IN, te-IN)
├── docs/             # Architecture, product, security & UI/UX documentation
├── infrastructure/   # Docker, IaC & deployment configurations
└── .env.example      # Environment variable template (never commit .env)
```
