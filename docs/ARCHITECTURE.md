# System Architecture

## 1. Design Principles

1. **Zero-Waiter Default Path** — Every routine guest step (arrival → seating → ordering → status tracking → bill → exit) works without staff intervention; humans only handle exceptions, cooking, plating/running, and cleaning.
2. **Event-Driven Real-Time Sync** — A single source of truth broadcasts state transitions across guest phones, kiosks, kitchen screens, public status boards, and runner phones within seconds.
3. **Edge-Decoupled Vision** — Camera/sensor detection runs in a separate worker (`services/vision`) that emits anonymous count/occupancy events via signed webhooks. The core platform works identically with a simulator, IoT beam counter, or kiosk check-in.
4. **Adapter-Based Persistence & Payments** — Domain services depend on repository/provider interfaces (`adapters/db`, `adapters/payments`, `adapters/notifications`), allowing PostgreSQL + Redis, Firestore + Firebase Auth, or in-memory dev storage without rewriting business rules.
5. **Graceful Degradation** — Table QR ordering and KDS keep operating cleanly if the vision worker goes offline.

---

## 2. High-Level Component Diagram

```mermaid
flowchart LR
    subgraph Physical["Physical Dining Floor"]
        CAM["Doorway / Zone Camera\nor IoT Sensor"]
        KIOSK["Entry Kiosk\n(Tablet / Screen)"]
        QR["Table QR Code"]
        KDS["Kitchen Display\n(Station Screens)"]
        TV["Public Status & Menu\nDisplay Board"]
        RUNNER["Runner / Manager\nDevices"]
    end

    subgraph Edge["Edge Worker (Optional)"]
        VIS["services/vision\n(Detection + ROI + Simulator)"]
    end

    subgraph Platform["Core Platform"]
        WEB["apps/web\n(/guest, /kiosk, /kds, /display, /ops)"]
        API["services/api\n(REST + Domain Modules + Jobs)"]
        WS["Realtime Hub\n(WebSocket Rooms)"]
        DB[("Primary Store\n(Postgres or Firestore)")]
        CACHE[("Pub/Sub & Queue\n(Redis or Managed)")]
    end

    subgraph External["External Integrations"]
        PAY["Payment Provider\n(UPI QR / Card Webhook)"]
        NOTIF["Alert Channels\n(Web Push / Sound / Webhook)"]
    end

    CAM --> VIS
    VIS -- "Signed Webhook\n(entry/occupancy)" --> API
    KIOSK & QR & KDS & TV & RUNNER --> WEB
    WEB -- "REST / HTTPS" --> API
    WEB <-- "WebSocket" --> WS
    API --> DB
    API --> CACHE
    CACHE --> WS
    API <--> PAY
    API --> NOTIF
```

---

## 3. Core End-to-End Flows

### A. Entry Detection & Auto-Seating
```mermaid
sequenceDiagram
    participant Sensor as Vision Worker / Kiosk
    participant API as services/api (entry + tables)
    participant DB as Database
    participant Display as Display / Ops UI

    Sensor->>API: POST /v1/entry/events (partySize, direction, confidence)
    API->>DB: Log EntryEvent + update current headcount
    API->>DB: Query smallest AVAILABLE table >= partySize
    alt Table available
        API->>DB: Reserve table (state: RESERVED -> OCCUPIED on check-in)
        API-->>Display: Emit table.updated + entry.detected
        API-->>Sensor: Return tableNumber + ephemeral QR session token
    else Restaurant full
        API->>DB: Add party to WaitlistQueue with ETA estimate
        API-->>Display: Emit waitlist.updated
        API-->>Sensor: Return queueToken + estimatedWaitMinutes
    end
```

### B. Self-Service Ordering & Live Kitchen Display ("Showing")
1. Guest scans table QR (contains signed table token) → opens `/guest?t=...`.
2. Guest browses available menu (auto-hides `86'd` / out-of-stock items) and submits order.
3. `orders` module validates prices, computes tax, creates `Order` + per-station `OrderItem` rows, and routes items to `HOT`, `COLD`, `GRILL`, `BAR`, or `PASS`.
4. Realtime hub pushes:
   - `order.created` → relevant **KDS station screens** (`station:<id>`)
   - `order.status_changed` → **Guest tracker** (`table:<id>`) and **Public Status Board** (`display:status`)
5. Kitchen taps **Start → Ready → Bump**. When all items in an order are `READY`, a single runner notification fires to pick up from the pass and deliver to the table.

### C. Raise Request & SLA Escalation (Minimal-Staff Routing)
1. Guest taps a quick action in `/guest` (e.g., **Water**, **Cutlery**, **Clean Table**, **Bill**, **Allergy / Urgent Help**).
2. `requests` module deduplicates active identical requests for the same table, assigns priority (`LOW` / `NORMAL` / `HIGH` / `URGENT`), and sets an SLA deadline (e.g., 2 min for urgent, 5 min for water/cutlery).
3. Realtime hub broadcasts `request.created` to `ops:runners`.
4. Background job (`jobs/escalation.watcher`) monitors open requests; unacknowledged requests past SLA escalate visually/audibly to `ops:managers`.
5. Runner claims (`ACKNOWLEDGED`) and marks `RESOLVED`; resolution time is recorded in analytics.

---

## 4. Domain State Machines

### Table Lifecycle
```mermaid
stateDiagram-v2
    [*] --> AVAILABLE
    AVAILABLE --> RESERVED: auto-seat / waitlist call
    AVAILABLE --> OCCUPIED: direct QR scan / walk-in
    RESERVED --> OCCUPIED: guest seated (vision or confirm)
    RESERVED --> AVAILABLE: no-show timeout
    OCCUPIED --> BILL_REQUESTED: guest requests bill
    BILL_REQUESTED --> CLEANING: payment confirmed / exit detected
    OCCUPIED --> CLEANING: exit detected + zero balance
    CLEANING --> AVAILABLE: runner marks clean
    AVAILABLE --> OUT_OF_SERVICE: manager blocks table
    OUT_OF_SERVICE --> AVAILABLE: manager unblocks table
```

### Order Lifecycle
`PENDING → ACCEPTED → PREPARING → READY → SERVED → COMPLETED` (or `CANCELLED` before `PREPARING` without manager override).

### Service Request Lifecycle
`OPEN → ACKNOWLEDGED → IN_PROGRESS → RESOLVED` (or `ESCALATED` when SLA breached, or `CANCELLED` by guest/manager).

---

## 5. Multi-Surface Frontend Routes (`apps/web`)

| Route | Audience | Auth Model | Primary Function |
| :--- | :--- | :--- | :--- |
| `/guest` | Seated diners | Signed table session JWT (from QR) | Menu, ordering, live tracker, raise request, pay bill |
| `/kiosk` | Walk-in guests | Device kiosk key | Entry check-in, auto table assignment, waitlist token, takeaway order |
| `/kds` | Kitchen staff | Staff PIN / device token (`KITCHEN`) | Station-filtered prep tickets, elapsed timers, bump controls |
| `/display` | Dining floor / pickup | Read-only display token | Digital menu board + live `Preparing / Ready` order numbers |
| `/ops` | Runners & managers | Staff RBAC (`RUNNER` / `MANAGER`) | Request alert queue, floor map, menu/86 controls, analytics, billing |

---

## 6. Deployment & Scaling Topology

- **Local Dev:** `docker-compose` (Postgres + Redis + API + Vision Simulator) + Vite dev server.
- **Single-Location Production (Recommended Start):**
  - `apps/web`: Static SPA on CDN (Firebase Hosting / Cloudflare Pages / Vercel)
  - `services/api`: Containerized Node.js service (Cloud Run / Fly.io / VPS)
  - Database: Managed PostgreSQL **or** Cloud Firestore (via `adapters/db`)
  - `services/vision`: Runs on a local mini-PC / Jetson / Raspberry Pi on the restaurant LAN so raw video **never leaves the premises**—only anonymous counts and table occupancy booleans are sent over HTTPS.
- **Multi-Branch Ready:** Every core entity carries a `branchId` field so one deployment can manage multiple locations without schema rework.

---

## 7. Security & Privacy Guardrails

- **No raw video storage:** `services/vision` processes frames in memory and discards them; only structured counts (`partySize`, `confidence`, `zoneId`) leave the edge device.
- **Signed Table Tokens:** QR codes carry rotating/session-scoped tokens rather than raw guessable table IDs so remote users cannot spoof table orders or raise fake requests.
- **Device & Webhook HMAC:** Vision webhooks and kiosks authenticate with HMAC-SHA256 signatures + timestamp replay window.
- **Server-Side Pricing:** Order totals, discounts, and taxes are always calculated on the server from catalog prices, never trusted from client payloads.
- **Role-Based Access:** Strict separation between `GUEST`, `KIOSK`, `DISPLAY`, `KITCHEN`, `RUNNER`, and `MANAGER` permissions.
