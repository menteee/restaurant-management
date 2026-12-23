# Autonomous / Minimal-Staff Restaurant Management System

A modular restaurant operations platform designed to run dining rooms and kitchens with **minimal human staff** through automated entry detection, QR/kiosk self-ordering, live customer & kitchen displays, one-tap guest service requests, and priority-routed staff alerts.

## Core Capabilities

| Capability | Purpose |
| :--- | :--- |
| **Entry Detection & Auto-Seating** | Tracks doorway footfall, party size, and table occupancy via vision sensors/camera or kiosk check-in; auto-assigns tables and manages waitlists. |
| **Self-Service Ordering** | Guests scan a table QR (or use an entry kiosk) to browse, customize, filter, and submit orders straight to kitchen stations—no waiter required. |
| **Live Showing & Displays** | Real-time Kitchen Display System (KDS) per station, public order-status board (`Queued → Preparing → Ready → Served`), and auto-updating digital menu boards. |
| **Raise Request ("Digital Bell")** | One-tap guest requests (water, cutlery, cleaning, bill, staff assistance) routed to runners with priority levels and SLA escalation timers. |
| **Billing & Analytics** | Automated table folio, configurable tax (e.g., GST), bill splitting, QR/UPI/card checkout adapter, and minimal-staff performance metrics. |

## Documentation

- [System Architecture](docs/ARCHITECTURE.md) — Component topology, workflows, state machines, and scaling notes
- [Data Model](docs/DATA_MODEL.md) — Core entities, schema/collections, relationships, and indexes
- [API & Event Contracts](docs/EVENT_CONTRACTS.md) — REST endpoints, WebSocket channels, and vision webhook payloads
- [File Structure Guide](docs/FILE_STRUCTURE.md) — Responsibility map for every directory

## Quick Overview of the Monorepo

```text
apps/web          Unified React/Vite web frontend (guest, kiosk, kds, display, ops)
packages/shared   Shared TypeScript types, validation schemas, state machines, events
packages/ui       Reusable accessible UI components and display-mode shells
services/api      Core backend API, domain logic, realtime WebSocket hub, background jobs
services/vision   Optional Python edge worker for camera/sensor entry & occupancy events
infra/            Local Docker setup, environment templates, and helper scripts
```

## Database (PostgreSQL — ₹0 Free Setup)

The backend uses a normalized **PostgreSQL** schema (`services/api/src/adapters/db/postgres/`) with automatic versioned migrations, idempotent seeding, and ACID write-through persistence (while keeping `DB_ADAPTER=memory` available for zero-DB unit tests).

```bash
# Option A: Free local PostgreSQL via Docker
pnpm db:up          # starts postgres:16-alpine on localhost:5432
pnpm db:migrate     # runs versioned SQL migrations
pnpm db:seed        # seeds Rasoi Flow sample data (idempotent)

# Option B: Free cloud PostgreSQL (Neon / Supabase)
# Set DATABASE_URL="postgres://...?sslmode=require" in .env
```

## Status

All monorepo modules (`packages/shared`, `packages/ui`, `services/api`, `services/vision`, `apps/web`, and `infra`) are implemented with PostgreSQL persistence.

