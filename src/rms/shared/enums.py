"""Shared domain constants, enums, labels, and SLA defaults."""
from __future__ import annotations

PREP_STATIONS = ("HOT", "COLD", "GRILL", "BAR", "PASS")
TABLE_STATES = ("AVAILABLE", "RESERVED", "OCCUPIED", "BILL_REQUESTED", "CLEANING", "OUT_OF_SERVICE")
REQUEST_TYPES = ("WATER", "CUTLERY", "NAPKINS", "CLEAN_TABLE", "BILL", "ALLERGY_HELP", "STAFF_ASSIST")
DIETARY_TAGS = ("VEG", "VEGAN", "GLUTEN_FREE", "SPICY", "CONTAINS_NUTS")
ORDER_STATUSES = ("PENDING", "ACCEPTED", "PREPARING", "READY", "SERVED", "COMPLETED", "CANCELLED")
ORDER_ITEM_STATUSES = ("QUEUED", "PREPARING", "READY", "SERVED", "CANCELLED")
REQUEST_STATUSES = ("OPEN", "ACKNOWLEDGED", "IN_PROGRESS", "RESOLVED", "ESCALATED", "CANCELLED")
WAITLIST_STATUSES = ("WAITING", "CALLED", "SEATED", "EXPIRED", "CANCELLED")
RESERVATION_STATUSES = ("CONFIRMED", "SEATED", "CANCELLED", "NO_SHOW")
STAFF_ROLES = ("MANAGER", "KITCHEN", "RUNNER", "CASHIER")

DEFAULT_CURRENCY = "INR"
DEFAULT_TAX_RATE_BPS = 500  # 5.00% GST

DEFAULT_SLA_MINUTES: dict[str, float] = {
    "WATER": 4,
    "CUTLERY": 4,
    "NAPKINS": 5,
    "CLEAN_TABLE": 5,
    "BILL": 3,
    "ALLERGY_HELP": 1.5,
    "STAFF_ASSIST": 3,
}

REQUEST_PRIORITY_MAP: dict[str, str] = {
    "WATER": "NORMAL",
    "CUTLERY": "NORMAL",
    "NAPKINS": "LOW",
    "CLEAN_TABLE": "NORMAL",
    "BILL": "HIGH",
    "ALLERGY_HELP": "URGENT",
    "STAFF_ASSIST": "HIGH",
}

PRIORITY_WEIGHT: dict[str, int] = {
    "URGENT": 4,
    "HIGH": 3,
    "NORMAL": 2,
    "LOW": 1,
}

REQUEST_META: dict[str, dict[str, str]] = {
    "WATER": {"label": "Refill Water", "short": "Water", "priority": "NORMAL", "icon": "water"},
    "CUTLERY": {"label": "Extra Cutlery", "short": "Cutlery", "priority": "NORMAL", "icon": "cutlery"},
    "NAPKINS": {"label": "Napkins & Tissue", "short": "Napkins", "priority": "LOW", "icon": "napkin"},
    "CLEAN_TABLE": {"label": "Clear & Wipe Table", "short": "Clean", "priority": "NORMAL", "icon": "clean"},
    "BILL": {"label": "Request Bill / Assist Pay", "short": "Bill", "priority": "HIGH", "icon": "bill"},
    "ALLERGY_HELP": {"label": "Allergy / Urgent Help", "short": "Allergy Alert", "priority": "URGENT", "icon": "alert"},
    "STAFF_ASSIST": {"label": "Call Team Member", "short": "Help", "priority": "HIGH", "icon": "bell"},
}

STATION_LABELS: dict[str, str] = {
    "HOT": "Hot Kitchen",
    "COLD": "Cold / Garde",
    "GRILL": "Grill & Tandoor",
    "BAR": "Beverage Bar",
    "PASS": "Pass & Finish",
}
