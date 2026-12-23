"""GST calculation and currency formatting helpers."""
from __future__ import annotations

from .enums import DEFAULT_CURRENCY, DEFAULT_TAX_RATE_BPS


def compute_tax_minor(subtotal_minor: int, tax_rate_bps: int = DEFAULT_TAX_RATE_BPS) -> int:
    return round((subtotal_minor * tax_rate_bps) / 10000)


def format_money(amount_minor: int, currency: str = DEFAULT_CURRENCY) -> str:
    symbol = "₹" if currency == "INR" else "$" if currency == "USD" else f"{currency} "
    if amount_minor % 100 == 0:
        return f"{symbol}{amount_minor // 100:,}"
    return f"{symbol}{amount_minor / 100:,.2f}"
