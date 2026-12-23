"""Billing, GST calculation, UPI QR intent generation, and settlement module."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter

from ..adapters.payments import initiate_payment
from ..context import AppContext, api_error, iso_now, new_id
from ..realtime import ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_table
from ..shared.models import PayBillInput
from ..shared.money import compute_tax_minor
from .tables import compute_occupancy


def _build_or_refresh_bill(ctx: AppContext, session_id: str) -> dict[str, Any] | None:
    session = ctx.store.sessions.get(session_id)
    if not session:
        return None
    table = ctx.store.tables.get(session["tableId"])
    if not table:
        return None

    orders = [o for o in ctx.store.orders.values() if o["sessionId"] == session_id and o["status"] != "CANCELLED"]
    line_items = []
    subtotal_minor = 0
    for order in orders:
        for item in order["items"]:
            if item["status"] == "CANCELLED":
                continue
            line_total = item["unitPriceMinor"] * item["quantity"]
            subtotal_minor += line_total
            line_items.append(
                {
                    "orderId": order["id"], "orderNumber": order["orderNumber"],
                    "itemName": item["nameSnapshot"], "quantity": item["quantity"],
                    "unitPriceMinor": item["unitPriceMinor"], "lineTotalMinor": line_total,
                }
            )

    tax_minor = compute_tax_minor(subtotal_minor, ctx.settings.tax_rate_bps)
    existing = next((b for b in ctx.store.bills.values() if b["sessionId"] == session_id), None)
    now = iso_now()
    if existing:
        if existing["status"] != "PAID":
            existing["subtotalMinor"] = subtotal_minor
            existing["taxMinor"] = tax_minor
            existing["totalMinor"] = max(0, subtotal_minor - existing["discountMinor"] + tax_minor + existing["tipMinor"])
            existing["lineItems"] = line_items
            existing["updatedAt"] = now
        return existing

    bill_id = new_id("bill")
    bill = {
        "id": bill_id, "branchId": ctx.settings.branch_id, "sessionId": session_id,
        "tableId": table["id"], "tableCode": table["code"],
        "subtotalMinor": subtotal_minor, "discountMinor": 0, "taxMinor": tax_minor,
        "tipMinor": 0, "totalMinor": subtotal_minor + tax_minor, "paidMinor": 0,
        "status": "PENDING_PAYMENT" if subtotal_minor > 0 else "DRAFT",
        "splitMode": "NONE", "lineItems": line_items, "closedAt": None,
        "createdAt": now, "updatedAt": now,
    }
    ctx.store.bills[bill_id] = bill
    return bill


async def _close_table_on_paid(ctx: AppContext, bill: dict[str, Any], now: str) -> None:
    bill["closedAt"] = now
    session = ctx.store.sessions.get(bill["sessionId"])
    if session:
        session["status"] = "CLOSED"
        session["endedAt"] = now
        session["updatedAt"] = now
    table = ctx.store.tables.get(bill["tableId"])
    if table:
        table["state"] = "CLEANING"
        table["currentSessionId"] = None
        table["lastStateChangedAt"] = now
        table["updatedAt"] = now
        await ctx.realtime.emit([ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "table.needs_cleaning", {"table": table})
        await ctx.realtime.emit([room_table(table["id"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "table.updated", {"table": table, "occupancy": compute_occupancy(ctx)})


def build_billing_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1", tags=["billing"])

    @router.get("/bills/session/{session_id}")
    async def get_session_bill(session_id: str):
        bill = _build_or_refresh_bill(ctx, session_id)
        if not bill:
            return api_error(404, "SESSION_NOT_FOUND", "Table session not found")
        ctx.flush()
        payments = [p for p in ctx.store.payments.values() if p["billId"] == bill["id"]]
        return {"bill": bill, "payments": payments, "currency": ctx.settings.currency, "taxRateBps": ctx.settings.tax_rate_bps}

    @router.get("/bills")
    async def list_bills():
        for sid in list(ctx.store.sessions.keys()):
            _build_or_refresh_bill(ctx, sid)
        ctx.flush()
        return {"bills": sorted(ctx.store.bills.values(), key=lambda b: b["updatedAt"], reverse=True)}

    @router.post("/bills/{bill_id}/pay")
    async def pay_bill(bill_id: str, body: PayBillInput):
        bill = ctx.store.bills.get(bill_id)
        if not bill:
            return api_error(404, "BILL_NOT_FOUND", "Bill not found")
        if bill["status"] == "PAID":
            return api_error(409, "ALREADY_PAID", "Bill is already settled")

        bill["tipMinor"] = body.tipMinor
        bill["splitMode"] = body.splitMode
        bill["totalMinor"] = bill["subtotalMinor"] - bill["discountMinor"] + bill["taxMinor"] + bill["tipMinor"]
        due = max(0, bill["totalMinor"] - bill["paidMinor"])
        charge = min(due, body.amountMinor or due)

        payment, auto_confirmed = initiate_payment(bill["id"], ctx.settings.branch_id, bill["tableCode"], charge, ctx.settings.currency, body.provider)
        ctx.store.payments[payment["id"]] = payment

        now = iso_now()
        if auto_confirmed:
            bill["paidMinor"] += payment["amountMinor"]
            bill["status"] = "PAID" if bill["paidMinor"] >= bill["totalMinor"] else "PARTIALLY_PAID"
            if bill["status"] == "PAID":
                await _close_table_on_paid(ctx, bill, now)
        bill["updatedAt"] = now
        ctx.flush()
        await ctx.realtime.emit([room_table(bill["tableId"]), ROOM_OPS_MANAGERS], "bill.updated", {"bill": bill})
        return {"bill": bill, "payment": payment}

    @router.post("/payments/{payment_id}/confirm")
    async def confirm_payment(payment_id: str):
        payment = ctx.store.payments.get(payment_id)
        if not payment:
            return api_error(404, "PAYMENT_NOT_FOUND", "Payment not found")
        bill = ctx.store.bills.get(payment["billId"])
        if not bill:
            return api_error(404, "BILL_NOT_FOUND", "Bill not found")

        if payment["status"] != "SUCCEEDED":
            now = iso_now()
            payment["status"] = "SUCCEEDED"
            payment["paidAt"] = now
            payment["updatedAt"] = now
            bill["paidMinor"] += payment["amountMinor"]
            bill["status"] = "PAID" if bill["paidMinor"] >= bill["totalMinor"] else "PARTIALLY_PAID"
            if bill["status"] == "PAID":
                await _close_table_on_paid(ctx, bill, now)
            bill["updatedAt"] = now
            ctx.flush()
            await ctx.realtime.emit([room_table(bill["tableId"]), ROOM_OPS_MANAGERS], "bill.updated", {"bill": bill})
        return {"bill": bill, "payment": payment}

    return router
