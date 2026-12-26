from __future__ import annotations

import asyncio
import json
from collections import defaultdict
from datetime import timedelta
from typing import Any, Dict, Set

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.db.database import SessionLocal
from backend.app.db.models import Order, ensure_utc, utcnow
from backend.app.services.commerce import ORDER_STAGES, serialize_order


class OrderEventBus:
    """In-memory pub/sub for pushing live order status updates over SSE/WebSocket."""

    def __init__(self) -> None:
        self._subscribers: Dict[str, Set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)
        self._wake_event: asyncio.Event | None = None

    def bind_wake_event(self, evt: asyncio.Event | None) -> None:
        self._wake_event = evt

    def wake_simulator(self) -> None:
        if self._wake_event is not None:
            self._wake_event.set()

    def wake_threadsafe(self, loop: asyncio.AbstractEventLoop | None) -> None:
        if loop and loop.is_running() and self._wake_event is not None:
            loop.call_soon_threadsafe(self._wake_event.set)

    def subscribe(self, user_id: str) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
        self._subscribers[user_id].add(q)
        return q

    def unsubscribe(self, user_id: str, q: asyncio.Queue[dict[str, Any]]) -> None:
        subs = self._subscribers.get(user_id)
        if subs:
            subs.discard(q)
            if not subs:
                self._subscribers.pop(user_id, None)

    async def publish(self, user_id: str, payload: dict[str, Any]) -> None:
        subs = list(self._subscribers.get(user_id, ()))
        for q in subs:
            try:
                q.put_nowait(payload)
            except asyncio.QueueFull:
                try:
                    q.get_nowait()
                    q.put_nowait(payload)
                except Exception:
                    pass

    def publish_threadsafe(self, loop: asyncio.AbstractEventLoop | None, user_id: str, payload: dict[str, Any]) -> None:
        if loop and loop.is_running():
            asyncio.run_coroutine_threadsafe(self.publish(user_id, payload), loop)


order_event_bus = OrderEventBus()


def advance_due_orders(db: Session) -> list[dict[str, Any]]:
    """Advance any active orders whose next_transition_at has elapsed."""
    now = utcnow()
    interval = max(1, get_settings().ORDER_SIMULATOR_INTERVAL_SECONDS)
    active = list(
        db.scalars(
            select(Order).where(
                Order.status.in_(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"]),
                Order.next_transition_at.is_not(None),
            )
        ).all()
    )
    updated_events: list[dict[str, Any]] = []
    for order in active:
        due_at = ensure_utc(order.next_transition_at)
        if not due_at or due_at > now:
            continue
        try:
            idx = ORDER_STAGES.index(order.status)
        except ValueError:
            continue
        if idx >= len(ORDER_STAGES) - 1:
            order.next_transition_at = None
            continue
        next_status = ORDER_STAGES[idx + 1]
        history = list(order.status_history or [])
        history.append({"status": next_status, "timestamp": now.isoformat()})
        order.status = next_status
        order.status_history = history
        order.updated_at = now
        order.next_transition_at = None if next_status == "DELIVERED" else now + timedelta(seconds=interval)
        updated_events.append({"user_id": order.user_id, "order": serialize_order(order)})

    if updated_events:
        db.commit()
    return updated_events


async def run_order_simulator_loop(stop_event: asyncio.Event) -> None:
    wake_event = asyncio.Event()
    order_event_bus.bind_wake_event(wake_event)
    try:
        while not stop_event.is_set():
            has_active = False
            try:
                with SessionLocal() as db:
                    events = advance_due_orders(db)
                    has_active = (
                        db.scalar(
                            select(Order.id)
                            .where(Order.status.in_(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"]))
                            .limit(1)
                        )
                        is not None
                    )
                for evt in events:
                    await order_event_bus.publish(
                        evt["user_id"],
                        {"type": "order_status", "order": evt["order"]},
                    )
            except Exception:
                pass

            wake_event.clear()
            wait_s = 1.5 if has_active else 30.0
            stop_task = asyncio.create_task(stop_event.wait())
            wake_task = asyncio.create_task(wake_event.wait())
            try:
                await asyncio.wait(
                    {stop_task, wake_task},
                    timeout=wait_s,
                    return_when=asyncio.FIRST_COMPLETED,
                )
            finally:
                for t in (stop_task, wake_task):
                    if not t.done():
                        t.cancel()
    finally:
        order_event_bus.bind_wake_event(None)


def format_sse_event(event_name: str, data: dict[str, Any]) -> str:
    return f"event: {event_name}\ndata: {json.dumps(data)}\n\n"
