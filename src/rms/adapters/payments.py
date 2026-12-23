"""Swappable payment adapter supporting MOCK, UPI_QR, CARD_GATEWAY, and CASH."""
from __future__ import annotations

import time
import uuid
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote


def initiate_payment(
    bill_id: str,
    branch_id: str,
    table_code: str,
    amount_minor: int,
    currency: str,
    provider: str = "MOCK",
) -> tuple[dict[str, Any], bool]:
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    pay_id = f"pay_{uuid.uuid4().hex[:12]}"
    upi_intent = (
        f"upi://pay?pa=rasoiflow@upi&pn=Rasoi%20Flow&tn=Table-{quote(table_code)}"
        f"&am={amount_minor / 100:.2f}&cu={currency}"
        if provider == "UPI_QR"
        else None
    )
    auto_confirmed = provider in ("MOCK", "CASH")
    payment = {
        "id": pay_id,
        "branchId": branch_id,
        "billId": bill_id,
        "provider": provider,
        "providerRef": f"{provider.lower()}_{int(time.time() * 1000)}",
        "amountMinor": amount_minor,
        "status": "SUCCEEDED" if auto_confirmed else "INITIATED",
        "upiIntentUrl": upi_intent,
        "paidAt": now if auto_confirmed else None,
        "createdAt": now,
        "updatedAt": now,
    }
    return payment, auto_confirmed
