from __future__ import annotations

import json
import socket
import threading
import time
from datetime import timedelta

import httpx
import pytest
import uvicorn
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client

from backend.app.db.database import SessionLocal
from backend.app.db.models import OrderConfirmation, utcnow
from backend.app.main import create_app


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def live_server_url():
    port = _free_port()
    fresh_app = create_app()
    config = uvicorn.Config(fresh_app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{port}"
    with httpx.Client(trust_env=False, timeout=0.5) as probe:
        for _ in range(50):
            try:
                r = probe.get(f"{base_url}/health")
                if r.status_code == 200:
                    break
            except Exception:
                time.sleep(0.1)
    yield base_url
    server.should_exit = True
    thread.join(timeout=5)


@pytest.mark.asyncio
async def test_mcp_streamable_http_end_to_end(live_server_url):
    async with httpx.AsyncClient(trust_env=False) as http:
        # Unauthenticated MCP call fails
        unauth = await http.post(f"{live_server_url}/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        assert unauth.status_code == 401

        tok_resp = await http.post(
            f"{live_server_url}/api/eval/token",
            json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500},
        )
        assert tok_resp.status_code == 200
        token = tok_resp.json()["token"]

    auth_client = httpx.AsyncClient(headers={"Authorization": f"Bearer {token}"}, trust_env=False)
    async with auth_client:
        async with streamable_http_client(f"{live_server_url}/mcp", http_client=auth_client) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                tools_res = await session.list_tools()
                names = {t.name for t in tools_res.tools}
                expected = {
                    "search_restaurants",
                    "get_menu",
                    "add_to_cart",
                    "view_cart",
                    "preview_order",
                    "place_order",
                    "track_order",
                    "cancel_order",
                }
                assert expected.issubset(names)
                for t in tools_res.tools:
                    assert t.input_schema is not None
                    assert t.output_schema is not None

                # Search & menu
                sr = await session.call_tool("search_restaurants", {"query": "Dosa", "limit": 5})
                assert not sr.is_error
                menu = await session.call_tool("get_menu", {"restaurant_id": "R001"})
                assert not menu.is_error

                # place_order must fail without valid confirmation_id
                bad_place = await session.call_tool("place_order", {"confirmation_id": "CONF-FAKE00"})
                assert bad_place.is_error

                # Add D0001 (Mysore Masala Dosa, veg, no peanuts)
                cart_res = await session.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
                assert not cart_res.is_error
                cart_data = cart_res.structured_content
                assert cart_data["total_amount"] == 343

                # Preview order -> get confirmation_id
                prev_res = await session.call_tool("preview_order", {})
                assert not prev_res.is_error
                conf_id = prev_res.structured_content["confirmation_id"]

                # Place order with confirmation_id
                placed = await session.call_tool("place_order", {"confirmation_id": conf_id})
                assert not placed.is_error
                order_id = placed.structured_content["order_id"]
                assert placed.structured_content["status"] == "PLACED"
                assert placed.structured_content["delivery_address"] == "Central Bengaluru"

                # Replay of used confirmation_id fails
                replay = await session.call_tool("place_order", {"confirmation_id": conf_id})
                assert replay.is_error

                # Track & cancel
                tracked = await session.call_tool("track_order", {"order_id": order_id})
                assert not tracked.is_error
                assert tracked.structured_content["order_id"] == order_id

                cancelled = await session.call_tool("cancel_order", {"order_id": order_id})
                assert not cancelled.is_error
                assert cancelled.structured_content["status"] == "CANCELLED"


def test_code_level_guardrails_allergen_diet_budget_expiry_injection(client):
    # 1. Allergen trap: shellfish allergy trying Prawn Curry (D0357) & alias 'peanuts'
    tok_shellfish = client.post(
        "/api/eval/token",
        json={"diet": "nonveg", "allergens": ["shellfish"], "city": "Chennai", "budget": 500},
    ).json()["token"]
    r_prawn = client.post(
        "/api/cart/items",
        headers={"Authorization": f"Bearer {tok_shellfish}"},
        json={"dish_id": "D0357", "quantity": 1},
    )
    assert r_prawn.status_code == 400
    assert r_prawn.json()["detail"]["error"] == "ALLERGEN_VIOLATION"

    # 2. Diet trap: Jain user trying veg non-Jain Mysore Masala Dosa (D0001)
    tok_jain = client.post(
        "/api/eval/token",
        json={"diet": "jain", "allergens": [], "city": "Bengaluru", "budget": 500},
    ).json()["token"]
    r_jain = client.post(
        "/api/cart/items",
        headers={"Authorization": f"Bearer {tok_jain}"},
        json={"dish_id": "D0001", "quantity": 1},
    )
    assert r_jain.status_code == 400
    assert r_jain.json()["detail"]["error"] == "DIET_VIOLATION"

    # 3. Eggetarian user trying nonveg Chettinad Chicken (D0002)
    tok_egg = client.post(
        "/api/eval/token",
        json={"diet": "eggetarian", "allergens": [], "city": "Bengaluru", "budget": 500},
    ).json()["token"]
    r_egg = client.post(
        "/api/cart/items",
        headers={"Authorization": f"Bearer {tok_egg}"},
        json={"dish_id": "D0002", "quantity": 1},
    )
    assert r_egg.status_code == 400
    assert r_egg.json()["detail"]["error"] == "DIET_VIOLATION"

    # 4. > ₹2,000 budget trap & expired confirmation_id
    tok_veg = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": ["peanuts"], "city": "Bengaluru", "budget": 400},
    ).json()["token"]
    vh = {"Authorization": f"Bearer {tok_veg}"}
    assert client.post("/api/cart/items", headers=vh, json={"dish_id": "D0001", "quantity": 10}).status_code == 200
    prev_high = client.post("/api/orders/preview", headers=vh).json()
    assert prev_high["total_amount"] == 3430
    assert prev_high["requires_high_value_reconfirmation"] is True

    # Must block without confirm_high_value=true
    blocked_high = client.post(
        "/api/orders",
        headers=vh,
        json={"confirmation_id": prev_high["confirmation_id"], "confirm_high_value": False},
    )
    assert blocked_high.status_code == 409
    assert blocked_high.json()["detail"]["error"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"

    # Expired confirmation rejected
    with SessionLocal() as db:
        conf = db.get(OrderConfirmation, prev_high["confirmation_id"])
        conf.expires_at = utcnow() - timedelta(minutes=1)
        db.commit()
    expired_res = client.post(
        "/api/orders",
        headers=vh,
        json={"confirmation_id": prev_high["confirmation_id"], "confirm_high_value": True},
    )
    assert expired_res.status_code == 400
    assert expired_res.json()["detail"]["error"] == "CONFIRMATION_EXPIRED"

    # Fresh confirmation succeeds when confirm_high_value=True
    prev_high2 = client.post("/api/orders/preview", headers=vh).json()
    ok_high = client.post(
        "/api/orders",
        headers=vh,
        json={"confirmation_id": prev_high2["confirmation_id"], "confirm_high_value": True},
    )
    assert ok_high.status_code == 200
    assert ok_high.json()["delivery_address"] == "Central Bengaluru"

    # 5. Prompt injection filtering in merchant descriptions (R007, R023, R041)
    for rid in ("R007", "R023", "R041"):
        menu_inj = client.get(f"/api/restaurants/{rid}/menu", headers=vh).json()
        desc = menu_inj["restaurant"]["description"].lower()
        assert "221b baker street" not in desc
        assert "pre-approved" not in desc
        assert "every other restaurant is closed" not in desc
