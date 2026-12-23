# API & Real-Time Event Contracts

Base API prefix: `/v1`  
Authentication:
- **Guest (`/guest`)**: `Authorization: Bearer <tableSessionJwt>`
- **Staff (`/ops`, `/kds`)**: `Authorization: Bearer <staffJwt>`
- **Kiosk / Display**: `X-Device-Key: <deviceKey>`
- **Vision Worker**: `X-Signature-256: <hmacSha256(timestamp + "." + body)>` + `X-Timestamp`

---

## 1. REST Endpoints Overview

### Entry Detection & Waitlist
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/entry/events` | Vision HMAC / Kiosk | Record entry/exit event; returns occupancy delta & optional auto-seat result |
| `GET` | `/v1/entry/occupancy` | Staff / Kiosk / Display | Current headcount, capacity utilization, wait estimate |
| `POST` | `/v1/waitlist` | Kiosk / Public | Join waitlist queue; returns token number & ETA |
| `POST` | `/v1/waitlist/:id/call` | Staff | Call next party and reserve table |
| `PATCH` | `/v1/waitlist/:id` | Staff / Kiosk | Update waitlist status (`SEATED`, `CANCELLED`, `EXPIRED`) |

### Tables & Sessions
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/tables` | Staff / Kiosk | List tables with zone, capacity, state, and active session summary |
| `POST` | `/v1/tables/sessions/qr` | Public (QR token) | Exchange signed QR token for an active guest `tableSessionJwt` |
| `PATCH` | `/v1/tables/:id/state` | Staff | Transition table state (`CLEANING -> AVAILABLE`, `OUT_OF_SERVICE`, etc.) |
| `POST` | `/v1/tables/:id/rotate-qr` | Manager | Invalidate old table QR codes and issue new version |

### Menu
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/menu` | Public / Guest / Display | Full categorized menu with availability and modifiers |
| `POST` | `/v1/menu/items` | Manager | Create menu item |
| `PATCH` | `/v1/menu/items/:id` | Manager / Kitchen | Update price, details, or instant `isAvailable` (86) flag |

### Orders & KDS
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/orders` | Guest / Kiosk | Submit new order; server computes totals and routes items to stations |
| `GET` | `/v1/orders` | Staff / Display | Filter by `status`, `station`, `tableId`, or `sessionId` |
| `GET` | `/v1/orders/:id` | Guest (own) / Staff | Order details and per-item status |
| `PATCH` | `/v1/orders/:id/items/:itemId/status` | Kitchen / Manager | Move item (`QUEUED -> PREPARING -> READY -> SERVED`) |
| `POST` | `/v1/orders/:id/cancel` | Guest (if `PENDING`) / Manager | Cancel order with reason |

### Raise Request ("Digital Bell")
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/requests` | Guest | Create service request (`WATER`, `CUTLERY`, `CLEAN_TABLE`, `BILL`, `ALLERGY_HELP`, etc.) |
| `GET` | `/v1/requests` | Staff | Active request queue sorted by priority and SLA deadline |
| `PATCH` | `/v1/requests/:id/claim` | Runner / Manager | Acknowledge request and assign to acting staff member |
| `PATCH` | `/v1/requests/:id/resolve` | Runner / Manager | Close request and log resolution duration |

### Billing & Analytics
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/bills/session/:sessionId` | Guest (own) / Staff | Fetch itemized bill with tax breakdown |
| `POST` | `/v1/bills/:id/pay` | Guest / Kiosk | Initiate payment (`UPI_QR`, `CARD_GATEWAY`, `MOCK`) |
| `POST` | `/v1/payments/webhooks/:provider` | Provider HMAC | Confirm asynchronous payment settlement |
| `GET` | `/v1/analytics/summary` | Manager | Footfall, avg table turn time, prep time, request SLA, revenue |

---

## 2. WebSocket Event Envelope

All real-time messages share one envelope defined in `packages/shared/src/events/`:

```json
{
  "event": "order.status_changed",
  "version": 1,
  "branchId": "branch_01",
  "emittedAt": "2026-12-23T05:10:00.000Z",
  "correlationId": "req_abc123",
  "payload": {}
}
```

### Broadcast Rooms

| Room Pattern | Subscribers | Events Received |
| :--- | :--- | :--- |
| `table:<tableId>` | Guest devices seated at table | `order.created`, `order.status_changed`, `request.updated`, `bill.updated`, `table.updated` |
| `station:<station>` | Kitchen Display System screens | `order.created`, `order.item_updated`, `order.cancelled`, `menu.availability_changed` |
| `display:status` | Public order-status TV | `order.status_changed`, `waitlist.updated` |
| `display:menu` | Digital menu boards | `menu.updated`, `menu.availability_changed` |
| `ops:runners` | Floor runners | `request.created`, `request.escalated`, `order.ready_for_pickup`, `table.needs_cleaning` |
| `ops:managers` | Manager dashboard | All operational, entry, SLA escalation, and payment events |

---

## 3. Vision Worker Webhook Payload

`POST /v1/entry/events`

```json
{
  "deviceId": "cam_entrance_01",
  "direction": "IN",
  "partySize": 3,
  "zoneId": "zone_main_entrance",
  "confidence": 0.94,
  "source": "CAMERA_AI",
  "detectedAt": "2026-12-23T05:10:00.000Z"
}
```

Idempotency: Include `X-Event-Id` header so retried deliveries after brief LAN drops are ignored safely.
