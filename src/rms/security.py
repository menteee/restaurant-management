"""Security helpers: PIN hashing, HMAC tokens, QR signing, webhook verification."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from datetime import datetime, timezone
from typing import Any


def hash_pin(pin: str) -> str:
    return hashlib.sha256(f"rms_pin_v1:{pin}".encode("utf-8")).hexdigest()


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    pad = "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode(encoded + pad)


def sign_token(claims: dict[str, Any], secret: str, ttl_sec: int = 43200) -> str:
    payload = {**claims, "exp": int(time.time()) + ttl_sec}
    encoded = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = _b64url_encode(hmac.new(secret.encode("utf-8"), encoded.encode("utf-8"), hashlib.sha256).digest())
    return f"{encoded}.{sig}"


def verify_token(token: str, secret: str) -> dict[str, Any] | None:
    parts = token.split(".")
    if len(parts) != 2:
        return None
    encoded, sig = parts
    expected = _b64url_encode(hmac.new(secret.encode("utf-8"), encoded.encode("utf-8"), hashlib.sha256).digest())
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        payload = json.loads(_b64url_decode(encoded).decode("utf-8"))
        if not isinstance(payload, dict) or payload.get("exp", 0) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def sign_qr_token(table_id: str, version: int, secret: str) -> str:
    data = f"{table_id}.{version}"
    sig = _b64url_encode(hmac.new(secret.encode("utf-8"), data.encode("utf-8"), hashlib.sha256).digest())[:16]
    return f"{data}.{sig}"


def verify_hmac_webhook(
    raw_body: str,
    timestamp: str | None,
    signature: str | None,
    secret: str,
    max_skew_sec: int = 300,
) -> bool:
    if not timestamp or not signature:
        return False
    try:
        ts = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
        if abs((datetime.now(timezone.utc) - ts).total_seconds()) > max_skew_sec:
            return False
    except ValueError:
        return False
    expected = hmac.new(secret.encode("utf-8"), f"{timestamp}.{raw_body}".encode("utf-8"), hashlib.sha256).hexdigest()
    provided = signature.removeprefix("sha256=")
    return hmac.compare_digest(expected, provided)
