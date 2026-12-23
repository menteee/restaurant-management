import pg from 'pg';
import type {
  AuditLog,
  Bill,
  Branch,
  EntryEvent,
  MenuCategory,
  MenuItem,
  Order,
  OrderItem,
  Payment,
  ServiceRequest,
  Table,
  TableSession,
  WaitlistEntry,
  Zone,
} from '@rms/shared';
import { createSeededMemoryStore } from '../memory.js';
import type { DataStore, StaffCredentialRecord } from '../types.js';
import { POSTGRES_MIGRATIONS } from './migrations.js';

const { Pool } = pg;

export interface PostgresPoolConfig {
  databaseUrl: string;
  ssl?: boolean;
  branchId: string;
  autoMigrate?: boolean;
}

export interface PostgresStoreHandle {
  pool: pg.Pool;
  store: DataStore;
  flush: () => Promise<void>;
  healthCheck: () => Promise<{ ok: boolean; latencyMs: number; appliedMigrations: number }>;
  close: () => Promise<void>;
}

function iso(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function createPool(databaseUrl: string, ssl = false): pg.Pool {
  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
    ...(ssl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

export async function runPostgresMigrations(pool: pg.Pool): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    const existingRes = await client.query<{ version: string }>('SELECT version FROM schema_migrations');
    const existing = new Set(existingRes.rows.map((r) => r.version));

    for (const migration of POSTGRES_MIGRATIONS) {
      if (existing.has(migration.version)) continue;
      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query(
          'INSERT INTO schema_migrations (version, description) VALUES ($1, $2)',
          [migration.version, migration.description],
        );
        await client.query('COMMIT');
        applied.push(migration.version);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    client.release();
  }
  return applied;
}

class Fingerprinter {
  private readonly hashes = new Map<string, string>();

  changed(key: string, payload: unknown): boolean {
    const serialized = JSON.stringify(payload);
    if (this.hashes.get(key) === serialized) return false;
    this.hashes.set(key, serialized);
    return true;
  }

  seed(key: string, payload: unknown): void {
    this.hashes.set(key, JSON.stringify(payload));
  }
}

export async function persistDataStoreToPostgres(
  pool: pg.Pool,
  store: DataStore,
  fp?: Fingerprinter,
): Promise<number> {
  const client = await pool.connect();
  let writes = 0;
  const shouldWrite = (key: string, obj: unknown) => (fp ? fp.changed(key, obj) : true);

  try {
    await client.query('BEGIN');

    // 1. Branch
    if (shouldWrite(`branch:${store.branch.id}`, store.branch)) {
      const b = store.branch;
      await client.query(
        `INSERT INTO branches (id, branch_id, name, currency, tax_rate_bps, timezone, settings, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           currency = EXCLUDED.currency,
           tax_rate_bps = EXCLUDED.tax_rate_bps,
           timezone = EXCLUDED.timezone,
           settings = EXCLUDED.settings,
           updated_at = EXCLUDED.updated_at`,
        [b.id, b.branchId, b.name, b.currency, b.taxRateBps, b.timezone, JSON.stringify(b.settings), b.createdAt, b.updatedAt],
      );
      writes += 1;
    }

    // 2. Counters
    const counters = { nextOrderSeq: store.nextOrderSeq, nextWaitlistSeq: store.nextWaitlistSeq };
    if (shouldWrite(`counters:${store.branch.id}`, counters)) {
      await client.query(
        `INSERT INTO branch_counters (branch_id, next_order_seq, next_waitlist_seq, updated_at)
         VALUES ($1,$2,$3,NOW())
         ON CONFLICT (branch_id) DO UPDATE SET
           next_order_seq = GREATEST(branch_counters.next_order_seq, EXCLUDED.next_order_seq),
           next_waitlist_seq = GREATEST(branch_counters.next_waitlist_seq, EXCLUDED.next_waitlist_seq),
           updated_at = NOW()`,
        [store.branch.id, store.nextOrderSeq, store.nextWaitlistSeq],
      );
      writes += 1;
    }

    // 3. Zones
    for (const z of store.zones.values()) {
      if (!shouldWrite(`zone:${z.id}`, z)) continue;
      await client.query(
        `INSERT INTO zones (id, branch_id, name, sort_order, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name, sort_order = EXCLUDED.sort_order, updated_at = EXCLUDED.updated_at`,
        [z.id, z.branchId, z.name, z.sortOrder, z.createdAt, z.updatedAt],
      );
      writes += 1;
    }

    // 4. Tables
    for (const t of store.tables.values()) {
      if (!shouldWrite(`table:${t.id}`, t)) continue;
      await client.query(
        `INSERT INTO tables (id, branch_id, zone_id, code, capacity, state, qr_secret_version, current_session_id, floor_position, occupancy_confidence, last_state_changed_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13)
         ON CONFLICT (id) DO UPDATE SET
           zone_id = EXCLUDED.zone_id,
           code = EXCLUDED.code,
           capacity = EXCLUDED.capacity,
           state = EXCLUDED.state,
           qr_secret_version = EXCLUDED.qr_secret_version,
           current_session_id = EXCLUDED.current_session_id,
           floor_position = EXCLUDED.floor_position,
           occupancy_confidence = EXCLUDED.occupancy_confidence,
           last_state_changed_at = EXCLUDED.last_state_changed_at,
           updated_at = EXCLUDED.updated_at`,
        [
          t.id, t.branchId, t.zoneId, t.code, t.capacity, t.state,
          t.qrSecretVersion, t.currentSessionId, JSON.stringify(t.floorPosition),
          t.occupancyConfidence, t.lastStateChangedAt, t.createdAt, t.updatedAt,
        ],
      );
      writes += 1;
    }

    // 5. Table Sessions
    for (const s of store.sessions.values()) {
      if (!shouldWrite(`session:${s.id}`, s)) continue;
      await client.query(
        `INSERT INTO table_sessions (id, branch_id, table_id, party_size, source, status, started_at, ended_at, token_hash, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           party_size = EXCLUDED.party_size,
           status = EXCLUDED.status,
           ended_at = EXCLUDED.ended_at,
           updated_at = EXCLUDED.updated_at`,
        [s.id, s.branchId, s.tableId, s.partySize, s.source, s.status, s.startedAt, s.endedAt, s.tokenHash, s.createdAt, s.updatedAt],
      );
      writes += 1;
    }

    // 6. Waitlist
    for (const w of store.waitlist.values()) {
      if (!shouldWrite(`waitlist:${w.id}`, w)) continue;
      await client.query(
        `INSERT INTO waitlist_entries (id, branch_id, token_number, party_size, guest_label, contact_channel, status, assigned_table_id, estimated_wait_min, called_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           assigned_table_id = EXCLUDED.assigned_table_id,
           estimated_wait_min = EXCLUDED.estimated_wait_min,
           called_at = EXCLUDED.called_at,
           updated_at = EXCLUDED.updated_at`,
        [
          w.id, w.branchId, w.tokenNumber, w.partySize, w.guestLabel, w.contactChannel,
          w.status, w.assignedTableId, w.estimatedWaitMin, w.calledAt, w.createdAt, w.updatedAt,
        ],
      );
      writes += 1;
    }

    // 7. Entry Events (insert-only)
    for (const ev of store.entryEvents) {
      if (!shouldWrite(`entry:${ev.id}`, ev)) continue;
      await client.query(
        `INSERT INTO entry_events (id, branch_id, device_id, direction, party_size, zone_id, confidence, source, detected_at, assigned_table_id, waitlist_id, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (id) DO NOTHING`,
        [
          ev.id, ev.branchId, ev.deviceId, ev.direction, ev.partySize, ev.zoneId,
          ev.confidence, ev.source, ev.detectedAt, ev.assignedTableId, ev.waitlistId,
          ev.createdAt, ev.updatedAt,
        ],
      );
      writes += 1;
    }

    // 8. Processed idempotency IDs
    for (const eventId of store.processedEventIds) {
      if (!shouldWrite(`proc:${eventId}`, true)) continue;
      await client.query(
        `INSERT INTO processed_event_ids (event_id, branch_id) VALUES ($1,$2) ON CONFLICT (event_id) DO NOTHING`,
        [eventId, store.branch.id],
      );
      writes += 1;
    }

    // 9. Menu Categories
    for (const c of store.categories.values()) {
      if (!shouldWrite(`cat:${c.id}`, c)) continue;
      await client.query(
        `INSERT INTO menu_categories (id, branch_id, name, description, sort_order, active, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name, description = EXCLUDED.description, sort_order = EXCLUDED.sort_order,
           active = EXCLUDED.active, updated_at = EXCLUDED.updated_at`,
        [c.id, c.branchId, c.name, c.description, c.sortOrder, c.active, c.createdAt, c.updatedAt],
      );
      writes += 1;
    }

    // 10. Menu Items
    for (const m of store.menuItems.values()) {
      if (!shouldWrite(`menu:${m.id}`, m)) continue;
      await client.query(
        `INSERT INTO menu_items (id, branch_id, category_id, name, description, price_minor, station, prep_time_min, dietary_tags, modifier_groups, is_available, image_url, sort_order, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15)
         ON CONFLICT (id) DO UPDATE SET
           category_id = EXCLUDED.category_id,
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           price_minor = EXCLUDED.price_minor,
           station = EXCLUDED.station,
           prep_time_min = EXCLUDED.prep_time_min,
           dietary_tags = EXCLUDED.dietary_tags,
           modifier_groups = EXCLUDED.modifier_groups,
           is_available = EXCLUDED.is_available,
           image_url = EXCLUDED.image_url,
           sort_order = EXCLUDED.sort_order,
           updated_at = EXCLUDED.updated_at`,
        [
          m.id, m.branchId, m.categoryId, m.name, m.description, m.priceMinor,
          m.station, m.prepTimeMin, JSON.stringify(m.dietaryTags), JSON.stringify(m.modifierGroups),
          m.isAvailable, m.imageUrl, m.sortOrder, m.createdAt, m.updatedAt,
        ],
      );
      writes += 1;
    }

    // 11. Orders + Order Items
    for (const o of store.orders.values()) {
      if (!shouldWrite(`order:${o.id}`, o)) continue;
      await client.query(
        `INSERT INTO orders (id, branch_id, order_number, session_id, table_id, table_code, type, status, notes, subtotal_minor, tax_minor, total_minor, placed_at, estimated_ready_at, ready_at, served_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           notes = EXCLUDED.notes,
           subtotal_minor = EXCLUDED.subtotal_minor,
           tax_minor = EXCLUDED.tax_minor,
           total_minor = EXCLUDED.total_minor,
           ready_at = EXCLUDED.ready_at,
           served_at = EXCLUDED.served_at,
           updated_at = EXCLUDED.updated_at`,
        [
          o.id, o.branchId, o.orderNumber, o.sessionId, o.tableId, o.tableCode,
          o.type, o.status, o.notes, o.subtotalMinor, o.taxMinor, o.totalMinor,
          o.placedAt, o.estimatedReadyAt, o.readyAt, o.servedAt, o.createdAt, o.updatedAt,
        ],
      );
      for (const i of o.items) {
        await client.query(
          `INSERT INTO order_items (id, order_id, menu_item_id, name_snapshot, unit_price_minor, quantity, selected_modifiers, station, status, special_instructions, started_at, ready_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12)
           ON CONFLICT (id) DO UPDATE SET
             status = EXCLUDED.status,
             started_at = EXCLUDED.started_at,
             ready_at = EXCLUDED.ready_at`,
          [
            i.id, i.orderId, i.menuItemId, i.nameSnapshot, i.unitPriceMinor, i.quantity,
            JSON.stringify(i.selectedModifiers), i.station, i.status, i.specialInstructions,
            i.startedAt, i.readyAt,
          ],
        );
      }
      writes += 1;
    }

    // 12. Service Requests
    for (const r of store.requests.values()) {
      if (!shouldWrite(`req:${r.id}`, r)) continue;
      await client.query(
        `INSERT INTO service_requests (id, branch_id, table_id, table_code, session_id, type, priority, note, status, assigned_staff_id, assigned_staff_name, sla_due_at, acknowledged_at, resolved_at, escalated_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           assigned_staff_id = EXCLUDED.assigned_staff_id,
           assigned_staff_name = EXCLUDED.assigned_staff_name,
           acknowledged_at = EXCLUDED.acknowledged_at,
           resolved_at = EXCLUDED.resolved_at,
           escalated_at = EXCLUDED.escalated_at,
           updated_at = EXCLUDED.updated_at`,
        [
          r.id, r.branchId, r.tableId, r.tableCode, r.sessionId, r.type, r.priority,
          r.note, r.status, r.assignedStaffId, r.assignedStaffName, r.slaDueAt,
          r.acknowledgedAt, r.resolvedAt, r.escalatedAt, r.createdAt, r.updatedAt,
        ],
      );
      writes += 1;
    }

    // 13. Bills
    for (const b of store.bills.values()) {
      if (!shouldWrite(`bill:${b.id}`, b)) continue;
      await client.query(
        `INSERT INTO bills (id, branch_id, session_id, table_id, table_code, subtotal_minor, discount_minor, tax_minor, tip_minor, total_minor, paid_minor, status, split_mode, line_items, closed_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17)
         ON CONFLICT (id) DO UPDATE SET
           subtotal_minor = EXCLUDED.subtotal_minor,
           discount_minor = EXCLUDED.discount_minor,
           tax_minor = EXCLUDED.tax_minor,
           tip_minor = EXCLUDED.tip_minor,
           total_minor = EXCLUDED.total_minor,
           paid_minor = EXCLUDED.paid_minor,
           status = EXCLUDED.status,
           split_mode = EXCLUDED.split_mode,
           line_items = EXCLUDED.line_items,
           closed_at = EXCLUDED.closed_at,
           updated_at = EXCLUDED.updated_at`,
        [
          b.id, b.branchId, b.sessionId, b.tableId, b.tableCode, b.subtotalMinor,
          b.discountMinor, b.taxMinor, b.tipMinor, b.totalMinor, b.paidMinor,
          b.status, b.splitMode, JSON.stringify(b.lineItems), b.closedAt, b.createdAt, b.updatedAt,
        ],
      );
      writes += 1;
    }

    // 14. Payments
    for (const p of store.payments.values()) {
      if (!shouldWrite(`pay:${p.id}`, p)) continue;
      await client.query(
        `INSERT INTO payments (id, branch_id, bill_id, provider, provider_ref, amount_minor, status, upi_intent_url, paid_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           paid_at = EXCLUDED.paid_at,
           updated_at = EXCLUDED.updated_at`,
        [
          p.id, p.branchId, p.billId, p.provider, p.providerRef, p.amountMinor,
          p.status, p.upiIntentUrl, p.paidAt, p.createdAt, p.updatedAt,
        ],
      );
      writes += 1;
    }

    // 15. Staff Users
    for (const st of store.staff.values()) {
      if (!shouldWrite(`staff:${st.id}`, st)) continue;
      await client.query(
        `INSERT INTO staff_users (id, branch_id, name, role, assigned_stations, active, pin_hash, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name, role = EXCLUDED.role, assigned_stations = EXCLUDED.assigned_stations,
           active = EXCLUDED.active, pin_hash = EXCLUDED.pin_hash, updated_at = EXCLUDED.updated_at`,
        [st.id, st.branchId, st.name, st.role, JSON.stringify(st.assignedStations), st.active, st.pinHash, st.createdAt, st.updatedAt],
      );
      writes += 1;
    }

    // 16. Audit Logs (insert-only)
    for (const a of store.auditLogs) {
      if (!shouldWrite(`aud:${a.id}`, a)) continue;
      await client.query(
        `INSERT INTO audit_logs (id, branch_id, actor_id, actor_role, action, target_type, target_id, metadata, timestamp)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)
         ON CONFLICT (id) DO NOTHING`,
        [a.id, a.branchId, a.actorId, a.actorRole, a.action, a.targetType, a.targetId, JSON.stringify(a.metadata), a.timestamp],
      );
      writes += 1;
    }

    await client.query('COMMIT');
    return writes;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function seedBranchIfEmpty(pool: pg.Pool, branchId: string): Promise<boolean> {
  const check = await pool.query('SELECT id FROM branches WHERE id = $1', [branchId]);
  if (check.rowCount && check.rowCount > 0) return false;
  const seed = createSeededMemoryStore(branchId);
  await persistDataStoreToPostgres(pool, seed);
  return true;
}

export async function loadDataStoreFromPostgres(
  pool: pg.Pool,
  branchId: string,
  fp?: Fingerprinter,
): Promise<DataStore> {
  const [
    branchRes,
    countersRes,
    zonesRes,
    tablesRes,
    sessionsRes,
    waitlistRes,
    entriesRes,
    processedRes,
    catsRes,
    itemsRes,
    ordersRes,
    orderItemsRes,
    reqsRes,
    billsRes,
    paysRes,
    staffRes,
    auditsRes,
  ] = await Promise.all([
    pool.query('SELECT * FROM branches WHERE id = $1', [branchId]),
    pool.query('SELECT * FROM branch_counters WHERE branch_id = $1', [branchId]),
    pool.query('SELECT * FROM zones WHERE branch_id = $1 ORDER BY sort_order ASC', [branchId]),
    pool.query('SELECT * FROM tables WHERE branch_id = $1 ORDER BY code ASC', [branchId]),
    pool.query('SELECT * FROM table_sessions WHERE branch_id = $1', [branchId]),
    pool.query('SELECT * FROM waitlist_entries WHERE branch_id = $1 ORDER BY created_at ASC', [branchId]),
    pool.query('SELECT * FROM entry_events WHERE branch_id = $1 ORDER BY detected_at DESC LIMIT 200', [branchId]),
    pool.query('SELECT event_id FROM processed_event_ids WHERE branch_id = $1', [branchId]),
    pool.query('SELECT * FROM menu_categories WHERE branch_id = $1 ORDER BY sort_order ASC', [branchId]),
    pool.query('SELECT * FROM menu_items WHERE branch_id = $1 ORDER BY sort_order ASC', [branchId]),
    pool.query('SELECT * FROM orders WHERE branch_id = $1 ORDER BY placed_at DESC', [branchId]),
    pool.query(
      'SELECT oi.* FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.branch_id = $1',
      [branchId],
    ),
    pool.query('SELECT * FROM service_requests WHERE branch_id = $1 ORDER BY sla_due_at ASC', [branchId]),
    pool.query('SELECT * FROM bills WHERE branch_id = $1', [branchId]),
    pool.query('SELECT * FROM payments WHERE branch_id = $1', [branchId]),
    pool.query('SELECT * FROM staff_users WHERE branch_id = $1', [branchId]),
    pool.query('SELECT * FROM audit_logs WHERE branch_id = $1 ORDER BY timestamp DESC LIMIT 500', [branchId]),
  ]);

  const br = branchRes.rows[0];
  if (!br) {
    throw new Error(`Branch ${branchId} not found in PostgreSQL after seeding`);
  }

  const branch: Branch = {
    id: br.id,
    branchId: br.branch_id,
    name: br.name,
    currency: br.currency,
    taxRateBps: br.tax_rate_bps,
    timezone: br.timezone,
    settings: br.settings,
    createdAt: iso(br.created_at),
    updatedAt: iso(br.updated_at),
  };
  fp?.seed(`branch:${branch.id}`, branch);

  const cr = countersRes.rows[0];
  const nextOrderSeq = cr?.next_order_seq ?? 201;
  const nextWaitlistSeq = cr?.next_waitlist_seq ?? 101;
  fp?.seed(`counters:${branch.id}`, { nextOrderSeq, nextWaitlistSeq });

  const zones = new Map<string, Zone>();
  for (const r of zonesRes.rows) {
    const z: Zone = { id: r.id, branchId: r.branch_id, name: r.name, sortOrder: r.sort_order, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) };
    zones.set(z.id, z);
    fp?.seed(`zone:${z.id}`, z);
  }

  const tables = new Map<string, Table>();
  for (const r of tablesRes.rows) {
    const t: Table = {
      id: r.id,
      branchId: r.branch_id,
      zoneId: r.zone_id,
      code: r.code,
      capacity: r.capacity,
      state: r.state,
      qrSecretVersion: r.qr_secret_version,
      currentSessionId: r.current_session_id,
      floorPosition: r.floor_position,
      occupancyConfidence: r.occupancy_confidence,
      lastStateChangedAt: iso(r.last_state_changed_at),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    };
    tables.set(t.id, t);
    fp?.seed(`table:${t.id}`, t);
  }

  const sessions = new Map<string, TableSession>();
  for (const r of sessionsRes.rows) {
    const s: TableSession = {
      id: r.id, branchId: r.branch_id, tableId: r.table_id, partySize: r.party_size,
      source: r.source, status: r.status, startedAt: iso(r.started_at), endedAt: isoOrNull(r.ended_at),
      tokenHash: r.token_hash, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
    sessions.set(s.id, s);
    fp?.seed(`session:${s.id}`, s);
  }

  const waitlist = new Map<string, WaitlistEntry>();
  for (const r of waitlistRes.rows) {
    const w: WaitlistEntry = {
      id: r.id, branchId: r.branch_id, tokenNumber: r.token_number, partySize: r.party_size,
      guestLabel: r.guest_label, contactChannel: r.contact_channel, status: r.status,
      assignedTableId: r.assigned_table_id, estimatedWaitMin: r.estimated_wait_min,
      calledAt: isoOrNull(r.called_at), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
    waitlist.set(w.id, w);
    fp?.seed(`waitlist:${w.id}`, w);
  }

  const entryEvents: EntryEvent[] = entriesRes.rows.map((r) => {
    const ev: EntryEvent = {
      id: r.id, branchId: r.branch_id, deviceId: r.device_id, direction: r.direction,
      partySize: r.party_size, zoneId: r.zone_id, confidence: r.confidence, source: r.source,
      detectedAt: iso(r.detected_at), assignedTableId: r.assigned_table_id, waitlistId: r.waitlist_id,
      createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
    fp?.seed(`entry:${ev.id}`, ev);
    return ev;
  });

  const processedEventIds = new Set<string>();
  for (const r of processedRes.rows) {
    processedEventIds.add(r.event_id);
    fp?.seed(`proc:${r.event_id}`, true);
  }

  const categories = new Map<string, MenuCategory>();
  for (const r of catsRes.rows) {
    const c: MenuCategory = {
      id: r.id, branchId: r.branch_id, name: r.name, description: r.description,
      sortOrder: r.sort_order, active: r.active, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
    categories.set(c.id, c);
    fp?.seed(`cat:${c.id}`, c);
  }

  const menuItems = new Map<string, MenuItem>();
  for (const r of itemsRes.rows) {
    const m: MenuItem = {
      id: r.id, branchId: r.branch_id, categoryId: r.category_id, name: r.name,
      description: r.description, priceMinor: r.price_minor, station: r.station,
      prepTimeMin: r.prep_time_min, dietaryTags: r.dietary_tags, modifierGroups: r.modifier_groups,
      isAvailable: r.is_available, imageUrl: r.image_url, sortOrder: r.sort_order,
      createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
    menuItems.set(m.id, m);
    fp?.seed(`menu:${m.id}`, m);
  }

  const itemsByOrder = new Map<string, OrderItem[]>();
  for (const r of orderItemsRes.rows) {
    const oi: OrderItem = {
      id: r.id, orderId: r.order_id, menuItemId: r.menu_item_id, nameSnapshot: r.name_snapshot,
      unitPriceMinor: r.unit_price_minor, quantity: r.quantity, selectedModifiers: r.selected_modifiers,
      station: r.station, status: r.status, specialInstructions: r.special_instructions,
      startedAt: isoOrNull(r.started_at), readyAt: isoOrNull(r.ready_at),
    };
    const arr = itemsByOrder.get(oi.orderId) ?? [];
    arr.push(oi);
    itemsByOrder.set(oi.orderId, arr);
  }

  const orders = new Map<string, Order>();
  for (const r of ordersRes.rows) {
    const o: Order = {
      id: r.id, branchId: r.branch_id, orderNumber: r.order_number, sessionId: r.session_id,
      tableId: r.table_id, tableCode: r.table_code, type: r.type, status: r.status,
      notes: r.notes, subtotalMinor: r.subtotal_minor, taxMinor: r.tax_minor, totalMinor: r.total_minor,
      items: itemsByOrder.get(r.id) ?? [],
      placedAt: iso(r.placed_at), estimatedReadyAt: iso(r.estimated_ready_at),
      readyAt: isoOrNull(r.ready_at), servedAt: isoOrNull(r.served_at),
      createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
    orders.set(o.id, o);
    fp?.seed(`order:${o.id}`, o);
  }

  const requests = new Map<string, ServiceRequest>();
  for (const r of reqsRes.rows) {
    const sr: ServiceRequest = {
      id: r.id, branchId: r.branch_id, tableId: r.table_id, tableCode: r.table_code,
      sessionId: r.session_id, type: r.type, priority: r.priority, note: r.note,
      status: r.status, assignedStaffId: r.assigned_staff_id, assignedStaffName: r.assigned_staff_name,
      slaDueAt: iso(r.sla_due_at), acknowledgedAt: isoOrNull(r.acknowledged_at),
      resolvedAt: isoOrNull(r.resolved_at), escalatedAt: isoOrNull(r.escalated_at),
      createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
    requests.set(sr.id, sr);
    fp?.seed(`req:${sr.id}`, sr);
  }

  const bills = new Map<string, Bill>();
  for (const r of billsRes.rows) {
    const b: Bill = {
      id: r.id, branchId: r.branch_id, sessionId: r.session_id, tableId: r.table_id,
      tableCode: r.table_code, subtotalMinor: r.subtotal_minor, discountMinor: r.discount_minor,
      taxMinor: r.tax_minor, tipMinor: r.tip_minor, totalMinor: r.total_minor,
      paidMinor: r.paid_minor, status: r.status, splitMode: r.split_mode,
      lineItems: r.line_items, closedAt: isoOrNull(r.closed_at),
      createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
    bills.set(b.id, b);
    fp?.seed(`bill:${b.id}`, b);
  }

  const payments = new Map<string, Payment>();
  for (const r of paysRes.rows) {
    const p: Payment = {
      id: r.id, branchId: r.branch_id, billId: r.bill_id, provider: r.provider,
      providerRef: r.provider_ref, amountMinor: r.amount_minor, status: r.status,
      upiIntentUrl: r.upi_intent_url, paidAt: isoOrNull(r.paid_at),
      createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
    payments.set(p.id, p);
    fp?.seed(`pay:${p.id}`, p);
  }

  const staff = new Map<string, StaffCredentialRecord>();
  for (const r of staffRes.rows) {
    const st: StaffCredentialRecord = {
      id: r.id, branchId: r.branch_id, name: r.name, role: r.role,
      assignedStations: r.assigned_stations, active: r.active, pinHash: r.pin_hash,
      createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
    staff.set(st.id, st);
    fp?.seed(`staff:${st.id}`, st);
  }

  const auditLogs: AuditLog[] = auditsRes.rows.map((r) => {
    const a: AuditLog = {
      id: r.id, branchId: r.branch_id, actorId: r.actor_id, actorRole: r.actor_role,
      action: r.action, targetType: r.target_type, targetId: r.target_id,
      metadata: r.metadata, timestamp: iso(r.timestamp),
    };
    fp?.seed(`aud:${a.id}`, a);
    return a;
  });

  return {
    branch,
    zones,
    tables,
    sessions,
    entryEvents,
    processedEventIds,
    waitlist,
    categories,
    menuItems,
    orders,
    requests,
    bills,
    payments,
    staff,
    auditLogs,
    nextOrderSeq,
    nextWaitlistSeq,
  };
}

export async function createPostgresStoreHandle(
  cfg: PostgresPoolConfig,
): Promise<PostgresStoreHandle> {
  if (!cfg.databaseUrl) {
    throw new Error('DATABASE_URL is required when DB_ADAPTER=postgres');
  }
  const pool = createPool(cfg.databaseUrl, cfg.ssl);
  if (cfg.autoMigrate !== false) {
    await runPostgresMigrations(pool);
  }
  await seedBranchIfEmpty(pool, cfg.branchId);

  const fp = new Fingerprinter();
  const store = await loadDataStoreFromPostgres(pool, cfg.branchId, fp);

  let flushQueue: Promise<void> = Promise.resolve();
  const flush = (): Promise<void> => {
    const next = flushQueue.then(async () => {
      await persistDataStoreToPostgres(pool, store, fp);
    });
    flushQueue = next.catch(() => {});
    return next;
  };

  return {
    pool,
    store,
    flush,
    async healthCheck() {
      const start = Date.now();
      const res = await pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM schema_migrations');
      return {
        ok: true,
        latencyMs: Date.now() - start,
        appliedMigrations: Number(res.rows[0]?.count ?? 0),
      };
    },
    async close() {
      await flushQueue;
      await pool.end();
    },
  };
}
