"""Authentication routes: staff PIN login and session inspection."""
from __future__ import annotations

from fastapi import APIRouter, Request

from ..context import AppContext, api_error
from ..security import hash_pin, sign_token
from ..shared.models import StaffLoginInput


def build_auth_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/auth", tags=["auth"])

    @router.post("/staff/login")
    async def staff_login(body: StaffLoginInput):
        digest = hash_pin(body.pin)
        staff = next(
            (s for s in ctx.store.staff.values() if s["active"] and s["pinHash"] == digest),
            None,
        )
        if not staff:
            return api_error(401, "INVALID_PIN", "Unrecognized staff PIN")
        token = sign_token(
            {"sub": staff["id"], "role": staff["role"], "name": staff["name"]},
            ctx.settings.jwt_secret,
        )
        ctx.audit(staff["id"], staff["role"], "auth.staff_login", "StaffUser", staff["id"])
        ctx.flush()
        public = {k: v for k, v in staff.items() if k != "pinHash"}
        return {"token": token, "staff": public}

    @router.get("/me")
    async def auth_me(request: Request):
        claims = ctx.extract_claims(request)
        if not claims:
            return api_error(401, "UNAUTHORIZED", "Missing or invalid token")
        return {"claims": claims}

    @router.get("/staff/list")
    async def staff_list():
        return {"staff": [{k: v for k, v in s.items() if k != "pinHash"} for s in ctx.store.staff.values()]}

    return router
