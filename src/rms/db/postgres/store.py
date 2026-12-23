"""PostgreSQL adapter using psycopg3 with migrations, seeding, hydration, and ACID flush."""
from __future__ import annotations

import json
import threading
import time
from datetime import datetime, timezone
from typing import Any

import psycopg
from psycopg.rows import dict_row

from ..memory import create_seeded_store
from ..types import DataStore
from .migrations import POSTGRES_MIGRATIONS


def _iso(val: Any) -> str:
    if val is None:
        return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(val, datetime):
        return val.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    return str(val)


def _iso_or_none(val: Any) -> str | None:
    if val is None:
        return None
    return _iso(val)


class _Fingerprinter:
    def __init__(self) -> None:
        self._hashes: dict[str, str] = {}

    def changed(self, key: str, payload: Any) -> bool:
        encoded = json.dumps(payload, sort_keys=True, default=str)
        if self._hashes.get(key) == encoded:
            return False
        self._hashes[key] = encoded
        return True

    def seed(self, key: str, payload: Any) -> None:
        self._hashes[key] = json.dumps(payload, sort_keys=True, default=str)


def _connect(database_url: str, ssl: bool = False) -> psycopg.Connection[dict[str, Any]]:
    kwargs: dict[str, Any] = {"row_factory": dict_row, "autocommit": False}
    if ssl and "sslmode=" not in database_url:
        kwargs["sslmode"] = "require"
    return psycopg.connect(database_url, **kwargs)


def run_migrations(database_url: str, ssl: bool = False) -> list[str]:
    applied: list[str] = []
    with _connect(database_url, ssl) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                  version TEXT PRIMARY KEY,
                  description TEXT NOT NULL,
                  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
                """
            )
            cur.execute("SELECT version FROM schema_migrations")
            existing = {r["version"] for r in cur.fetchall()}
        conn.commit()

        for version, description, sql in POSTGRES_MIGRATIONS:
            if version in existing:
                continue
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute(sql)
                    cur.execute(
                        "INSERT INTO schema_migrations (version, description) VALUES (%s, %s)",
                        (version, description),
                    )
            applied.append(version)
    return applied


def persist_store(conn: psycopg.Connection[dict[str, Any]], store: DataStore, fp: _Fingerprinter | None = None) -> int:
    writes = 0

    def changed(key: str, obj: Any) -> bool:
        return fp.changed(key, obj) if fp else True

    with conn.transaction():
        with conn.cursor() as cur:
            b = store.branch
            if changed(f"branch:{b['id']}", b):
                cur.execute(
                    """
                    INSERT INTO branches (id, branch_id, name, currency, tax_rate_bps, timezone, settings, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s::jsonb,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET
                      name = EXCLUDED.name, currency = EXCLUDED.currency, tax_rate_bps = EXCLUDED.tax_rate_bps,
                      timezone = EXCLUDED.timezone, settings = EXCLUDED.settings, updated_at = EXCLUDED.updated_at
                    """,
                    (b["id"], b["branchId"], b["name"], b["currency"], b["taxRateBps"], b["timezone"], json.dumps(b["settings"]), b["createdAt"], b["updatedAt"]),
                )
                writes += 1

            counters = {"o": store.next_order_seq, "w": store.next_waitlist_seq}
            if changed(f"counters:{b['id']}", counters):
                cur.execute(
                    """
                    INSERT INTO branch_counters (branch_id, next_order_seq, next_waitlist_seq, updated_at)
                    VALUES (%s,%s,%s,NOW())
                    ON CONFLICT (branch_id) DO UPDATE SET
                      next_order_seq = GREATEST(branch_counters.next_order_seq, EXCLUDED.next_order_seq),
                      next_waitlist_seq = GREATEST(branch_counters.next_waitlist_seq, EXCLUDED.next_waitlist_seq),
                      updated_at = NOW()
                    """,
                    (b["id"], store.next_order_seq, store.next_waitlist_seq),
                )
                writes += 1

            for z in store.zones.values():
                if not changed(f"zone:{z['id']}", z):
                    continue
                cur.execute(
                    """
                    INSERT INTO zones (id, branch_id, name, sort_order, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order, updated_at = EXCLUDED.updated_at
                    """,
                    (z["id"], z["branchId"], z["name"], z["sortOrder"], z["createdAt"], z["updatedAt"]),
                )
                writes += 1

            for t in store.tables.values():
                if not changed(f"table:{t['id']}", t):
                    continue
                cur.execute(
                    """
                    INSERT INTO tables (id, branch_id, zone_id, code, capacity, state, qr_secret_version, current_session_id, floor_position, occupancy_confidence, last_state_changed_at, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET
                      zone_id = EXCLUDED.zone_id, code = EXCLUDED.code, capacity = EXCLUDED.capacity,
                      state = EXCLUDED.state, qr_secret_version = EXCLUDED.qr_secret_version,
                      current_session_id = EXCLUDED.current_session_id, floor_position = EXCLUDED.floor_position,
                      occupancy_confidence = EXCLUDED.occupancy_confidence, last_state_changed_at = EXCLUDED.last_state_changed_at,
                      updated_at = EXCLUDED.updated_at
                    """,
                    (t["id"], t["branchId"], t["zoneId"], t["code"], t["capacity"], t["state"], t["qrSecretVersion"], t["currentSessionId"], json.dumps(t["floorPosition"]), t["occupancyConfidence"], t["lastStateChangedAt"], t["createdAt"], t["updatedAt"]),
                )
                writes += 1

            for s in store.sessions.values():
                if not changed(f"session:{s['id']}", s):
                    continue
                cur.execute(
                    """
                    INSERT INTO table_sessions (id, branch_id, table_id, party_size, source, status, started_at, ended_at, token_hash, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET party_size = EXCLUDED.party_size, status = EXCLUDED.status, ended_at = EXCLUDED.ended_at, updated_at = EXCLUDED.updated_at
                    """,
                    (s["id"], s["branchId"], s["tableId"], s["partySize"], s["source"], s["status"], s["startedAt"], s["endedAt"], s["tokenHash"], s["createdAt"], s["updatedAt"]),
                )
                writes += 1

            for w in store.waitlist.values():
                if not changed(f"waitlist:{w['id']}", w):
                    continue
                cur.execute(
                    """
                    INSERT INTO waitlist_entries (id, branch_id, token_number, party_size, guest_label, contact_channel, status, assigned_table_id, estimated_wait_min, called_at, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, assigned_table_id = EXCLUDED.assigned_table_id, estimated_wait_min = EXCLUDED.estimated_wait_min, called_at = EXCLUDED.called_at, updated_at = EXCLUDED.updated_at
                    """,
                    (w["id"], w["branchId"], w["tokenNumber"], w["partySize"], w["guestLabel"], w["contactChannel"], w["status"], w["assignedTableId"], w["estimatedWaitMin"], w["calledAt"], w["createdAt"], w["updatedAt"]),
                )
                writes += 1

            for ev in store.entry_events:
                if not changed(f"entry:{ev['id']}", ev):
                    continue
                cur.execute(
                    """
                    INSERT INTO entry_events (id, branch_id, device_id, direction, party_size, zone_id, confidence, source, detected_at, assigned_table_id, waitlist_id, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (ev["id"], ev["branchId"], ev["deviceId"], ev["direction"], ev["partySize"], ev["zoneId"], ev["confidence"], ev["source"], ev["detectedAt"], ev["assignedTableId"], ev["waitlistId"], ev["createdAt"], ev["updatedAt"]),
                )
                writes += 1

            for event_id in store.processed_event_ids:
                if not changed(f"proc:{event_id}", True):
                    continue
                cur.execute(
                    "INSERT INTO processed_event_ids (event_id, branch_id) VALUES (%s,%s) ON CONFLICT (event_id) DO NOTHING",
                    (event_id, b["id"]),
                )
                writes += 1

            for c in store.categories.values():
                if not changed(f"cat:{c['id']}", c):
                    continue
                cur.execute(
                    """
                    INSERT INTO menu_categories (id, branch_id, name, description, sort_order, active, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, sort_order = EXCLUDED.sort_order, active = EXCLUDED.active, updated_at = EXCLUDED.updated_at
                    """,
                    (c["id"], c["branchId"], c["name"], c["description"], c["sortOrder"], c["active"], c["createdAt"], c["updatedAt"]),
                )
                writes += 1

            for m in store.menu_items.values():
                if not changed(f"menu:{m['id']}", m):
                    continue
                cur.execute(
                    """
                    INSERT INTO menu_items (id, branch_id, category_id, name, description, price_minor, station, prep_time_min, dietary_tags, modifier_groups, is_available, image_url, sort_order, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,%s,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET
                      category_id = EXCLUDED.category_id, name = EXCLUDED.name, description = EXCLUDED.description,
                      price_minor = EXCLUDED.price_minor, station = EXCLUDED.station, prep_time_min = EXCLUDED.prep_time_min,
                      dietary_tags = EXCLUDED.dietary_tags, modifier_groups = EXCLUDED.modifier_groups,
                      is_available = EXCLUDED.is_available, image_url = EXCLUDED.image_url, sort_order = EXCLUDED.sort_order,
                      updated_at = EXCLUDED.updated_at
                    """,
                    (m["id"], m["branchId"], m["categoryId"], m["name"], m["description"], m["priceMinor"], m["station"], m["prepTimeMin"], json.dumps(m["dietaryTags"]), json.dumps(m["modifierGroups"]), m["isAvailable"], m["imageUrl"], m["sortOrder"], m["createdAt"], m["updatedAt"]),
                )
                writes += 1

            for o in store.orders.values():
                if not changed(f"order:{o['id']}", o):
                    continue
                cur.execute(
                    """
                    INSERT INTO orders (id, branch_id, order_number, session_id, table_id, table_code, type, status, notes, subtotal_minor, tax_minor, total_minor, placed_at, estimated_ready_at, ready_at, served_at, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET
                      status = EXCLUDED.status, notes = EXCLUDED.notes, subtotal_minor = EXCLUDED.subtotal_minor,
                      tax_minor = EXCLUDED.tax_minor, total_minor = EXCLUDED.total_minor,
                      ready_at = EXCLUDED.ready_at, served_at = EXCLUDED.served_at, updated_at = EXCLUDED.updated_at
                    """,
                    (o["id"], o["branchId"], o["orderNumber"], o["sessionId"], o["tableId"], o["tableCode"], o["type"], o["status"], o["notes"], o["subtotalMinor"], o["taxMinor"], o["totalMinor"], o["placedAt"], o["estimatedReadyAt"], o["readyAt"], o["servedAt"], o["createdAt"], o["updatedAt"]),
                )
                for it in o["items"]:
                    cur.execute(
                        """
                        INSERT INTO order_items (id, order_id, menu_item_id, name_snapshot, unit_price_minor, quantity, selected_modifiers, station, status, special_instructions, started_at, ready_at)
                        VALUES (%s,%s,%s,%s,%s,%s,%s::jsonb,%s,%s,%s,%s,%s)
                        ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, started_at = EXCLUDED.started_at, ready_at = EXCLUDED.ready_at
                        """,
                        (it["id"], it["orderId"], it["menuItemId"], it["nameSnapshot"], it["unitPriceMinor"], it["quantity"], json.dumps(it["selectedModifiers"]), it["station"], it["status"], it["specialInstructions"], it["startedAt"], it["readyAt"]),
                    )
                writes += 1

            for r in store.requests.values():
                if not changed(f"req:{r['id']}", r):
                    continue
                cur.execute(
                    """
                    INSERT INTO service_requests (id, branch_id, table_id, table_code, session_id, type, priority, note, status, assigned_staff_id, assigned_staff_name, sla_due_at, acknowledged_at, resolved_at, escalated_at, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET
                      status = EXCLUDED.status, assigned_staff_id = EXCLUDED.assigned_staff_id,
                      assigned_staff_name = EXCLUDED.assigned_staff_name, acknowledged_at = EXCLUDED.acknowledged_at,
                      resolved_at = EXCLUDED.resolved_at, escalated_at = EXCLUDED.escalated_at, updated_at = EXCLUDED.updated_at
                    """,
                    (r["id"], r["branchId"], r["tableId"], r["tableCode"], r["sessionId"], r["type"], r["priority"], r["note"], r["status"], r["assignedStaffId"], r["assignedStaffName"], r["slaDueAt"], r["acknowledgedAt"], r["resolvedAt"], r["escalatedAt"], r["createdAt"], r["updatedAt"]),
                )
                writes += 1

            for bl in store.bills.values():
                if not changed(f"bill:{bl['id']}", bl):
                    continue
                cur.execute(
                    """
                    INSERT INTO bills (id, branch_id, session_id, table_id, table_code, subtotal_minor, discount_minor, tax_minor, tip_minor, total_minor, paid_minor, status, split_mode, line_items, closed_at, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET
                      subtotal_minor = EXCLUDED.subtotal_minor, discount_minor = EXCLUDED.discount_minor,
                      tax_minor = EXCLUDED.tax_minor, tip_minor = EXCLUDED.tip_minor, total_minor = EXCLUDED.total_minor,
                      paid_minor = EXCLUDED.paid_minor, status = EXCLUDED.status, split_mode = EXCLUDED.split_mode,
                      line_items = EXCLUDED.line_items, closed_at = EXCLUDED.closed_at, updated_at = EXCLUDED.updated_at
                    """,
                    (bl["id"], bl["branchId"], bl["sessionId"], bl["tableId"], bl["tableCode"], bl["subtotalMinor"], bl["discountMinor"], bl["taxMinor"], bl["tipMinor"], bl["totalMinor"], bl["paidMinor"], bl["status"], bl["splitMode"], json.dumps(bl["lineItems"]), bl["closedAt"], bl["createdAt"], bl["updatedAt"]),
                )
                writes += 1

            for p in store.payments.values():
                if not changed(f"pay:{p['id']}", p):
                    continue
                cur.execute(
                    """
                    INSERT INTO payments (id, branch_id, bill_id, provider, provider_ref, amount_minor, status, upi_intent_url, paid_at, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, paid_at = EXCLUDED.paid_at, updated_at = EXCLUDED.updated_at
                    """,
                    (p["id"], p["branchId"], p["billId"], p["provider"], p["providerRef"], p["amountMinor"], p["status"], p["upiIntentUrl"], p["paidAt"], p["createdAt"], p["updatedAt"]),
                )
                writes += 1

            for st in store.staff.values():
                if not changed(f"staff:{st['id']}", st):
                    continue
                cur.execute(
                    """
                    INSERT INTO staff_users (id, branch_id, name, role, assigned_stations, active, pin_hash, created_at, updated_at)
                    VALUES (%s,%s,%s,%s,%s::jsonb,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role, assigned_stations = EXCLUDED.assigned_stations, active = EXCLUDED.active, pin_hash = EXCLUDED.pin_hash, updated_at = EXCLUDED.updated_at
                    """,
                    (st["id"], st["branchId"], st["name"], st["role"], json.dumps(st["assignedStations"]), st["active"], st["pinHash"], st["createdAt"], st["updatedAt"]),
                )
                writes += 1

            for a in store.audit_logs:
                if not changed(f"aud:{a['id']}", a):
                    continue
                cur.execute(
                    """
                    INSERT INTO audit_logs (id, branch_id, actor_id, actor_role, action, target_type, target_id, metadata, timestamp)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (a["id"], a["branchId"], a["actorId"], a["actorRole"], a["action"], a["targetType"], a["targetId"], json.dumps(a["metadata"]), a["timestamp"]),
                )
                writes += 1
    return writes


def seed_branch_if_empty(database_url: str, branch_id: str, ssl: bool = False) -> bool:
    with _connect(database_url, ssl) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM branches WHERE id = %s", (branch_id,))
            if cur.fetchone():
                return False
        persist_store(conn, create_seeded_store(branch_id))
        return True


def load_store(conn: psycopg.Connection[dict[str, Any]], branch_id: str, fp: _Fingerprinter | None = None) -> DataStore:
    with conn.cursor() as cur:
        cur.execute("SELECT * FROM branches WHERE id = %s", (branch_id,))
        br = cur.fetchone()
        if not br:
            raise RuntimeError(f"Branch {branch_id} not found in PostgreSQL")
        branch = {
            "id": br["id"], "branchId": br["branch_id"], "name": br["name"], "currency": br["currency"],
            "taxRateBps": br["tax_rate_bps"], "timezone": br["timezone"], "settings": br["settings"],
            "createdAt": _iso(br["created_at"]), "updatedAt": _iso(br["updated_at"]),
        }
        if fp:
            fp.seed(f"branch:{branch['id']}", branch)

        cur.execute("SELECT * FROM branch_counters WHERE branch_id = %s", (branch_id,))
        cr = cur.fetchone()
        next_order_seq = cr["next_order_seq"] if cr else 201
        next_waitlist_seq = cr["next_waitlist_seq"] if cr else 101
        if fp:
            fp.seed(f"counters:{branch['id']}", {"o": next_order_seq, "w": next_waitlist_seq})

        cur.execute("SELECT * FROM zones WHERE branch_id = %s ORDER BY sort_order ASC", (branch_id,))
        zones = {}
        for r in cur.fetchall():
            z = {"id": r["id"], "branchId": r["branch_id"], "name": r["name"], "sortOrder": r["sort_order"], "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"])}
            zones[z["id"]] = z
            if fp:
                fp.seed(f"zone:{z['id']}", z)

        cur.execute("SELECT * FROM tables WHERE branch_id = %s ORDER BY code ASC", (branch_id,))
        tables = {}
        for r in cur.fetchall():
            t = {
                "id": r["id"], "branchId": r["branch_id"], "zoneId": r["zone_id"], "code": r["code"],
                "capacity": r["capacity"], "state": r["state"], "qrSecretVersion": r["qr_secret_version"],
                "currentSessionId": r["current_session_id"], "floorPosition": r["floor_position"],
                "occupancyConfidence": r["occupancy_confidence"], "lastStateChangedAt": _iso(r["last_state_changed_at"]),
                "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"]),
            }
            tables[t["id"]] = t
            if fp:
                fp.seed(f"table:{t['id']}", t)

        cur.execute("SELECT * FROM table_sessions WHERE branch_id = %s", (branch_id,))
        sessions = {}
        for r in cur.fetchall():
            s = {
                "id": r["id"], "branchId": r["branch_id"], "tableId": r["table_id"], "partySize": r["party_size"],
                "source": r["source"], "status": r["status"], "startedAt": _iso(r["started_at"]),
                "endedAt": _iso_or_none(r["ended_at"]), "tokenHash": r["token_hash"],
                "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"]),
            }
            sessions[s["id"]] = s
            if fp:
                fp.seed(f"session:{s['id']}", s)

        cur.execute("SELECT * FROM waitlist_entries WHERE branch_id = %s ORDER BY created_at ASC", (branch_id,))
        waitlist = {}
        for r in cur.fetchall():
            w = {
                "id": r["id"], "branchId": r["branch_id"], "tokenNumber": r["token_number"], "partySize": r["party_size"],
                "guestLabel": r["guest_label"], "contactChannel": r["contact_channel"], "status": r["status"],
                "assignedTableId": r["assigned_table_id"], "estimatedWaitMin": r["estimated_wait_min"],
                "calledAt": _iso_or_none(r["called_at"]), "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"]),
            }
            waitlist[w["id"]] = w
            if fp:
                fp.seed(f"waitlist:{w['id']}", w)

        cur.execute("SELECT * FROM entry_events WHERE branch_id = %s ORDER BY detected_at DESC LIMIT 200", (branch_id,))
        entry_events = []
        for r in cur.fetchall():
            ev = {
                "id": r["id"], "branchId": r["branch_id"], "deviceId": r["device_id"], "direction": r["direction"],
                "partySize": r["party_size"], "zoneId": r["zone_id"], "confidence": r["confidence"], "source": r["source"],
                "detectedAt": _iso(r["detected_at"]), "assignedTableId": r["assigned_table_id"], "waitlistId": r["waitlist_id"],
                "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"]),
            }
            entry_events.append(ev)
            if fp:
                fp.seed(f"entry:{ev['id']}", ev)

        cur.execute("SELECT event_id FROM processed_event_ids WHERE branch_id = %s", (branch_id,))
        processed = set()
        for r in cur.fetchall():
            processed.add(r["event_id"])
            if fp:
                fp.seed(f"proc:{r['event_id']}", True)

        cur.execute("SELECT * FROM menu_categories WHERE branch_id = %s ORDER BY sort_order ASC", (branch_id,))
        categories = {}
        for r in cur.fetchall():
            c = {"id": r["id"], "branchId": r["branch_id"], "name": r["name"], "description": r["description"], "sortOrder": r["sort_order"], "active": r["active"], "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"])}
            categories[c["id"]] = c
            if fp:
                fp.seed(f"cat:{c['id']}", c)

        cur.execute("SELECT * FROM menu_items WHERE branch_id = %s ORDER BY sort_order ASC", (branch_id,))
        menu_items = {}
        for r in cur.fetchall():
            m = {
                "id": r["id"], "branchId": r["branch_id"], "categoryId": r["category_id"], "name": r["name"],
                "description": r["description"], "priceMinor": r["price_minor"], "station": r["station"],
                "prepTimeMin": r["prep_time_min"], "dietaryTags": r["dietary_tags"], "modifierGroups": r["modifier_groups"],
                "isAvailable": r["is_available"], "imageUrl": r["image_url"], "sortOrder": r["sort_order"],
                "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"]),
            }
            menu_items[m["id"]] = m
            if fp:
                fp.seed(f"menu:{m['id']}", m)

        cur.execute("SELECT oi.* FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.branch_id = %s", (branch_id,))
        items_by_order: dict[str, list[dict[str, Any]]] = {}
        for r in cur.fetchall():
            oi = {
                "id": r["id"], "orderId": r["order_id"], "menuItemId": r["menu_item_id"], "nameSnapshot": r["name_snapshot"],
                "unitPriceMinor": r["unit_price_minor"], "quantity": r["quantity"], "selectedModifiers": r["selected_modifiers"],
                "station": r["station"], "status": r["status"], "specialInstructions": r["special_instructions"],
                "startedAt": _iso_or_none(r["started_at"]), "readyAt": _iso_or_none(r["ready_at"]),
            }
            items_by_order.setdefault(oi["orderId"], []).append(oi)

        cur.execute("SELECT * FROM orders WHERE branch_id = %s ORDER BY placed_at DESC", (branch_id,))
        orders = {}
        for r in cur.fetchall():
            o = {
                "id": r["id"], "branchId": r["branch_id"], "orderNumber": r["order_number"], "sessionId": r["session_id"],
                "tableId": r["table_id"], "tableCode": r["table_code"], "type": r["type"], "status": r["status"],
                "notes": r["notes"], "subtotalMinor": r["subtotal_minor"], "taxMinor": r["tax_minor"], "totalMinor": r["total_minor"],
                "items": items_by_order.get(r["id"], []),
                "placedAt": _iso(r["placed_at"]), "estimatedReadyAt": _iso(r["estimated_ready_at"]),
                "readyAt": _iso_or_none(r["ready_at"]), "servedAt": _iso_or_none(r["served_at"]),
                "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"]),
            }
            orders[o["id"]] = o
            if fp:
                fp.seed(f"order:{o['id']}", o)

        cur.execute("SELECT * FROM service_requests WHERE branch_id = %s ORDER BY sla_due_at ASC", (branch_id,))
        requests = {}
        for r in cur.fetchall():
            sr = {
                "id": r["id"], "branchId": r["branch_id"], "tableId": r["table_id"], "tableCode": r["table_code"],
                "sessionId": r["session_id"], "type": r["type"], "priority": r["priority"], "note": r["note"],
                "status": r["status"], "assignedStaffId": r["assigned_staff_id"], "assignedStaffName": r["assigned_staff_name"],
                "slaDueAt": _iso(r["sla_due_at"]), "acknowledgedAt": _iso_or_none(r["acknowledged_at"]),
                "resolvedAt": _iso_or_none(r["resolved_at"]), "escalatedAt": _iso_or_none(r["escalated_at"]),
                "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"]),
            }
            requests[sr["id"]] = sr
            if fp:
                fp.seed(f"req:{sr['id']}", sr)

        cur.execute("SELECT * FROM bills WHERE branch_id = %s", (branch_id,))
        bills = {}
        for r in cur.fetchall():
            bl = {
                "id": r["id"], "branchId": r["branch_id"], "sessionId": r["session_id"], "tableId": r["table_id"],
                "tableCode": r["table_code"], "subtotalMinor": r["subtotal_minor"], "discountMinor": r["discount_minor"],
                "taxMinor": r["tax_minor"], "tipMinor": r["tip_minor"], "totalMinor": r["total_minor"],
                "paidMinor": r["paid_minor"], "status": r["status"], "splitMode": r["split_mode"],
                "lineItems": r["line_items"], "closedAt": _iso_or_none(r["closed_at"]),
                "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"]),
            }
            bills[bl["id"]] = bl
            if fp:
                fp.seed(f"bill:{bl['id']}", bl)

        cur.execute("SELECT * FROM payments WHERE branch_id = %s", (branch_id,))
        payments = {}
        for r in cur.fetchall():
            p = {
                "id": r["id"], "branchId": r["branch_id"], "billId": r["bill_id"], "provider": r["provider"],
                "providerRef": r["provider_ref"], "amountMinor": r["amount_minor"], "status": r["status"],
                "upiIntentUrl": r["upi_intent_url"], "paidAt": _iso_or_none(r["paid_at"]),
                "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"]),
            }
            payments[p["id"]] = p
            if fp:
                fp.seed(f"pay:{p['id']}", p)

        cur.execute("SELECT * FROM staff_users WHERE branch_id = %s", (branch_id,))
        staff = {}
        for r in cur.fetchall():
            st = {
                "id": r["id"], "branchId": r["branch_id"], "name": r["name"], "role": r["role"],
                "assignedStations": r["assigned_stations"], "active": r["active"], "pinHash": r["pin_hash"],
                "createdAt": _iso(r["created_at"]), "updatedAt": _iso(r["updated_at"]),
            }
            staff[st["id"]] = st
            if fp:
                fp.seed(f"staff:{st['id']}", st)

        cur.execute("SELECT * FROM audit_logs WHERE branch_id = %s ORDER BY timestamp DESC LIMIT 500", (branch_id,))
        audits = []
        for r in cur.fetchall():
            a = {
                "id": r["id"], "branchId": r["branch_id"], "actorId": r["actor_id"], "actorRole": r["actor_role"],
                "action": r["action"], "targetType": r["target_type"], "targetId": r["target_id"],
                "metadata": r["metadata"], "timestamp": _iso(r["timestamp"]),
            }
            audits.append(a)
            if fp:
                fp.seed(f"aud:{a['id']}", a)

    return DataStore(
        branch=branch, zones=zones, tables=tables, sessions=sessions, entry_events=entry_events,
        processed_event_ids=processed, waitlist=waitlist, categories=categories, menu_items=menu_items,
        orders=orders, requests=requests, bills=bills, payments=payments, staff=staff, audit_logs=audits,
        next_order_seq=next_order_seq, next_waitlist_seq=next_waitlist_seq,
    )


class PostgresHandle:
    """Thread-safe PostgreSQL persistence handle with fingerprinted ACID sync."""

    def __init__(self, database_url: str, branch_id: str, ssl: bool = False, auto_migrate: bool = True) -> None:
        self.database_url = database_url
        self.branch_id = branch_id
        self.ssl = ssl
        self._lock = threading.Lock()
        self._fp = _Fingerprinter()

        if auto_migrate:
            run_migrations(database_url, ssl)
        seed_branch_if_empty(database_url, branch_id, ssl)
        self._conn = _connect(database_url, ssl)
        self.store = load_store(self._conn, branch_id, self._fp)
        self._conn.commit()

    def flush(self) -> int:
        with self._lock:
            return persist_store(self._conn, self.store, self._fp)

    def health_check(self) -> dict[str, Any]:
        start = time.monotonic()
        with self._lock:
            with self._conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) AS count FROM schema_migrations")
                row = cur.fetchone()
            self._conn.commit()
        return {
            "ok": True,
            "latencyMs": round((time.monotonic() - start) * 1000, 1),
            "appliedMigrations": int(row["count"]) if row else 0,
        }

    def close(self) -> None:
        with self._lock:
            self._conn.close()
