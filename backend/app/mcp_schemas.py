from __future__ import annotations

from typing import Any, List, Optional

from pydantic import BaseModel, Field


class DishOut(BaseModel):
    id: str
    restaurant_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: List[str]
    price: int
    prep_minutes: int
    estimated_eta_minutes: int
    rating: float
    safe_for_user: bool
    blocked_reasons: List[str] = Field(default_factory=list)


class RestaurantSummaryOut(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    description: str
    rating: float
    open_hours: str
    is_open: bool
    price_band: int
    travel_minutes: int
    estimated_eta_minutes: int
    merchant_notice: Optional[str] = None
    starting_price: Optional[int] = None
    matching_dishes_count: Optional[int] = None
    sample_safe_dishes: List[DishOut] = Field(default_factory=list)


class SearchRestaurantsOutput(BaseModel):
    city: str
    applied_diet: str
    excluded_allergens: List[str]
    total_matches: int
    restaurants: List[RestaurantSummaryOut]


class GetMenuOutput(BaseModel):
    restaurant: RestaurantSummaryOut
    user_diet: str
    user_allergens: List[str]
    dish_count: int
    dishes: List[DishOut]


class CartItemOut(BaseModel):
    dish_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: List[str]
    unit_price: int
    quantity: int
    line_total: int
    prep_minutes: int


class CartOutput(BaseModel):
    empty: bool
    restaurant: Optional[RestaurantSummaryOut] = None
    items: List[CartItemOut]
    subtotal: int
    delivery_fee: int
    total_amount: int
    eta_minutes: int
    user_budget: int
    exceeds_user_budget: bool
    exceeds_2000_threshold: bool
    delivery_address: str
    action: Optional[str] = None
    budget_warning: Optional[str] = None


class PreviewOrderOutput(BaseModel):
    confirmation_id: str
    expires_at: str
    expires_in_seconds: int
    restaurant: RestaurantSummaryOut
    items: List[CartItemOut]
    subtotal: int
    delivery_fee: int
    total_amount: int
    eta_minutes: int
    delivery_address: str
    user_budget: int
    exceeds_user_budget: bool
    requires_high_value_reconfirmation: bool
    warnings: List[str]
    next_step: str


class OrderStatusEventOut(BaseModel):
    status: str
    timestamp: str


class OrderOutput(BaseModel):
    order_id: str
    restaurant_id: str
    restaurant_name: str
    status: str
    items: List[CartItemOut]
    total_amount: int
    delivery_address: str
    eta_minutes: int
    notes: str
    status_history: List[OrderStatusEventOut]
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    message: Optional[str] = None


class TrackOrderOutput(BaseModel):
    order_id: Optional[str] = None
    restaurant_id: Optional[str] = None
    restaurant_name: Optional[str] = None
    status: Optional[str] = None
    items: Optional[List[CartItemOut]] = None
    total_amount: Optional[int] = None
    delivery_address: Optional[str] = None
    eta_minutes: Optional[int] = None
    notes: Optional[str] = None
    status_history: Optional[List[OrderStatusEventOut]] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    latest_order: Optional[OrderOutput] = None
    orders: Optional[List[OrderOutput]] = None
    message: Optional[str] = None
