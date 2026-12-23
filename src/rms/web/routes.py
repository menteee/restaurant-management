"""Server-rendered Jinja2 routes for Customer Interface, Restaurant OS, TV displays & legacy form handlers."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, quote

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates

from ..context import AppContext, iso_now, new_id
from ..modules.billing import _build_or_refresh_bill, _close_table_on_paid, build_invoice_payload
from ..modules.entry import find_best_table
from ..modules.tables import compute_occupancy
from ..realtime import ROOM_DISPLAY_MENU, ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_station, room_table
from ..shared.enums import REQUEST_META, REQUEST_PRIORITY_MAP, STATION_LABELS
from ..shared.money import compute_tax_minor, format_money
from ..shared.state_machines import can_transition_order_item, can_transition_table, derive_order_status_from_items

TEMPLATES_DIR = Path(__file__).parent / "templates"
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))
templates.env.globals["format_money"] = format_money
templates.env.globals["request_meta"] = REQUEST_META


async def _parse_form(request: Request) -> dict[str, str]:
    raw = (await request.body()).decode("utf-8")
    parsed = parse_qs(raw, keep_blank_values=True)
    return {k: v[0] for k, v in parsed.items()}


def _base_ctx(ctx: AppContext, page: str, title: str, dark: bool = False, msg: str = "", msg_tone: str = "ok") -> dict:
    open_req = sum(1 for r in ctx.store.requests.values() if r["status"] not in ("RESOLVED", "CANCELLED"))
    ready_ord = sum(1 for o in ctx.store.orders.values() if o["status"] == "READY")
    return {
        "page": page,
        "title": title,
        "dark": dark,
        "msg": msg,
        "msg_tone": msg_tone,
        "db_adapter": ctx.settings.db_adapter,
        "branch_name": ctx.store.branch["name"],
        "open_alert_count": open_req + ready_ord,
    }


def _redirect(path: str, msg: str = "", tone: str = "ok") -> RedirectResponse:
    sep = "&" if "?" in path else "?"
    url = f"{path}{sep}msg={quote(msg)}&tone={tone}" if msg else path
    return RedirectResponse(url=url, status_code=303)


def build_web_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(include_in_schema=False)

    @router.get("/")
    async def root(request: Request):
        settings = ctx.store.branch.get("settings", {})
        fb = ctx.store.feedback
        avg_rating = round(sum(f["rating"] for f in fb) / len(fb), 1) if fb else 0
        open_orders = sum(
            1 for o in ctx.store.orders.values() if o["status"] in ("PENDING", "ACCEPTED", "PREPARING", "READY")
        )
        return templates.TemplateResponse(
            request=request,
            name="landing.html",
            context={
                "branch_name": ctx.store.branch["name"],
                "tagline": settings.get("tagline", "Modern Dining Platform"),
                "service_open": bool(settings.get("serviceOpen", True)),
                "db_adapter": ctx.settings.db_adapter,
                "occ": compute_occupancy(ctx),
                "open_orders": open_orders,
                "active_orders": open_orders,
                "avg_rating": avg_rating,
            },
        )

    # ---------- INTERFACE 1: CUSTOMER ----------
    @router.get("/customer")
    @router.get("/guest")
    async def customer_page(request: Request, table: str = "", table_id: str = "", qr: str = ""):
        return templates.TemplateResponse(
            request=request,
            name="customer.html",
            context={
                "branch_name": ctx.store.branch["name"],
                "initial_table": table or table_id,
                "initial_qr": qr,
                "request_meta": REQUEST_META,
            },
        )

    # ---------- INTERFACE 2: RESTAURANT ----------
    @router.get("/restaurant")
    @router.get("/ops")
    async def restaurant_page(request: Request):
        return templates.TemplateResponse(
            request=request,
            name="restaurant.html",
            context={
                "branch_name": ctx.store.branch["name"],
                "db_adapter": ctx.settings.db_adapter,
                "request_meta": REQUEST_META,
            },
        )

    # ---------- PRINTABLE GST TAX INVOICE ----------
    @router.get("/invoice/{bill_id}")
    async def invoice_page(request: Request, bill_id: str):
        bill = ctx.store.bills.get(bill_id)
        if not bill:
            return HTMLResponse("<h2>Invoice not found</h2>", status_code=404)
        inv = build_invoice_payload(ctx, bill)
        return templates.TemplateResponse(
            request=request,
            name="invoice.html",
            context={"inv": inv},
        )

    # ---------- FULLSCREEN DEDICATED SCREENS ----------
    @router.get("/kiosk")
    async def kiosk_page(request: Request, msg: str = "", tone: str = "ok"):
        return templates.TemplateResponse(
            request=request,
            name="kiosk.html",
            context={
                **_base_ctx(ctx, "kiosk", "Entry Kiosk", msg=msg, msg_tone=tone),
                "occ": compute_occupancy(ctx),
                "events": ctx.store.entry_events[:8],
                "waitlist": [w for w in ctx.store.waitlist.values() if w["status"] in ("WAITING", "CALLED")],
            },
        )

    @router.get("/kds")
    async def kds_page(request: Request, station: str = "ALL", msg: str = "", tone: str = "ok"):
        active = [
            o for o in sorted(ctx.store.orders.values(), key=lambda x: x["placedAt"])
            if o["status"] in ("PENDING", "ACCEPTED", "PREPARING", "READY")
            and (station == "ALL" or any(i["station"] == station and i["status"] != "CANCELLED" for i in o["items"]))
        ]
        return templates.TemplateResponse(
            request=request,
            name="kds.html",
            context={
                **_base_ctx(ctx, "kds", "Kitchen KDS", dark=True, msg=msg, msg_tone=tone),
                "station": station,
                "station_label": "All Prep Stations" if station == "ALL" else STATION_LABELS.get(station, station),
                "orders": active,
            },
        )

    @router.get("/display")
    async def display_page(request: Request):
        preparing = [o for o in ctx.store.orders.values() if o["status"] in ("PENDING", "ACCEPTED", "PREPARING")]
        ready = [o for o in ctx.store.orders.values() if o["status"] == "READY"]
        menu_items = list(ctx.store.menu_items.values())
        return templates.TemplateResponse(
            request=request,
            name="display.html",
            context={
                **_base_ctx(ctx, "display", "Live Display", dark=True),
                "occ": compute_occupancy(ctx),
                "preparing": preparing,
                "ready": ready,
                "waitlist": [w for w in ctx.store.waitlist.values() if w["status"] in ("WAITING", "CALLED")],
                "categories": sorted(ctx.store.categories.values(), key=lambda c: c["sortOrder"]),
                "menu_items": menu_items,
                "avail_count": sum(1 for m in menu_items if m["isAvailable"]),
            },
        )

    # ---------- HTML Form Action Handlers (backwards-compatible) ----------
    @router.post("/ui/kiosk/event")
    async def ui_kiosk_event(request: Request):
        form = await _parse_form(request)
        party_size = max(1, min(20, int(form.get("party_size", "2"))))
        action = form.get("action", "kiosk_in")
        direction = "OUT" if action == "cam_out" else "IN"
        source = "KIOSK" if action == "kiosk_in" else "CAMERA_AI"
        now = iso_now()
        entry = {
            "id": new_id("ent"), "branchId": ctx.settings.branch_id,
            "deviceId": "kiosk_main" if source == "KIOSK" else "cam_entrance_01",
            "direction": direction, "partySize": party_size, "zoneId": "zone_main",
            "confidence": 1.0 if source == "KIOSK" else 0.96, "source": source,
            "detectedAt": now, "assignedTableId": None, "waitlistId": None,
            "createdAt": now, "updatedAt": now,
        }
        msg = f"Exit recorded ({party_size} guest(s))."
        if direction == "IN":
            tbl = find_best_table(ctx, party_size)
            if tbl:
                sid = new_id("ses")
                ctx.store.sessions[sid] = {
                    "id": sid, "branchId": ctx.settings.branch_id, "tableId": tbl["id"],
                    "partySize": party_size, "source": "VISION_AUTO" if source == "CAMERA_AI" else "KIOSK",
                    "status": "ACTIVE", "startedAt": now, "endedAt": None, "tokenHash": sid,
                    "createdAt": now, "updatedAt": now,
                }
                tbl["state"] = "OCCUPIED"
                tbl["currentSessionId"] = sid
                tbl["occupancyConfidence"] = entry["confidence"]
                tbl["lastStateChangedAt"] = now
                tbl["updatedAt"] = now
                entry["assignedTableId"] = tbl["id"]
                msg = f"Auto-assigned Table {tbl['code']} for party of {party_size}."
            else:
                token_no = f"W-{ctx.store.next_waitlist_seq}"
                ctx.store.next_waitlist_seq += 1
                wl_id = new_id("wl")
                ctx.store.waitlist[wl_id] = {
                    "id": wl_id, "branchId": ctx.settings.branch_id, "tokenNumber": token_no,
                    "partySize": party_size, "guestLabel": None, "contactChannel": None,
                    "status": "WAITING", "assignedTableId": None, "estimatedWaitMin": 12,
                    "calledAt": None, "createdAt": now, "updatedAt": now,
                }
                entry["waitlistId"] = wl_id
                msg = f"Restaurant full — issued waitlist token {token_no}."
        ctx.store.entry_events.insert(0, entry)
        ctx.flush()
        await ctx.realtime.broadcast_all("entry.detected", {"event": entry})
        return _redirect("/kiosk", msg)

    @router.post("/ui/kiosk/waitlist")
    async def ui_kiosk_waitlist(request: Request):
        form = await _parse_form(request)
        party_size = max(1, min(20, int(form.get("party_size", "2"))))
        label = form.get("guest_label", "").strip() or None
        now = iso_now()
        token_no = f"W-{ctx.store.next_waitlist_seq}"
        ctx.store.next_waitlist_seq += 1
        wl_id = new_id("wl")
        ctx.store.waitlist[wl_id] = {
            "id": wl_id, "branchId": ctx.settings.branch_id, "tokenNumber": token_no,
            "partySize": party_size, "guestLabel": label, "contactChannel": None,
            "status": "WAITING", "assignedTableId": None, "estimatedWaitMin": 10,
            "calledAt": None, "createdAt": now, "updatedAt": now,
        }
        ctx.flush()
        await ctx.realtime.emit([ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS], "waitlist.updated", {})
        return _redirect("/kiosk", f"Issued waitlist token {token_no}.")

    @router.post("/ui/kds/item")
    async def ui_kds_item(request: Request):
        form = await _parse_form(request)
        order = ctx.store.orders.get(form.get("order_id", ""))
        station = form.get("station", "ALL")
        nxt = form.get("next_status", "PREPARING")
        if order:
            item = next((i for i in order["items"] if i["id"] == form.get("item_id")), None)
            if item and can_transition_order_item(item["status"], nxt):
                now = iso_now()
                item["status"] = nxt
                if nxt == "PREPARING" and not item["startedAt"]:
                    item["startedAt"] = now
                if nxt == "READY" and not item["readyAt"]:
                    item["readyAt"] = now
                order["status"] = derive_order_status_from_items([i["status"] for i in order["items"]])
                if order["status"] == "READY" and not order["readyAt"]:
                    order["readyAt"] = now
                order["updatedAt"] = now
                ctx.flush()
                await ctx.realtime.broadcast_all("order.status_changed", {})
        return _redirect(f"/kds?station={station}")

    @router.post("/ui/kds/bump")
    async def ui_kds_bump(request: Request):
        form = await _parse_form(request)
        order = ctx.store.orders.get(form.get("order_id", ""))
        target = form.get("target_status", "READY")
        redirect_to = form.get("redirect_to", f"/kds?station={form.get('station', 'ALL')}")
        if order:
            now = iso_now()
            for item in order["items"]:
                if item["status"] != "CANCELLED" and can_transition_order_item(item["status"], target):
                    item["status"] = target
                    if target == "READY" and not item["readyAt"]:
                        item["readyAt"] = now
            order["status"] = derive_order_status_from_items([i["status"] for i in order["items"]])
            if order["status"] == "READY" and not order["readyAt"]:
                order["readyAt"] = now
            if order["status"] == "SERVED" and not order["servedAt"]:
                order["servedAt"] = now
            order["updatedAt"] = now
            ctx.flush()
            await ctx.realtime.broadcast_all("order.status_changed", {})
            return _redirect(redirect_to, f"{order['orderNumber']} marked {target}.")
        return _redirect(redirect_to)

    return router
