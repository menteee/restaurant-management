"""Tables, floor zones, occupancy snapshot, QR session exchange, and QR rotation."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Request

from ..context import AppContext, api_error, iso_now, new_id
from ..realtime import ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_table
from ..security import sign_qr_token, sign_token
from ..shared.models import QrSessionExchangeInput, UpdateTableStateInput
from ..shared.state_machines import can_transition_table


def compute_occupancy(ctx: AppContext) -> dict[str, Any]:
    tables = list(ctx.store.tables.values())
    total_cap = sum(t["capacity"] for t in tables)
    avail = sum(1 for t in tables if t["state"] == "AVAILABLE")
    occupied = sum(1 for t in tables if t["state"] in ("OCCUPIED", "BILL_REQUESTED"))
    reserved = sum(1 for t in tables if t["state"] == "RESERVED")
    cleaning = sum(1 for t in tables if t["state"] == "CLEANING")

    headcount = sum(s["partySize"] for s in ctx.store.sessions.values() if s["status"] != "CLOSED")
    one_hr_ago = datetime.now(timezone.utc) - timedelta(hours=1)
    entries_hr = sum(
        e["partySize"]
        for e in ctx.store.entry_events
        if e["direction"] == "IN" and datetime.fromisoformat(e["detectedAt"].replace("Z", "+00:00")) >= one_hr_ago
    )
    exits_hr = sum(
        e["partySize"]
        for e in ctx.store.entry_events
        if e["direction"] == "OUT" and datetime.fromisoformat(e["detectedAt"].replace("Z", "+00:00")) >= one_hr_ago
    )
    wl_count = sum(1 for w in ctx.store.waitlist.values() if w["status"] in ("WAITING", "CALLED"))
    wait_min = 0 if avail > 0 else max(8, (wl_count + 1) * 10)

    return {
        "branchId": ctx.settings.branch_id,
        "currentHeadcount": min(headcount, total_cap),
        "totalCapacity": total_cap,
        "utilizationPct": round((headcount / total_cap) * 100) if total_cap > 0 else 0,
        "tablesAvailable": avail,
        "tablesOccupied": occupied,
        "tablesReserved": reserved,
        "tablesCleaning": cleaning,
        "tablesTotal": len(tables),
        "waitlistCount": wl_count,
        "estimatedWaitMin": wait_min,
        "recentEntriesLastHour": entries_hr,
        "recentExitsLastHour": exits_hr,
        "updatedAt": iso_now(),
    }


def build_tables_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/tables", tags=["tables"])

    @router.get("")
    async def list_tables():
        zones = sorted(ctx.store.zones.values(), key=lambda z: z["sortOrder"])
        tables = [
            {
                **t,
                "qrToken": sign_qr_token(t["id"], t["qrSecretVersion"], ctx.settings.qr_token_secret),
                "activeSession": ctx.store.sessions.get(t["currentSessionId"]) if t["currentSessionId"] else None,
            }
            for t in ctx.store.tables.values()
        ]
        return {"branch": ctx.store.branch, "zones": zones, "tables": tables, "occupancy": compute_occupancy(ctx)}

    @router.post("/sessions/qr")
    async def exchange_qr(body: QrSessionExchangeInput):
        table = None
        if body.tableCode:
            table = next(
                (t for t in ctx.store.tables.values() if t["code"].upper() == body.tableCode.upper()),
                None,
            )
        if body.qrToken:
            parts = body.qrToken.split(".")
            candidate = ctx.store.tables.get(parts[0]) if parts else None
            if not candidate:
                return api_error(404, "TABLE_NOT_FOUND", "Invalid QR table token")
            expected = sign_qr_token(candidate["id"], candidate["qrSecretVersion"], ctx.settings.qr_token_secret)
            if body.qrToken != expected:
                return api_error(401, "QR_EXPIRED", "QR code has been rotated; please rescan")
            table = candidate

        if not table:
            return api_error(404, "TABLE_NOT_FOUND", "Table not found")
        if table["state"] == "OUT_OF_SERVICE":
            return api_error(409, "TABLE_UNAVAILABLE", f"Table {table['code']} is out of service")

        now = iso_now()
        session = ctx.store.sessions.get(table["currentSessionId"]) if table["currentSessionId"] else None
        if not session or session["status"] == "CLOSED":
            sid = new_id("ses")
            session = {
                "id": sid, "branchId": ctx.settings.branch_id, "tableId": table["id"],
                "partySize": min(body.partySize, table["capacity"]), "source": "QR_DIRECT",
                "status": "ACTIVE", "startedAt": now, "endedAt": None, "tokenHash": sid,
                "createdAt": now, "updatedAt": now,
            }
            ctx.store.sessions[sid] = session
            table["currentSessionId"] = sid
            if table["state"] in ("AVAILABLE", "RESERVED"):
                table["state"] = "OCCUPIED"
                table["lastStateChangedAt"] = now
                table["occupancyConfidence"] = 1.0
            table["updatedAt"] = now

        token = sign_token(
            {"sub": f"guest:{session['id']}", "role": "GUEST", "tableId": table["id"], "tableCode": table["code"], "sessionId": session["id"]},
            ctx.settings.jwt_secret,
        )
        ctx.flush()
        occ = compute_occupancy(ctx)
        await ctx.realtime.emit([room_table(table["id"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "table.updated", {"table": table, "occupancy": occ})
        return {"token": token, "table": table, "session": session}

    @router.patch("/{table_id}/state")
    async def update_state(table_id: str, body: UpdateTableStateInput, request: Request):
        table = ctx.store.tables.get(table_id)
        if not table:
            return api_error(404, "TABLE_NOT_FOUND", "Table not found")
        if not can_transition_table(table["state"], body.state):
            return api_error(409, "INVALID_TRANSITION", f"Cannot transition {table['code']} from {table['state']} to {body.state}")

        now = iso_now()
        table["state"] = body.state
        table["lastStateChangedAt"] = now
        table["updatedAt"] = now
        if body.state in ("AVAILABLE", "CLEANING"):
            if table["currentSessionId"]:
                prev = ctx.store.sessions.get(table["currentSessionId"])
                if prev and prev["status"] != "CLOSED":
                    prev["status"] = "CLOSED"
                    prev["endedAt"] = now
                    prev["updatedAt"] = now
                table["currentSessionId"] = None
            table["occupancyConfidence"] = 0.02 if body.state == "AVAILABLE" else 0.05

        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "RUNNER", "table.state_changed", "Table", table["id"], {"to": body.state})
        ctx.flush()
        occ = compute_occupancy(ctx)
        await ctx.realtime.emit([room_table(table["id"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS, ROOM_DISPLAY_STATUS], "table.updated", {"table": table, "occupancy": occ})
        if body.state == "CLEANING":
            await ctx.realtime.emit([ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "table.needs_cleaning", {"table": table})
        return {"table": table, "occupancy": occ}

    @router.post("/{table_id}/rotate-qr")
    async def rotate_qr(table_id: str):
        table = ctx.store.tables.get(table_id)
        if not table:
            return api_error(404, "TABLE_NOT_FOUND", "Table not found")
        table["qrSecretVersion"] += 1
        table["updatedAt"] = iso_now()
        qr_token = sign_qr_token(table["id"], table["qrSecretVersion"], ctx.settings.qr_token_secret)
        ctx.audit("manager", "MANAGER", "table.qr_rotated", "Table", table["id"], {"qrSecretVersion": table["qrSecretVersion"]})
        ctx.flush()
        return {"table": table, "qrToken": qr_token}

    return router
