# File Structure Guide

Annotated map of the monorepo layout and what belongs in each directory.

```text
restaurant-management/
├── README.md                    # Project overview and doc links
├── package.json                 # Root workspace scripts & tooling config
├── pnpm-workspace.yaml          # Monorepo package boundaries
├── .env.example                 # Template environment variables (never commit secrets)
├── .gitignore                   # Ignore node_modules, build artifacts, .env, Python cache
│
├── docs/
│   ├── ARCHITECTURE.md          # System architecture, diagrams, flows, state machines
│   ├── DATA_MODEL.md            # Entities, relationships, indexes
│   ├── EVENT_CONTRACTS.md       # REST endpoints, WebSocket events, vision webhook format
│   └── FILE_STRUCTURE.md        # This guide
│
├── apps/
│   └── web/                     # Unified React + Vite + TypeScript frontend
│       └── src/
│           ├── app/             # Router, global providers, auth/session guards
│           ├── features/
│           │   ├── entry-kiosk/     # Walk-in check-in, camera preview, waitlist token
│           │   ├── guest-order/     # QR table menu, cart, checkout, order tracker
│           │   ├── raise-request/   # One-tap guest service requests ("digital bell")
│           │   ├── kds/             # Station-filtered Kitchen Display System
│           │   ├── live-display/    # Digital menu board & public order status ("showing")
│           │   └── ops-dashboard/   # Runner alert queue, floor map, menu CRUD, analytics
│           ├── lib/             # Typed API client, WebSocket client, offline helpers
│           └── styles/          # Design tokens (guest light theme + KDS/display dark theme)
│
├── packages/
│   ├── shared/                  # Shared domain contracts (zero UI/DB framework coupling)
│   │   └── src/
│   │       ├── types/           # TypeScript domain models
│   │       ├── schemas/         # Runtime validation schemas (Zod)
│   │       ├── state-machines/  # Table, Order, KitchenItem, Request transition guards
│   │       ├── events/          # Typed WebSocket event names & envelopes
│   │       └── config/          # Currency, tax/GST, SLA thresholds, station enums
│   └── ui/                      # Shared accessible UI primitives & display shells
│       └── src/
│           ├── primitives/      # Buttons, cards, modals, drawers, touch targets
│           ├── status/          # Status badges, SLA countdown pills, live indicators
│           └── layout/          # Mobile guest shell, kiosk shell, KDS grid, ops sidebar
│
├── services/
│   ├── api/                     # Core backend API + WebSocket server + background jobs
│   │   └── src/
│   │       ├── config/          # Env loader, structured logger, CORS/rate-limits
│   │       ├── modules/
│   │       │   ├── auth/        # Staff RBAC & signed guest table session tokens
│   │       │   ├── entry/       # Entry ingestion, occupancy tracker, auto-seat engine
│   │       │   ├── tables/      # Zones, floor layout, table states, QR token rotation
│   │       │   ├── menu/        # Categories, items, modifiers, instant 86 availability
│   │       │   ├── orders/      # Server-side pricing, order lifecycle, station routing
│   │       │   ├── requests/    # Guest request intake, deduplication, priority routing
│   │       │   ├── billing/     # Table folio, tax calc, bill split, payment webhooks
│   │       │   └── analytics/   # Footfall, turn time, prep time, SLA, revenue rollups
│   │       ├── realtime/        # WebSocket room management & event broadcaster
│   │       ├── adapters/
│   │       │   ├── db/          # Repository interfaces (Postgres / Firestore / in-memory)
│   │       │   ├── payments/    # Payment provider adapters (mock, UPI QR, card gateway)
│   │       │   └── notifications/ # Alert delivery adapters (in-app, sound, webhook)
│   │       └── jobs/            # SLA escalation watcher, stale session cleanup, rollups
│   │
│   └── vision/                  # Optional Python edge worker for entry/occupancy detection
│       └── src/
│           ├── detectors/       # Swappable person/headcount detector interface
│           ├── zones/           # Doorway tripwire, queue region, table-occupancy ROIs
│           ├── emitters/        # HMAC-signed webhook client with retry + local buffer
│           └── simulator/       # Synthetic footfall generator (no camera required)
│
└── infra/
    ├── docker/                  # Docker Compose & Dockerfiles for local/self-hosted runs
    ├── env/                     # Environment templates (local, staging, prod)
    └── scripts/                 # Seed data, table QR sheet generator, health checks
```
