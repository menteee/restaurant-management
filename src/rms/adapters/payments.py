"""Swappable payment adapter supporting MOCK, UPI_QR, CARD_GATEWAY, and CASH."""
from __future__ import annotations

import time
import uuid
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote


def build_upi_intent(
    upi_id: str,
    merchant_name: str,
    table_code: str,
    amount_minor: int,
    currency: str = "INR",
) -> str:
    note = quote(f"Bill {table_code or 'Order'}")
    pn = quote(merchant_name or "Rasoi Flow")
    pa = quote(upi_id or "rasoiflow@upi", safe="@._-")
    return f"upi://pay?pa={pa}&pn={pn}&tn={note}&am={amount_minor / 100:.2f}&cu={currency}"


def initiate_payment(
    bill_id: str,
    branch_id: str,
    table_code: str,
    amount_minor: int,
    currency: str,
    provider: str = "MOCK",
    *,
    upi_id: str = "rasoiflow@upi",
    merchant_name: str = "Rasoi Flow",
    confirm_immediately: bool = False,
    reference_note: str | None = None,
) -> tuple[dict[str, Any], bool]:
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    pay_id = f"pay_{uuid.uuid4().hex[:12]}"
    upi_intent = (
        build_upi_intent(upi_id, merchant_name, table_code, amount_minor, currency)
        if provider == "UPI_QR"
        else None
    )
    auto_confirmed = confirm_immediately or provider in ("MOCK", "CASH")
    payment = {
        "id": pay_id,
        "branchId": branch_id,
        "billId": bill_id,
        "provider": provider,
        "providerRef": reference_note or f"{provider.lower()}_{int(time.time() * 1000)}",
        "amountMinor": amount_minor,
        "status": "SUCCEEDED" if auto_confirmed else "INITIATED",
        "upiIntentUrl": upi_intent,
        "paidAt": now if auto_confirmed else None,
        "createdAt": now,
        "updatedAt": now,
    }
    return payment, auto_confirmed
