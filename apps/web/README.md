# Web Frontend (`apps/web`)

Unified React + Vite + TypeScript frontend serving five role-specific surfaces:

- `/guest` — QR/table self-ordering, live order status tracker, raise request ("digital bell"), bill & checkout
- `/kiosk` — Walk-in check-in, camera/sensor occupancy preview, auto table assignment, waitlist token
- `/kds` — Kitchen Display System filtered by prep station (`HOT`, `COLD`, `GRILL`, `BAR`, `PASS`)
- `/display` — Digital menu board and public `Preparing → Ready` order status screen
- `/ops` — Runner alert queue, floor map, menu/86 controls, billing, and analytics

## Structure

- `src/app/` — App shell, routes, providers, and auth/session guards
- `src/features/` — Vertical slices per restaurant workflow
- `src/lib/` — Typed API client, WebSocket client, offline helpers
- `src/styles/` — Design tokens and surface themes (light guest UI, high-contrast dark KDS/display UI)
