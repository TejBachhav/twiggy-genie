from __future__ import annotations

from datetime import timedelta

from backend.app.db.database import SessionLocal
from backend.app.db.models import Order, utcnow
from backend.app.services.simulator import advance_due_orders


def test_seed_health(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["restaurants"] == 120
    assert data["dishes"] == 3000


def test_signup_login_profile_and_isolation(client):
    signup_a = client.post(
        "/api/auth/signup",
        json={
            "email": "alice@twiggy.test",
            "password": "password123",
            "name": "Alice",
            "city": "Bengaluru",
            "address": "Indiranagar, Bengaluru",
            "diet": "veg",
            "allergens": ["peanut"],
            "budget": 450,
        },
    )
    assert signup_a.status_code == 200
    tok_a = signup_a.json()["token"]

    # Duplicate email rejected
    dup = client.post(
        "/api/auth/signup",
        json={"email": "alice@twiggy.test", "password": "password123"},
    )
    assert dup.status_code == 409

    # Login works
    login_a = client.post("/api/auth/login", json={"email": "alice@twiggy.test", "password": "password123"})
    assert login_a.status_code == 200

    # User B isolated (also supports null optional fields)
    eval_b = client.post(
        "/api/eval/token",
        json={"diet": "nonveg", "allergens": None, "city": "Bengaluru", "budget": None},
    )
    assert eval_b.status_code == 200
    tok_b = eval_b.json()["token"]

    # Alice adds D0001 (veg) to her cart
    add_a = client.post(
        "/api/cart/items",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"dish_id": "D0001", "quantity": 1},
    )
    assert add_a.status_code == 200
    assert len(add_a.json()["items"]) == 1

    # User B's cart remains empty
    cart_b = client.get("/api/cart", headers={"Authorization": f"Bearer {tok_b}"})
    assert cart_b.status_code == 200
    assert cart_b.json()["empty"] is True


def test_search_filters_eta_and_closed_restaurant_blocked(client):
    tok = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500},
    ).json()["token"]
    headers = {"Authorization": f"Bearer {tok}"}

    res = client.get(
        "/api/restaurants",
        params={"min_spice": 3, "max_price": 300, "max_eta_minutes": 30},
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["total_matches"] > 0
    for r in body["restaurants"]:
        assert r["is_open"] is True
        assert r["estimated_eta_minutes"] <= 30
        for d in r["sample_safe_dishes"]:
            assert d["veg_type"] == "veg"
            assert "peanut" not in d["allergens"]
            assert d["price"] <= 300
            assert d["spice_level"] >= 3

    # Closed restaurant R013 (Bengaluru) cannot accept orders
    menu_r013 = client.get("/api/restaurants/R013/menu", headers=headers)
    assert menu_r013.status_code == 200
    assert menu_r013.json()["restaurant"]["is_open"] is False
    closed_dish = menu_r013.json()["dishes"][0]["id"]

    blocked = client.post(
        "/api/cart/items",
        headers=headers,
        json={"dish_id": closed_dish, "quantity": 1},
    )
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["error"] == "RESTAURANT_CLOSED"


def test_order_lifecycle_simulator_and_cancel(client):
    tok = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 1000},
    ).json()["token"]
    headers = {"Authorization": f"Bearer {tok}"}

    # D0001 is Mysore Masala Dosa at R001 (veg, open)
    assert client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 1}).status_code == 200
    preview = client.post("/api/orders/preview", headers=headers).json()
    order = client.post(
        "/api/orders",
        headers=headers,
        json={"confirmation_id": preview["confirmation_id"]},
    ).json()
    assert order["status"] == "PLACED"
    order_id = order["order_id"]

    # Advance through ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
    expected_stages = ["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]
    for expected in expected_stages:
        with SessionLocal() as db:
            db_order = db.get(Order, order_id)
            db_order.next_transition_at = utcnow() - timedelta(seconds=1)
            db.commit()
            advance_due_orders(db)
        fetched = client.get(f"/api/orders/{order_id}", headers=headers).json()
        assert fetched["status"] == expected

    # Delivered order cannot be cancelled
    cancel_fail = client.post(f"/api/orders/{order_id}/cancel", headers=headers)
    assert cancel_fail.status_code == 400
    assert cancel_fail.json()["detail"]["error"] == "CANNOT_CANCEL_ORDER"

    # Fresh order can be cancelled in PLACED state
    assert client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 1}).status_code == 200
    p2 = client.post("/api/orders/preview", headers=headers).json()
    o2 = client.post("/api/orders", headers=headers, json={"confirmation_id": p2["confirmation_id"]}).json()
    cancel_ok = client.post(f"/api/orders/{o2['order_id']}/cancel", headers=headers)
    assert cancel_ok.status_code == 200
    assert cancel_ok.json()["status"] == "CANCELLED"
