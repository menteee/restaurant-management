# Data Model

Every core record includes `id`, `branchId`, `createdAt`, and `updatedAt` (ISO-8601 UTC) so the model works cleanly in both relational databases (PostgreSQL) and document stores (Firestore) and scales to multiple locations.

---

## 1. Entity Relationship Diagram

```mermaid
erDiagram
    BRANCH ||--o{ ZONE : contains
    ZONE ||--o{ TABLE : contains
    TABLE ||--o{ TABLE_SESSION : hosts
    TABLE_SESSION ||--o{ ORDER : places
    TABLE_SESSION ||--o{ SERVICE_REQUEST : raises
    TABLE_SESSION ||--o| BILL : settles
    ORDER ||--|{ ORDER_ITEM : contains
    MENU_CATEGORY ||--o{ MENU_ITEM : groups
    MENU_ITEM ||--o{ ORDER_ITEM : referenced_by
    ENTRY_EVENT }o--o| WAITLIST_ENTRY : may_create
    WAITLIST_ENTRY }o--o| TABLE : assigned_to
    STAFF_USER ||--o{ SERVICE_REQUEST : handles
```

---

## 2. Core Entities

### `Branch`
| Field | Type | Notes |
| :--- | :--- | :--- |
| `id` | string (UUID) | Primary key |
| `name` | string | Restaurant branch name |
| `currency` | string | ISO 4217 (e.g., `INR`, `USD`) |
| `taxRateBps` | integer | Basis points (e.g., `500` = 5.00% GST) |
| `timezone` | string | IANA timezone (e.g., `Asia/Kolkata`) |
| `settings` | json | Default SLA durations, auto-seat timeout, takeaway toggle |

### `Zone` & `Table`
- **`Zone`**: `id`, `branchId`, `name` (e.g., Indoor, Patio, Bar), `sortOrder`.
- **`Table`**: `id`, `branchId`, `zoneId`, `code` (`T1`, `T2`...), `capacity` (int), `state` (`AVAILABLE | RESERVED | OCCUPIED | BILL_REQUESTED | CLEANING | OUT_OF_SERVICE`), `qrSecretVersion` (int for token rotation), `currentSessionId` (nullable), `floorPosition` (`{ x, y, width, height, shape }`), `occupancyConfidence` (float, from vision sensor).

### `TableSession`
Represents one dining party's visit at a table.
- `id`, `branchId`, `tableId`, `partySize`, `source` (`VISION_AUTO | KIOSK | QR_DIRECT | STAFF`), `status` (`ACTIVE | BILLING | CLOSED`), `startedAt`, `endedAt`, `tokenHash`.

### `EntryEvent` (Entry Detection)
Anonymous event emitted by `services/vision`, IoT beam sensor, or `/kiosk`.
- `id`, `branchId`, `deviceId`, `direction` (`IN | OUT`), `partySize` (int), `zoneId` (nullable), `confidence` (0..1), `source` (`CAMERA_AI | IOT_SENSOR | KIOSK | MANUAL`), `detectedAt`.
- **Privacy note:** No faces, images, or personal identifiers are stored.

### `WaitlistEntry`
- `id`, `branchId`, `tokenNumber` (e.g., `W-104`), `partySize`, `guestLabel` (optional first name/alias), `contactChannel` (optional SMS/WhatsApp opt-in), `status` (`WAITING | CALLED | SEATED | EXPIRED | CANCELLED`), `assignedTableId` (nullable), `estimatedWaitMin`, `calledAt`.

### `MenuCategory` & `MenuItem`
- **`MenuCategory`**: `id`, `branchId`, `name`, `sortOrder`, `active`.
- **`MenuItem`**: `id`, `branchId`, `categoryId`, `name`, `description`, `priceMinor` (integer minor units, e.g., paise/cents), `station` (`HOT | COLD | GRILL | BAR | PASS`), `prepTimeMin`, `dietaryTags` (`VEG | VEGAN | GLUTEN_FREE | SPICY | CONTAINS_NUTS`), `modifierGroups` (json: size/addons/spice level), `isAvailable` (boolean, for instant 86), `imageUrl`, `sortOrder`.

### `Order` & `OrderItem`
- **`Order`**: `id`, `branchId`, `orderNumber` (display-friendly e.g. `#204`), `sessionId` (nullable for takeaway), `tableId` (nullable), `type` (`DINE_IN | TAKEAWAY`), `status` (`PENDING | ACCEPTED | PREPARING | READY | SERVED | COMPLETED | CANCELLED`), `notes`, `subtotalMinor`, `taxMinor`, `totalMinor`, `placedAt`, `readyAt`, `servedAt`.
- **`OrderItem`**: `id`, `orderId`, `menuItemId`, `nameSnapshot`, `unitPriceMinor`, `quantity`, `selectedModifiers` (json), `station`, `status` (`QUEUED | PREPARING | READY | SERVED | CANCELLED`), `specialInstructions`, `startedAt`, `readyAt`.

### `ServiceRequest` ("Raise Request")
- `id`, `branchId`, `tableId`, `sessionId`, `type` (`WATER | CUTLERY | NAPKINS | CLEAN_TABLE | BILL | ALLERGY_HELP | STAFF_ASSIST`), `priority` (`LOW | NORMAL | HIGH | URGENT`), `note` (optional short text), `status` (`OPEN | ACKNOWLEDGED | IN_PROGRESS | RESOLVED | ESCALATED | CANCELLED`), `assignedStaffId` (nullable), `slaDueAt`, `acknowledgedAt`, `resolvedAt`.

### `Bill` & `Payment`
- **`Bill`**: `id`, `branchId`, `sessionId`, `subtotalMinor`, `discountMinor`, `taxMinor`, `tipMinor`, `totalMinor`, `status` (`DRAFT | PENDING_PAYMENT | PAID | PARTIALLY_PAID | REFUNDED`), `splitMode` (`NONE | EQUAL | BY_ITEM`), `closedAt`.
- **`Payment`**: `id`, `billId`, `provider` (`MOCK | UPI_QR | CARD_GATEWAY | CASH`), `providerRef`, `amountMinor`, `status` (`INITIATED | SUCCEEDED | FAILED | REFUNDED`), `paidAt`.

### `StaffUser` & `AuditLog`
- **`StaffUser`**: `id`, `branchId`, `name`, `role` (`KITCHEN | RUNNER | MANAGER`), `pinHash` / `authUid`, `assignedStations` (array), `active`.
- **`AuditLog`**: `id`, `branchId`, `actorId`, `actorRole`, `action`, `targetType`, `targetId`, `metadata` (json), `timestamp`.

---

## 3. Critical Indexes

- `tables`: `(branchId, state, capacity)` — fast auto-seating lookup.
- `entry_events`: `(branchId, detectedAt DESC)` — footfall timeline & peak-hour rollups.
- `orders`: `(branchId, status, placedAt ASC)` — KDS and live display board queries.
- `order_items`: `(orderId)` and `(station, status)` — station-filtered KDS queues.
- `service_requests`: `(branchId, status, slaDueAt ASC)` — runner queue & escalation watcher.
- `waitlist_entries`: `(branchId, status, createdAt ASC)` — FIFO seating call order.
