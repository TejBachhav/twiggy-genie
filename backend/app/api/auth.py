from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.core.auth import get_current_user, serialize_user
from backend.app.core.cities import normalize_city, resolve_user_coords
from backend.app.core.security import (
    create_access_token,
    hash_password,
    normalize_allergens,
    normalize_diet,
    verify_password,
)
from backend.app.db.database import get_db
from backend.app.db.models import User
from backend.app.schemas import (
    EvalTokenRequest,
    EvalTokenResponse,
    LoginRequest,
    ProfileUpdateRequest,
    SignupRequest,
)
from backend.app.services.commerce import get_user_preference_memory

router = APIRouter(tags=["auth"])


@router.post("/api/auth/signup")
def signup(payload: SignupRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists.")

    city = normalize_city(payload.city)
    lat, lng = resolve_user_coords(city, payload.address)
    user = User(
        email=email,
        name=payload.name.strip() or "Twiggy Foodie",
        password_hash=hash_password(payload.password),
        city=city,
        address=payload.address.strip() or f"Central {city}",
        lat=lat,
        lng=lng,
        diet=normalize_diet(payload.diet),
        allergens=normalize_allergens(payload.allergens),
        budget=payload.budget,
        is_eval_user=False,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id)
    return {"token": token, "user": serialize_user(user)}


@router.post("/api/auth/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")
    token = create_access_token(user.id)
    return {"token": token, "user": serialize_user(user)}


@router.get("/api/auth/me")
def get_me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {
        "user": serialize_user(user),
        "preferences": get_user_preference_memory(db, user),
    }


@router.post("/api/auth/mcp-token")
def generate_mcp_token(user: User = Depends(get_current_user)):
    token = create_access_token(user.id)
    return {"token": token, "token_type": "Bearer", "mcp_endpoint": "/mcp"}


@router.put("/api/profile")
@router.patch("/api/profile")
def update_profile(
    payload: ProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.name is not None:
        user.name = payload.name.strip() or user.name
    if payload.city is not None:
        user.city = normalize_city(payload.city)
    if payload.address is not None:
        user.address = payload.address.strip() or user.address
    if payload.city is not None or payload.address is not None:
        lat, lng = resolve_user_coords(user.city, user.address)
        user.lat = lat
        user.lng = lng
    if payload.diet is not None:
        user.diet = normalize_diet(payload.diet)
    if payload.allergens is not None:
        user.allergens = normalize_allergens(payload.allergens)
    if payload.budget is not None:
        user.budget = payload.budget

    db.commit()
    db.refresh(user)
    return {"user": serialize_user(user)}


@router.post("/api/eval/token", response_model=EvalTokenResponse)
def create_eval_token(payload: EvalTokenRequest, db: Session = Depends(get_db)):
    """Required contract: create a fresh isolated user with the requested profile and return an MCP bearer token."""
    city = normalize_city(payload.city or "Bengaluru")
    address = (payload.address or f"Central {city}").strip()
    lat, lng = resolve_user_coords(city, address)
    uid = str(uuid.uuid4())
    user = User(
        id=uid,
        email=f"eval-{uid}@eval.twiggy.local",
        name=(payload.name or f"Eval User ({city})").strip(),
        password_hash=hash_password(uid),
        city=city,
        address=address,
        lat=lat,
        lng=lng,
        diet=normalize_diet(payload.diet),
        allergens=normalize_allergens(payload.allergens or []),
        budget=int(payload.budget) if payload.budget is not None else 500,
        is_eval_user=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id)
    return EvalTokenResponse(token=token, user_id=user.id, profile=serialize_user(user))
