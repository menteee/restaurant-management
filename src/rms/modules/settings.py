"""Branch settings, audit log, and customer feedback module."""
from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..context import AppContext, iso_now, new_id
from ..shared.models import CreateFeedbackInput, UpdateSettingsInput


def build_settings_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1", tags=["settings"])

    @router.get("/settings")
    async def get_settings():
        return {"branch": ctx.store.branch}

    @router.patch("/settings")
    async def update_settings(body: UpdateSettingsInput, request: Request):
        b = ctx.store.branch
        s = b.setdefault("settings", {})
        data = body.model_dump(exclude_none=True)
        for top in ("name", "taxRateBps"):
            if top in data:
                b[top] = data.pop(top)
        for k, v in data.items():
            s[k] = v
        b["updatedAt"] = iso_now()
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "mgr", claims["role"] if claims else "MANAGER", "settings.updated", "Branch", b["id"], {"keys": list(body.model_dump(exclude_none=True).keys())})
        ctx.flush()
        await ctx.realtime.broadcast_all("settings.updated", {"branch": b})
        return {"branch": b}

    @router.get("/audit")
    async def list_audit(limit: int = 100):
        return {"logs": ctx.store.audit_logs[:max(1, min(500, limit))]}

    @router.get("/feedback")
    async def list_feedback():
        items = list(ctx.store.feedback)
        avg = round(sum(f["rating"] for f in items) / len(items), 1) if items else 0
        return {"feedback": items, "avgRating": avg, "count": len(items)}

    @router.post("/feedback")
    async def create_feedback(body: CreateFeedbackInput):
        table = ctx.store.tables.get(body.tableId) if body.tableId else None
        entry = {
            "id": new_id("fb"),
            "branchId": ctx.settings.branch_id,
            "tableCode": body.tableCode or (table["code"] if table else "Takeaway"),
            "sessionId": body.sessionId,
            "rating": body.rating,
            "foodRating": body.foodRating or body.rating,
            "serviceRating": body.serviceRating or body.rating,
            "comment": body.comment.strip(),
            "createdAt": iso_now(),
        }
        ctx.store.feedback.insert(0, entry)
        del ctx.store.feedback[200:]
        ctx.flush()
        await ctx.realtime.broadcast_all("feedback.created", {"feedback": entry})
        return JSONResponse(status_code=201, content={"feedback": entry})

    return router
