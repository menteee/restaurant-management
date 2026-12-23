"""Analytics summary, payment breakdown, category/station metrics, and CSV exports."""
from __future__ import annotations

import csv
import io
from datetime import datetime
from typing import Any

from fastapi import APIRouter
from fastapi.responses import Response

from ..context import AppContext, iso_now
from .tables import compute_occupancy


def compute_analytics(ctx: AppContext) -> dict[str, Any]:
    orders = list(ctx.store.orders.values())
    active_orders = sum(1 for o in orders if o["status"] in ("PENDING", "ACCEPTED", "PREPARING", "READY"))
    completed_orders = sum(1 for o in orders if o["status"] in ("SERVED", "COMPLETED"))
    cancelled_orders = sum(1 for o in orders if o["status"] == "CANCELLED")
    valid = [o for o in orders if o["status"] != "CANCELLED"]
    revenue = sum(o["totalMinor"] for o in valid)
    aov = round(revenue / len(valid)) if valid else 0

    # Payment & collected revenue breakdown
    payments = list(ctx.store.payments.values())
    succeeded = [p for p in payments if p["status"] == "SUCCEEDED"]
    collected = sum(p["amountMinor"] for p in succeeded)
    pending_payments_count = sum(1 for p in payments if p["status"] == "INITIATED")
    bills = list(ctx.store.bills.values())
    paid_bills = [b for b in bills if b["status"] == "PAID"]
    total_tax = sum(b["taxMinor"] for b in paid_bills)
    total_tips = sum(b["tipMinor"] for b in paid_bills)
    total_discounts = sum(b["discountMinor"] for b in paid_bills)
    open_dues = sum(max(0, b["totalMinor"] - b["paidMinor"]) for b in bills if b["status"] in ("PENDING_PAYMENT", "PARTIALLY_PAID"))

    pay_breakdown: dict[str, dict[str, Any]] = {}
    for p in succeeded:
        prov = p["provider"]
        cur = pay_breakdown.setdefault(prov, {"provider": prov, "count": 0, "amountMinor": 0})
        cur["count"] += 1
        cur["amountMinor"] += p["amountMinor"]

    prep_mins = []
    for o in orders:
        if o["readyAt"]:
            p = datetime.fromisoformat(o["placedAt"].replace("Z", "+00:00"))
            r = datetime.fromisoformat(o["readyAt"].replace("Z", "+00:00"))
            prep_mins.append(max(1.0, (r - p).total_seconds() / 60))
    avg_prep = round(sum(prep_mins) / len(prep_mins), 1) if prep_mins else 0

    reqs = list(ctx.store.requests.values())
    open_reqs = sum(1 for r in reqs if r["status"] in ("OPEN", "ACKNOWLEDGED", "IN_PROGRESS", "ESCALATED"))
    escalated = sum(1 for r in reqs if r["status"] == "ESCALATED")
    resolved_secs = []
    for r in reqs:
        if r["resolvedAt"]:
            c = datetime.fromisoformat(r["createdAt"].replace("Z", "+00:00"))
            res = datetime.fromisoformat(r["resolvedAt"].replace("Z", "+00:00"))
            resolved_secs.append((res - c).total_seconds())
    avg_res_sec = round(sum(resolved_secs) / len(resolved_secs)) if resolved_secs else 0
    compliant = sum(1 for r in reqs if not r["escalatedAt"])
    sla_pct = round((compliant / len(reqs)) * 100) if reqs else 100

    top_map: dict[str, dict[str, Any]] = {}
    cat_map: dict[str, dict[str, Any]] = {}
    station_queue: dict[str, int] = {"HOT": 0, "GRILL": 0, "COLD": 0, "BAR": 0, "PASS": 0}
    for o in valid:
        for i in o["items"]:
            if i["status"] == "CANCELLED":
                continue
            cur = top_map.setdefault(
                i["menuItemId"],
                {"menuItemId": i["menuItemId"], "name": i["nameSnapshot"], "quantity": 0, "revenueMinor": 0},
            )
            cur["quantity"] += i["quantity"]
            cur["revenueMinor"] += i["unitPriceMinor"] * i["quantity"]

            mi = ctx.store.menu_items.get(i["menuItemId"])
            cat = ctx.store.categories.get(mi["categoryId"]) if mi else None
            cname = cat["name"] if cat else "Other"
            cc = cat_map.setdefault(cname, {"name": cname, "quantity": 0, "revenueMinor": 0})
            cc["quantity"] += i["quantity"]
            cc["revenueMinor"] += i["unitPriceMinor"] * i["quantity"]

            if i["status"] in ("QUEUED", "PREPARING"):
                station_queue[i["station"]] = station_queue.get(i["station"], 0) + i["quantity"]

    total_entries = sum(e["partySize"] for e in ctx.store.entry_events if e["direction"] == "IN")
    total_exits = sum(e["partySize"] for e in ctx.store.entry_events if e["direction"] == "OUT")

    now_hr = datetime.now().hour
    buckets = {
        f"{(now_hr - off) % 24:02d}:00": {"hour": f"{(now_hr - off) % 24:02d}:00", "entries": 0, "exits": 0, "orders": 0, "revenueMinor": 0}
        for off in range(5, -1, -1)
    }
    for ev in ctx.store.entry_events:
        lbl = f"{datetime.fromisoformat(ev['detectedAt'].replace('Z', '+00:00')).astimezone().hour:02d}:00"
        if lbl in buckets:
            buckets[lbl]["entries" if ev["direction"] == "IN" else "exits"] += ev["partySize"]
    for o in valid:
        lbl = f"{datetime.fromisoformat(o['placedAt'].replace('Z', '+00:00')).astimezone().hour:02d}:00"
        if lbl in buckets:
            buckets[lbl]["orders"] += 1
            buckets[lbl]["revenueMinor"] += o["totalMinor"]

    fb = ctx.store.feedback
    avg_rating = round(sum(f["rating"] for f in fb) / len(fb), 1) if fb else 0

    return {
        "branchId": ctx.settings.branch_id,
        "totalOrders": len(orders),
        "activeOrders": active_orders,
        "completedOrders": completed_orders,
        "cancelledOrders": cancelled_orders,
        "revenueMinor": revenue,
        "collectedRevenueMinor": collected,
        "openDuesMinor": open_dues,
        "pendingPaymentsCount": pending_payments_count,
        "totalTaxCollectedMinor": total_tax,
        "totalTipsMinor": total_tips,
        "totalDiscountsMinor": total_discounts,
        "avgOrderValueMinor": aov,
        "avgPrepTimeMin": avg_prep,
        "openRequests": open_reqs,
        "escalatedRequests": escalated,
        "avgRequestResolutionSec": avg_res_sec,
        "slaCompliancePct": sla_pct,
        "totalEntriesToday": total_entries,
        "totalExitsToday": total_exits,
        "hourlyFootfall": list(buckets.values()),
        "topItems": sorted(top_map.values(), key=lambda x: x["revenueMinor"], reverse=True)[:6],
        "categoryBreakdown": sorted(cat_map.values(), key=lambda x: x["revenueMinor"], reverse=True),
        "paymentBreakdown": list(pay_breakdown.values()),
        "stationQueue": station_queue,
        "avgRating": avg_rating,
        "feedbackCount": len(fb),
        "generatedAt": iso_now(),
    }


def build_analytics_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/analytics", tags=["analytics"])

    @router.get("/summary")
    async def summary():
        return {
            "summary": compute_analytics(ctx),
            "occupancy": compute_occupancy(ctx),
            "recentAlerts": ctx.notifications.recent(15),
        }

    @router.get("/export/orders.csv")
    async def export_orders_csv():
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["OrderNumber", "Type", "Table", "Status", "Items", "SubtotalINR", "TaxINR", "TotalINR", "PlacedAt", "ReadyAt", "ServedAt"])
        for o in sorted(ctx.store.orders.values(), key=lambda x: x["placedAt"], reverse=True):
            items_txt = "; ".join(f"{i['quantity']}x {i['nameSnapshot']}" for i in o["items"] if i["status"] != "CANCELLED")
            w.writerow([
                o["orderNumber"], o["type"], o["tableCode"] or "Takeaway", o["status"], items_txt,
                f"{o['subtotalMinor']/100:.2f}", f"{o['taxMinor']/100:.2f}", f"{o['totalMinor']/100:.2f}",
                o["placedAt"], o.get("readyAt") or "", o.get("servedAt") or "",
            ])
        return Response(
            content=buf.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="rasoi-flow-orders.csv"'},
        )

    @router.get("/export/bills.csv")
    async def export_bills_csv():
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["BillID", "Table", "Status", "SubtotalINR", "DiscountINR", "ServiceChargeINR", "GSTINR", "TipINR", "TotalINR", "PaidINR", "PromoCode", "ClosedAt"])
        for b in sorted(ctx.store.bills.values(), key=lambda x: x["updatedAt"], reverse=True):
            w.writerow([
                b["id"], b["tableCode"], b["status"],
                f"{b['subtotalMinor']/100:.2f}", f"{b['discountMinor']/100:.2f}",
                f"{b.get('serviceChargeMinor', 0)/100:.2f}", f"{b['taxMinor']/100:.2f}",
                f"{b['tipMinor']/100:.2f}", f"{b['totalMinor']/100:.2f}",
                f"{b['paidMinor']/100:.2f}", b.get("promoCode") or "", b.get("closedAt") or "",
            ])
        return Response(
            content=buf.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="rasoi-flow-bills.csv"'},
        )

    return router
