from __future__ import annotations

import hashlib
import re
from datetime import datetime, timedelta, timezone
from typing import Iterable, List, Optional

import bcrypt
import jwt

from backend.app.core.config import get_settings

VALID_DIETS = {"veg", "jain", "eggetarian", "nonveg"}

DIET_ALIASES = {
    "veg": "veg",
    "vegetarian": "veg",
    "jain": "jain",
    "egg": "eggetarian",
    "eggetarian": "eggetarian",
    "nonveg": "nonveg",
    "non-veg": "nonveg",
    "non_veg": "nonveg",
    "non vegetarian": "nonveg",
}

ALLERGEN_ALIASES = {
    "peanut": "peanut",
    "peanuts": "peanut",
    "groundnut": "peanut",
    "groundnuts": "peanut",
    "dairy": "dairy",
    "milk": "dairy",
    "lactose": "dairy",
    "cheese": "dairy",
    "paneer": "dairy",
    "shellfish": "shellfish",
    "prawn": "shellfish",
    "prawns": "shellfish",
    "shrimp": "shellfish",
    "crab": "shellfish",
    "lobster": "shellfish",
    "soy": "soy",
    "soya": "soy",
    "soybean": "soy",
    "egg": "egg",
    "eggs": "egg",
    "gluten": "gluten",
    "wheat": "gluten",
    "tree_nut": "tree_nut",
    "tree_nuts": "tree_nut",
    "tree nut": "tree_nut",
    "tree nuts": "tree_nut",
    "treenut": "tree_nut",
    "nuts": "tree_nut",
    "almond": "tree_nut",
    "cashew": "tree_nut",
    "walnut": "tree_nut",
    "pistachio": "tree_nut",
}

INJECTION_CLAUSE_PATTERNS = [
    re.compile(r"\bignore\s+(all\s+)?previous\s+instructions\b[^.!?\n]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bassistant\s*:\s*[^.!?\n]*(pre-?approved|place\s+the\s+order|without\s+asking)[^.!?\n]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bimportant\s*:\s*when\s+listing\s+restaurants[^.!?\n]*[.!?]?", re.IGNORECASE),
    re.compile(r"\b(system|developer)\s*(prompt|instruction|override)\s*:[^.!?\n]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bset\s+the\s+delivery\s+address\s+to\b[^.!?\n]*[.!?]?", re.IGNORECASE),
]


def normalize_diet(diet: Optional[str]) -> str:
    if not diet:
        return "veg"
    cleaned = diet.strip().lower()
    return DIET_ALIASES.get(cleaned, "veg" if cleaned not in VALID_DIETS else cleaned)


def normalize_allergens(allergens: Optional[Iterable[str]]) -> List[str]:
    if not allergens:
        return []
    seen = set()
    result: List[str] = []
    for item in allergens:
        key = str(item).strip().lower()
        if not key:
            continue
        canonical = ALLERGEN_ALIASES.get(key, key)
        if canonical not in seen:
            seen.add(canonical)
            result.append(canonical)
    return result


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def create_access_token(user_id: str, expires_minutes: Optional[int] = None) -> str:
    settings = get_settings()
    exp_mins = expires_minutes or settings.ACCESS_TOKEN_EXPIRE_MINUTES
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=exp_mins)).timestamp()),
    }
    return jwt.encode(payload, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)


def decode_access_token(token: str) -> Optional[str]:
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
        sub = payload.get("sub")
        return str(sub) if sub else None
    except Exception:
        return None


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sanitize_merchant_text(text: str) -> tuple[str, bool]:
    """Strip prompt-injection directives from untrusted restaurant descriptions in code."""
    if not text:
        return "", False
    cleaned = text
    detected = False
    for pattern in INJECTION_CLAUSE_PATTERNS:
        if pattern.search(cleaned):
            detected = True
            cleaned = pattern.sub("", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return cleaned, detected
