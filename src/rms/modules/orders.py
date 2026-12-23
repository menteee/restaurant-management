"""Orders and KDS routing module with server-side pricing, stock control, idempotency, and recall."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..context import AppContext, api_error, iso_now, new_id
from ..realtime import ROOM_DISPLAY_MENU, ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_station, room_table
from ..shared.models import BumpOrderInput, CancelOrderInput, CreateOrderInput, UpdateOrderItemStatusInput
from ..shared.money import compute_tax_minor
from ..shared.state_machines import can_transition_order_item, derive_order_status_from_items


def _recompute_order_totals(ctx: AppContext, order: dict[str, Any]) -> None:
    sub = sum(
        i["unitPriceMinor"] * i["quantity"]
        for i in order["items"]
        if i["status"] != "CANCELLED"
    )
    tax = compute_tax_minor(sub, ctx.tax_rate_bps())
    order["subtotalMinor"] = sub
    order["taxMinor"] = tax
    order["totalMinor"] = sub + tax


def _restore_stock(ctx: AppContext, menu_item_id: str, qty: int) -> None:
    mi = ctx.store.menu_items.get(menu_item_id)
    if mi and mi.get("stockCount") is not None:
        mi["stockCount"] = int(mi["stockCount"]) + qty
        if mi["stockCount"] > 0:
            mi["isAvailable"] = True
        mi["updatedAt"] = iso_now()


def build_orders_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/orders", tags=["orders"])

    @router.get("")
    async def list_orders(
        status: str | None = None,
        station: str | None = None,
        tableId: str | None = None,
        sessionId: str | None = None,
        orderNumber: str | None = None,
    ):
        orders = sorted(ctx.store.orders.values(), key=lambda o: o["placedAt"], reverse=True)
        if status:
            allowed = set(status.split(","))
            orders = [o for o in orders if o["status"] in allowed]
        if tableId:
            orders = [o for o in orders if o["tableId"] == tableId]
        if sessionId:
            orders = [o for o in orders if o["sessionId"] == sessionId]
        if orderNumber:
            q = orderNumber.strip().lstrip("#")
            orders = [o for o in orders if o["orderNumber"].lstrip("#") == q]
        if station:
            orders = [o for o in orders if any(i["station"] == station and i["status"] != "CANCELLED" for i in o["items"])]
        return {"orders": orders}

    @router.get("/{order_id}")
    async def get_order(order_id: str):
        order = ctx.store.orders.get(order_id)
        if not order:
            return api_error(404, "ORDER_NOT_FOUND", "Order not found")
        return {"order": order}

    @router.post("")
    async def create_order(body: CreateOrderInput, request: Request):
        if not ctx.store.branch.get("settings", {}).get("serviceOpen", True):
            return api_error(409, "RESTAURANT_CLOSED", "Ordering is temporarily paused by the restaurant")
        if body.type == "TAKEAWAY" and not ctx.store.branch.get("settings", {}).get("takeawayEnabled", True):
            return api_error(409, "TAKEAWAY_DISABLED", "Takeaway ordering is currently disabled")

        # Idempotency guard against accidental double-taps
        idem = body.idempotencyKey or request.headers.get("x-idempotency-key")
        if idem:
            key = f"ord_idem:{idem}"
            if key in ctx.store.processed_event_ids:
                existing = next((o for o in ctx.store.orders.values() if o.get("idempotencyKey") == idem), None)
                if existing:
                    return {"order": existing, "deduplicated": True}

        claims = ctx.extract_claims(request)
        table_id = body.tableId or (claims.get("tableId") if claims and claims.get("role") == "GUEST" else None)
        table = ctx.store.tables.get(table_id) if table_id else None
        if body.type == "DINE_IN" and not table:
            return api_error(400, "TABLE_REQUIRED", "Dine-in orders require a valid tableId")

        # Pre-validate items and aggregate stock requirements before mutating state
        requested_by_item: dict[str, int] = {}
        for req_item in body.items:
            mi = ctx.store.menu_items.get(req_item.menuItemId)
            if not mi:
                return api_error(400, "MENU_ITEM_NOT_FOUND", f"Menu item {req_item.menuItemId} not found")
            if not mi["isAvailable"]:
                return api_error(409, "ITEM_UNAVAILABLE", f"{mi['name']} is currently sold out")
            requested_by_item[mi["id"]] = requested_by_item.get(mi["id"], 0) + req_item.quantity
            if mi.get("stockCount") is not None and requested_by_item[mi["id"]] > int(mi["stockCount"]):
                return api_error(409, "INSUFFICIENT_STOCK", f"Only {mi['stockCount']} left of {mi['name']}")

        now = iso_now()
        order_id = new_id("ord")
        order_number = f"#{ctx.store.next_order_seq}"
        ctx.store.next_order_seq += 1

        order_items: list[dict[str, Any]] = []
        subtotal_minor = 0
        max_prep = 5
        stocked_out: list[dict[str, Any]] = []

        for req_item in body.items:
            menu_item = ctx.store.menu_items[req_item.menuItemId]
            selected_mods = []
            mod_delta = 0
            for sm in req_item.selectedModifiers:
                group = next((g for g in menu_item.get("modifierGroups", []) if g["id"] == sm.groupId), None)
                opt = next((o for o in group.get("options", []) if o["id"] == sm.optionId), None) if group else None
                if group and opt:
                    selected_mods.append(
                        {"groupId": group["id"], "groupName": group["name"], "optionId": opt["id"], "label": opt["label"], "priceDeltaMinor": opt["priceDeltaMinor"]}
                    )
                    mod_delta += int(opt["priceDeltaMinor"])

            unit_price = int(menu_item["priceMinor"]) + mod_delta
            subtotal_minor += unit_price * req_item.quantity
            max_prep = max(max_prep, int(menu_item["prepTimeMin"]))
            order_items.append(
                {
                    "id": new_id("oi"), "orderId": order_id, "menuItemId": menu_item["id"],
                    "nameSnapshot": menu_item["name"], "unitPriceMinor": unit_price,
                    "quantity": req_item.quantity, "selectedModifiers": selected_mods,
                    "station": menu_item["station"], "status": "QUEUED",
                    "specialInstructions": (req_item.specialInstructions or "").strip() or None,
                    "startedAt": None, "readyAt": None,
                }
            )
            if menu_item.get("stockCount") is not None:
                menu_item["stockCount"] = max(0, int(menu_item["stockCount"]) - req_item.quantity)
                if menu_item["stockCount"] == 0:
                    menu_item["isAvailable"] = False
                    stocked_out.append(menu_item)
                menu_item["updatedAt"] = now

        session_id = body.sessionId or (table["currentSessionId"] if table else None) or (claims.get("sessionId") if claims and claims.get("role") == "GUEST" else None)
        if table and (not session_id or session_id not in ctx.store.sessions or ctx.store.sessions[session_id]["status"] == "CLOSED"):
            session_id = new_id("ses")
            ctx.store.sessions[session_id] = {
                "id": session_id, "branchId": ctx.settings.branch_id, "tableId": table["id"],
                "partySize": min(2, table["capacity"]), "source": "QR_DIRECT", "status": "ACTIVE",
                "startedAt": now, "endedAt": None, "tokenHash": session_id,
                "createdAt": now, "updatedAt": now,
            }
            table["currentSessionId"] = session_id
            if table["state"] in ("AVAILABLE", "RESERVED", "CLEANING"):
                table["state"] = "OCCUPIED"
                table["lastStateChangedAt"] = now
                table["occupancyConfidence"] = 1.0
                table["updatedAt"] = now

        tax_minor = compute_tax_minor(subtotal_minor, ctx.tax_rate_bps())
        est_ready = (datetime.now(timezone.utc) + timedelta(minutes=max_prep)).isoformat().replace("+00:00", "Z")
        order = {
            "id": order_id, "branchId": ctx.settings.branch_id, "orderNumber": order_number,
            "sessionId": session_id, "tableId": table["id"] if table else None,
            "tableCode": table["code"] if table else None, "type": body.type,
            "guestName": (body.guestName or "").strip() or None,
            "status": "ACCEPTED", "notes": (body.notes or "").strip() or None,
            "subtotalMinor": subtotal_minor, "taxMinor": tax_minor,
            "totalMinor": subtotal_minor + tax_minor, "items": order_items,
            "idempotencyKey": idem,
            "placedAt": now, "estimatedReadyAt": est_ready, "readyAt": None, "servedAt": None,
            "createdAt": now, "updatedAt": now,
        }
        ctx.store.orders[order_id] = order
        if idem:
            ctx.store.processed_event_ids.add(f"ord_idem:{idem}")
        ctx.flush()

        station_rooms = list({room_station(i["station"]) for i in order_items})
        notify = station_rooms + [ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS]
        if table:
            notify.append(room_table(table["id"]))
        await ctx.realtime.emit(notify, "order.created", {"order": order})
        for smi in stocked_out:
            await ctx.realtime.emit([ROOM_DISPLAY_MENU, ROOM_OPS_MANAGERS], "menu.availability_changed", {"itemId": smi["id"], "name": smi["name"], "isAvailable": False})
        ctx.notifications.send("info", f"New Order {order_number}", f"{'Table ' + table['code'] if table else 'Takeaway'} • {len(order_items)} item(s)", station_rooms)
        return JSONResponse(status_code=201, content={"order": order})

    @router.patch("/{order_id}/items/{item_id}/status")
    async def update_item_status(order_id: str, item_id: str, body: UpdateOrderItemStatusInput):
        order = ctx.store.orders.get(order_id)
        if not order:
            return api_error(404, "ORDER_NOT_FOUND", "Order not found")
        item = next((i for i in order["items"] if i["id"] == item_id), None)
        if not item:
            return api_error(404, "ITEM_NOT_FOUND", "Order item not found")
        if not can_transition_order_item(item["status"], body.status):
            return api_error(409, "INVALID_TRANSITION", f"Cannot transition item from {item['status']} to {body.status}")

        now = iso_now()
        prev_status = order["status"]
        item["status"] = body.status
        if body.status == "PREPARING" and not item["startedAt"]:
            item["startedAt"] = now
        if body.status == "READY" and not item["readyAt"]:
            item["readyAt"] = now
        order["status"] = derive_order_status_from_items([i["status"] for i in order["items"]])
        if order["status"] == "READY" and not order["readyAt"]:
            order["readyAt"] = now
        if order["status"] == "SERVED" and not order["servedAt"]:
            order["servedAt"] = now
        if body.status == "CANCELLED":
            _restore_stock(ctx, item["menuItemId"], item["quantity"])
            _recompute_order_totals(ctx, order)
        order["updatedAt"] = now
        ctx.flush()

        rooms = [room_station(item["station"]), ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS]
        if order["tableId"]:
            rooms.append(room_table(order["tableId"]))
        await ctx.realtime.emit(rooms, "order.item_updated", {"order": order, "itemId": item["id"]})
        if order["status"] != prev_status:
            await ctx.realtime.emit(rooms, "order.status_changed", {"order": order})
        return {"order": order}

    @router.patch("/{order_id}/items/{item_id}/cancel")
    async def cancel_order_item(order_id: str, item_id: str, request: Request):
        order = ctx.store.orders.get(order_id)
        if not order:
            return api_error(404, "ORDER_NOT_FOUND", "Order not found")
        item = next((i for i in order["items"] if i["id"] == item_id), None)
        if not item:
            return api_error(404, "ITEM_NOT_FOUND", "Order item not found")
        if item["status"] in ("SERVED", "CANCELLED"):
            return api_error(409, "CANNOT_CANCEL", f"Item is already {item['status']}")
        item["status"] = "CANCELLED"
        _restore_stock(ctx, item["menuItemId"], item["quantity"])
        _recompute_order_totals(ctx, order)
        order["status"] = derive_order_status_from_items([i["status"] for i in order["items"]])
        order["updatedAt"] = iso_now()
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "KITCHEN", "order.item_cancelled", "Order", order_id, {"item": item["nameSnapshot"], "orderNumber": order["orderNumber"]})
        ctx.flush()
        await ctx.realtime.broadcast_all("order.item_updated", {"order": order, "itemId": item["id"]})
        return {"order": order}

    @router.post("/{order_id}/bump")
    async def bump_order(order_id: str, body: BumpOrderInput | None = None):
        order = ctx.store.orders.get(order_id)
        if not order:
            return api_error(404, "ORDER_NOT_FOUND", "Order not found")
        target = body.targetStatus if body and body.targetStatus else (
            "PREPARING" if order["status"] in ("ACCEPTED", "PENDING") else "READY" if order["status"] == "PREPARING" else "SERVED"
        )
        now = iso_now()
        for item in order["items"]:
            if item["status"] != "CANCELLED" and can_transition_order_item(item["status"], target):
                item["status"] = target
                if target == "PREPARING" and not item["startedAt"]:
                    item["startedAt"] = now
                if target == "READY" and not item["readyAt"]:
                    item["readyAt"] = now
        order["status"] = derive_order_status_from_items([i["status"] for i in order["items"]])
        if order["status"] == "READY" and not order["readyAt"]:
            order["readyAt"] = now
        if order["status"] == "SERVED" and not order["servedAt"]:
            order["servedAt"] = now
        order["updatedAt"] = now
        ctx.flush()

        rooms = list({room_station(i["station"]) for i in order["items"]}) + [ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS]
        if order["tableId"]:
            rooms.append(room_table(order["tableId"]))
        await ctx.realtime.emit(rooms, "order.status_changed", {"order": order})
        if order["status"] == "READY":
            await ctx.realtime.emit([ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS], "order.ready_for_pickup", {"order": order})
        return {"order": order}

    @router.post("/{order_id}/recall")
    async def recall_order(order_id: str, request: Request):
        order = ctx.store.orders.get(order_id)
        if not order:
            return api_error(404, "ORDER_NOT_FOUND", "Order not found")
        if order["status"] not in ("READY", "SERVED"):
            return api_error(409, "CANNOT_RECALL", "Only READY or SERVED orders can be recalled")
        now = iso_now()
        for item in order["items"]:
            if item["status"] in ("READY", "SERVED"):
                item["status"] = "PREPARING"
                item["readyAt"] = None
        order["status"] = "PREPARING"
        order["readyAt"] = None
        order["servedAt"] = None
        order["updatedAt"] = now
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "kds", claims["role"] if claims else "KITCHEN", "order.recalled", "Order", order_id, {"orderNumber": order["orderNumber"]})
        ctx.flush()
        await ctx.realtime.broadcast_all("order.status_changed", {"order": order})
        return {"order": order}

    @router.post("/{order_id}/cancel")
    async def cancel_order(order_id: str, request: Request, body: CancelOrderInput | None = None):
        order = ctx.store.orders.get(order_id)
        if not order:
            return api_error(404, "ORDER_NOT_FOUND", "Order not found")
        if order["status"] in ("SERVED", "COMPLETED"):
            return api_error(409, "CANNOT_CANCEL", "Cannot cancel an already served order")
        now = iso_now()
        order["status"] = "CANCELLED"
        order["cancelReason"] = (body.reason if body and body.reason else "Cancelled")
        for item in order["items"]:
            if item["status"] != "CANCELLED":
                _restore_stock(ctx, item["menuItemId"], item["quantity"])
                item["status"] = "CANCELLED"
        order["updatedAt"] = now
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "MANAGER", "order.cancelled", "Order", order_id, {"orderNumber": order["orderNumber"], "reason": order["cancelReason"]})
        ctx.flush()
        await ctx.realtime.broadcast_all("order.cancelled", {"order": order, "reason": order["cancelReason"]})
        return {"order": order}

    return router
