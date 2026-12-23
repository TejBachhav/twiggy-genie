from __future__ import annotations

import json
from pathlib import Path
from typing import Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.db.models import Dish, Restaurant


def seed_database(db: Session, dataset_dir: Optional[Path] = None) -> dict[str, int]:
    """Idempotently seed restaurants and dishes from the Twiggy Genie dataset."""
    existing_restaurants = db.scalar(select(func.count(Restaurant.id))) or 0
    existing_dishes = db.scalar(select(func.count(Dish.id))) or 0
    if existing_restaurants >= 120 and existing_dishes >= 3000:
        return {"restaurants": existing_restaurants, "dishes": existing_dishes, "seeded": 0}

    data_path = dataset_dir or get_settings().dataset_dir
    rests_raw = json.loads((data_path / "restaurants.json").read_text(encoding="utf-8"))
    dishes_raw = json.loads((data_path / "dishes.json").read_text(encoding="utf-8"))

    existing_rest_ids = set(db.scalars(select(Restaurant.id)).all())
    added_r = 0
    for r in rests_raw:
        if r["id"] not in existing_rest_ids:
            db.add(
                Restaurant(
                    id=r["id"],
                    name=r["name"],
                    city=r["city"],
                    cuisine=r["cuisine"],
                    description=r.get("description", ""),
                    lat=float(r["lat"]),
                    lng=float(r["lng"]),
                    rating=float(r["rating"]),
                    open_hours=r.get("open_hours", "10:00-23:00"),
                    is_open=bool(r.get("is_open", True)),
                    price_band=int(r.get("price_band", 2)),
                )
            )
            added_r += 1
    db.flush()

    existing_dish_ids = set(db.scalars(select(Dish.id)).all())
    added_d = 0
    for d in dishes_raw:
        if d["id"] not in existing_dish_ids:
            db.add(
                Dish(
                    id=d["id"],
                    restaurant_id=d["restaurant_id"],
                    name=d["name"],
                    veg_type=d["veg_type"],
                    jain_friendly=bool(d.get("jain_friendly", False)),
                    spice_level=int(d.get("spice_level", 2)),
                    allergens=[str(a).strip().lower() for a in d.get("allergens", [])],
                    price=int(d["price"]),
                    prep_minutes=int(d.get("prep_minutes", 15)),
                    rating=float(d.get("rating", 4.0)),
                )
            )
            added_d += 1

    db.commit()
    return {
        "restaurants": existing_restaurants + added_r,
        "dishes": existing_dishes + added_d,
        "seeded": added_r + added_d,
    }
