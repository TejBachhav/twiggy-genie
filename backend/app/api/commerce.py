from __future__ import annotations

import asyncio
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.auth import get_current_user, resolve_user_from_token
from backend.app.core.cities import CITY_CENTERS
from backend.app.db.database import SessionLocal, get_db
from backend.app.db.models import GroupOrder, Restaurant, User
from backend.app.schemas import (
    AddToCartRequest,
    GroupOrderAddItemRequest,
    GroupOrderCreateRequest,
    PlaceOrderRequest,
)
from backend.app.services import commerce, group_orders
from backend.app.services.guardrails import GuardrailError
from backend.app.services.simulator import advance_due_orders, format_sse_event, order_event_bus

router = APIRouter(tags=["commerce"])


def _raise_guardrail_http(exc: GuardrailError) -> None:
    status_code = status.HTTP_400_BAD_REQUEST
    if exc.code in {"RESTAURANT_NOT_FOUND", "DISH_NOT_FOUND", "ORDER_NOT_FOUND", "GROUP_NOT_FOUND"}:
        status_code = status.HTTP_404_NOT_FOUND
    elif exc.code == "FORBIDDEN":
        status_code = status.HTTP_403_FORBIDDEN
    elif exc.code in {"RESTAURANT_CLOSED", "CART_RESTAURANT_MISMATCH", "HIGH_VALUE_CONFIRMATION_REQUIRED"}:
        status_code = status.HTTP_409_CONFLICT
    raise HTTPException(status_code=status_code, detail=exc.to_dict())


@router.get("/api/meta")
def get_meta():
    return {
        "cities": list(CITY_CENTERS.keys()),
        "diets": ["veg", "jain", "eggetarian", "nonveg"],
        "allergens": ["peanut", "dairy", "shellfish", "soy", "egg", "gluten", "tree_nut"],
        "cuisines": [
            "Biryani",
            "Chinese",
            "Desserts",
            "Healthy",
            "North Indian",
            "Seafood",
            "South Indian",
            "Street Food",
        ],
    }


@router.get("/api/restaurants")
def list_restaurants(
    city: Optional[str] = None,
    cuisine: Optional[str] = None,
    query: Optional[str] = None,
    diet: Optional[str] = None,
    veg_only: bool = False,
    max_price: Optional[int] = Query(default=None, ge=1),
    min_rating: Optional[float] = Query(default=None, ge=0, le=5),
    max_eta_minutes: Optional[int] = Query(default=None, ge=1),
    min_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_spice: Optional[int] = Query(default=None, ge=0, le=5),
    open_only: bool = True,
    limit: int = Query(default=12, ge=1, le=50),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.search_restaurants(
        db=db,
        user=user,
        city=city,
        cuisine=cuisine,
        query=query,
        diet=diet,
        veg_only=veg_only,
        max_price=max_price,
        min_rating=min_rating,
        max_eta_minutes=max_eta_minutes,
        min_spice=min_spice,
        max_spice=max_spice,
        open_only=open_only,
        limit=limit,
    )


@router.get("/api/restaurants/{restaurant_id}/menu")
def restaurant_menu(
    restaurant_id: str,
    query: Optional[str] = None,
    veg_type: Optional[str] = None,
    jain_only: bool = False,
    max_price: Optional[int] = Query(default=None, ge=1),
    min_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_eta_minutes: Optional[int] = Query(default=None, ge=1),
    safe_only: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.get_menu(
            db=db,
            user=user,
            restaurant_id=restaurant_id,
            query=query,
            veg_type=veg_type,
            jain_only=jain_only,
            max_price=max_price,
            min_spice=min_spice,
            max_spice=max_spice,
            max_eta_minutes=max_eta_minutes,
            safe_only=safe_only,
        )
    except GuardrailError as exc:
        _raise_guardrail_http(exc)


@router.get("/api/cart")
def get_cart(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return commerce.view_cart(db, user)


@router.post("/api/cart/items")
def mutate_cart_item(
    payload: AddToCartRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.add_to_cart(
            db=db,
            user=user,
            dish_id=payload.dish_id,
            quantity=payload.quantity,
            mode=payload.mode,
            clear_existing=payload.clear_existing,
        )
    except GuardrailError as exc:
        _raise_guardrail_http(exc)


@router.delete("/api/cart")
def empty_cart(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return commerce.clear_cart(db, user)


@router.post("/api/orders/preview")
def preview_user_order(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        return commerce.preview_order(db, user)
    except GuardrailError as exc:
        _raise_guardrail_http(exc)


@router.post("/api/orders")
async def create_user_order(
    payload: PlaceOrderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        order = commerce.place_order(
            db=db,
            user=user,
            confirmation_id=payload.confirmation_id,
            confirm_high_value=payload.confirm_high_value,
            notes=payload.notes,
        )
        await order_event_bus.publish(user.id, {"type": "order_status", "order": order})
        order_event_bus.wake_simulator()
        return order
    except GuardrailError as exc:
        _raise_guardrail_http(exc)


@router.get("/api/orders/stream")
async def stream_orders_sse(user: User = Depends(get_current_user)):
    queue = order_event_bus.subscribe(user.id)

    async def event_gen():
        try:
            with SessionLocal() as db:
                initial = commerce.track_order(db, user)
            yield format_sse_event("snapshot", initial)
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield format_sse_event(event.get("type", "order_status"), event)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            order_event_bus.unsubscribe(user.id, queue)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/api/orders")
def list_user_orders(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    advance_due_orders(db)
    return commerce.track_order(db, user)


@router.get("/api/orders/{order_id}")
def get_user_order(order_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        advance_due_orders(db)
        return commerce.track_order(db, user, order_id=order_id)
    except GuardrailError as exc:
        _raise_guardrail_http(exc)


@router.post("/api/orders/{order_id}/cancel")
async def cancel_user_order(order_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        order = commerce.cancel_order(db, user, order_id=order_id)
        await order_event_bus.publish(user.id, {"type": "order_status", "order": order})
        order_event_bus.wake_simulator()
        return order
    except GuardrailError as exc:
        _raise_guardrail_http(exc)


@router.websocket("/ws/orders")
async def ws_orders(websocket: WebSocket):
    token = websocket.query_params.get("token")
    if not token:
        auth_header = websocket.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()

    with SessionLocal() as db:
        user = resolve_user_from_token(db, token)
        if not user:
            await websocket.close(code=4401)
            return
        user_id = user.id
        snapshot = commerce.track_order(db, user)

    await websocket.accept()
    queue = order_event_bus.subscribe(user_id)
    try:
        await websocket.send_json({"type": "snapshot", **snapshot})
        while True:
            try:
                event = await asyncio.wait_for(queue.get(), timeout=20.0)
                await websocket.send_json(event)
            except asyncio.TimeoutError:
                await websocket.send_json({"type": "ping"})
    except WebSocketDisconnect:
        pass
    finally:
        order_event_bus.unsubscribe(user_id, queue)


# --- Group Orders (Bonus #3: shared link) ---

@router.post("/api/group-orders")
def create_group(
    payload: GroupOrderCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return group_orders.create_group_order(
            db=db,
            host=user,
            title=payload.title,
            restaurant_id=payload.restaurant_id,
        )
    except GuardrailError as exc:
        _raise_guardrail_http(exc)


@router.get("/api/group-orders/{group_id}")
def fetch_group(group_id: str, db: Session = Depends(get_db)):
    try:
        return group_orders.get_group_order(db, group_id)
    except GuardrailError as exc:
        _raise_guardrail_http(exc)


@router.get("/api/group-orders/{group_id}/catalog")
def fetch_group_catalog(group_id: str, db: Session = Depends(get_db)):
    """Public catalog for friends opening a shared group-order link."""
    grp = db.scalar(select(GroupOrder).where(GroupOrder.id == group_id.strip().upper()))
    if not grp:
        raise HTTPException(status_code=404, detail={"error": "GROUP_NOT_FOUND", "message": "Group order not found."})

    stmt = (
        select(Restaurant)
        .options(selectinload(Restaurant.dishes))
        .where(Restaurant.city == grp.city, Restaurant.is_open.is_(True))
    )
    if grp.restaurant_id:
        stmt = stmt.where(Restaurant.id == grp.restaurant_id)
    rests = list(db.scalars(stmt).all())
    return {
        "group_id": grp.id,
        "city": grp.city,
        "locked_restaurant_id": grp.restaurant_id,
        "restaurants": [
            {
                "id": r.id,
                "name": r.name,
                "cuisine": r.cuisine,
                "rating": r.rating,
                "dishes": [
                    {
                        "id": d.id,
                        "name": d.name,
                        "veg_type": d.veg_type,
                        "jain_friendly": bool(d.jain_friendly),
                        "spice_level": d.spice_level,
                        "allergens": d.allergens or [],
                        "price": d.price,
                        "rating": d.rating,
                    }
                    for d in sorted(r.dishes, key=lambda x: (-x.rating, x.price))
                ],
            }
            for r in rests
        ],
    }


@router.post("/api/group-orders/{group_id}/items")
def add_group_item(
    group_id: str,
    payload: GroupOrderAddItemRequest,
    db: Session = Depends(get_db),
):
    try:
        return group_orders.add_group_order_item(
            db=db,
            group_id=group_id,
            participant_name=payload.participant_name,
            dish_id=payload.dish_id,
            quantity=payload.quantity,
            notes=payload.notes,
        )
    except GuardrailError as exc:
        _raise_guardrail_http(exc)


@router.delete("/api/group-orders/{group_id}/items/{item_id}")
def delete_group_item(group_id: str, item_id: str, db: Session = Depends(get_db)):
    try:
        return group_orders.remove_group_order_item(db, group_id, item_id)
    except GuardrailError as exc:
        _raise_guardrail_http(exc)


@router.post("/api/group-orders/{group_id}/checkout-to-cart")
def checkout_group(
    group_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return group_orders.checkout_group_to_host_cart(db, group_id, user)
    except GuardrailError as exc:
        _raise_guardrail_http(exc)
