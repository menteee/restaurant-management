"""Menu catalog, category CRUD, modifiers, stock control, and instant 86 availability toggle."""
from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..context import AppContext, api_error, iso_now, new_id
from ..realtime import ROOM_DISPLAY_MENU, ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_station
from ..shared.models import (
    CreateCategoryInput,
    CreateMenuItemInput,
    UpdateCategoryInput,
    UpdateMenuItemInput,
)


def build_menu_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/menu", tags=["menu"])

    @router.get("")
    async def get_menu(includeInactive: bool = False):
        categories = sorted(
            (c for c in ctx.store.categories.values() if includeInactive or c["active"]),
            key=lambda c: c["sortOrder"],
        )
        items = sorted(ctx.store.menu_items.values(), key=lambda m: (m["categoryId"], m["sortOrder"], m["name"]))
        return {
            "categories": categories,
            "items": items,
            "currency": ctx.currency(),
            "taxRateBps": ctx.tax_rate_bps(),
            "serviceChargeBps": ctx.service_charge_bps(),
            "serviceOpen": bool(ctx.store.branch.get("settings", {}).get("serviceOpen", True)),
            "takeawayEnabled": bool(ctx.store.branch.get("settings", {}).get("takeawayEnabled", True)),
        }

    # ---------- Categories ----------
    @router.post("/categories")
    async def create_category(body: CreateCategoryInput, request: Request):
        now = iso_now()
        cid = new_id("cat")
        cat = {
            "id": cid, "branchId": ctx.settings.branch_id, "name": body.name.strip(),
            "description": body.description.strip(), "sortOrder": len(ctx.store.categories) + 1,
            "active": True, "createdAt": now, "updatedAt": now,
        }
        ctx.store.categories[cid] = cat
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "MANAGER", "menu.category_created", "MenuCategory", cid, {"name": cat["name"]})
        ctx.flush()
        await ctx.realtime.broadcast_all("menu.updated", {"category": cat})
        return JSONResponse(status_code=201, content={"category": cat})

    @router.patch("/categories/{cat_id}")
    async def update_category(cat_id: str, body: UpdateCategoryInput):
        cat = ctx.store.categories.get(cat_id)
        if not cat:
            return api_error(404, "CATEGORY_NOT_FOUND", "Category not found")
        for k, v in body.model_dump(exclude_none=True).items():
            cat[k] = v.strip() if isinstance(v, str) else v
        cat["updatedAt"] = iso_now()
        ctx.flush()
        await ctx.realtime.broadcast_all("menu.updated", {"category": cat})
        return {"category": cat}

    @router.delete("/categories/{cat_id}")
    async def delete_category(cat_id: str):
        if cat_id not in ctx.store.categories:
            return api_error(404, "CATEGORY_NOT_FOUND", "Category not found")
        if any(m["categoryId"] == cat_id for m in ctx.store.menu_items.values()):
            return api_error(409, "CATEGORY_IN_USE", "Move or delete dishes in this category first")
        del ctx.store.categories[cat_id]
        ctx.flush()
        await ctx.realtime.broadcast_all("menu.updated", {})
        return {"deleted": True, "id": cat_id}

    # ---------- Items ----------
    @router.post("/items")
    async def create_item(body: CreateMenuItemInput, request: Request):
        if body.categoryId not in ctx.store.categories:
            return api_error(400, "CATEGORY_NOT_FOUND", "Category does not exist")
        now = iso_now()
        item_id = new_id("item")
        is_avail = body.isAvailable and (body.stockCount is None or body.stockCount > 0)
        item = {
            "id": item_id, "branchId": ctx.settings.branch_id, "categoryId": body.categoryId,
            "name": body.name.strip(), "description": body.description.strip(),
            "priceMinor": body.priceMinor, "costMinor": body.costMinor,
            "station": body.station, "prepTimeMin": body.prepTimeMin,
            "dietaryTags": list(body.dietaryTags),
            "modifierGroups": body.modifierGroups,
            "isAvailable": is_avail,
            "stockCount": body.stockCount,
            "imageUrl": body.imageUrl,
            "sortOrder": len(ctx.store.menu_items) + 1, "createdAt": now, "updatedAt": now,
        }
        ctx.store.menu_items[item_id] = item
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "MANAGER", "menu.item_created", "MenuItem", item_id, {"name": item["name"], "priceMinor": item["priceMinor"]})
        ctx.flush()
        await ctx.realtime.broadcast_all("menu.updated", {"item": item})
        return JSONResponse(status_code=201, content={"item": item})

    @router.patch("/items/{item_id}")
    async def update_item(item_id: str, body: UpdateMenuItemInput, request: Request):
        item = ctx.store.menu_items.get(item_id)
        if not item:
            return api_error(404, "MENU_ITEM_NOT_FOUND", "Menu item not found")
        prev_avail = item["isAvailable"]
        data = body.model_dump(exclude_none=True)
        clear_stock = data.pop("clearStockLimit", False)
        if "categoryId" in data and data["categoryId"] not in ctx.store.categories:
            return api_error(400, "CATEGORY_NOT_FOUND", "Category does not exist")
        for k, v in data.items():
            item[k] = v.strip() if isinstance(v, str) and k in ("name", "description") else v
        if clear_stock:
            item["stockCount"] = None
        if item.get("stockCount") is not None and item["stockCount"] <= 0:
            item["stockCount"] = 0
            item["isAvailable"] = False
        elif "stockCount" in data and data["stockCount"] > 0 and "isAvailable" not in data:
            item["isAvailable"] = True
        item["updatedAt"] = iso_now()
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "MANAGER", "menu.item_updated", "MenuItem", item_id, {"name": item["name"], "isAvailable": item["isAvailable"], "stockCount": item.get("stockCount")})
        ctx.flush()
        if item["isAvailable"] != prev_avail:
            await ctx.realtime.emit(
                [ROOM_DISPLAY_MENU, room_station(item["station"]), ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS],
                "menu.availability_changed",
                {"itemId": item["id"], "name": item["name"], "isAvailable": item["isAvailable"]},
            )
        await ctx.realtime.broadcast_all("menu.updated", {"item": item})
        return {"item": item}

    @router.delete("/items/{item_id}")
    async def delete_item(item_id: str, request: Request):
        item = ctx.store.menu_items.get(item_id)
        if not item:
            return api_error(404, "MENU_ITEM_NOT_FOUND", "Menu item not found")
        del ctx.store.menu_items[item_id]
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "ops", claims["role"] if claims else "MANAGER", "menu.item_deleted", "MenuItem", item_id, {"name": item["name"]})
        ctx.flush()
        await ctx.realtime.broadcast_all("menu.updated", {})
        return {"deleted": True, "id": item_id}

    return router
