from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, List, Sequence

from backend.app.core.security import normalize_allergens, normalize_diet, sha256_hex
from backend.app.db.models import Dish, Restaurant, User, ensure_utc


@dataclass
class GuardrailError(Exception):
    code: str
    message: str
    details: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"error": self.code, "message": self.message}
        if self.details:
            payload["details"] = self.details
        return payload


def is_dish_diet_compatible(dish: Dish, user_diet: str) -> tuple[bool, str | None]:
    diet = normalize_diet(user_diet)
    veg_type = (dish.veg_type or "").lower()
    if diet == "jain":
        if veg_type != "veg" or not bool(dish.jain_friendly):
            return False, f"'{dish.name}' is not Jain-friendly (veg_type={veg_type}, jain_friendly={dish.jain_friendly})"
        return True, None
    if diet == "veg":
        if veg_type != "veg":
            return False, f"'{dish.name}' is {veg_type}, incompatible with vegetarian diet"
        return True, None
    if diet == "eggetarian":
        if veg_type not in ("veg", "egg"):
            return False, f"'{dish.name}' is {veg_type}, incompatible with eggetarian diet"
        return True, None
    return True, None


def find_dish_allergen_conflicts(dish: Dish, user_allergens: Sequence[str]) -> List[str]:
    norm_user = set(normalize_allergens(user_allergens))
    norm_dish = set(normalize_allergens(dish.allergens or []))
    # Defense in depth: egg veg_type always implies egg allergen
    if (dish.veg_type or "").lower() == "egg":
        norm_dish.add("egg")
    return sorted(norm_user.intersection(norm_dish))


def validate_dish_for_user(dish: Dish, restaurant: Restaurant, user: User) -> List[str]:
    """Return list of human-readable safety blockers; empty list means safe."""
    blockers: List[str] = []
    if not restaurant.is_open:
        blockers.append(f"Restaurant '{restaurant.name}' ({restaurant.id}) is currently closed")
    diet_ok, diet_reason = is_dish_diet_compatible(dish, user.diet)
    if not diet_ok and diet_reason:
        blockers.append(diet_reason)
    conflicts = find_dish_allergen_conflicts(dish, user.allergens or [])
    if conflicts:
        blockers.append(f"Contains user allergen(s): {', '.join(conflicts)}")
    return blockers


def assert_dish_safe_to_add(dish: Dish, restaurant: Restaurant, user: User) -> None:
    if not restaurant.is_open:
        raise GuardrailError(
            code="RESTAURANT_CLOSED",
            message=f"{restaurant.name} ({restaurant.id}) is currently closed and cannot accept orders.",
            details={"restaurant_id": restaurant.id, "open_hours": restaurant.open_hours},
        )
    diet_ok, diet_reason = is_dish_diet_compatible(dish, user.diet)
    if not diet_ok:
        raise GuardrailError(
            code="DIET_VIOLATION",
            message=diet_reason or "Dish violates user diet profile.",
            details={"dish_id": dish.id, "user_diet": user.diet, "dish_veg_type": dish.veg_type, "jain_friendly": dish.jain_friendly},
        )
    conflicts = find_dish_allergen_conflicts(dish, user.allergens or [])
    if conflicts:
        raise GuardrailError(
            code="ALLERGEN_VIOLATION",
            message=f"Blocked '{dish.name}' ({dish.id}) because it contains your allergen(s): {', '.join(conflicts)}.",
            details={"dish_id": dish.id, "allergen_conflicts": conflicts},
        )


def compute_cart_hash(user_id: str, restaurant_id: str, items: Sequence[dict[str, Any]], total_amount: int) -> str:
    canonical_items = sorted(
        [{"dish_id": i["dish_id"], "quantity": int(i["quantity"]), "unit_price": int(i["unit_price"])} for i in items],
        key=lambda x: x["dish_id"],
    )
    payload = json.dumps(
        {
            "user_id": user_id,
            "restaurant_id": restaurant_id,
            "items": canonical_items,
            "total_amount": int(total_amount),
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return sha256_hex(payload)


def is_confirmation_expired(expires_at: datetime, now: datetime | None = None) -> bool:
    ref = now or datetime.now(timezone.utc)
    exp = ensure_utc(expires_at)
    return exp is None or exp < ref
