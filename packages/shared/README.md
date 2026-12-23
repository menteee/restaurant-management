# Shared Domain Contracts (`packages/shared`)

Framework-agnostic TypeScript package imported by both `apps/web` and `services/api`.

## Structure

- `src/types/` — Core domain interfaces (`Branch`, `Table`, `Order`, `ServiceRequest`, `EntryEvent`, `Bill`)
- `src/schemas/` — Zod validation schemas for REST payloads and webhooks
- `src/state-machines/` — Allowed transitions for tables, orders, kitchen items, and service requests
- `src/events/` — WebSocket event names, rooms, and typed payload envelopes
- `src/config/` — Currency/tax helpers, station enums, and SLA default thresholds
