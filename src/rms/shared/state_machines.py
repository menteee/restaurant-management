"""Domain state machines and transition guards."""
from __future__ import annotations

from collections.abc import Sequence

TABLE_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "AVAILABLE": ("RESERVED", "OCCUPIED", "OUT_OF_SERVICE"),
    "RESERVED": ("OCCUPIED", "AVAILABLE", "OUT_OF_SERVICE"),
    "OCCUPIED": ("BILL_REQUESTED", "CLEANING", "AVAILABLE"),
    "BILL_REQUESTED": ("CLEANING", "OCCUPIED", "AVAILABLE"),
    "CLEANING": ("AVAILABLE", "OUT_OF_SERVICE"),
    "OUT_OF_SERVICE": ("AVAILABLE",),
}

ORDER_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "PENDING": ("ACCEPTED", "PREPARING", "CANCELLED"),
    "ACCEPTED": ("PREPARING", "READY", "CANCELLED"),
    "PREPARING": ("READY", "CANCELLED"),
    "READY": ("SERVED", "COMPLETED"),
    "SERVED": ("COMPLETED",),
    "COMPLETED": (),
    "CANCELLED": (),
}

ORDER_ITEM_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "QUEUED": ("PREPARING", "READY", "CANCELLED"),
    "PREPARING": ("READY", "CANCELLED"),
    "READY": ("SERVED",),
    "SERVED": (),
    "CANCELLED": (),
}

REQUEST_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "OPEN": ("ACKNOWLEDGED", "IN_PROGRESS", "RESOLVED", "ESCALATED", "CANCELLED"),
    "ACKNOWLEDGED": ("IN_PROGRESS", "RESOLVED", "ESCALATED", "CANCELLED"),
    "IN_PROGRESS": ("RESOLVED", "ESCALATED", "CANCELLED"),
    "ESCALATED": ("ACKNOWLEDGED", "IN_PROGRESS", "RESOLVED", "CANCELLED"),
    "RESOLVED": (),
    "CANCELLED": (),
}

WAITLIST_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "WAITING": ("CALLED", "SEATED", "EXPIRED", "CANCELLED"),
    "CALLED": ("SEATED", "EXPIRED", "CANCELLED", "WAITING"),
    "SEATED": (),
    "EXPIRED": ("WAITING",),
    "CANCELLED": (),
}


def can_transition_table(src: str, dst: str) -> bool:
    return src == dst or dst in TABLE_TRANSITIONS.get(src, ())


def can_transition_order(src: str, dst: str) -> bool:
    return src == dst or dst in ORDER_TRANSITIONS.get(src, ())


def can_transition_order_item(src: str, dst: str) -> bool:
    return src == dst or dst in ORDER_ITEM_TRANSITIONS.get(src, ())


def can_transition_request(src: str, dst: str) -> bool:
    return src == dst or dst in REQUEST_TRANSITIONS.get(src, ())


def can_transition_waitlist(src: str, dst: str) -> bool:
    return src == dst or dst in WAITLIST_TRANSITIONS.get(src, ())


def derive_order_status_from_items(statuses: Sequence[str]) -> str:
    active = [s for s in statuses if s != "CANCELLED"]
    if not active:
        return "CANCELLED"
    if all(s == "SERVED" for s in active):
        return "SERVED"
    if all(s in ("READY", "SERVED") for s in active):
        return "READY"
    if any(s in ("PREPARING", "READY", "SERVED") for s in active):
        return "PREPARING"
    return "ACCEPTED"
