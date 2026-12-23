from __future__ import annotations

from typing import Optional

from fastapi import Depends, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.core.security import decode_access_token
from backend.app.db.database import get_db
from backend.app.db.models import User

bearer_scheme = HTTPBearer(auto_error=False)


def resolve_user_from_token(db: Session, token: Optional[str]) -> Optional[User]:
    if not token:
        return None
    clean = token.strip()
    if clean.lower().startswith("bearer "):
        clean = clean[7:].strip()
    user_id = decode_access_token(clean)
    if not user_id:
        return None
    return db.scalar(select(User).where(User.id == user_id))


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    token: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
) -> User:
    raw_token = credentials.credentials if credentials else token
    user = resolve_user_from_token(db, raw_token)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing bearer token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def serialize_user(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "city": user.city,
        "address": user.address,
        "lat": user.lat,
        "lng": user.lng,
        "diet": user.diet,
        "allergens": user.allergens or [],
        "budget": user.budget,
        "is_eval_user": bool(user.is_eval_user),
    }
