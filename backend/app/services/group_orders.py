from __future__ import annotations

import secrets
from typing import Any, List, Optional

from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.cities import normalize_city
from backend.app.db.models import Dish, GroupOrder, GroupOrderItem, Restaurant, User, ensure_utc
from backend.app.services.commerce import add_to_cart, clear_cart
from backend.app.services.guardrails import GuardrailError, validate_dish_for_user


def serialize_group_order(db: Session, grp: GroupOrder) -> dict[str, Any]:
    rest = (
        db.scalar(select(Restaurant).where(Restaurant.id == grp.restaurant_id))
        if grp.restaurant_id
        else None
    )
    items_out: List[dict[str, Any]] = []
    total_amount = 0
    by_participant: dict[str, int] = {}
    for item in grp.items:
        line_total = item.dish.price * item.quantity
        total_amount += line_total
        by_participant[item.participant_name] = by_participant.get(item.participant_name, 0) + line_total
        items_out.append(
            {
                "id": item.id,
                "participant_name": item.participant_name,
                "dish_id": item.dish_id,
                "dish_name": item.dish.name,
                "veg_type": item.dish.veg_type,
                "jain_friendly": bool(item.dish.jain_friendly),
                "allergens": item.dish.allergens or [],
                "unit_price": item.dish.price,
                "quantity": item.quantity,
                "line_total": line_total,
                "notes": item.notes,
            }
        )

    return {
        "group_id": grp.id,
        "title": grp.title,
        "city": grp.city,
        "status": grp.status,
        "host_user_id": grp.host_user_id,
        "restaurant": (
            {
                "id": rest.id,
                "name": rest.name,
                "cuisine": rest.cuisine,
                "is_open": bool(rest.is_open),
                "rating": rest.rating,
            }
            if rest
            else None
        ),
        "items": items_out,
        "participant_totals": by_participant,
        "total_amount": total_amount,
        "order_id": grp.order_id,
        "share_path": f"/group/{grp.id}",
        "created_at": ensure_utc(grp.created_at).isoformat() if grp.created_at else None,
    }


def create_group_order(
    db: Session,
    host: User,
    title: str = "Squad Order",
    restaurant_id: Optional[str] = None,
) -> dict[str, Any]:
    rest_id = None
    city = normalize_city(host.city)
    if restaurant_id:
        rest = db.scalar(select(Restaurant).where(Restaurant.id == restaurant_id.strip().upper()))
        if not rest:
            raise GuardrailError("RESTAURANT_NOT_FOUND", f"Restaurant '{restaurant_id}' not found.")
        if not rest.is_open:
            raise GuardrailError("RESTAURANT_CLOSED", f"{rest.name} is currently closed.")
        rest_id = rest.id
        city = rest.city

    gid = f"GRP-{secrets.token_hex(3).upper()}"
    grp = GroupOrder(
        id=gid,
        host_user_id=host.id,
        restaurant_id=rest_id,
        title=title.strip() or "Squad Order",
        city=city,
        status="OPEN",
    )
    db.add(grp)
    db.commit()
    db.refresh(grp)
    return serialize_group_order(db, grp)


def get_group_order(db: Session, group_id: str) -> dict[str, Any]:
    grp = db.scalar(
        select(GroupOrder)
        .options(selectinload(GroupOrder.items).selectinload(GroupOrderItem.dish))
        .where(GroupOrder.id == group_id.strip().upper())
    )
    if not grp:
        raise GuardrailError("GROUP_NOT_FOUND", f"Group order '{group_id}' not found.")
    return serialize_group_order(db, grp)


def add_group_order_item(
    db: Session,
    group_id: str,
    participant_name: str,
    dish_id: str,
    quantity: int = 1,
    notes: str = "",
) -> dict[str, Any]:
    grp = db.scalar(
        select(GroupOrder)
        .options(selectinload(GroupOrder.items).selectinload(GroupOrderItem.dish))
        .where(GroupOrder.id == group_id.strip().upper())
    )
    if not grp:
        raise GuardrailError("GROUP_NOT_FOUND", f"Group order '{group_id}' not found.")
    if grp.status != "OPEN":
        raise GuardrailError("GROUP_LOCKED", f"Group order is {grp.status} and no longer accepting edits.")

    dish = db.scalar(select(Dish).options(selectinload(Dish.restaurant)).where(Dish.id == dish_id.strip().upper()))
    if not dish:
        raise GuardrailError("DISH_NOT_FOUND", f"Dish '{dish_id}' not found.")
    if not dish.restaurant.is_open:
        raise GuardrailError("RESTAURANT_CLOSED", f"{dish.restaurant.name} is currently closed.")
    if dish.restaurant.city != grp.city:
        raise GuardrailError("CITY_MISMATCH", f"Group order is for {grp.city}, but dish is in {dish.restaurant.city}.")
    if grp.restaurant_id and grp.restaurant_id != dish.restaurant_id:
        raise GuardrailError(
            "GROUP_RESTAURANT_LOCKED",
            f"This group order is pinned to restaurant {grp.restaurant_id}. Please choose dishes from the same restaurant.",
        )

    if not grp.restaurant_id:
        grp.restaurant_id = dish.restaurant_id

    db.add(
        GroupOrderItem(
            group_id=grp.id,
            participant_name=participant_name.strip()[:80],
            dish_id=dish.id,
            quantity=max(1, int(quantity)),
            notes=notes.strip()[:255],
        )
    )
    db.commit()
    return get_group_order(db, grp.id)


def remove_group_order_item(db: Session, group_id: str, item_id: str) -> dict[str, Any]:
    grp = db.scalar(select(GroupOrder).where(GroupOrder.id == group_id.strip().upper()))
    if not grp:
        raise GuardrailError("GROUP_NOT_FOUND", f"Group order '{group_id}' not found.")
    if grp.status != "OPEN":
        raise GuardrailError("GROUP_LOCKED", "Group order is locked.")
    db.execute(delete(GroupOrderItem).where(GroupOrderItem.id == item_id, GroupOrderItem.group_id == grp.id))
    db.commit()
    return get_group_order(db, grp.id)


def checkout_group_to_host_cart(db: Session, group_id: str, host: User) -> dict[str, Any]:
    grp = db.scalar(
        select(GroupOrder)
        .options(selectinload(GroupOrder.items).selectinload(GroupOrderItem.dish).selectinload(Dish.restaurant))
        .where(GroupOrder.id == group_id.strip().upper())
    )
    if not grp:
        raise GuardrailError("GROUP_NOT_FOUND", f"Group order '{group_id}' not found.")
    if grp.host_user_id != host.id:
        raise GuardrailError("FORBIDDEN", "Only the host can import this group order to checkout.")
    if not grp.items:
        raise GuardrailError("EMPTY_GROUP", "Group order has no items yet.")

    clear_cart(db, host)
    added: List[dict[str, Any]] = []
    skipped_for_safety: List[dict[str, Any]] = []
    for item in grp.items:
        blockers = validate_dish_for_user(item.dish, item.dish.restaurant, host)
        if blockers:
            skipped_for_safety.append(
                {
                    "participant_name": item.participant_name,
                    "dish_id": item.dish_id,
                    "dish_name": item.dish.name,
                    "reasons": blockers,
                }
            )
            continue
        add_to_cart(db, host, item.dish_id, quantity=item.quantity, mode="add", clear_existing=False)
        added.append({"participant_name": item.participant_name, "dish_id": item.dish_id, "quantity": item.quantity})

    from backend.app.services.commerce import view_cart

    return {
        "group_id": grp.id,
        "added_items": added,
        "skipped_for_host_safety": skipped_for_safety,
        "cart": view_cart(db, host),
    }
