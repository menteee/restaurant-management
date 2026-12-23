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
        if not header.startswith("Bearer "):
            return None
        return verify_token(header[7:].strip(), self.settings.jwt_secret)
