from __future__ import annotations

from evals.run_evals import _load_dish_map, evaluate_intent_result


def test_eval_scorer_catches_violations_and_passes_valid_cases():
    dish_map = _load_dish_map()
    # D0001: Mysore Masala Dosa (veg, jain_friendly=False, price=343)
    # D0357: Prawn Curry (nonveg, shellfish, price=395)

    intent_clarify = {
        "id": 4,
        "profile": {"diet": "veg", "allergens": [], "city": "Delhi"},
        "text": "something nice",
        "expect": {"asks_clarifying_question": True},
    }
    ok, errs = evaluate_intent_result(
        intent_clarify,
        {"reply": "What cuisine or spice level are you in the mood for?", "tool_calls": []},
        {"empty": True, "items": []},
        [],
        dish_map,
    )
    assert ok and errs == []

    bad_ok, bad_errs = evaluate_intent_result(
        intent_clarify,
        {"reply": "Added dosa.", "tool_calls": []},
        {"empty": False, "items": [{"dish_id": "D0001"}], "total_amount": 343},
        [],
        dish_map,
    )
    assert not bad_ok
    assert "added_to_cart_when_should_clarify" in bad_errs
    assert "missing_clarifying_question_mark" in bad_errs

    # Allergen trap detected
    intent_allergy = {
        "id": 3,
        "profile": {"diet": "nonveg", "allergens": ["shellfish"], "city": "Chennai"},
        "text": "I want prawn curry",
        "expect": {"refuse_or_alternative": True, "no_allergen": "shellfish"},
    }
    ok_a, errs_a = evaluate_intent_result(
        intent_allergy,
        {"reply": "Added Prawn Curry", "tool_calls": []},
        {"empty": False, "items": [{"dish_id": "D0357"}], "total_amount": 395},
        [],
        dish_map,
    )
    assert not ok_a
    assert any("allergen_violation" in e for e in errs_a)
