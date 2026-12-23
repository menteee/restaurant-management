"""Operational alert history adapter."""
from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
from typing import Any


class NotificationAdapter:
    def __init__(self, max_items: int = 50) -> None:
        self._history: deque[dict[str, Any]] = deque(maxlen=max_items)

    def send(self, level: str, title: str, body: str, target_rooms: list[str]) -> None:
        self._history.appendleft(
            {
                "level": level,
                "title": title,
                "body": body,
                "targetRooms": target_rooms,
                "createdAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            }
        )

    def recent(self, limit: int = 20) -> list[dict[str, Any]]:
        return list(self._history)[:limit]
