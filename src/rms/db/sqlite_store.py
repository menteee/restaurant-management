"""Zero-dependency SQLite WAL persistence adapter for restart-safe local deployments."""
from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

from .memory import create_seeded_store
from .types import DataStore


class SqliteHandle:
    """Thread-safe SQLite WAL snapshot handle persisting the full DataStore atomically."""

    def __init__(self, db_path: str, branch_id: str) -> None:
        self.db_path = db_path
        self.branch_id = branch_id
        self._lock = threading.Lock()
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.execute("PRAGMA journal_mode=WAL;")
        self._conn.execute("PRAGMA synchronous=NORMAL;")
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS rms_state (
                branch_id TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                updated_at REAL NOT NULL
            )
            """
        )
        self._conn.commit()
        self.store = self._load_or_seed()

    def _serialize(self, store: DataStore) -> str:
        data = {
            "branch": store.branch,
            "zones": store.zones,
            "tables": store.tables,
            "sessions": store.sessions,
            "entry_events": store.entry_events,
            "processed_event_ids": sorted(store.processed_event_ids),
            "waitlist": store.waitlist,
            "reservations": store.reservations,
            "categories": store.categories,
            "menu_items": store.menu_items,
            "orders": store.orders,
            "requests": store.requests,
            "bills": store.bills,
            "payments": store.payments,
            "staff": store.staff,
            "feedback": store.feedback,
            "audit_logs": store.audit_logs,
            "next_order_seq": store.next_order_seq,
            "next_waitlist_seq": store.next_waitlist_seq,
            "next_reservation_seq": store.next_reservation_seq,
        }
        return json.dumps(data, separators=(",", ":"), default=str)

    def _deserialize(self, raw: str) -> DataStore:
        d = json.loads(raw)
        return DataStore(
            branch=d["branch"],
            zones=d.get("zones", {}),
            tables=d.get("tables", {}),
            sessions=d.get("sessions", {}),
            entry_events=d.get("entry_events", []),
            processed_event_ids=set(d.get("processed_event_ids", [])),
            waitlist=d.get("waitlist", {}),
            reservations=d.get("reservations", {}),
            categories=d.get("categories", {}),
            menu_items=d.get("menu_items", {}),
            orders=d.get("orders", {}),
            requests=d.get("requests", {}),
            bills=d.get("bills", {}),
            payments=d.get("payments", {}),
            staff=d.get("staff", {}),
            feedback=d.get("feedback", []),
            audit_logs=d.get("audit_logs", []),
            next_order_seq=int(d.get("next_order_seq", 204)),
            next_waitlist_seq=int(d.get("next_waitlist_seq", 102)),
            next_reservation_seq=int(d.get("next_reservation_seq", 301)),
        )

    def _load_or_seed(self) -> DataStore:
        row = self._conn.execute(
            "SELECT payload FROM rms_state WHERE branch_id = ?", (self.branch_id,)
        ).fetchone()
        if row and row[0]:
            store = self._deserialize(row[0])
            # Ensure newer branch settings keys exist on upgraded databases
            defaults = create_seeded_store(self.branch_id).branch["settings"]
            for k, v in defaults.items():
                store.branch["settings"].setdefault(k, v)
            return store
        store = create_seeded_store(self.branch_id)
        payload = self._serialize(store)
        with self._conn:
            self._conn.execute(
                "INSERT INTO rms_state (branch_id, payload, updated_at) VALUES (?, ?, ?)",
                (self.branch_id, payload, time.time()),
            )
        return store

    def flush(self) -> int:
        with self._lock:
            payload = self._serialize(self.store)
            with self._conn:
                self._conn.execute(
                    """
                    INSERT INTO rms_state (branch_id, payload, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(branch_id) DO UPDATE SET
                      payload = excluded.payload,
                      updated_at = excluded.updated_at
                    """,
                    (self.branch_id, payload, time.time()),
                )
            return 1

    def health_check(self) -> dict[str, Any]:
        start = time.monotonic()
        with self._lock:
            self._conn.execute("SELECT 1").fetchone()
        return {
            "ok": True,
            "path": self.db_path,
            "latencyMs": round((time.monotonic() - start) * 1000, 2),
            "appliedMigrations": 1,
        }

    def close(self) -> None:
        with self._lock:
            self._conn.close()
