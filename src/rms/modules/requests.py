"""Guest service requests ("digital bell") with deduplication, priority sorting, claim, start, resolve, cancel."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..context import AppContext, api_error, iso_now, new_id
from ..realtime import ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_table
from ..shared.enums import PRIORITY_WEIGHT, REQUEST_PRIORITY_MAP
from ..shared.models import ClaimRequestInput, CreateServiceRequestInput
from .tables import compute_occupancy


def build_requests_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/requests", tags=["requests"])

    @router.get("")
    async def list_requests(status: str | None = None, tableId: str | None = None, includeHistory: bool = False):
        items = list(ctx.store.requests.values())
        if tableId:
            items = [r for r in items if r["tableId"] == tableId]
        if status:
            allowed = set(status.split(","))
            items = [r for r in items if r["status"] in allowed]
        elif not includeHistory:
            items = [r for r in items if r["status"] not in ("RESOLVED", "CANCELLED")]
        items.sort(
            key=lambda r: (
                0 if r["status"] == "ESCALATED" else 1 if r["status"] not in ("RESOLVED", "CANCELLED") else 2,
                -PRIORITY_WEIGHT.get(r["priority"], 0),
                r["slaDueAt"],
            )
        )
        return {"requests": items}

    @router.post("")
    async def create_request(body: CreateServiceRequestInput, request: Request):
        claims = ctx.extract_claims(request)
        table_id = body.tableId or (claims.get("tableId") if claims else None)
        table = ctx.store.tables.get(table_id) if table_id else None
        if not table:
            return api_error(400, "TABLE_REQUIRED", "A valid tableId is required")

        dup = next(
            (
                r
                for r in ctx.store.requests.values()
                if r["tableId"] == table["id"]
                and r["type"] == body.type
                and r["status"] in ("OPEN", "ACKNOWLEDGED", "IN_PROGRESS", "ESCALATED")
            ),
            None,
        )
        if dup:
            return {"request": dup, "deduplicated": True}

        now = datetime.now(timezone.utc)
        now_iso = now.isoformat().replace("+00:00", "Z")
        sla_min = ctx.store.branch["settings"]["slaMinutesByRequest"].get(body.type, 4)
        priority = REQUEST_PRIORITY_MAP[body.type]
        req_id = new_id("req")
        sr = {
            "id": req_id, "branchId": ctx.settings.branch_id, "tableId": table["id"],
            "tableCode": table["code"], "sessionId": body.sessionId or table["currentSessionId"],
            "type": body.type, "priority": priority, "note": (body.note or "").strip() or None,
            "status": "OPEN", "assignedStaffId": None, "assignedStaffName": None,
            "slaDueAt": (now + timedelta(minutes=sla_min)).isoformat().replace("+00:00", "Z"),
            "acknowledgedAt": None, "resolvedAt": None, "escalatedAt": None,
            "createdAt": now_iso, "updatedAt": now_iso,
        }
        ctx.store.requests[req_id] = sr
        if body.type == "BILL" and table["state"] == "OCCUPIED":
            table["state"] = "BILL_REQUESTED"
            table["lastStateChangedAt"] = now_iso
            table["updatedAt"] = now_iso
            await ctx.realtime.emit([room_table(table["id"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "table.updated", {"table": table, "occupancy": compute_occupancy(ctx)})
        ctx.flush()
        await ctx.realtime.emit([room_table(table["id"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "request.created", {"request": sr})
        ctx.notifications.send(
            "urgent" if priority == "URGENT" else "warning" if priority == "HIGH" else "info",
            f"{table['code']}: {body.type.replace('_', ' ')}",
            sr["note"] or f"SLA target: {sla_min} min",
            [ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS],
        )
        return JSONResponse(status_code=201, content={"request": sr})

    @router.patch("/{req_id}/claim")
    async def claim_request(req_id: str, request: Request, body: ClaimRequestInput | None = None):
        sr = ctx.store.requests.get(req_id)
        if not sr:
            return api_error(404, "REQUEST_NOT_FOUND", "Request not found")
        claims = ctx.extract_claims(request)
        now = iso_now()
        sr["status"] = "ACKNOWLEDGED"
        sr["assignedStaffId"] = (body.staffId if body and body.staffId else None) or (claims.get("sub") if claims and claims.get("role") != "GUEST" else "stf_run")
        sr["assignedStaffName"] = (body.staffName if body and body.staffName else None) or (claims.get("name") if claims and claims.get("role") != "GUEST" else "Staff")
        sr["acknowledgedAt"] = now
        sr["updatedAt"] = now
        ctx.flush()
        await ctx.realtime.emit([room_table(sr["tableId"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "request.updated", {"request": sr})
        return {"request": sr}

    @router.patch("/{req_id}/start")
    async def start_request(req_id: str, request: Request):
        sr = ctx.store.requests.get(req_id)
        if not sr:
            return api_error(404, "REQUEST_NOT_FOUND", "Request not found")
        claims = ctx.extract_claims(request)
        now = iso_now()
        sr["status"] = "IN_PROGRESS"
        if not sr["assignedStaffName"] and claims and claims.get("role") != "GUEST":
            sr["assignedStaffId"] = claims.get("sub")
            sr["assignedStaffName"] = claims.get("name")
        if not sr["acknowledgedAt"]:
            sr["acknowledgedAt"] = now
        sr["updatedAt"] = now
        ctx.flush()
        await ctx.realtime.emit([room_table(sr["tableId"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "request.updated", {"request": sr})
        return {"request": sr}

    @router.patch("/{req_id}/resolve")
    async def resolve_request(req_id: str, request: Request):
        sr = ctx.store.requests.get(req_id)
        if not sr:
            return api_error(404, "REQUEST_NOT_FOUND", "Request not found")
        claims = ctx.extract_claims(request)
        now = iso_now()
        sr["status"] = "RESOLVED"
        if not sr["assignedStaffName"] and claims and claims.get("role") != "GUEST":
            sr["assignedStaffId"] = claims.get("sub")
            sr["assignedStaffName"] = claims.get("name")
        sr["resolvedAt"] = now
        sr["updatedAt"] = now
        ctx.flush()
        await ctx.realtime.emit([room_table(sr["tableId"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "request.updated", {"request": sr})
        return {"request": sr}

    @router.patch("/{req_id}/cancel")
    async def cancel_request(req_id: str):
        sr = ctx.store.requests.get(req_id)
        if not sr:
            return api_error(404, "REQUEST_NOT_FOUND", "Request not found")
        if sr["status"] in ("RESOLVED", "CANCELLED"):
            return api_error(409, "ALREADY_CLOSED", "Request is already closed")
        sr["status"] = "CANCELLED"
        sr["updatedAt"] = iso_now()
        ctx.flush()
        await ctx.realtime.emit([room_table(sr["tableId"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "request.updated", {"request": sr})
        return {"request": sr}

    return router
