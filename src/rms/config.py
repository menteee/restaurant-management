"""Environment configuration for Rasoi Flow."""
from __future__ import annotations

import os
from dataclasses import dataclass

from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Settings:
    branch_id: str
    currency: str
    tax_rate_bps: int
    timezone: str
    host: str
    port: int
    cors_origins: str
    db_adapter: str  # "sqlite" | "postgres" | "memory"
    database_url: str
    sqlite_path: str
    db_ssl: bool
    db_auto_migrate: bool
    payment_provider: str  # "MOCK" | "UPI_QR" | "CARD_GATEWAY" | "CASH"
    jwt_secret: str
    qr_token_secret: str
    vision_webhook_secret: str
    escalation_interval_sec: float


def load_settings(**overrides: object) -> Settings:
    database_url = str(overrides.get("database_url", os.getenv("DATABASE_URL", "")))
    raw_adapter = overrides.get("db_adapter", os.getenv("DB_ADAPTER"))
    if raw_adapter:
        db_adapter = str(raw_adapter).lower()
    elif database_url:
        db_adapter = "postgres"
    else:
        db_adapter = "sqlite"

    sqlite_path = str(overrides.get("sqlite_path", os.getenv("SQLITE_PATH", "data/rasoi_flow.db")))

    db_ssl = bool(
        overrides.get(
            "db_ssl",
            os.getenv("DB_SSL", "").lower() == "true"
            or "sslmode=require" in database_url
            or "neon.tech" in database_url
            or "supabase.co" in database_url,
        )
    )

    return Settings(
        branch_id=str(overrides.get("branch_id", os.getenv("BRANCH_ID", "branch_01"))),
        currency=str(overrides.get("currency", os.getenv("DEFAULT_CURRENCY", "INR"))),
        tax_rate_bps=int(overrides.get("tax_rate_bps", os.getenv("TAX_RATE_BPS", "500"))),
        timezone=str(overrides.get("timezone", os.getenv("TIMEZONE", "Asia/Kolkata"))),
        host=str(overrides.get("host", os.getenv("API_HOST", "0.0.0.0"))),
        port=int(overrides.get("port", os.getenv("API_PORT", os.getenv("PORT", "8000")))),
        cors_origins=str(overrides.get("cors_origins", os.getenv("WEB_ORIGIN", "*"))),
        db_adapter=db_adapter,
        database_url=database_url,
        sqlite_path=sqlite_path,
        db_ssl=db_ssl,
        db_auto_migrate=bool(
            overrides.get("db_auto_migrate", os.getenv("DB_AUTO_MIGRATE", "true").lower() != "false")
        ),
        payment_provider=str(
            overrides.get("payment_provider", os.getenv("PAYMENT_PROVIDER", "UPI_QR")).upper()
        ),
        jwt_secret=str(overrides.get("jwt_secret", os.getenv("JWT_SECRET", "dev-only-jwt-secret-change-me"))),
        qr_token_secret=str(
            overrides.get("qr_token_secret", os.getenv("QR_TOKEN_SECRET", "dev-only-qr-secret-change-me"))
        ),
        vision_webhook_secret=str(
            overrides.get(
                "vision_webhook_secret",
                os.getenv("VISION_WEBHOOK_SECRET", "dev-only-vision-secret-change-me"),
            )
        ),
        escalation_interval_sec=float(
            overrides.get("escalation_interval_sec", os.getenv("ESCALATION_INTERVAL_SEC", "10"))
        ),
    )
