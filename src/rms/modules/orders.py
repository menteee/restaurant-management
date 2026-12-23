"""Orders and KDS routing module with server-side pricing."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..context import AppContext, api_error, iso_now, new_id
from ..realtime import ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_station, room_table
from ..shared.models import BumpOrderInput, CancelOrderInput, CreateOrderInput, UpdateOrderItemStatusInput
from ..shared.money import compute_tax_minor
from ..shared.state_machines import can_transition_order_item, derive_order_status_from_items


def build_orders_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/orders", tags=["orders"])

    @router.get("")
    async def list_orders(
        status: str | None = None,
        station: str | None = None,
        tableId: str | None = None,
        sessionId: str | None = None,
    ):
        orders = sorted(ctx.store.orders.values(), key=lambda o: o["placedAt"], reverse=True)
        if status:
            allowed = set(status.split(","))
            orders = [o for o in orders if o["status"] in allowed]
        if tableId:
            orders = [o for o in orders if o["tableId"] == tableId]
        if sessionId:
            orders = [o for o in orders if o["sessionId"] == sessionId]
        if station:
            orders = [o for o in orders if any(i["station"] == station for i in o["items"])]
        return {"orders": orders}

    @router.get("/{order_id}")
    async def get_order(order_id: str):
        order = ctx.store.orders.get(order_id)
        if not order:
            return api_error(404, "ORDER_NOT_FOUND", "Order not found")
        return {"order": order}

    @router.post("")
    async def create_order(body: CreateOrderInput, request: Request):
        claims = ctx.extract_claims(request)
        table_id = body.tableId or (claims.get("tableId") if claims else None)
        table = ctx.store.tables.get(table_id) if table_id else None
        if body.type == "DINE_IN" and not table:
            return api_error(400, "TABLE_REQUIRED", "Dine-in orders require a valid tableId")

        now = iso_now()
        order_id = new_id("ord")
        order_number = f"#{ctx.store.next_order_seq}"
        ctx.store.next_order_seq += 1

        order_items: list[dict[str, Any]] = []
        subtotal_minor = 0
        max_prep = 5

        for req_item in body.items:
            menu_item = ctx.store.menu_items.get(req_item.menuItemId)
            if not menu_item:
                return api_error(400, "MENU_ITEM_NOT_FOUND", f"Menu item {req_item.menuItemId} not found")
            if not menu_item["isAvailable"]:
                return api_error(409, "ITEM_UNAVAILABLE", f"{menu_item['name']} is currently sold out")

            selected_mods = []
            mod_delta = 0
            for sm in req_item.selectedModifiers:
                group = next((g for g in menu_item["modifierGroups"] if g["id"] == sm.groupId), None)
                opt = next((o for o in group["options"] if o["id"] == sm.optionId), None) if group else None
                if group and opt:
                    selected_mods.append(
                        {"groupId": group["id"], "groupName": group["name"], "optionId": opt["id"], "label": opt["label"], "priceDeltaMinor": opt["priceDeltaMinor"]}
                    )
                    mod_delta += opt["priceDeltaMinor"]

            unit_price = menu_item["priceMinor"] + mod_delta
            subtotal_minor += unit_price * req_item.quantity
            max_prep = max(max_prep, menu_item["prepTimeMin"])
            order_items.append(
                {
                    "id": new_id("oi"), "orderId": order_id, "menuItemId": menu_item["id"],
                    "nameSnapshot": menu_item["name"], "unitPriceMinor": unit_price,
                    "quantity": req_item.quantity, "selectedModifiers": selected_mods,
                    "station": menu_item["station"], "status": "QUEUED",
                    "specialInstructions": req_item.specialInstructions,
                    "startedAt": None, "readyAt": None,
                }
            )

        session_id = body.sessionId or (table["currentSessionId"] if table else None) or (claims.get("sessionId") if claims else None)
        if table and not session_id:
            session_id = new_id("ses")
            ctx.store.sessions[session_id] = {
                "id": session_id, "branchId": ctx.settings.branch_id, "tableId": table["id"],
                "partySize": 2, "source": "QR_DIRECT", "status": "ACTIVE", "startedAt": now,
                "endedAt": None, "tokenHash": session_id, "createdAt": now, "updatedAt": now,
            }
            table["currentSessionId"] = session_id
            if table["state"] in ("AVAILABLE", "RESERVED"):
                table["state"] = "OCCUPIED"
                table["lastStateChangedAt"] = now
                table["updatedAt"] = now

        tax_minor = compute_tax_minor(subtotal_minor, ctx.settings.tax_rate_bps)
        est_ready = (datetime.now(timezone.utc) + timedelta(minutes=max_prep)).isoformat().replace("+00:00", "Z")
        order = {
            "id": order_id, "branchId": ctx.settings.branch_id, "orderNumber": order_number,
            "sessionId": session_id, "tableId": table["id"] if table else None,
            "tableCode": table["code"] if table else None, "type": body.type, "status": "ACCEPTED",
            "notes": body.notes, "subtotalMinor": subtotal_minor, "taxMinor": tax_minor,
            "totalMinor": subtotal_minor + tax_minor, "items": order_items,
            "placedAt": now, "estimatedReadyAt": est_ready, "readyAt": None, "servedAt": None,
            "createdAt": now, "updatedAt": now,
        }
        ctx.store.orders[order_id] = order
        ctx.flush()

        station_rooms = list({room_station(i["station"]) for i in order_items})
        notify = station_rooms + [ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS]
        if table:
            notify.append(room_table(table["id"]))
        await ctx.realtime.emit(notify, "order.created", {"order": order})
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
        order["updatedAt"] = now
        ctx.flush()

        rooms = [room_station(item["station"]), ROOM_DISPLAY_STATUS, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS]
        if order["tableId"]:
            rooms.append(room_table(order["tableId"]))
        await ctx.realtime.emit(rooms, "order.item_updated", {"order": order, "itemId": item["id"]})
        if order["status"] != prev_status:
            await ctx.realtime.emit(rooms, "order.status_changed", {"order": order})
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

    @router.post("/{order_id}/cancel")
    async def cancel_order(order_id: str, body: CancelOrderInput | None = None):
        order = ctx.store.orders.get(order_id)
        if not order:
            return api_error(404, "ORDER_NOT_FOUND", "Order not found")
        if order["status"] in ("SERVED", "COMPLETED"):
            return api_error(409, "CANNOT_CANCEL", "Cannot cancel an already served order")
        now = iso_now()
        order["status"] = "CANCELLED"
        for item in order["items"]:
            item["status"] = "CANCELLED"
        order["updatedAt"] = now
        ctx.flush()
        await ctx.realtime.broadcast_all("order.cancelled", {"order": order, "reason": body.reason if body else None})
        return {"order": order}

    return router
