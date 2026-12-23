from __future__ import annotations

from typing import Any, List, Optional

from pydantic import BaseModel, Field


class SignupRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=4, max_length=128)
    name: str = Field(default="Twiggy Foodie", max_length=120)
    city: str = Field(default="Bengaluru")
    address: str = Field(default="Central Bengaluru")
    diet: str = Field(default="veg")
    allergens: List[str] = Field(default_factory=list)
    budget: int = Field(default=500, ge=50, le=50000)


class LoginRequest(BaseModel):
    email: str
    password: str


class ProfileUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    city: Optional[str] = None
    address: Optional[str] = Field(default=None, max_length=255)
    diet: Optional[str] = None
    allergens: Optional[List[str]] = None
    budget: Optional[int] = Field(default=None, ge=50, le=50000)


class EvalTokenRequest(BaseModel):
    diet: Optional[str] = Field(default="veg")
    allergens: Optional[List[str]] = Field(default_factory=list)
    city: Optional[str] = Field(default="Bengaluru")
    budget: Optional[int] = Field(default=500, ge=0, le=100000)
    address: Optional[str] = None
    name: Optional[str] = None


class EvalTokenResponse(BaseModel):
    token: str
    user_id: str
    profile: dict[str, Any]


class AddToCartRequest(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=0, le=100)
    mode: str = Field(default="add")
    clear_existing: bool = False


class PlaceOrderRequest(BaseModel):
    confirmation_id: str
    confirm_high_value: bool = False
    notes: str = ""


class ChatMessageRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)
    session_id: Optional[str] = None
    language_hint: Optional[str] = None
    voice_mode: bool = False


class GroupOrderCreateRequest(BaseModel):
    title: str = Field(default="Squad Lunch Order", max_length=200)
    restaurant_id: Optional[str] = None


class GroupOrderAddItemRequest(BaseModel):
    participant_name: str = Field(..., min_length=1, max_length=80)
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=50)
    notes: str = Field(default="", max_length=255)
