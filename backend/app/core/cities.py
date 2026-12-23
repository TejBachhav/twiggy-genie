from __future__ import annotations

import math
from typing import Dict, Optional, Tuple

CITY_CENTERS: Dict[str, Tuple[float, float]] = {
    "Bengaluru": (12.9716, 77.5946),
    "Mumbai": (19.0760, 72.8777),
    "Delhi": (28.6139, 77.2090),
    "Hyderabad": (17.3850, 78.4867),
    "Chennai": (13.0827, 80.2707),
    "Pune": (18.5204, 73.8567),
}

CITY_ALIASES: Dict[str, str] = {
    "bengaluru": "Bengaluru",
    "bangalore": "Bengaluru",
    "blr": "Bengaluru",
    "mumbai": "Mumbai",
    "bombay": "Mumbai",
    "delhi": "Delhi",
    "new delhi": "Delhi",
    "ncr": "Delhi",
    "hyderabad": "Hyderabad",
    "hyd": "Hyderabad",
    "chennai": "Chennai",
    "madras": "Chennai",
    "pune": "Pune",
    "poona": "Pune",
}

LOCALITY_COORDS: Dict[str, Tuple[str, float, float]] = {
    "indiranagar": ("Bengaluru", 12.9784, 77.6408),
    "koramangala": ("Bengaluru", 12.9352, 77.6245),
    "whitefield": ("Bengaluru", 12.9698, 77.7500),
    "jayanagar": ("Bengaluru", 12.9250, 77.5938),
    "hsr": ("Bengaluru", 12.9116, 77.6389),
    "bandra": ("Mumbai", 19.0596, 72.8295),
    "andheri": ("Mumbai", 19.1136, 72.8697),
    "powai": ("Mumbai", 19.1176, 72.9060),
    "colaba": ("Mumbai", 18.9067, 72.8147),
    "connaught place": ("Delhi", 28.6315, 77.2167),
    "hauz khas": ("Delhi", 28.5494, 77.2001),
    "saket": ("Delhi", 28.5245, 77.2066),
    "banjara hills": ("Hyderabad", 17.4126, 78.4398),
    "jubilee hills": ("Hyderabad", 17.4326, 78.4071),
    "hitech city": ("Hyderabad", 17.4435, 78.3772),
    "adyar": ("Chennai", 13.0012, 80.2565),
    "t nagar": ("Chennai", 13.0418, 80.2341),
    "velachery": ("Chennai", 12.9815, 80.2180),
    "koregaon park": ("Pune", 18.5362, 73.8940),
    "kothrud": ("Pune", 18.5074, 73.8077),
    "viman nagar": ("Pune", 18.5679, 73.9143),
}


def normalize_city(city: Optional[str]) -> str:
    if not city:
        return "Bengaluru"
    cleaned = city.strip()
    if cleaned in CITY_CENTERS:
        return cleaned
    return CITY_ALIASES.get(cleaned.lower(), cleaned)


def resolve_user_coords(city: str, address: Optional[str] = None) -> Tuple[float, float]:
    norm_city = normalize_city(city)
    if address:
        low_addr = address.lower()
        for loc, (loc_city, lat, lng) in LOCALITY_COORDS.items():
            if loc in low_addr and loc_city == norm_city:
                return (lat, lng)
    return CITY_CENTERS.get(norm_city, CITY_CENTERS["Bengaluru"])


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def calculate_travel_minutes(
    rest_lat: float,
    rest_lng: float,
    user_lat: float,
    user_lng: float,
) -> int:
    km = haversine_km(rest_lat, rest_lng, user_lat, user_lng)
    # 1.2x urban road factor at ~26 km/h (~2.3 min/km), minimum 4 min
    return max(4, round(km * 1.2 * 2.1))


def calculate_eta_minutes(
    prep_minutes: int,
    rest_lat: float,
    rest_lng: float,
    user_lat: float,
    user_lng: float,
) -> int:
    return int(prep_minutes) + calculate_travel_minutes(rest_lat, rest_lng, user_lat, user_lng)
