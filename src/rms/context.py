"""Shared application context and helpers."""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable

from fastapi import Request
from fastapi.responses import JSONResponse

from .adapters.notifications import NotificationAdapter
from .config import Settings
from .db.types import DataStore
from .realtime.hub import RealtimeHub
from .security import verify_token

STAFF_COOKIE_NAME = "rms_staff_token"


def iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def api_error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


@dataclass
class AppContext:
    settings: Settings
    store: DataStore
    realtime: RealtimeHub
    notifications: NotificationAdapter
    persist: Callable[[], int] | None = None

    def flush(self) -> None:
        if self.persist is not None:
            self.persist()

    def audit(
        self,
        actor_id: str,
        actor_role: str,
        action: str,
        target_type: str,
        target_id: str,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        self.store.audit_logs.insert(
            0,
            {
                "id": new_id("aud"),
                "branchId": self.settings.branch_id,
                "actorId": actor_id,
                "actorRole": actor_role,
                "action": action,
                "targetType": target_type,
                "targetId": target_id,
                "metadata": metadata or {},
                "timestamp": iso_now(),
            },
        )
        if len(self.store.audit_logs) > 500:
            self.store.audit_logs.pop()

    def extract_claims(self, request: Request) -> dict[str, Any] | None:
        header = request.headers.get("authorization", "")
        if header.startswith("Bearer "):
            claims = verify_token(header[7:].strip(), self.settings.jwt_secret)
            if claims:
                return claims
        cookie_tok = request.cookies.get(STAFF_COOKIE_NAME, "")
        if cookie_tok:
            return verify_token(cookie_tok, self.settings.jwt_secret)
        return None

    def tax_rate_bps(self) -> int:
        return int(self.store.branch.get("taxRateBps", self.settings.tax_rate_bps))

    def service_charge_bps(self) -> int:
        return int(self.store.branch.get("settings", {}).get("serviceChargeBps", 0))

    def currency(self) -> str:
        return str(self.store.branch.get("currency", self.settings.currency))
