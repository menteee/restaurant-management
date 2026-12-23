export interface Migration {
  version: string;
  description: string;
  sql: string;
}

export const POSTGRES_MIGRATIONS: readonly Migration[] = [
  {
    version: '001_initial_schema',
    description: 'Core relational schema for branches, floor tables, entry events, menu, orders, requests, billing, staff, and audit logs',
    sql: `
CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  tax_rate_bps INTEGER NOT NULL DEFAULT 500,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  settings JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS branch_counters (
  branch_id TEXT PRIMARY KEY REFERENCES branches(id) ON DELETE CASCADE,
  next_order_seq INTEGER NOT NULL DEFAULT 201,
  next_waitlist_seq INTEGER NOT NULL DEFAULT 101,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zones (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS tables (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  state TEXT NOT NULL CHECK (state IN ('AVAILABLE', 'RESERVED', 'OCCUPIED', 'BILL_REQUESTED', 'CLEANING', 'OUT_OF_SERVICE')),
  qr_secret_version INTEGER NOT NULL DEFAULT 1,
  current_session_id TEXT,
  floor_position JSONB NOT NULL,
  occupancy_confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
  last_state_changed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE (branch_id, code)
);

CREATE TABLE IF NOT EXISTS table_sessions (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  party_size INTEGER NOT NULL CHECK (party_size > 0),
  source TEXT NOT NULL CHECK (source IN ('VISION_AUTO', 'KIOSK', 'QR_DIRECT', 'STAFF')),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'BILLING', 'CLOSED')),
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  token_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS waitlist_entries (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  token_number TEXT NOT NULL,
  party_size INTEGER NOT NULL CHECK (party_size > 0),
  guest_label TEXT,
  contact_channel TEXT,
  status TEXT NOT NULL CHECK (status IN ('WAITING', 'CALLED', 'SEATED', 'EXPIRED', 'CANCELLED')),
  assigned_table_id TEXT REFERENCES tables(id) ON DELETE SET NULL,
  estimated_wait_min INTEGER NOT NULL DEFAULT 10,
  called_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS entry_events (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
  party_size INTEGER NOT NULL CHECK (party_size > 0),
  zone_id TEXT REFERENCES zones(id) ON DELETE SET NULL,
  confidence DOUBLE PRECISION NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  source TEXT NOT NULL CHECK (source IN ('CAMERA_AI', 'IOT_SENSOR', 'KIOSK', 'MANUAL')),
  detected_at TIMESTAMPTZ NOT NULL,
  assigned_table_id TEXT REFERENCES tables(id) ON DELETE SET NULL,
  waitlist_id TEXT REFERENCES waitlist_entries(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS processed_event_ids (
  event_id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS menu_categories (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 1,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_items (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES menu_categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  station TEXT NOT NULL CHECK (station IN ('HOT', 'COLD', 'GRILL', 'BAR', 'PASS')),
  prep_time_min INTEGER NOT NULL DEFAULT 10,
  dietary_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  modifier_groups JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  order_number TEXT NOT NULL,
  session_id TEXT REFERENCES table_sessions(id) ON DELETE SET NULL,
  table_id TEXT REFERENCES tables(id) ON DELETE SET NULL,
  table_code TEXT,
  type TEXT NOT NULL CHECK (type IN ('DINE_IN', 'TAKEAWAY')),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED')),
  notes TEXT,
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  placed_at TIMESTAMPTZ NOT NULL,
  estimated_ready_at TIMESTAMPTZ NOT NULL,
  ready_at TIMESTAMPTZ,
  served_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id TEXT NOT NULL,
  name_snapshot TEXT NOT NULL,
  unit_price_minor INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  selected_modifiers JSONB NOT NULL DEFAULT '[]'::jsonb,
  station TEXT NOT NULL CHECK (station IN ('HOT', 'COLD', 'GRILL', 'BAR', 'PASS')),
  status TEXT NOT NULL CHECK (status IN ('QUEUED', 'PREPARING', 'READY', 'SERVED', 'CANCELLED')),
  special_instructions TEXT,
  started_at TIMESTAMPTZ,
  ready_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS service_requests (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  table_code TEXT NOT NULL,
  session_id TEXT REFERENCES table_sessions(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('WATER', 'CUTLERY', 'NAPKINS', 'CLEAN_TABLE', 'BILL', 'ALLERGY_HELP', 'STAFF_ASSIST')),
  priority TEXT NOT NULL CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED', 'ESCALATED', 'CANCELLED')),
  assigned_staff_id TEXT,
  assigned_staff_name TEXT,
  sla_due_at TIMESTAMPTZ NOT NULL,
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  escalated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  table_code TEXT NOT NULL,
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  tip_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  paid_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PENDING_PAYMENT', 'PAID', 'PARTIALLY_PAID', 'REFUNDED')),
  split_mode TEXT NOT NULL CHECK (split_mode IN ('NONE', 'EQUAL', 'BY_ITEM')),
  line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('MOCK', 'UPI_QR', 'CARD_GATEWAY', 'CASH')),
  provider_ref TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  status TEXT NOT NULL CHECK (status IN ('INITIATED', 'SUCCEEDED', 'FAILED', 'REFUNDED')),
  upi_intent_url TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS staff_users (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('KITCHEN', 'RUNNER', 'MANAGER')),
  assigned_stations JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  pin_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  timestamp TIMESTAMPTZ NOT NULL
);

-- Critical indexes from docs/DATA_MODEL.md
CREATE INDEX IF NOT EXISTS idx_tables_autoseat ON tables (branch_id, state, capacity);
CREATE INDEX IF NOT EXISTS idx_entry_events_timeline ON entry_events (branch_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_kds ON orders (branch_id, status, placed_at ASC);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_station ON order_items (station, status);
CREATE INDEX IF NOT EXISTS idx_requests_queue ON service_requests (branch_id, status, sla_due_at ASC);
CREATE INDEX IF NOT EXISTS idx_waitlist_fifo ON waitlist_entries (branch_id, status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_bills_session ON bills (session_id);
CREATE INDEX IF NOT EXISTS idx_payments_bill ON payments (bill_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_time ON audit_logs (branch_id, timestamp DESC);
`,
  },
];
