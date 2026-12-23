"""Unit tests for shared state machines, GST calculation, and currency formatting."""
from rms.shared.money import compute_tax_minor, format_money
from rms.shared.state_machines import (
    can_transition_order,
    can_transition_request,
    can_transition_table,
    derive_order_status_from_items,
)


def test_table_transitions():
    assert can_transition_table("AVAILABLE", "RESERVED") is True
    assert can_transition_table("RESERVED", "OCCUPIED") is True
    assert can_transition_table("OCCUPIED", "CLEANING") is True
    assert can_transition_table("CLEANING", "AVAILABLE") is True
    assert can_transition_table("CLEANING", "OCCUPIED") is False
    assert can_transition_table("OUT_OF_SERVICE", "OCCUPIED") is False


def test_derive_order_status():
    assert derive_order_status_from_items(["QUEUED", "QUEUED"]) == "ACCEPTED"
    assert derive_order_status_from_items(["QUEUED", "PREPARING"]) == "PREPARING"
    assert derive_order_status_from_items(["READY", "READY"]) == "READY"
    assert derive_order_status_from_items(["READY", "SERVED"]) == "READY"
    assert derive_order_status_from_items(["SERVED", "CANCELLED"]) == "SERVED"
    assert derive_order_status_from_items(["CANCELLED"]) == "CANCELLED"


def test_order_and_request_guards():
    assert can_transition_order("PENDING", "PREPARING") is True
    assert can_transition_order("COMPLETED", "PREPARING") is False
    assert can_transition_request("OPEN", "ESCALATED") is True
    assert can_transition_request("RESOLVED", "OPEN") is False


def test_gst_and_money_formatting():
    assert compute_tax_minor(100000, 500) == 5000
    assert format_money(45000, "INR") == "₹450"
    assert format_money(30450, "INR") == "₹304.50"
