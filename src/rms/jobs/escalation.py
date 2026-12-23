"""Background asyncio SLA escalation watcher for unacknowledged guest requests."""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone

from ..context import AppContext, iso_now
from ..realtime import ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS, room_table


async def run_escalation_sweep(ctx: AppContext) -> int:
    now = datetime.now(timezone.utc)
    now_iso = iso_now()
    escalated = 0

    for req in ctx.store.requests.values():
        if req["status"] in ("RESOLVED", "CANCELLED", "ESCALATED"):
            continue
        due = datetime.fromisoformat(req["slaDueAt"].replace("Z", "+00:00"))
        if due < now:
            req["status"] = "ESCALATED"
            req["escalatedAt"] = now_iso
            req["updatedAt"] = now_iso
            escalated += 1
            await ctx.realtime.emit(
                [room_table(req["tableId"]), ROOM_OPS_RUNNERS, ROOM_OPS_MANAGERS],
                "request.escalated",
                {"request": req},
            )
            ctx.notifications.send(
                "urgent",
                f"SLA Breached — Table {req['tableCode']}",
                f"{req['type'].replace('_', ' ')} escalated to manager",
                [ROOM_OPS_MANAGERS, ROOM_OPS_RUNNERS],
            )

    if escalated > 0:
        ctx.flush()
    return escalated


async def escalation_loop(ctx: AppContext) -> None:
    while True:
        await asyncio.sleep(ctx.settings.escalation_interval_sec)
        try:
            await run_escalation_sweep(ctx)
        except Exception as exc:
            print(f"[escalation] sweep failed: {exc}")
