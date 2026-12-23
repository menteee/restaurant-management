"""Entry detection (HMAC vision webhook + kiosk), auto-seating, and waitlist queue."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..context import AppContext, api_error, iso_now, new_id
from ..realtime import ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_table
from ..security import sign_qr_token, sign_token, verify_hmac_webhook
from ..shared.models import CreateWaitlistInput, EntryEventInput, UpdateWaitlistInput
from ..shared.state_machines import can_transition_waitlist
from .tables import compute_occupancy


def find_best_table(ctx: AppContext, party_size: int) -> dict[str, Any] | None:
    candidates = [t for t in ctx.store.tables.values() if t["state"] == "AVAILABLE" and t["capacity"] >= party_size]
    candidates.sort(key=lambda t: (t["capacity"], t["code"]))
    return candidates[0] if candidates else None


def build_entry_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1", tags=["entry"])

    @router.get("/entry/occupancy")
    async def get_occupancy():
        return {
            "occupancy": compute_occupancy(ctx),
            "recentEvents": ctx.store.entry_events[:20],
            "waitlist": [w for w in ctx.store.waitlist.values() if w["status"] in ("WAITING", "CALLED")],
        }

    @router.post("/entry/events")
    async def record_entry(body: EntryEventInput, request: Request):
        event_id = request.headers.get("x-event-id")
        if event_id and event_id in ctx.store.processed_event_ids:
            return {"deduplicated": True, "occupancy": compute_occupancy(ctx)}

        signature = request.headers.get("x-signature-256")
        if signature:
            raw_body = (await request.body()).decode("utf-8")
            ts = request.headers.get("x-timestamp")
            if not verify_hmac_webhook(raw_body, ts, signature, ctx.settings.vision_webhook_secret):
                return api_error(401, "INVALID_SIGNATURE", "Vision webhook HMAC signature invalid or expired")

        now = iso_now()
        entry: dict[str, Any] = {
            "id": new_id("ent"),
            "branchId": ctx.settings.branch_id,
            "deviceId": body.deviceId,
            "direction": body.direction,
            "partySize": body.partySize,
            "zoneId": body.zoneId or "zone_main",
            "confidence": body.confidence,
            "source": body.source,
            "detectedAt": body.detectedAt or now,
            "assignedTableId": None,
            "waitlistId": None,
            "createdAt": now,
            "updatedAt": now,
        }

        assigned_table = None
        session = None
        guest_token = None
        waitlist_entry = None

        if body.direction == "IN":
            assigned_table = find_best_table(ctx, body.partySize)
            if assigned_table:
                sid = new_id("ses")
                session = {
                    "id": sid, "branchId": ctx.settings.branch_id, "tableId": assigned_table["id"],
                    "partySize": body.partySize,
                    "source": "VISION_AUTO" if body.source in ("CAMERA_AI", "IOT_SENSOR") else "KIOSK",
                    "status": "ACTIVE", "startedAt": now, "endedAt": None, "tokenHash": sid,
                    "createdAt": now, "updatedAt": now,
                }
                ctx.store.sessions[sid] = session
                assigned_table["state"] = "OCCUPIED"
                assigned_table["currentSessionId"] = sid
                assigned_table["occupancyConfidence"] = body.confidence
                assigned_table["lastStateChangedAt"] = now
                assigned_table["updatedAt"] = now
                entry["assignedTableId"] = assigned_table["id"]
                guest_token = sign_token(
                    {"sub": f"guest:{sid}", "role": "GUEST", "tableId": assigned_table["id"], "tableCode": assigned_table["code"], "sessionId": sid},
                    ctx.settings.jwt_secret,
                )
            else:
                token_no = f"W-{ctx.store.next_waitlist_seq}"
                ctx.store.next_waitlist_seq += 1
                waiting_n = sum(1 for w in ctx.store.waitlist.values() if w["status"] == "WAITING")
                wl_id = new_id("wl")
                waitlist_entry = {
                    "id": wl_id, "branchId": ctx.settings.branch_id, "tokenNumber": token_no,
                    "partySize": body.partySize, "guestLabel": None, "contactChannel": None,
                    "status": "WAITING", "assignedTableId": None,
                    "estimatedWaitMin": max(10, (waiting_n + 1) * 12), "calledAt": None,
                    "createdAt": now, "updatedAt": now,
                }
                ctx.store.waitlist[wl_id] = waitlist_entry
                entry["waitlistId"] = wl_id

        ctx.store.entry_events.insert(0, entry)
        del ctx.store.entry_events[200:]
        if event_id:
            ctx.store.processed_event_ids.add(event_id)

        ctx.flush()
        occ = compute_occupancy(ctx)
        await ctx.realtime.emit([ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, ROOM_DISPLAY_STATUS], "entry.detected", {"event": entry, "occupancy": occ})
        if assigned_table:
            await ctx.realtime.emit([room_table(assigned_table["id"]), ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, ROOM_DISPLAY_STATUS], "table.updated", {"table": assigned_table, "occupancy": occ})
        if waitlist_entry:
            await ctx.realtime.emit([ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS], "waitlist.updated", {"entries": [w for w in ctx.store.waitlist.values() if w["status"] in ("WAITING", "CALLED")], "occupancy": occ})

        return JSONResponse(
            status_code=201,
            content={
                "event": entry,
                "occupancy": occ,
                "assignedTable": {**assigned_table, "qrToken": sign_qr_token(assigned_table["id"], assigned_table["qrSecretVersion"], ctx.settings.qr_token_secret)} if assigned_table else None,
                "session": session,
                "guestToken": guest_token,
                "waitlistEntry": waitlist_entry,
            },
        )

    @router.get("/waitlist")
    async def list_waitlist():
        entries = sorted(ctx.store.waitlist.values(), key=lambda w: w["createdAt"])
        return {"entries": entries, "occupancy": compute_occupancy(ctx)}

    @router.post("/waitlist")
    async def create_waitlist(body: CreateWaitlistInput):
        now = iso_now()
        token_no = f"W-{ctx.store.next_waitlist_seq}"
        ctx.store.next_waitlist_seq += 1
        waiting_n = sum(1 for w in ctx.store.waitlist.values() if w["status"] == "WAITING")
        wl_id = new_id("wl")
        entry = {
            "id": wl_id, "branchId": ctx.settings.branch_id, "tokenNumber": token_no,
            "partySize": body.partySize, "guestLabel": body.guestLabel, "contactChannel": body.contactChannel,
            "status": "WAITING", "assignedTableId": None, "estimatedWaitMin": max(8, (waiting_n + 1) * 10),
            "calledAt": None, "createdAt": now, "updatedAt": now,
        }
        ctx.store.waitlist[wl_id] = entry
        ctx.flush()
        occ = compute_occupancy(ctx)
        await ctx.realtime.emit([ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS], "waitlist.updated", {"entries": [w for w in ctx.store.waitlist.values() if w["status"] in ("WAITING", "CALLED")], "occupancy": occ})
        return JSONResponse(status_code=201, content={"entry": entry, "occupancy": occ})

    @router.post("/waitlist/{wl_id}/call")
    async def call_waitlist(wl_id: str):
        entry = ctx.store.waitlist.get(wl_id)
        if not entry:
            return api_error(404, "WAITLIST_NOT_FOUND", "Waitlist entry not found")
        table = find_best_table(ctx, entry["partySize"])
        if not table:
            return api_error(409, "NO_TABLE_AVAILABLE", f"No available table fits party of {entry['partySize']}")
        now = iso_now()
        entry["status"] = "CALLED"
        entry["assignedTableId"] = table["id"]
        entry["calledAt"] = now
        entry["updatedAt"] = now
        table["state"] = "RESERVED"
        table["lastStateChangedAt"] = now
        table["updatedAt"] = now
        ctx.flush()
        occ = compute_occupancy(ctx)
        await ctx.realtime.emit([ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS], "table.updated", {"table": table, "occupancy": occ})
        return {"entry": entry, "table": table, "occupancy": occ}

    @router.patch("/waitlist/{wl_id}")
    async def update_waitlist(wl_id: str, body: UpdateWaitlistInput):
        entry = ctx.store.waitlist.get(wl_id)
        if not entry:
            return api_error(404, "WAITLIST_NOT_FOUND", "Waitlist entry not found")
        if not can_transition_waitlist(entry["status"], body.status):
            return api_error(409, "INVALID_TRANSITION", f"Cannot transition {entry['tokenNumber']} from {entry['status']} to {body.status}")
        now = iso_now()
        entry["status"] = body.status
        if body.assignedTableId is not None:
            entry["assignedTableId"] = body.assignedTableId
        entry["updatedAt"] = now
        if body.status == "SEATED" and entry["assignedTableId"]:
            table = ctx.store.tables.get(entry["assignedTableId"])
            if table and table["state"] in ("AVAILABLE", "RESERVED"):
                sid = new_id("ses")
                ctx.store.sessions[sid] = {
                    "id": sid, "branchId": ctx.settings.branch_id, "tableId": table["id"],
                    "partySize": entry["partySize"], "source": "KIOSK", "status": "ACTIVE",
                    "startedAt": now, "endedAt": None, "tokenHash": sid, "createdAt": now, "updatedAt": now,
                }
                table["state"] = "OCCUPIED"
                table["currentSessionId"] = sid
                table["lastStateChangedAt"] = now
                table["updatedAt"] = now
        ctx.flush()
        return {"entry": entry, "occupancy": compute_occupancy(ctx)}

    return router
