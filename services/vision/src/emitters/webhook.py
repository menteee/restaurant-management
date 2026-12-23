"""HMAC-SHA256 signed webhook emitter with offline retry queue."""
from __future__ import annotations

import hashlib
import hmac
import json
import urllib.error
import urllib.request
import uuid
from collections import deque
from datetime import datetime, timezone
from typing import Any


class WebhookEmitter:
    def __init__(self, api_url: str, secret: str, device_id: str = "cam_entrance_01", max_buffer: int = 100) -> None:
        self.api_url = api_url
        self.secret = secret
        self.device_id = device_id
        self.buffer: deque[tuple[str, dict[str, Any]]] = deque(maxlen=max_buffer)

    def sign(self, timestamp: str, raw_body: str) -> str:
        msg = f"{timestamp}.{raw_body}".encode("utf-8")
        digest = hmac.new(self.secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
        return f"sha256={digest}"

    def _post(self, event_id: str, payload: dict[str, Any]) -> bool:
        timestamp = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        raw_body = json.dumps(payload, separators=(",", ":"))
        headers = {
            "Content-Type": "application/json",
            "X-Event-Id": event_id,
            "X-Timestamp": timestamp,
            "X-Signature-256": self.sign(timestamp, raw_body),
        }
        req = urllib.request.Request(
            self.api_url,
            data=raw_body.encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return 200 <= resp.status < 300
        except (urllib.error.URLError, TimeoutError):
            return False

    def flush(self) -> int:
        sent = 0
        while self.buffer:
            event_id, payload = self.buffer[0]
            if self._post(event_id, payload):
                self.buffer.popleft()
                sent += 1
            else:
                break
        return sent

    def emit(self, direction: str, party_size: int, zone_id: str, confidence: float, source: str = "CAMERA_AI") -> bool:
        self.flush()
        event_id = f"vis_{uuid.uuid4().hex[:12]}"
        payload = {
            "deviceId": self.device_id,
            "direction": direction,
            "partySize": party_size,
            "zoneId": zone_id,
            "confidence": round(confidence, 3),
            "source": source,
            "detectedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        if self._post(event_id, payload):
            return True
        self.buffer.append((event_id, payload))
        return False
