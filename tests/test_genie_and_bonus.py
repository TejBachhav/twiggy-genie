from __future__ import annotations

import pytest

from backend.app.db.database import SessionLocal
from backend.app.db.models import User
from backend.app.services.genie_agent import detect_hinglish, is_explicit_confirmation, run_genie_turn_sync


def test_hinglish_and_confirmation_helpers():
    assert is_explicit_confirmation("yes")
    assert is_explicit_confirmation("haan order kar do")
    assert not is_explicit_confirmation("no cancel it")
    assert not is_explicit_confirmation("yes, actually swap the paneer")
    assert detect_hinglish("bhai kuch spicy veg mangwa do 300 ke andar")
    assert not detect_hinglish("order something spicy under 300")


def test_voice_speech_cleanup_and_wav_wrapping(client):
    from backend.app.api.voice import (
        _decode_audio_to_16k_mono,
        _parse_caption_and_speak,
        build_instant_tool_recap,
        condense_speech_fallback,
        pcm_l16_to_wav,
        prepare_conversational_speech,
    )

    spoken = prepare_conversational_speech("**Restaurant:** Royal Co 19 (R019)\n- 2x Schezwan Fried Rice (Regular) — ₹228")
    assert "**" not in spoken
    assert "R019" not in spoken
    assert "Regular" not in spoken
    assert "228 rupees" in spoken
    short = condense_speech_fallback(
        "Here are a few great options available right now in Bengaluru that fit your budget: "
        "1. Mysore Masala Dosa (Rating: 4.6) is ₹272. 2. Kadai Paneer is ₹295. Would you like to add one?"
    )
    assert not short.lower().startswith("here are")
    assert len(short.split()) <= 12

    recap_pair = build_instant_tool_recap(
        [{"tool": "search_restaurants", "error": None, "result": {"restaurants": [{"id": "R001"}, {"id": "R085"}]}}],
        cart={"exceeds_user_budget": False, "exceeds_2000_threshold": False},
        hinglish=False,
    )
    assert recap_pair is not None
    assert len(recap_pair[0].split()) <= 8

    cap, spk = _parse_caption_and_speak(
        "CAPTION: Sweet Corner ka Mysore Dosa 272 rupees mein best hai.\n"
        "SPEAK: Sweet Corner का Mysore Dosa 272 रुपये में best है.",
        hinglish=True,
    )
    assert "Sweet Corner ka Mysore Dosa" in cap
    assert "रुपये" in spk

    wav_bytes = pcm_l16_to_wav(b"\x00\x00" * 1000, sample_rate=24000)
    assert wav_bytes[:4] == b"RIFF"
    assert wav_bytes[8:12] == b"WAVE"
    decoded = _decode_audio_to_16k_mono(wav_bytes)
    assert decoded.size > 0

    tok = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 500},
    ).json()["token"]
    tr_resp = client.post(
        "/api/voice/transcribe",
        headers={"Authorization": f"Bearer {tok}"},
        files={"audio": ("silence.wav", wav_bytes, "audio/wav")},
        data={"hinglish": "true"},
    )
    assert tr_resp.status_code == 200
    assert tr_resp.json()["text"] == ""


@pytest.mark.asyncio
async def test_genie_confirmation_gate_and_high_value_double_confirm(client):
    tok = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 400},
    ).json()["token"]
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}"}).json()["user"]

    # Fake LLM runner that tries to preview + place_order in the same turn (must be blocked by ToolGateController!)
    async def greedy_same_turn_runner(db, user, session, history, message, system_prompt, gate, emit):
        r1, _ = gate.execute("add_to_cart", {"dish_id": "D0001", "quantity": 10})
        r2, _ = gate.execute("preview_order", {})
        # Attempt illegal same-turn place_order
        r3, err3 = gate.execute("place_order", {"confirmation_id": r2["confirmation_id"]})
        assert err3 == "CONFIRMATION_REQUIRED_FROM_USER"
        return (
            f"Preview ready for ₹{r2['total_amount']}. Please confirm!",
            [
                {"id": "1", "tool": "add_to_cart", "args": {"dish_id": "D0001", "quantity": 10}, "result": r1, "error": None, "duration_ms": 1},
                {"id": "2", "tool": "preview_order", "args": {}, "result": r2, "error": None, "duration_ms": 1},
                {"id": "3", "tool": "place_order", "args": {"confirmation_id": r2["confirmation_id"]}, "result": r3, "error": err3, "duration_ms": 1},
            ],
            10,
            10,
            "mock-model",
        )

    async def confirm_runner(db, user, session, history, message, system_prompt, gate, emit):
        res, err = gate.execute("place_order", {"confirmation_id": session.pending_confirmation_id or ""})
        return (
            res.get("message") or f"Placed {res.get('order_id')}",
            [{"id": "c", "tool": "place_order", "args": {}, "result": res, "error": err, "duration_ms": 1}],
            5,
            5,
            "mock-model",
        )

    with SessionLocal() as db:
        u = db.get(User, me["id"])
        t1 = await run_genie_turn_sync(db, u, "order 10 Mysore Masala Dosas", custom_runner=greedy_same_turn_runner)
        assert t1.tool_calls[2]["error"] == "CONFIRMATION_REQUIRED_FROM_USER"
        assert client.get("/api/orders", headers={"Authorization": f"Bearer {tok}"}).json()["orders"] == []

        # First "yes" on > ₹2000 order -> asks again!
        t2 = await run_genie_turn_sync(db, u, "yes", session_id=t1.session_id, custom_runner=confirm_runner)
        assert t2.tool_calls[0]["error"] == "HIGH_VALUE_DOUBLE_CONFIRM_REQUIRED"
        assert client.get("/api/orders", headers={"Authorization": f"Bearer {tok}"}).json()["orders"] == []

        # Second "haan kar do" -> places order!
        t3 = await run_genie_turn_sync(db, u, "haan kar do", session_id=t1.session_id, custom_runner=confirm_runner)
        assert t3.tool_calls[0]["error"] is None
        orders = client.get("/api/orders", headers={"Authorization": f"Bearer {tok}"}).json()["orders"]
        assert len(orders) == 1
        assert orders[0]["total_amount"] == 3430


def test_group_order_shared_link_and_host_safety_filter(client):
    # Host is veg & peanut-allergic
    tok = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 1000},
    ).json()["token"]
    headers = {"Authorization": f"Bearer {tok}"}

    grp = client.post(
        "/api/group-orders",
        headers=headers,
        json={"title": "Team Lunch", "restaurant_id": "R001"},
    ).json()
    gid = grp["group_id"]

    # Public catalog readable without auth
    cat = client.get(f"/api/group-orders/{gid}/catalog")
    assert cat.status_code == 200

    # Friends add safe veg (D0001) and host-unsafe nonveg (D0002)
    assert client.post(
        f"/api/group-orders/{gid}/items",
        json={"participant_name": "Priya", "dish_id": "D0001", "quantity": 1},
    ).status_code == 200
    assert client.post(
        f"/api/group-orders/{gid}/items",
        json={"participant_name": "Rohan", "dish_id": "D0002", "quantity": 1},
    ).status_code == 200

    # Host checkout enforces host diet/allergen safety
    checkout = client.post(f"/api/group-orders/{gid}/checkout-to-cart", headers=headers).json()
    assert len(checkout["added_items"]) == 1
    assert checkout["added_items"][0]["dish_id"] == "D0001"
    assert len(checkout["skipped_for_host_safety"]) == 1
    assert checkout["skipped_for_host_safety"][0]["dish_name"] == "Chettinad Chicken"
