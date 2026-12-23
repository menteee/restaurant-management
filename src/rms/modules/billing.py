"""Billing, GST calculation, service charge, discounts, split, real UPI QR SVG, refunds & settlement."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import Response

from ..adapters.payments import build_upi_intent, initiate_payment
from ..context import AppContext, api_error, iso_now, new_id
from ..realtime import ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_table
from ..security import sign_qr_token
from ..shared.models import ApplyDiscountInput, PayBillInput, RefundBillInput, SplitBillInput
from ..shared.money import compute_tax_minor
from ..shared.qr import qr_svg
from .tables import compute_occupancy


def _recompute_bill_amounts(ctx: AppContext, bill: dict[str, Any]) -> None:
    subtotal = int(bill["subtotalMinor"])
    discount = min(subtotal, int(bill.get("discountMinor", 0)))
    bill["discountMinor"] = discount
    taxable = max(0, subtotal - discount)
    sc_bps = ctx.service_charge_bps()
    service_charge = compute_tax_minor(taxable, sc_bps) if sc_bps > 0 else 0
    tax = compute_tax_minor(taxable + service_charge, ctx.tax_rate_bps())
    tip = int(bill.get("tipMinor", 0))
    bill["serviceChargeMinor"] = service_charge
    bill["taxMinor"] = tax
    bill["totalMinor"] = taxable + service_charge + tax + tip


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
            mods = ", ".join(m.get("label", "") for m in item.get("selectedModifiers", []) if m.get("label"))
            line_items.append(
                {
                    "orderId": order["id"],
                    "orderNumber": order["orderNumber"],
                    "itemName": item["nameSnapshot"],
                    "modifiers": mods,
                    "quantity": item["quantity"],
                    "unitPriceMinor": item["unitPriceMinor"],
                    "lineTotalMinor": line_total,
                }
            )

    existing = next((b for b in ctx.store.bills.values() if b["sessionId"] == session_id), None)
    now = iso_now()
    if existing:
        if existing["status"] not in ("PAID", "REFUNDED"):
            existing["subtotalMinor"] = subtotal_minor
            existing["tableId"] = table["id"]
            existing["tableCode"] = table["code"]
            existing["lineItems"] = line_items
            if subtotal_minor > 0 and existing["status"] == "DRAFT":
                existing["status"] = "PENDING_PAYMENT"
            _recompute_bill_amounts(ctx, existing)
            existing["updatedAt"] = now
        return existing

    bill_id = new_id("bill")
    bill: dict[str, Any] = {
        "id": bill_id, "branchId": ctx.settings.branch_id, "sessionId": session_id,
        "tableId": table["id"], "tableCode": table["code"],
        "subtotalMinor": subtotal_minor, "discountMinor": 0, "discountReason": None,
        "promoCode": None, "serviceChargeMinor": 0, "taxMinor": 0,
        "tipMinor": 0, "totalMinor": 0, "paidMinor": 0,
        "status": "PENDING_PAYMENT" if subtotal_minor > 0 else "DRAFT",
        "splitMode": "NONE", "splitCount": 1, "lineItems": line_items,
        "closedAt": None, "createdAt": now, "updatedAt": now,
    }
    _recompute_bill_amounts(ctx, bill)
    ctx.store.bills[bill_id] = bill
    return bill


async def _close_table_on_paid(ctx: AppContext, bill: dict[str, Any], now: str) -> None:
    bill["closedAt"] = now
    session = ctx.store.sessions.get(bill["sessionId"])
    if session:
        session["status"] = "CLOSED"
        session["endedAt"] = now
        session["updatedAt"] = now
    # Mark served/ready orders in this session as COMPLETED
    for o in ctx.store.orders.values():
        if o["sessionId"] == bill["sessionId"] and o["status"] in ("READY", "SERVED"):
            o["status"] = "COMPLETED"
            o["updatedAt"] = now
    # Resolve any open BILL requests for this table
    for r in ctx.store.requests.values():
        if r["tableId"] == bill["tableId"] and r["type"] == "BILL" and r["status"] not in ("RESOLVED", "CANCELLED"):
            r["status"] = "RESOLVED"
            r["resolvedAt"] = now
            r["updatedAt"] = now
    table = ctx.store.tables.get(bill["tableId"])
    if table:
        table["state"] = "CLEANING"
        table["currentSessionId"] = None
        table["lastStateChangedAt"] = now
        table["updatedAt"] = now
        await ctx.realtime.emit([ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "table.needs_cleaning", {"table": table})
        await ctx.realtime.emit([room_table(table["id"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "table.updated", {"table": table, "occupancy": compute_occupancy(ctx)})


def build_invoice_payload(ctx: AppContext, bill: dict[str, Any]) -> dict[str, Any]:
    tax_bps = ctx.tax_rate_bps()
    half_tax = bill["taxMinor"] // 2
    other_half = bill["taxMinor"] - half_tax
    payments = [p for p in ctx.store.payments.values() if p["billId"] == bill["id"]]
    settings = ctx.store.branch.get("settings", {})
    return {
        "invoiceNumber": f"INV-{bill['id'][-6:].upper()}",
        "restaurant": {
            "name": ctx.store.branch["name"],
            "tagline": settings.get("tagline", ""),
            "address": settings.get("address", ""),
            "phone": settings.get("phone", ""),
            "gstin": settings.get("gstin", ""),
            "receiptFooter": settings.get("receiptFooter", ""),
        },
        "bill": bill,
        "cgstMinor": half_tax,
        "sgstMinor": other_half,
        "taxRatePct": round(tax_bps / 100, 2),
        "serviceChargePct": round(ctx.service_charge_bps() / 100, 2),
        "payments": payments,
        "currency": ctx.currency(),
    }


def build_billing_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1", tags=["billing"])

    @router.get("/bills/session/{session_id}")
    async def get_session_bill(session_id: str):
        bill = _build_or_refresh_bill(ctx, session_id)
        if not bill:
            return api_error(404, "SESSION_NOT_FOUND", "Table session not found")
        ctx.flush()
        payments = [p for p in ctx.store.payments.values() if p["billId"] == bill["id"]]
        settings = ctx.store.branch.get("settings", {})
        return {
            "bill": bill,
            "payments": payments,
            "currency": ctx.currency(),
            "taxRateBps": ctx.tax_rate_bps(),
            "serviceChargeBps": ctx.service_charge_bps(),
            "upiId": settings.get("upiId", "rasoiflow@upi"),
            "availablePromos": [
                {"code": code, "label": p.get("label", code)}
                for code, p in settings.get("promoCodes", {}).items()
                if p.get("active", True)
            ],
        }

    @router.get("/bills")
    async def list_bills():
        for sid, ses in list(ctx.store.sessions.items()):
            if ses["status"] != "CLOSED":
                _build_or_refresh_bill(ctx, sid)
        ctx.flush()
        bills = []
        for b in sorted(ctx.store.bills.values(), key=lambda x: x["updatedAt"], reverse=True):
            if b["subtotalMinor"] == 0 and b["status"] == "DRAFT":
                continue
            ps = [p for p in ctx.store.payments.values() if p["billId"] == b["id"]]
            bills.append({**b, "payments": ps, "hasPendingPayment": any(p["status"] == "INITIATED" for p in ps)})
        pending_payments = [
            {
                **p,
                "tableCode": ctx.store.bills[p["billId"]]["tableCode"] if p["billId"] in ctx.store.bills else "?",
                "billTotalMinor": ctx.store.bills[p["billId"]]["totalMinor"] if p["billId"] in ctx.store.bills else p["amountMinor"],
            }
            for p in sorted(ctx.store.payments.values(), key=lambda x: x["createdAt"], reverse=True)
            if p["status"] == "INITIATED"
        ]
        return {"bills": bills, "pendingPayments": pending_payments}

    @router.get("/bills/{bill_id}/invoice")
    async def get_invoice(bill_id: str):
        bill = ctx.store.bills.get(bill_id)
        if not bill:
            return api_error(404, "BILL_NOT_FOUND", "Bill not found")
        return build_invoice_payload(ctx, bill)

    @router.post("/bills/{bill_id}/discount")
    async def apply_discount(bill_id: str, body: ApplyDiscountInput, request: Request):
        bill = ctx.store.bills.get(bill_id)
        if not bill:
            return api_error(404, "BILL_NOT_FOUND", "Bill not found")
        if bill["status"] in ("PAID", "REFUNDED"):
            return api_error(409, "BILL_CLOSED", "Cannot modify a settled bill")

        subtotal = int(bill["subtotalMinor"])
        discount_minor = 0
        reason = (body.reason or "").strip() or None
        promo_used = None

        if body.promoCode:
            code = body.promoCode.strip().upper()
            promos = ctx.store.branch.get("settings", {}).get("promoCodes", {})
            promo = promos.get(code)
            if not promo or not promo.get("active", True):
                return api_error(404, "INVALID_PROMO", f"Promo code '{code}' is not valid")
            min_sub = int(promo.get("minSubtotalMinor", 0))
            if subtotal < min_sub:
                return api_error(409, "MIN_ORDER_NOT_MET", f"Minimum order of ₹{min_sub // 100} required for {code}")
            if "percent" in promo:
                discount_minor = round(subtotal * float(promo["percent"]) / 100)
                if "maxDiscountMinor" in promo:
                    discount_minor = min(discount_minor, int(promo["maxDiscountMinor"]))
            elif "amountMinor" in promo:
                discount_minor = int(promo["amountMinor"])
            promo_used = code
            reason = promo.get("label", f"Promo {code}")
        elif body.percent is not None:
            discount_minor = round(subtotal * body.percent / 100)
            reason = reason or f"{body.percent:g}% discount"
        elif body.amountMinor is not None:
            discount_minor = int(body.amountMinor)
            reason = reason or "Flat discount"

        bill["discountMinor"] = min(subtotal, max(0, discount_minor))
        bill["discountReason"] = reason if bill["discountMinor"] > 0 else None
        bill["promoCode"] = promo_used
        _recompute_bill_amounts(ctx, bill)
        bill["updatedAt"] = iso_now()
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "guest", claims["role"] if claims else "GUEST", "bill.discount_applied", "Bill", bill_id, {"discountMinor": bill["discountMinor"], "promo": promo_used, "reason": reason})
        ctx.flush()
        await ctx.realtime.emit([room_table(bill["tableId"]), ROOM_OPS_MANAGERS], "bill.updated", {"bill": bill})
        return {"bill": bill}

    @router.post("/bills/{bill_id}/split")
    async def split_bill(bill_id: str, body: SplitBillInput):
        bill = ctx.store.bills.get(bill_id)
        if not bill:
            return api_error(404, "BILL_NOT_FOUND", "Bill not found")
        bill["splitMode"] = "EQUAL" if body.splitCount > 1 else "NONE"
        bill["splitCount"] = body.splitCount
        bill["updatedAt"] = iso_now()
        ctx.flush()
        return {"bill": bill, "perPersonMinor": (bill["totalMinor"] + body.splitCount - 1) // body.splitCount}

    @router.post("/bills/{bill_id}/pay")
    async def pay_bill(bill_id: str, body: PayBillInput, request: Request):
        bill = ctx.store.bills.get(bill_id)
        if not bill:
            return api_error(404, "BILL_NOT_FOUND", "Bill not found")
        if bill["status"] == "PAID":
            return api_error(409, "ALREADY_PAID", "Bill is already settled")
        if bill["subtotalMinor"] <= 0:
            return api_error(409, "EMPTY_BILL", "No items on this bill to pay")

        bill["tipMinor"] = body.tipMinor
        bill["splitMode"] = body.splitMode
        bill["splitCount"] = body.splitCount
        _recompute_bill_amounts(ctx, bill)
        due = max(0, bill["totalMinor"] - bill["paidMinor"])
        charge = min(due, body.amountMinor or due)

        settings = ctx.store.branch.get("settings", {})
        claims = ctx.extract_claims(request)
        is_staff = bool(claims and claims.get("role") in ("MANAGER", "CASHIER"))
        payment, auto_confirmed = initiate_payment(
            bill["id"],
            ctx.settings.branch_id,
            bill["tableCode"],
            charge,
            ctx.currency(),
            body.provider,
            upi_id=settings.get("upiId", "rasoiflow@upi"),
            merchant_name=settings.get("upiMerchantName", ctx.store.branch["name"]),
            confirm_immediately=body.confirmImmediately and is_staff,
            reference_note=body.referenceNote,
        )
        ctx.store.payments[payment["id"]] = payment

        now = iso_now()
        if auto_confirmed:
            bill["paidMinor"] += payment["amountMinor"]
            bill["status"] = "PAID" if bill["paidMinor"] >= bill["totalMinor"] else "PARTIALLY_PAID"
            if bill["status"] == "PAID":
                await _close_table_on_paid(ctx, bill, now)
        bill["updatedAt"] = now
        ctx.audit(claims["sub"] if claims else "guest", claims["role"] if claims else "GUEST", "bill.payment_initiated", "Bill", bill_id, {"provider": body.provider, "amountMinor": charge, "status": payment["status"]})
        ctx.flush()
        await ctx.realtime.emit([room_table(bill["tableId"]), ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS], "bill.updated", {"bill": bill, "payment": payment})
        return {"bill": bill, "payment": payment}

    @router.post("/payments/{payment_id}/confirm")
    async def confirm_payment(payment_id: str, request: Request):
        payment = ctx.store.payments.get(payment_id)
        if not payment:
            return api_error(404, "PAYMENT_NOT_FOUND", "Payment not found")
        if payment["status"] == "FAILED":
            return api_error(409, "PAYMENT_FAILED", "Cannot confirm a rejected payment")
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
            claims = ctx.extract_claims(request)
            ctx.audit(claims["sub"] if claims else "cashier", claims["role"] if claims else "CASHIER", "payment.confirmed", "Payment", payment_id, {"amountMinor": payment["amountMinor"], "table": bill["tableCode"]})
            ctx.flush()
            await ctx.realtime.emit([room_table(bill["tableId"]), ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS], "bill.updated", {"bill": bill, "payment": payment})
        return {"bill": bill, "payment": payment}

    @router.post("/payments/{payment_id}/fail")
    async def fail_payment(payment_id: str, request: Request):
        payment = ctx.store.payments.get(payment_id)
        if not payment:
            return api_error(404, "PAYMENT_NOT_FOUND", "Payment not found")
        if payment["status"] == "SUCCEEDED":
            return api_error(409, "ALREADY_CONFIRMED", "Cannot reject a confirmed payment")
        now = iso_now()
        payment["status"] = "FAILED"
        payment["updatedAt"] = now
        bill = ctx.store.bills.get(payment["billId"])
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "cashier", claims["role"] if claims else "CASHIER", "payment.rejected", "Payment", payment_id)
        ctx.flush()
        if bill:
            await ctx.realtime.emit([room_table(bill["tableId"]), ROOM_OPS_MANAGERS], "bill.updated", {"bill": bill, "payment": payment})
        return {"payment": payment}

    @router.post("/bills/{bill_id}/refund")
    async def refund_bill(bill_id: str, body: RefundBillInput, request: Request):
        claims = ctx.extract_claims(request)
        bill = ctx.store.bills.get(bill_id)
        if not bill:
            return api_error(404, "BILL_NOT_FOUND", "Bill not found")
        if bill["status"] != "PAID":
            return api_error(409, "NOT_PAID", "Only paid bills can be refunded")
        now = iso_now()
        bill["status"] = "REFUNDED"
        bill["refundReason"] = body.reason
        bill["updatedAt"] = now
        for p in ctx.store.payments.values():
            if p["billId"] == bill_id and p["status"] == "SUCCEEDED":
                p["status"] = "REFUNDED"
                p["updatedAt"] = now
        ctx.audit(claims["sub"] if claims else "manager", claims["role"] if claims else "MANAGER", "bill.refunded", "Bill", bill_id, {"reason": body.reason, "amountMinor": bill["paidMinor"]})
        ctx.flush()
        await ctx.realtime.emit([room_table(bill["tableId"]), ROOM_OPS_MANAGERS], "bill.updated", {"bill": bill})
        return {"bill": bill}

    # ---------- Real Scannable SVG QR Endpoints ----------
    @router.get("/qr/table/{table_id}")
    async def table_qr_svg(table_id: str, request: Request, size: int = 240):
        table = ctx.store.tables.get(table_id)
        if not table:
            return api_error(404, "TABLE_NOT_FOUND", "Table not found")
        token = sign_qr_token(table["id"], table["qrSecretVersion"], ctx.settings.qr_token_secret)
        base = str(request.base_url).rstrip("/")
        url = f"{base}/customer?table={table['code']}&qr={token}"
        svg = qr_svg(url, pixel_size=max(120, min(600, size)))
        return Response(content=svg, media_type="image/svg+xml", headers={"Cache-Control": "no-store"})

    @router.get("/qr/upi")
    async def upi_qr_svg(tableCode: str = "T1", amountMinor: int = 10000, size: int = 220):
        settings = ctx.store.branch.get("settings", {})
        intent = build_upi_intent(
            settings.get("upiId", "rasoiflow@upi"),
            settings.get("upiMerchantName", ctx.store.branch["name"]),
            tableCode,
            max(100, amountMinor),
            ctx.currency(),
        )
        svg = qr_svg(intent, pixel_size=max(120, min(500, size)))
        return Response(content=svg, media_type="image/svg+xml", headers={"Cache-Control": "no-store"})

    return router
