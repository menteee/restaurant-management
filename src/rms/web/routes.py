"""Server-rendered Jinja2 routes and form handlers for all 5 restaurant surfaces."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, quote

from fastapi import APIRouter, Request
from fastapi.responses import RedirectResponse
from fastapi.templating import Jinja2Templates

from ..context import AppContext, iso_now, new_id
from ..modules.analytics import compute_analytics
from ..modules.billing import _build_or_refresh_bill, _close_table_on_paid
from ..modules.entry import find_best_table
from ..modules.tables import compute_occupancy
from ..realtime import ROOM_DISPLAY_MENU, ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_station, room_table
from ..shared.enums import PRIORITY_WEIGHT, REQUEST_META, REQUEST_PRIORITY_MAP, STATION_LABELS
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
    async def root():
        return RedirectResponse(url="/ops", status_code=302)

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

    @router.get("/guest")
    async def guest_page(request: Request, table_id: str = "", msg: str = "", tone: str = "ok"):
        tables = list(ctx.store.tables.values())
        active = ctx.store.tables.get(table_id) or tables[0]
        table_orders = [o for o in sorted(ctx.store.orders.values(), key=lambda x: x["placedAt"], reverse=True) if o["tableId"] == active["id"] and o["status"] != "CANCELLED"]
        table_requests = [r for r in ctx.store.requests.values() if r["tableId"] == active["id"] and r["status"] not in ("RESOLVED", "CANCELLED")]
        bill = _build_or_refresh_bill(ctx, active["currentSessionId"]) if active["currentSessionId"] else None
        if bill and not bill["lineItems"]:
            bill = None
        return templates.TemplateResponse(
            request=request,
            name="guest.html",
            context={
                **_base_ctx(ctx, "guest", f"Table {active['code']} Menu", msg=msg, msg_tone=tone),
                "tables": tables,
                "active_table": active,
                "menu_items": sorted(ctx.store.menu_items.values(), key=lambda m: m["sortOrder"]),
                "table_orders": table_orders,
                "table_requests": table_requests,
                "bill": bill,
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

    @router.get("/ops")
    async def ops_page(request: Request, msg: str = "", tone: str = "ok"):
        open_reqs = sorted(
            (r for r in ctx.store.requests.values() if r["status"] not in ("RESOLVED", "CANCELLED")),
            key=lambda r: (0 if r["status"] == "ESCALATED" else 1, -PRIORITY_WEIGHT.get(r["priority"], 0), r["slaDueAt"]),
        )
        ready_orders = [o for o in ctx.store.orders.values() if o["status"] == "READY"]
        return templates.TemplateResponse(
            request=request,
            name="ops.html",
            context={
                **_base_ctx(ctx, "ops", "Ops Console", msg=msg, msg_tone=tone),
                "occ": compute_occupancy(ctx),
                "analytics": compute_analytics(ctx),
                "open_requests": open_reqs,
                "ready_orders": ready_orders,
                "tables": sorted(ctx.store.tables.values(), key=lambda t: t["code"]),
                "categories": sorted(ctx.store.categories.values(), key=lambda c: c["sortOrder"]),
                "menu_items": sorted(ctx.store.menu_items.values(), key=lambda m: m["sortOrder"]),
            },
        )

    # ---------- HTML Form Action Handlers ----------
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

    @router.post("/ui/guest/order")
    async def ui_guest_order(request: Request):
        form = await _parse_form(request)
        table = ctx.store.tables.get(form.get("table_id", ""))
        item = ctx.store.menu_items.get(form.get("menu_item_id", ""))
        qty = max(1, min(20, int(form.get("quantity", "1"))))
        if not table or not item or not item["isAvailable"]:
            return _redirect("/guest", "Dish is unavailable.", "error")
        now = iso_now()
        sid = table["currentSessionId"]
        if not sid:
            sid = new_id("ses")
            ctx.store.sessions[sid] = {
                "id": sid, "branchId": ctx.settings.branch_id, "tableId": table["id"],
                "partySize": 2, "source": "QR_DIRECT", "status": "ACTIVE", "startedAt": now,
                "endedAt": None, "tokenHash": sid, "createdAt": now, "updatedAt": now,
            }
            table["currentSessionId"] = sid
            table["state"] = "OCCUPIED"
            table["lastStateChangedAt"] = now
            table["updatedAt"] = now

        oid = new_id("ord")
        onum = f"#{ctx.store.next_order_seq}"
        ctx.store.next_order_seq += 1
        sub = item["priceMinor"] * qty
        tax = compute_tax_minor(sub, ctx.settings.tax_rate_bps)
        est = (datetime.now(timezone.utc) + timedelta(minutes=item["prepTimeMin"])).isoformat().replace("+00:00", "Z")
        ctx.store.orders[oid] = {
            "id": oid, "branchId": ctx.settings.branch_id, "orderNumber": onum,
            "sessionId": sid, "tableId": table["id"], "tableCode": table["code"],
            "type": "DINE_IN", "status": "ACCEPTED", "notes": None,
            "subtotalMinor": sub, "taxMinor": tax, "totalMinor": sub + tax,
            "placedAt": now, "estimatedReadyAt": est, "readyAt": None, "servedAt": None,
            "createdAt": now, "updatedAt": now,
            "items": [{
                "id": new_id("oi"), "orderId": oid, "menuItemId": item["id"],
                "nameSnapshot": item["name"], "unitPriceMinor": item["priceMinor"],
                "quantity": qty, "selectedModifiers": [], "station": item["station"],
                "status": "QUEUED", "specialInstructions": None, "startedAt": None, "readyAt": None,
            }],
        }
        ctx.flush()
        await ctx.realtime.emit([room_station(item["station"]), ROOM_DISPLAY_STATUS, ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS, room_table(table["id"])], "order.created", {})
        return _redirect(f"/guest?table_id={table['id']}", f"Order {onum} ({qty}× {item['name']}) sent to kitchen!")

    @router.post("/ui/guest/request")
    async def ui_guest_request(request: Request):
        form = await _parse_form(request)
        table = ctx.store.tables.get(form.get("table_id", ""))
        rtype = form.get("req_type", "WATER")
        note = form.get("note", "").strip() or None
        if not table or rtype not in REQUEST_META:
            return _redirect("/guest", "Invalid request.", "error")
        dup = next((r for r in ctx.store.requests.values() if r["tableId"] == table["id"] and r["type"] == rtype and r["status"] not in ("RESOLVED", "CANCELLED")), None)
        if dup:
            return _redirect(f"/guest?table_id={table['id']}", f"{REQUEST_META[rtype]['short']} is already queued for Table {table['code']}.")
        now = datetime.now(timezone.utc)
        now_iso = now.isoformat().replace("+00:00", "Z")
        sla_min = ctx.store.branch["settings"]["slaMinutesByRequest"].get(rtype, 4)
        rid = new_id("req")
        ctx.store.requests[rid] = {
            "id": rid, "branchId": ctx.settings.branch_id, "tableId": table["id"],
            "tableCode": table["code"], "sessionId": table["currentSessionId"],
            "type": rtype, "priority": REQUEST_PRIORITY_MAP[rtype], "note": note,
            "status": "OPEN", "assignedStaffId": None, "assignedStaffName": None,
            "slaDueAt": (now + timedelta(minutes=sla_min)).isoformat().replace("+00:00", "Z"),
            "acknowledgedAt": None, "resolvedAt": None, "escalatedAt": None,
            "createdAt": now_iso, "updatedAt": now_iso,
        }
        if rtype == "BILL" and table["state"] == "OCCUPIED":
            table["state"] = "BILL_REQUESTED"
            table["updatedAt"] = now_iso
        ctx.flush()
        await ctx.realtime.emit([ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS, room_table(table["id"])], "request.created", {})
        return _redirect(f"/guest?table_id={table['id']}", f"Alert sent: {REQUEST_META[rtype]['label']}.")

    @router.post("/ui/guest/pay")
    async def ui_guest_pay(request: Request):
        form = await _parse_form(request)
        bill = ctx.store.bills.get(form.get("bill_id", ""))
        table_id = form.get("table_id", "")
        if not bill:
            return _redirect(f"/guest?table_id={table_id}", "No active bill found.", "error")
        now = iso_now()
        bill["paidMinor"] = bill["totalMinor"]
        bill["status"] = "PAID"
        await _close_table_on_paid(ctx, bill, now)
        bill["updatedAt"] = now
        ctx.flush()
        await ctx.realtime.emit([ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "bill.updated", {})
        return _redirect(f"/guest?table_id={table_id}", f"Demo bill settled! Table {bill['tableCode']} queued for cleaning.")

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

    @router.post("/ui/ops/request")
    async def ui_ops_request(request: Request):
        form = await _parse_form(request)
        sr = ctx.store.requests.get(form.get("req_id", ""))
        action = form.get("action", "resolve")
        if sr:
            now = iso_now()
            if action == "claim":
                sr["status"] = "ACKNOWLEDGED"
                sr["assignedStaffName"] = "Priya (Runner)"
                sr["acknowledgedAt"] = now
            else:
                sr["status"] = "RESOLVED"
                sr["resolvedAt"] = now
            sr["updatedAt"] = now
            ctx.flush()
            await ctx.realtime.broadcast_all("request.updated", {})
            return _redirect("/ops", f"Table {sr['tableCode']} request {action}d.")
        return _redirect("/ops")

    @router.post("/ui/ops/table")
    async def ui_ops_table(request: Request):
        form = await _parse_form(request)
        table = ctx.store.tables.get(form.get("table_id", ""))
        nxt = form.get("state", "")
        if table and can_transition_table(table["state"], nxt):
            now = iso_now()
            table["state"] = nxt
            table["lastStateChangedAt"] = now
            table["updatedAt"] = now
            if nxt in ("AVAILABLE", "CLEANING"):
                if table["currentSessionId"] and table["currentSessionId"] in ctx.store.sessions:
                    ctx.store.sessions[table["currentSessionId"]]["status"] = "CLOSED"
                    ctx.store.sessions[table["currentSessionId"]]["endedAt"] = now
                table["currentSessionId"] = None
            ctx.flush()
            await ctx.realtime.broadcast_all("table.updated", {})
            return _redirect("/ops", f"Table {table['code']} → {nxt.replace('_', ' ')}.")
        return _redirect("/ops", "Invalid table transition.", "error")

    @router.post("/ui/ops/menu-toggle")
    async def ui_ops_menu_toggle(request: Request):
        form = await _parse_form(request)
        item = ctx.store.menu_items.get(form.get("item_id", ""))
        if item:
            item["isAvailable"] = form.get("is_available") == "true"
            item["updatedAt"] = iso_now()
            ctx.flush()
            await ctx.realtime.emit([ROOM_DISPLAY_MENU, ROOM_OPS_MANAGERS], "menu.availability_changed", {})
            return _redirect("/ops", f"{item['name']} marked {'Available' if item['isAvailable'] else 'Sold Out'}.")
        return _redirect("/ops")

    @router.post("/ui/ops/menu-add")
    async def ui_ops_menu_add(request: Request):
        form = await _parse_form(request)
        name = form.get("name", "").strip()
        if not name:
            return _redirect("/ops", "Dish name required.", "error")
        price_minor = max(100, int(form.get("price_rupees", "240")) * 100)
        cat_id = form.get("category_id", next(iter(ctx.store.categories)))
        now = iso_now()
        mid = new_id("item")
        ctx.store.menu_items[mid] = {
            "id": mid, "branchId": ctx.settings.branch_id, "categoryId": cat_id,
            "name": name, "description": "House special added from Ops Console.",
            "priceMinor": price_minor, "station": form.get("station", "HOT"),
            "prepTimeMin": 12, "dietaryTags": ["VEG"], "modifierGroups": [],
            "isAvailable": True, "imageUrl": None, "sortOrder": len(ctx.store.menu_items) + 1,
            "createdAt": now, "updatedAt": now,
        }
        ctx.flush()
        await ctx.realtime.broadcast_all("menu.updated", {})
        return _redirect("/ops", f"Published '{name}' to live menu.")

    return router
