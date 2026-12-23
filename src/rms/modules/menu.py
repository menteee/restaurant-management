"""Menu catalog and instant 86 availability toggle."""
from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from ..context import AppContext, api_error, iso_now, new_id
from ..realtime import ROOM_DISPLAY_MENU, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_station
from ..shared.models import CreateMenuItemInput, UpdateMenuItemInput


def build_menu_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/menu", tags=["menu"])

    @router.get("")
    async def get_menu():
        categories = sorted((c for c in ctx.store.categories.values() if c["active"]), key=lambda c: c["sortOrder"])
        items = sorted(ctx.store.menu_items.values(), key=lambda m: m["sortOrder"])
        return {"categories": categories, "items": items, "currency": ctx.settings.currency, "taxRateBps": ctx.settings.tax_rate_bps}

    @router.post("/items")
    async def create_item(body: CreateMenuItemInput):
        if body.categoryId not in ctx.store.categories:
            return api_error(400, "CATEGORY_NOT_FOUND", "Category does not exist")
        now = iso_now()
        item_id = new_id("item")
        item = {
            "id": item_id, "branchId": ctx.settings.branch_id, "categoryId": body.categoryId,
            "name": body.name, "description": body.description, "priceMinor": body.priceMinor,
            "station": body.station, "prepTimeMin": body.prepTimeMin, "dietaryTags": list(body.dietaryTags),
            "modifierGroups": [], "isAvailable": body.isAvailable, "imageUrl": body.imageUrl,
            "sortOrder": len(ctx.store.menu_items) + 1, "createdAt": now, "updatedAt": now,
        }
        ctx.store.menu_items[item_id] = item
        ctx.flush()
        await ctx.realtime.broadcast_all("menu.updated", {"item": item})
        return JSONResponse(status_code=201, content={"item": item})

    @router.patch("/items/{item_id}")
    async def update_item(item_id: str, body: UpdateMenuItemInput):
        item = ctx.store.menu_items.get(item_id)
        if not item:
            return api_error(404, "MENU_ITEM_NOT_FOUND", "Menu item not found")
        prev_avail = item["isAvailable"]
        for k, v in body.model_dump(exclude_none=True).items():
            item[k] = v
        item["updatedAt"] = iso_now()
        ctx.flush()
        if body.isAvailable is not None and body.isAvailable != prev_avail:
            await ctx.realtime.emit(
                [ROOM_DISPLAY_MENU, room_station(item["station"]), ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS],
                "menu.availability_changed",
                {"itemId": item["id"], "name": item["name"], "isAvailable": item["isAvailable"]},
            )
        await ctx.realtime.broadcast_all("menu.updated", {"item": item})
        return {"item": item}

    return router
