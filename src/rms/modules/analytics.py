"""Analytics summary: revenue, AOV, prep time, SLA compliance, hourly footfall, top dishes."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter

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

    total_entries = sum(e["partySize"] for e in ctx.store.entry_events if e["direction"] == "IN")
    total_exits = sum(e["partySize"] for e in ctx.store.entry_events if e["direction"] == "OUT")

    now_hr = datetime.now().hour
    buckets = {f"{(now_hr - off) % 24:02d}:00": {"hour": f"{(now_hr - off) % 24:02d}:00", "entries": 0, "exits": 0, "orders": 0} for off in range(5, -1, -1)}
    for ev in ctx.store.entry_events:
        lbl = f"{datetime.fromisoformat(ev['detectedAt'].replace('Z', '+00:00')).astimezone().hour:02d}:00"
        if lbl in buckets:
            buckets[lbl]["entries" if ev["direction"] == "IN" else "exits"] += ev["partySize"]
    for o in valid:
        lbl = f"{datetime.fromisoformat(o['placedAt'].replace('Z', '+00:00')).astimezone().hour:02d}:00"
        if lbl in buckets:
            buckets[lbl]["orders"] += 1

    return {
        "branchId": ctx.settings.branch_id,
        "totalOrders": len(orders),
        "activeOrders": active_orders,
        "completedOrders": completed_orders,
        "cancelledOrders": cancelled_orders,
        "revenueMinor": revenue,
        "avgOrderValueMinor": aov,
        "avgPrepTimeMin": avg_prep,
        "openRequests": open_reqs,
        "escalatedRequests": escalated,
        "avgRequestResolutionSec": avg_res_sec,
        "slaCompliancePct": sla_pct,
        "totalEntriesToday": total_entries,
        "totalExitsToday": total_exits,
        "hourlyFootfall": list(buckets.values()),
        "topItems": sorted(top_map.values(), key=lambda x: x["quantity"], reverse=True)[:5],
        "generatedAt": iso_now(),
    }


def build_analytics_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/analytics", tags=["analytics"])

    @router.get("/summary")
    async def summary():
        return {"summary": compute_analytics(ctx), "occupancy": compute_occupancy(ctx), "recentAlerts": ctx.notifications.recent(15)}

    return router
