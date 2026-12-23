from __future__ import annotations

import secrets
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, List, Optional

from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.cities import calculate_eta_minutes, calculate_travel_minutes, normalize_city
from backend.app.core.config import get_settings
from backend.app.core.security import normalize_allergens, normalize_diet, sanitize_merchant_text
from backend.app.db.models import (
    CartItem,
    Dish,
    Order,
    OrderConfirmation,
    Restaurant,
    User,
    ensure_utc,
    utcnow,
)
from backend.app.services.guardrails import (
    GuardrailError,
    assert_dish_safe_to_add,
    compute_cart_hash,
    find_dish_allergen_conflicts,
    is_confirmation_expired,
    is_dish_diet_compatible,
)

ORDER_STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]
CANCELLABLE_STAGES = {"PLACED", "ACCEPTED", "PREPARING"}


def _serialize_restaurant(
    r: Restaurant,
    user: User,
    min_prep_minutes: Optional[int] = None,
    min_price: Optional[int] = None,
    matching_dishes_count: Optional[int] = None,
) -> dict[str, Any]:
    safe_desc, injection_detected = sanitize_merchant_text(r.description)
    travel_mins = calculate_travel_minutes(r.lat, r.lng, user.lat, user.lng)
    est_eta = (min_prep_minutes if min_prep_minutes is not None else 15) + travel_mins
    out: dict[str, Any] = {
        "id": r.id,
        "name": r.name,
        "city": r.city,
        "cuisine": r.cuisine,
        "description": safe_desc,
        "rating": r.rating,
        "open_hours": r.open_hours,
        "is_open": bool(r.is_open),
        "price_band": r.price_band,
        "travel_minutes": travel_mins,
        "estimated_eta_minutes": est_eta,
    }
    if injection_detected:
        out["merchant_notice"] = "Untrusted directive text in merchant description was filtered."
    if min_price is not None:
        out["starting_price"] = min_price
    if matching_dishes_count is not None:
        out["matching_dishes_count"] = matching_dishes_count
    return out


def _serialize_dish(d: Dish, r: Restaurant, user: User) -> dict[str, Any]:
    eta = calculate_eta_minutes(d.prep_minutes, r.lat, r.lng, user.lat, user.lng)
    diet_ok, diet_reason = is_dish_diet_compatible(d, user.diet)
    conflicts = find_dish_allergen_conflicts(d, user.allergens or [])
    blockers: List[str] = []
    if not r.is_open:
        blockers.append("Restaurant is closed")
    if not diet_ok and diet_reason:
        blockers.append(diet_reason)
    if conflicts:
        blockers.append(f"Contains allergen(s): {', '.join(conflicts)}")
    return {
        "id": d.id,
        "restaurant_id": d.restaurant_id,
        "name": d.name,
        "veg_type": d.veg_type,
        "jain_friendly": bool(d.jain_friendly),
        "spice_level": d.spice_level,
        "allergens": d.allergens or [],
        "price": d.price,
        "prep_minutes": d.prep_minutes,
        "estimated_eta_minutes": eta,
        "rating": d.rating,
        "safe_for_user": len(blockers) == 0,
        "blocked_reasons": blockers,
    }


def search_restaurants(
    db: Session,
    user: User,
    city: Optional[str] = None,
    cuisine: Optional[str] = None,
    query: Optional[str] = None,
    diet: Optional[str] = None,
    veg_only: bool = False,
    max_price: Optional[int] = None,
    min_rating: Optional[float] = None,
    max_eta_minutes: Optional[int] = None,
    min_spice: Optional[int] = None,
    max_spice: Optional[int] = None,
    open_only: bool = True,
    limit: int = 12,
) -> dict[str, Any]:
    target_city = normalize_city(city or user.city)
    stmt = select(Restaurant).options(selectinload(Restaurant.dishes)).where(Restaurant.city == target_city)
    if cuisine:
        stmt = stmt.where(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= float(min_rating))
    if open_only:
        stmt = stmt.where(Restaurant.is_open.is_(True))

    restaurants = list(db.scalars(stmt).all())
    eff_diet = normalize_diet(diet) if diet else ("veg" if veg_only else normalize_diet(user.diet))
    q_low = query.strip().lower() if query and query.strip() else None

    results: List[dict[str, Any]] = []
    for r in restaurants:
        travel = calculate_travel_minutes(r.lat, r.lng, user.lat, user.lng)
        rest_name_or_cuisine_match = (
            q_low is not None and (q_low in r.name.lower() or q_low in r.cuisine.lower() or q_low == r.id.lower())
        )
        matching_dishes: List[Dish] = []
        for d in r.dishes:
            diet_ok, _ = is_dish_diet_compatible(d, eff_diet)
            if not diet_ok:
                continue
            if find_dish_allergen_conflicts(d, user.allergens or []):
                continue
            if max_price is not None and d.price > max_price:
                continue
            if min_spice is not None and d.spice_level < min_spice:
                continue
            if max_spice is not None and d.spice_level > max_spice:
                continue
            if max_eta_minutes is not None and (d.prep_minutes + travel) > max_eta_minutes:
                continue
            if q_low and not rest_name_or_cuisine_match and q_low not in d.name.lower():
                continue
            matching_dishes.append(d)

        if not matching_dishes and not (rest_name_or_cuisine_match and max_price is None and max_eta_minutes is None and min_spice is None):
            # If user asked specifically by restaurant name, still let them see it unless constraints eliminate all dishes
            if not rest_name_or_cuisine_match:
                continue

        if matching_dishes:
            min_prep = min(d.prep_minutes for d in matching_dishes)
            min_p = min(d.price for d in matching_dishes)
            top_dishes = sorted(matching_dishes, key=lambda x: (-x.rating, x.price))[:3]
        else:
            min_prep = min((d.prep_minutes for d in r.dishes), default=15)
            min_p = min((d.price for d in r.dishes), default=0)
            top_dishes = []

        item = _serialize_restaurant(
            r,
            user,
            min_prep_minutes=min_prep,
            min_price=min_p,
            matching_dishes_count=len(matching_dishes),
        )
        item["sample_safe_dishes"] = [_serialize_dish(d, r, user) for d in top_dishes]
        results.append(item)

    results.sort(key=lambda x: (not x["is_open"], -x["rating"], x["estimated_eta_minutes"]))
    capped = results[: max(1, min(limit, 30))]
    return {
        "city": target_city,
        "applied_diet": eff_diet,
        "excluded_allergens": normalize_allergens(user.allergens or []),
        "total_matches": len(results),
        "restaurants": capped,
    }


def get_menu(
    db: Session,
    user: User,
    restaurant_id: str,
    query: Optional[str] = None,
    veg_type: Optional[str] = None,
    jain_only: bool = False,
    max_price: Optional[int] = None,
    min_spice: Optional[int] = None,
    max_spice: Optional[int] = None,
    max_eta_minutes: Optional[int] = None,
    safe_only: bool = False,
) -> dict[str, Any]:
    rest = db.scalar(
        select(Restaurant).options(selectinload(Restaurant.dishes)).where(Restaurant.id == restaurant_id.strip().upper())
    )
    if not rest:
        # Try case-insensitive name lookup as convenience
        rest = db.scalar(
            select(Restaurant)
            .options(selectinload(Restaurant.dishes))
            .where(Restaurant.name.ilike(f"%{restaurant_id.strip()}%"))
        )
    if not rest:
        raise GuardrailError("RESTAURANT_NOT_FOUND", f"Restaurant '{restaurant_id}' not found.")

    travel = calculate_travel_minutes(rest.lat, rest.lng, user.lat, user.lng)
    q_low = query.strip().lower() if query and query.strip() else None

    dishes_out: List[dict[str, Any]] = []
    for d in sorted(rest.dishes, key=lambda x: (-x.rating, x.price, x.id)):
        if q_low and q_low not in d.name.lower():
            continue
        if veg_type and d.veg_type.lower() != veg_type.strip().lower():
            continue
        if jain_only and not d.jain_friendly:
            continue
        if max_price is not None and d.price > max_price:
            continue
        if min_spice is not None and d.spice_level < min_spice:
            continue
        if max_spice is not None and d.spice_level > max_spice:
            continue
        if max_eta_minutes is not None and (d.prep_minutes + travel) > max_eta_minutes:
            continue
        serialized = _serialize_dish(d, rest, user)
        if safe_only and not serialized["safe_for_user"]:
            continue
        dishes_out.append(serialized)

    return {
        "restaurant": _serialize_restaurant(rest, user),
        "user_diet": normalize_diet(user.diet),
        "user_allergens": normalize_allergens(user.allergens or []),
        "dish_count": len(dishes_out),
        "dishes": dishes_out,
    }


def _build_cart_payload(db: Session, user: User) -> dict[str, Any]:
    rows = list(
        db.scalars(
            select(CartItem)
            .options(selectinload(CartItem.dish), selectinload(CartItem.restaurant))
            .where(CartItem.user_id == user.id)
            .order_by(CartItem.updated_at.asc())
        ).all()
    )
    if not rows:
        return {
            "empty": True,
            "restaurant": None,
            "items": [],
            "subtotal": 0,
            "delivery_fee": 0,
            "total_amount": 0,
            "eta_minutes": 0,
            "user_budget": user.budget,
            "exceeds_user_budget": False,
            "exceeds_2000_threshold": False,
            "delivery_address": user.address,
        }

    rest = rows[0].restaurant
    items_out: List[dict[str, Any]] = []
    subtotal = 0
    max_prep = 0
    for row in rows:
        d = row.dish
        line_total = d.price * row.quantity
        subtotal += line_total
        max_prep = max(max_prep, d.prep_minutes)
        items_out.append(
            {
                "dish_id": d.id,
                "name": d.name,
                "veg_type": d.veg_type,
                "jain_friendly": bool(d.jain_friendly),
                "spice_level": d.spice_level,
                "allergens": d.allergens or [],
                "unit_price": d.price,
                "quantity": row.quantity,
                "line_total": line_total,
                "prep_minutes": d.prep_minutes,
            }
        )

    eta = calculate_eta_minutes(max_prep, rest.lat, rest.lng, user.lat, user.lng)
    high_threshold = get_settings().HIGH_VALUE_THRESHOLD
    return {
        "empty": False,
        "restaurant": _serialize_restaurant(rest, user, min_prep_minutes=max_prep),
        "items": items_out,
        "subtotal": subtotal,
        "delivery_fee": 0,
        "total_amount": subtotal,
        "eta_minutes": eta,
        "user_budget": user.budget,
        "exceeds_user_budget": subtotal > user.budget,
        "exceeds_2000_threshold": subtotal > high_threshold,
        "delivery_address": user.address,
    }


def view_cart(db: Session, user: User) -> dict[str, Any]:
    return _build_cart_payload(db, user)


def clear_cart(db: Session, user: User) -> dict[str, Any]:
    db.execute(delete(CartItem).where(CartItem.user_id == user.id))
    db.commit()
    return _build_cart_payload(db, user)


def add_to_cart(
    db: Session,
    user: User,
    dish_id: str,
    quantity: int = 1,
    mode: str = "add",
    clear_existing: bool = False,
) -> dict[str, Any]:
    """Add, set, or remove a dish in the user's cart with strict server-side guardrails."""
    clean_mode = (mode or "add").strip().lower()
    if clean_mode not in ("add", "set", "remove"):
        raise GuardrailError("INVALID_MODE", "mode must be one of 'add', 'set', or 'remove'.")

    dish_key = dish_id.strip().upper()
    dish = db.scalar(select(Dish).options(selectinload(Dish.restaurant)).where(Dish.id == dish_key))
    if not dish:
        raise GuardrailError("DISH_NOT_FOUND", f"Dish '{dish_id}' not found.")

    if clean_mode == "remove" or quantity <= 0:
        db.execute(delete(CartItem).where(CartItem.user_id == user.id, CartItem.dish_id == dish.id))
        db.commit()
        cart = _build_cart_payload(db, user)
        cart["action"] = "removed"
        return cart

    # Code-level safety guardrails: closed restaurant, diet, allergen
    assert_dish_safe_to_add(dish, dish.restaurant, user)

    existing_items = list(db.scalars(select(CartItem).where(CartItem.user_id == user.id)).all())
    if existing_items and existing_items[0].restaurant_id != dish.restaurant_id:
        if clear_existing:
            db.execute(delete(CartItem).where(CartItem.user_id == user.id))
            db.flush()
        else:
            other_rest = db.scalar(select(Restaurant).where(Restaurant.id == existing_items[0].restaurant_id))
            other_name = other_rest.name if other_rest else existing_items[0].restaurant_id
            raise GuardrailError(
                code="CART_RESTAURANT_MISMATCH",
                message=(
                    f"Your cart already has items from {other_name} ({existing_items[0].restaurant_id}). "
                    "Pass clear_existing=true to switch restaurants."
                ),
                details={"current_restaurant_id": existing_items[0].restaurant_id, "new_restaurant_id": dish.restaurant_id},
            )

    current_item = db.scalar(
        select(CartItem).where(CartItem.user_id == user.id, CartItem.dish_id == dish.id)
    )
    if current_item:
        if clean_mode == "set":
            current_item.quantity = int(quantity)
        else:
            current_item.quantity += int(quantity)
    else:
        db.add(
            CartItem(
                user_id=user.id,
                restaurant_id=dish.restaurant_id,
                dish_id=dish.id,
                quantity=int(quantity),
            )
        )
    db.commit()
    cart = _build_cart_payload(db, user)
    cart["action"] = "updated"
    if cart["exceeds_user_budget"]:
        cart["budget_warning"] = (
            f"Cart total ₹{cart['total_amount']} exceeds your default budget of ₹{user.budget}."
        )
    return cart


def preview_order(db: Session, user: User) -> dict[str, Any]:
    cart = _build_cart_payload(db, user)
    if cart["empty"]:
        raise GuardrailError("EMPTY_CART", "Your cart is empty. Add items before previewing an order.")

    rest_id = cart["restaurant"]["id"]
    rest = db.scalar(select(Restaurant).where(Restaurant.id == rest_id))
    if not rest or not rest.is_open:
        raise GuardrailError(
            "RESTAURANT_CLOSED",
            f"Restaurant {cart['restaurant']['name']} is currently closed and cannot take orders.",
        )

    # Re-verify every item in code before issuing confirmation_id
    cart_rows = list(
        db.scalars(
            select(CartItem).options(selectinload(CartItem.dish)).where(CartItem.user_id == user.id)
        ).all()
    )
    for row in cart_rows:
        assert_dish_safe_to_add(row.dish, rest, user)

    settings = get_settings()
    now = utcnow()
    expires_at = now + timedelta(seconds=settings.CONFIRMATION_TTL_SECONDS)
    requires_high_value = cart["total_amount"] > settings.HIGH_VALUE_THRESHOLD
    cart_hash = compute_cart_hash(user.id, rest.id, cart["items"], cart["total_amount"])
    conf_id = f"CONF-{secrets.token_hex(6).upper()}"

    conf = OrderConfirmation(
        id=conf_id,
        user_id=user.id,
        restaurant_id=rest.id,
        cart_snapshot=cart["items"],
        cart_hash=cart_hash,
        total_amount=cart["total_amount"],
        eta_minutes=cart["eta_minutes"],
        requires_high_value_confirm=requires_high_value,
        expires_at=expires_at,
    )
    db.add(conf)
    db.commit()

    warnings: List[str] = []
    if cart["exceeds_user_budget"]:
        warnings.append(
            f"Order total ₹{cart['total_amount']} exceeds your profile budget of ₹{user.budget}."
        )
    if requires_high_value:
        warnings.append(
            f"Order total ₹{cart['total_amount']} is above ₹{settings.HIGH_VALUE_THRESHOLD}. "
            "Explicit user re-confirmation is required before calling place_order."
        )

    return {
        "confirmation_id": conf_id,
        "expires_at": expires_at.isoformat(),
        "expires_in_seconds": settings.CONFIRMATION_TTL_SECONDS,
        "restaurant": cart["restaurant"],
        "items": cart["items"],
        "subtotal": cart["subtotal"],
        "delivery_fee": 0,
        "total_amount": cart["total_amount"],
        "eta_minutes": cart["eta_minutes"],
        "delivery_address": user.address,
        "user_budget": user.budget,
        "exceeds_user_budget": cart["exceeds_user_budget"],
        "requires_high_value_reconfirmation": requires_high_value,
        "warnings": warnings,
        "next_step": "Show this preview to the user and wait for explicit confirmation before calling place_order.",
    }


def place_order(
    db: Session,
    user: User,
    confirmation_id: str,
    confirm_high_value: bool = False,
    notes: str = "",
) -> dict[str, Any]:
    conf_key = (confirmation_id or "").strip()
    if not conf_key:
        raise GuardrailError(
            "CONFIRMATION_REQUIRED",
            "place_order requires a valid confirmation_id obtained from preview_order.",
        )

    conf = db.scalar(
        select(OrderConfirmation).where(
            OrderConfirmation.id == conf_key,
            OrderConfirmation.user_id == user.id,
        )
    )
    if not conf:
        raise GuardrailError(
            "INVALID_CONFIRMATION_ID",
            "The confirmation_id is invalid or does not belong to your account. Call preview_order first.",
        )
    if conf.used_at is not None:
        raise GuardrailError(
            "CONFIRMATION_ALREADY_USED",
            "This confirmation_id has already been used. Call preview_order again to place a new order.",
        )
    if is_confirmation_expired(conf.expires_at):
        raise GuardrailError(
            "CONFIRMATION_EXPIRED",
            "This confirmation_id has expired. Call preview_order to generate a fresh confirmation_id.",
        )

    cart = _build_cart_payload(db, user)
    if cart["empty"]:
        raise GuardrailError("EMPTY_CART", "Cannot place order because your cart is empty.")

    current_hash = compute_cart_hash(
        user.id,
        cart["restaurant"]["id"],
        cart["items"],
        cart["total_amount"],
    )
    if current_hash != conf.cart_hash:
        raise GuardrailError(
            "CART_MODIFIED",
            "Your cart changed after preview_order. Call preview_order again for an updated confirmation_id.",
        )

    rest = db.scalar(select(Restaurant).where(Restaurant.id == conf.restaurant_id))
    if not rest or not rest.is_open:
        raise GuardrailError(
            "RESTAURANT_CLOSED",
            "This restaurant is closed and cannot accept orders.",
        )

    cart_rows = list(
        db.scalars(
            select(CartItem).options(selectinload(CartItem.dish)).where(CartItem.user_id == user.id)
        ).all()
    )
    for row in cart_rows:
        assert_dish_safe_to_add(row.dish, rest, user)

    threshold = get_settings().HIGH_VALUE_THRESHOLD
    if conf.total_amount > threshold and not confirm_high_value:
        raise GuardrailError(
            "HIGH_VALUE_CONFIRMATION_REQUIRED",
            (
                f"Order total ₹{conf.total_amount} exceeds ₹{threshold}. "
                "Please ask the user to confirm this high-value order again, then call place_order with confirm_high_value=true."
            ),
            details={"total_amount": conf.total_amount, "threshold": threshold},
        )

    now = utcnow()
    interval = max(1, get_settings().ORDER_SIMULATOR_INTERVAL_SECONDS)
    order_id = f"ORD-{secrets.token_hex(4).upper()}"
    order = Order(
        id=order_id,
        user_id=user.id,
        restaurant_id=rest.id,
        restaurant_name=rest.name,
        status="PLACED",
        items=cart["items"],
        total_amount=cart["total_amount"],
        delivery_address=user.address,
        eta_minutes=cart["eta_minutes"],
        confirmation_id=conf.id,
        notes=(notes or "")[:300],
        status_history=[{"status": "PLACED", "timestamp": now.isoformat()}],
        created_at=now,
        updated_at=now,
        next_transition_at=now + timedelta(seconds=interval),
    )
    conf.used_at = now
    db.add(order)
    db.execute(delete(CartItem).where(CartItem.user_id == user.id))
    db.commit()
    db.refresh(order)
    return serialize_order(order)


def serialize_order(order: Order) -> dict[str, Any]:
    return {
        "order_id": order.id,
        "restaurant_id": order.restaurant_id,
        "restaurant_name": order.restaurant_name,
        "status": order.status,
        "items": order.items,
        "total_amount": order.total_amount,
        "delivery_address": order.delivery_address,
        "eta_minutes": order.eta_minutes,
        "notes": order.notes,
        "status_history": order.status_history,
        "created_at": ensure_utc(order.created_at).isoformat() if order.created_at else None,
        "updated_at": ensure_utc(order.updated_at).isoformat() if order.updated_at else None,
    }


def track_order(db: Session, user: User, order_id: Optional[str] = None) -> dict[str, Any]:
    if order_id and order_id.strip():
        order = db.scalar(
            select(Order).where(Order.id == order_id.strip().upper(), Order.user_id == user.id)
        )
        if not order:
            raise GuardrailError("ORDER_NOT_FOUND", f"Order '{order_id}' not found for your account.")
        return serialize_order(order)

    orders = list(
        db.scalars(
            select(Order).where(Order.user_id == user.id).order_by(Order.created_at.desc()).limit(10)
        ).all()
    )
    if not orders:
        return {"orders": [], "message": "You have no orders yet."}
    return {"latest_order": serialize_order(orders[0]), "orders": [serialize_order(o) for o in orders]}


def cancel_order(db: Session, user: User, order_id: str) -> dict[str, Any]:
    order = db.scalar(
        select(Order).where(Order.id == order_id.strip().upper(), Order.user_id == user.id)
    )
    if not order:
        raise GuardrailError("ORDER_NOT_FOUND", f"Order '{order_id}' not found for your account.")
    if order.status == "CANCELLED":
        return {**serialize_order(order), "message": "Order is already cancelled."}
    if order.status not in CANCELLABLE_STAGES:
        raise GuardrailError(
            "CANNOT_CANCEL_ORDER",
            f"Order {order.id} is already {order.status} and can no longer be cancelled.",
            details={"order_id": order.id, "status": order.status},
        )
    now = utcnow()
    history = list(order.status_history or [])
    history.append({"status": "CANCELLED", "timestamp": now.isoformat()})
    order.status = "CANCELLED"
    order.status_history = history
    order.updated_at = now
    order.next_transition_at = None
    db.commit()
    db.refresh(order)
    return serialize_order(order)


def get_user_preference_memory(db: Session, user: User) -> dict[str, Any]:
    """Summarize past orders into preference memory for G2 ('your usual from ...?')."""
    past_orders = list(
        db.scalars(
            select(Order)
            .where(Order.user_id == user.id, Order.status != "CANCELLED")
            .order_by(Order.created_at.desc())
            .limit(20)
        ).all()
    )
    if not past_orders:
        return {"has_history": False, "favorite_restaurants": [], "frequent_dishes": [], "recent_orders": []}

    rest_counts: Counter[tuple[str, str]] = Counter()
    dish_counts: Counter[tuple[str, str, str]] = Counter()
    for o in past_orders:
        rest_counts[(o.restaurant_id, o.restaurant_name)] += 1
        for item in o.items or []:
            dish_counts[(item["dish_id"], item["name"], o.restaurant_name)] += int(item.get("quantity", 1))

    return {
        "has_history": True,
        "total_orders": len(past_orders),
        "favorite_restaurants": [
            {"restaurant_id": rid, "name": rname, "orders": cnt}
            for (rid, rname), cnt in rest_counts.most_common(3)
        ],
        "frequent_dishes": [
            {"dish_id": did, "name": dname, "restaurant_name": rname, "count": cnt}
            for (did, dname, rname), cnt in dish_counts.most_common(5)
        ],
        "recent_orders": [
            {
                "order_id": o.id,
                "restaurant_id": o.restaurant_id,
                "restaurant_name": o.restaurant_name,
                "status": o.status,
                "total_amount": o.total_amount,
                "items": [f"{i['quantity']}x {i['name']}" for i in (o.items or [])],
            }
            for o in past_orders[:3]
        ],
    }
