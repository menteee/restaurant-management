"""Authentication, cookie session, and full staff management module."""
from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from ..context import STAFF_COOKIE_NAME, AppContext, api_error, iso_now, new_id
from ..security import hash_pin, sign_token
from ..shared.models import CreateStaffInput, StaffLoginInput, UpdateStaffInput


def _public_staff(s: dict) -> dict:
    return {k: v for k, v in s.items() if k != "pinHash"}


def build_auth_router(ctx: AppContext) -> APIRouter:
    router = APIRouter(prefix="/v1/auth", tags=["auth"])

    @router.post("/staff/login")
    async def staff_login(body: StaffLoginInput):
        digest = hash_pin(body.pin.strip())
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
        ctx.audit(staff["id"], staff["role"], "auth.staff_login", "StaffUser", staff["id"], {"name": staff["name"]})
        ctx.flush()
        resp = JSONResponse(content={"token": token, "staff": _public_staff(staff)})
        resp.set_cookie(
            key=STAFF_COOKIE_NAME,
            value=token,
            httponly=True,
            samesite="lax",
            max_age=43200,
        )
        return resp

    @router.post("/staff/logout")
    async def staff_logout():
        resp = JSONResponse(content={"ok": True})
        resp.delete_cookie(STAFF_COOKIE_NAME)
        return resp

    @router.get("/me")
    async def auth_me(request: Request):
        claims = ctx.extract_claims(request)
        if not claims:
            return api_error(401, "UNAUTHORIZED", "Missing or invalid token")
        return {"claims": claims}

    @router.get("/staff/list")
    async def staff_list():
        return {"staff": [_public_staff(s) for s in ctx.store.staff.values()]}

    @router.post("/staff")
    async def create_staff(body: CreateStaffInput, request: Request):
        digest = hash_pin(body.pin.strip())
        if any(s["pinHash"] == digest for s in ctx.store.staff.values()):
            return api_error(409, "PIN_IN_USE", "That PIN is already assigned to another staff member")
        now = iso_now()
        sid = new_id("stf")
        stations = list(body.assignedStations) or (
            ["HOT", "COLD", "GRILL", "BAR", "PASS"] if body.role in ("MANAGER", "KITCHEN") else ["PASS"]
        )
        member = {
            "id": sid, "branchId": ctx.settings.branch_id, "name": body.name.strip(),
            "role": body.role, "assignedStations": stations, "active": True,
            "pinHash": digest, "createdAt": now, "updatedAt": now,
        }
        ctx.store.staff[sid] = member
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "mgr", claims["role"] if claims else "MANAGER", "staff.created", "StaffUser", sid, {"name": member["name"], "role": member["role"]})
        ctx.flush()
        return JSONResponse(status_code=201, content={"staff": _public_staff(member)})

    @router.patch("/staff/{staff_id}")
    async def update_staff(staff_id: str, body: UpdateStaffInput, request: Request):
        member = ctx.store.staff.get(staff_id)
        if not member:
            return api_error(404, "STAFF_NOT_FOUND", "Staff member not found")
        if body.pin is not None:
            digest = hash_pin(body.pin.strip())
            if any(s["id"] != staff_id and s["pinHash"] == digest for s in ctx.store.staff.values()):
                return api_error(409, "PIN_IN_USE", "That PIN is already assigned to another staff member")
            member["pinHash"] = digest
        if body.name is not None:
            member["name"] = body.name.strip()
        if body.role is not None:
            member["role"] = body.role
        if body.assignedStations is not None:
            member["assignedStations"] = list(body.assignedStations)
        if body.active is not None:
            member["active"] = body.active
        member["updatedAt"] = iso_now()
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "mgr", claims["role"] if claims else "MANAGER", "staff.updated", "StaffUser", staff_id, {"name": member["name"], "active": member["active"]})
        ctx.flush()
        return {"staff": _public_staff(member)}

    @router.delete("/staff/{staff_id}")
    async def delete_staff(staff_id: str, request: Request):
        member = ctx.store.staff.get(staff_id)
        if not member:
            return api_error(404, "STAFF_NOT_FOUND", "Staff member not found")
        if sum(1 for s in ctx.store.staff.values() if s["role"] == "MANAGER" and s["active"] and s["id"] != staff_id) == 0 and member["role"] == "MANAGER":
            return api_error(409, "LAST_MANAGER", "Cannot delete the last active manager")
        del ctx.store.staff[staff_id]
        claims = ctx.extract_claims(request)
        ctx.audit(claims["sub"] if claims else "mgr", claims["role"] if claims else "MANAGER", "staff.deleted", "StaffUser", staff_id, {"name": member["name"]})
        ctx.flush()
        return {"deleted": True, "id": staff_id}

    return router
