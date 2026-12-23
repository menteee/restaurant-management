"""Tables, floor zones, occupancy snapshot, QR session exchange, transfer, and CRUD."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..context import AppContext, api_error, iso_now, new_id
from ..realtime import ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_table
from ..security import sign_qr_token, sign_token
from ..shared.models import (
    CreateTableInput,
    CreateZoneInput,
    QrSessionExchangeInput,
    TransferTableInput,
    UpdateTableInput,
    UpdateTableStateInput,
)
from ..shared.state_machines import can_transition_table


def compute_occupancy(ctx: AppContext) -> dict[str, Any]:
    tables = list(ctx.store.tables.values())
    total_cap = sum(t["capacity"] for t in tables if t["state"] != "OUT_OF_SERVICE")
    avail = sum(1 for t in tables if t["state"] == "AVAILABLE")
    occupied = sum(1 for t in tables if t["state"] in ("OCCUPIED", "BILL_REQUESTED"))
    reserved = sum(1 for t in tables if t["state"] == "RESERVED")
    cleaning = sum(1 for t in tables if t["state"] == "CLEANING")
    out_of_service = sum(1 for t in tables if t["state"] == "OUT_OF_SERVICE")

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
        "currentHeadcount": min(headcount, total_cap) if total_cap else 0,
        "totalCapacity": total_cap,
        "utilizationPct": round((min(headcount, total_cap) / total_cap) * 100) if total_cap > 0 else 0,
        "tablesAvailable": avail,
        "tablesOccupied": occupied,
        "tablesReserved": reserved,
        "tablesCleaning": cleaning,
        "tablesOutOfService": out_of_service,
        "tablesTotal": len(tables),
        "waitlistCount": wl_count,
        "estimatedWaitMin": wait_min,
        "recentEntriesLastHour": entries_hr,
        "recentExitsLastHour": exits_hr,
        "updatedAt": iso_now(),
    }


def _enrich_table(ctx: AppContext, t: dict[str, Any]) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    session = ctx.store.sessions.get(t["currentSessionId"]) if t["currentSessionId"] else None
    active_orders = [
        o for o in ctx.store.orders.values()
        if o["tableId"] == t["id"] and o["status"] not in ("CANCELLED", "COMPLETED")
    ]
    open_reqs = [
        r for r in ctx.store.requests.values()
        if r["tableId"] == t["id"] and r["status"] not in ("RESOLVED", "CANCELLED")
    ]
    bill = None
    if session:
        bill = next((b for b in ctx.store.bills.values() if b["sessionId"] == session["id"]), None)
    elapsed_min = 0
    if session and session.get("startedAt"):
        try:
            started = datetime.fromisoformat(session["startedAt"].replace("Z", "+00:00"))
            elapsed_min = max(0, int((now - started).total_seconds() // 60))
        except Exception:
            elapsed_min = 0

    bill_total = 0
    if bill and bill["status"] != "PAID":
        bill_total = bill["totalMinor"]
    elif session:
        bill_total = sum(o["totalMinor"] for o in ctx.store.orders.values() if o["sessionId"] == session["id"] and o["status"] != "CANCELLED")

    return {
        **t,
        "qrToken": sign_qr_token(t["id"], t["qrSecretVersion"], ctx.settings.qr_token_secret),
        "activeSession": session,
        "activeOrdersCount": len(active_orders),
        "readyOrdersCount": sum(1 for o in active_orders if o["status"] == "READY"),
        "openRequestsCount": len(open_reqs),
        "hasUrgentRequest": any(r["priority"] == "URGENT" or r["status"] == "ESCALATED" for r in open_reqs),
        "activeBillTotalMinor": bill_total,
        "elapsedMinutes": elapsed_min,
    }


def build_tables_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/tables", tags=["tables"])

    @router.get("")
    async def list_tables():
        zones = sorted(ctx.store.zones.values(), key=lambda z: z["sortOrder"])
        tables = sorted((_enrich_table(ctx, t) for t in ctx.store.tables.values()), key=lambda t: t["code"])
        return {"branch": ctx.store.branch, "zones": zones, "tables": tables, "occupancy": compute_occupancy(ctx)}

    @router.post("")
    async def create_table(body: CreateTableInput, request: Request):
        code = body.code.strip().upper()
        if any(t["code"].upper() == code for t in ctx.store.tables.values()):
            return api_error(409, "DUPLICATE_CODE", f"Table {code} already exists")
        if body.zoneId not in ctx.store.zones:
            return api_error(400, "ZONE_NOT_FOUND", "Zone does not exist")
        now = iso_now()
        tid = new_id("tbl")
        table = {
            "id": tid, "branchId": ctx.settings.branch_id, "zoneId": body.zoneId,
            "code": code, "capacity": body.capacity, "state": "AVAILABLE",
            "qrSecretVersion": 1, "currentSessionId": None,
            "floorPosition": {"x": 10, "y": 10, "width": 20, "height": 20, "shape": "rect"},
            "occupancyConfidence": 0.0, "lastStateChangedAt": now,
            "createdAt": now, "updatedAt": now,
        }
        ctx.store.tables[tid] = table
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "MANAGER", "table.created", "Table", tid, {"code": code, "capacity": body.capacity})
        ctx.flush()
        await ctx.realtime.emit([ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, ROOM_DISPLAY_STATUS], "table.updated", {"table": table, "occupancy": compute_occupancy(ctx)})
        return JSONResponse(status_code=201, content={"table": _enrich_table(ctx, table)})

    @router.patch("/{table_id}")
    async def update_table(table_id: str, body: UpdateTableInput, request: Request):
        table = ctx.store.tables.get(table_id)
        if not table:
            return api_error(404, "TABLE_NOT_FOUND", "Table not found")
        if body.code is not None:
            new_code = body.code.strip().upper()
            if any(t["id"] != table_id and t["code"].upper() == new_code for t in ctx.store.tables.values()):
                return api_error(409, "DUPLICATE_CODE", f"Table {new_code} already exists")
            table["code"] = new_code
        if body.zoneId is not None:
            if body.zoneId not in ctx.store.zones:
                return api_error(400, "ZONE_NOT_FOUND", "Zone does not exist")
            table["zoneId"] = body.zoneId
        if body.capacity is not None:
            table["capacity"] = body.capacity
        table["updatedAt"] = iso_now()
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "MANAGER", "table.updated", "Table", table_id, body.model_dump(exclude_none=True))
        ctx.flush()
        await ctx.realtime.emit([ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS], "table.updated", {"table": table})
        return {"table": _enrich_table(ctx, table)}

    @router.delete("/{table_id}")
    async def delete_table(table_id: str, request: Request):
        table = ctx.store.tables.get(table_id)
        if not table:
            return api_error(404, "TABLE_NOT_FOUND", "Table not found")
        if table["state"] in ("OCCUPIED", "BILL_REQUESTED") or table["currentSessionId"]:
            return api_error(409, "TABLE_ACTIVE", "Cannot delete a table with an active session")
        del ctx.store.tables[table_id]
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "MANAGER", "table.deleted", "Table", table_id, {"code": table["code"]})
        ctx.flush()
        await ctx.realtime.emit([ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS], "table.updated", {"occupancy": compute_occupancy(ctx)})
        return {"deleted": True, "id": table_id}

    @router.post("/zones")
    async def create_zone(body: CreateZoneInput, request: Request):
        name = body.name.strip()
        if not name:
            return api_error(400, "INVALID_NAME", "Zone name required")
        now = iso_now()
        zid = new_id("zone")
        zone = {
            "id": zid, "branchId": ctx.settings.branch_id, "name": name,
            "sortOrder": len(ctx.store.zones) + 1, "createdAt": now, "updatedAt": now,
        }
        ctx.store.zones[zid] = zone
        ctx.flush()
        await ctx.realtime.emit([ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS], "table.updated", {})
        return JSONResponse(status_code=201, content={"zone": zone})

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
            if table["state"] in ("AVAILABLE", "RESERVED", "CLEANING"):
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
        return {"token": token, "table": _enrich_table(ctx, table), "session": session}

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
        elif body.state == "OCCUPIED" and not table["currentSessionId"]:
            sid = new_id("ses")
            ctx.store.sessions[sid] = {
                "id": sid, "branchId": ctx.settings.branch_id, "tableId": table["id"],
                "partySize": min(2, table["capacity"]), "source": "STAFF",
                "status": "ACTIVE", "startedAt": now, "endedAt": None, "tokenHash": sid,
                "createdAt": now, "updatedAt": now,
            }
            table["currentSessionId"] = sid
            table["occupancyConfidence"] = 1.0

        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "RUNNER", "table.state_changed", "Table", table["id"], {"to": body.state, "code": table["code"]})
        ctx.flush()
        occ = compute_occupancy(ctx)
        await ctx.realtime.emit([room_table(table["id"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS, ROOM_DISPLAY_STATUS], "table.updated", {"table": table, "occupancy": occ})
        if body.state == "CLEANING":
            await ctx.realtime.emit([ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "table.needs_cleaning", {"table": table})
        return {"table": _enrich_table(ctx, table), "occupancy": occ}

    @router.post("/{table_id}/transfer")
    async def transfer_table(table_id: str, body: TransferTableInput, request: Request):
        src = ctx.store.tables.get(table_id)
        dst = ctx.store.tables.get(body.targetTableId)
        if not src or not dst:
            return api_error(404, "TABLE_NOT_FOUND", "Source or target table not found")
        if src["id"] == dst["id"]:
            return api_error(400, "SAME_TABLE", "Choose a different target table")
        if not src["currentSessionId"]:
            return api_error(409, "NO_SESSION", f"Table {src['code']} has no active session to transfer")
        if dst["state"] not in ("AVAILABLE", "RESERVED"):
            return api_error(409, "TARGET_BUSY", f"Table {dst['code']} is currently {dst['state']}")

        now = iso_now()
        sid = src["currentSessionId"]
        session = ctx.store.sessions.get(sid)
        if session:
            session["tableId"] = dst["id"]
            session["updatedAt"] = now
        for o in ctx.store.orders.values():
            if o["sessionId"] == sid:
                o["tableId"] = dst["id"]
                o["tableCode"] = dst["code"]
                o["updatedAt"] = now
        for r in ctx.store.requests.values():
            if r["sessionId"] == sid and r["status"] not in ("RESOLVED", "CANCELLED"):
                r["tableId"] = dst["id"]
                r["tableCode"] = dst["code"]
                r["updatedAt"] = now
        for b in ctx.store.bills.values():
            if b["sessionId"] == sid:
                b["tableId"] = dst["id"]
                b["tableCode"] = dst["code"]
                b["updatedAt"] = now

        dst["currentSessionId"] = sid
        dst["state"] = src["state"]
        dst["occupancyConfidence"] = src["occupancyConfidence"]
        dst["lastStateChangedAt"] = now
        dst["updatedAt"] = now

        src["currentSessionId"] = None
        src["state"] = "CLEANING"
        src["occupancyConfidence"] = 0.05
        src["lastStateChangedAt"] = now
        src["updatedAt"] = now

        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "MANAGER", "table.transferred", "Table", src["id"], {"from": src["code"], "to": dst["code"]})
        ctx.flush()
        occ = compute_occupancy(ctx)
        await ctx.realtime.broadcast_all("table.updated", {"occupancy": occ, "from": src["code"], "to": dst["code"]})
        return {"fromTable": _enrich_table(ctx, src), "toTable": _enrich_table(ctx, dst), "occupancy": occ}

    @router.post("/{table_id}/rotate-qr")
    async def rotate_qr(table_id: str, request: Request):
        table = ctx.store.tables.get(table_id)
        if not table:
            return api_error(404, "TABLE_NOT_FOUND", "Table not found")
        table["qrSecretVersion"] += 1
        table["updatedAt"] = iso_now()
        qr_token = sign_qr_token(table["id"], table["qrSecretVersion"], ctx.settings.qr_token_secret)
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "manager", claims["role"] if claims else "MANAGER", "table.qr_rotated", "Table", table["id"], {"code": table["code"], "qrSecretVersion": table["qrSecretVersion"]})
        ctx.flush()
        return {"table": _enrich_table(ctx, table), "qrToken": qr_token}

    return router
