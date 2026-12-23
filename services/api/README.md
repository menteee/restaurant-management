# Backend API (`services/api`)

Core Node.js + TypeScript REST API, real-time WebSocket hub, and background job runner.

## Structure

- `src/config/` — Environment loading, logger, CORS, and rate-limit policies
- `src/modules/` — Domain vertical slices:
  - `auth/` — Staff RBAC (`KITCHEN`, `RUNNER`, `MANAGER`) and guest table session JWTs
  - `entry/` — Entry event ingestion, occupancy tracking, auto-seating, waitlist queue
  - `tables/` — Floor zones, table state transitions, QR token rotation
  - `menu/` — Categories, items, modifier groups, instant `isAvailable` (86) control
  - `orders/` — Server-side pricing, order lifecycle, station routing, ETA computation
  - `requests/` — Guest service requests, deduplication, priority routing, resolution tracking
  - `billing/` — Table folio, tax calculation, bill split, payment webhook settlement
  - `analytics/` — Footfall, table turn time, prep time, request SLA, revenue rollups
- `src/realtime/` — WebSocket room management (`table:*`, `station:*`, `display:*`, `ops:*`)
- `src/adapters/` — Swappable infrastructure interfaces (`db`, `payments`, `notifications`)
- `src/jobs/` — SLA escalation watcher, stale session cleanup, daily analytics rollups
