"""Async WebSocket room hub for real-time cross-surface sync."""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket


def room_table(table_id: str) -> str:
    return f"table:{table_id}"


def room_station(station: str) -> str:
    return f"station:{station}"


ROOM_DISPLAY_STATUS = "display:status"
ROOM_DISPLAY_MENU = "display:menu"
ROOM_OPS_RUNNERS = "ops:runners"
ROOM_OPS_MANAGERS = "ops:managers"


class RealtimeHub:
    def __init__(self, branch_id: str) -> None:
        self.branch_id = branch_id
        self._clients: dict[WebSocket, set[str]] = {}

    async def connect(self, ws: WebSocket, initial_rooms: list[str] | None = None) -> None:
        await ws.accept()
        rooms = set(initial_rooms) if initial_rooms else {"global"}
        self._clients[ws] = rooms
        await ws.send_json(
            {
                "event": "system.connected",
                "rooms": sorted(rooms),
                "emittedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            }
        )

    def disconnect(self, ws: WebSocket) -> None:
        self._clients.pop(ws, None)

    def subscribe(self, ws: WebSocket, rooms: list[str]) -> None:
        if ws in self._clients:
            self._clients[ws].update(rooms)

    def unsubscribe(self, ws: WebSocket, rooms: list[str]) -> None:
        if ws in self._clients:
            self._clients[ws].difference_update(rooms)

    def client_count(self) -> int:
        return len(self._clients)

    def _envelope(self, event: str, payload: dict[str, Any]) -> str:
        return json.dumps(
            {
                "event": event,
                "version": 1,
                "branchId": self.branch_id,
                "emittedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                "correlationId": f"evt_{uuid.uuid4().hex[:8]}",
                "payload": payload,
            }
        )

    async def _deliver(self, target_rooms: set[str] | None, message: str) -> None:
        stale: list[WebSocket] = []
        for ws, rooms in list(self._clients.items()):
            if target_rooms is not None and not ("*" in rooms or "global" in rooms or rooms.intersection(target_rooms)):
                continue
            try:
                await ws.send_text(message)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self._clients.pop(ws, None)

    async def emit(self, target_rooms: list[str], event: str, payload: dict[str, Any]) -> None:
        await self._deliver(set(target_rooms), self._envelope(event, payload))

    async def broadcast_all(self, event: str, payload: dict[str, Any]) -> None:
        await self._deliver(None, self._envelope(event, payload))
