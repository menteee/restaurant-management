"""FastAPI application factory and ASGI entrypoint for Rasoi Flow."""
from __future__ import annotations

import asyncio
import contextlib
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .adapters.notifications import NotificationAdapter
from .config import Settings, load_settings
from .context import AppContext
from .db.memory import create_seeded_store
from .db.sqlite_store import SqliteHandle
from .jobs.escalation import escalation_loop
from .modules.analytics import build_analytics_router
from .modules.auth import build_auth_router
from .modules.billing import build_billing_router
from .modules.entry import build_entry_router
from .modules.menu import build_menu_router
from .modules.orders import build_orders_router
from .modules.requests import build_requests_router
from .modules.settings import build_settings_router
from .modules.tables import build_tables_router
from .realtime import RealtimeHub
from .web.routes import build_web_router

STATIC_DIR = Path(__file__).parent / "web" / "static"


def create_app(**overrides: Any) -> FastAPI:
    settings: Settings = load_settings(**overrides)
    pg_handle = None
    sqlite_handle: SqliteHandle | None = None

    if settings.db_adapter == "postgres":
        from .db.postgres.store import PostgresHandle

        if not settings.database_url:
            raise RuntimeError("DATABASE_URL is required when DB_ADAPTER=postgres")
        pg_handle = PostgresHandle(
            database_url=settings.database_url,
            branch_id=settings.branch_id,
            ssl=settings.db_ssl,
            auto_migrate=settings.db_auto_migrate,
        )
        store = pg_handle.store
        persist_fn = pg_handle.flush
    elif settings.db_adapter == "sqlite":
        sqlite_handle = SqliteHandle(settings.sqlite_path, settings.branch_id)
        store = sqlite_handle.store
        persist_fn = sqlite_handle.flush
    else:
        store = create_seeded_store(settings.branch_id)
        persist_fn = None

    ctx = AppContext(
        settings=settings,
        store=store,
        realtime=RealtimeHub(settings.branch_id),
        notifications=NotificationAdapter(),
        persist=persist_fn,
    )
    started_at = time.monotonic()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        task = asyncio.create_task(escalation_loop(ctx))
        try:
            yield
        finally:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
            if pg_handle:
                pg_handle.close()
            if sqlite_handle:
                sqlite_handle.close()

    app = FastAPI(title="Rasoi Flow", version="1.0.0", lifespan=lifespan)
    app.state.ctx = ctx

    origins = ["*"] if settings.cors_origins == "*" else [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    @app.get("/health")
    async def health():
        if pg_handle:
            db_status = pg_handle.health_check()
        elif sqlite_handle:
            db_status = sqlite_handle.health_check()
        else:
            db_status = {"ok": True, "latencyMs": 0, "appliedMigrations": 0}
        return {
            "status": "ok",
            "branch": ctx.store.branch["name"],
            "branchId": ctx.settings.branch_id,
            "dbAdapter": ctx.settings.db_adapter,
            "db": db_status,
            "wsClients": ctx.realtime.client_count(),
            "uptimeSec": round(time.monotonic() - started_at),
        }

    @app.websocket("/ws")
    async def ws_endpoint(ws: WebSocket):
        raw_rooms = ws.query_params.get("rooms", "")
        initial = [r.strip() for r in raw_rooms.split(",") if r.strip()]
        await ctx.realtime.connect(ws, initial)
        try:
            while True:
                msg = await ws.receive_json()
                action = msg.get("action")
                rooms = msg.get("rooms")
                if action == "subscribe" and isinstance(rooms, list):
                    ctx.realtime.subscribe(ws, rooms)
                elif action == "unsubscribe" and isinstance(rooms, list):
                    ctx.realtime.unsubscribe(ws, rooms)
        except WebSocketDisconnect:
            ctx.realtime.disconnect(ws)
        except Exception:
            ctx.realtime.disconnect(ws)

    app.include_router(build_auth_router(ctx))
    app.include_router(build_tables_router(ctx))
    app.include_router(build_entry_router(ctx))
    app.include_router(build_menu_router(ctx))
    app.include_router(build_orders_router(ctx))
    app.include_router(build_requests_router(ctx))
    app.include_router(build_billing_router(ctx))
    app.include_router(build_analytics_router(ctx))
    app.include_router(build_settings_router(ctx))
    app.include_router(build_web_router(ctx))

    return app


app = create_app()
