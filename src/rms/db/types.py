"""In-process DataStore container shared by memory, SQLite, and PostgreSQL adapters."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class DataStore:
    branch: dict[str, Any]
    zones: dict[str, dict[str, Any]] = field(default_factory=dict)
    tables: dict[str, dict[str, Any]] = field(default_factory=dict)
    sessions: dict[str, dict[str, Any]] = field(default_factory=dict)
    entry_events: list[dict[str, Any]] = field(default_factory=list)
    processed_event_ids: set[str] = field(default_factory=set)
    waitlist: dict[str, dict[str, Any]] = field(default_factory=dict)
    reservations: dict[str, dict[str, Any]] = field(default_factory=dict)
    categories: dict[str, dict[str, Any]] = field(default_factory=dict)
    menu_items: dict[str, dict[str, Any]] = field(default_factory=dict)
    orders: dict[str, dict[str, Any]] = field(default_factory=dict)
    requests: dict[str, dict[str, Any]] = field(default_factory=dict)
    bills: dict[str, dict[str, Any]] = field(default_factory=dict)
    payments: dict[str, dict[str, Any]] = field(default_factory=dict)
    staff: dict[str, dict[str, Any]] = field(default_factory=dict)
    feedback: list[dict[str, Any]] = field(default_factory=list)
    audit_logs: list[dict[str, Any]] = field(default_factory=list)
    next_order_seq: int = 204
    next_waitlist_seq: int = 102
    next_reservation_seq: int = 301
