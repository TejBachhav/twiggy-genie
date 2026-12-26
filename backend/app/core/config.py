from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(PROJECT_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    DATABASE_URL: str = ""
    JWT_SECRET: str = "dev-twiggy-genie-secret-change-in-production"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7

    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.5-flash-lite"

    OPENAI_API_KEY: str = ""
    OPENAI_BASE_URL: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"

    ORDER_SIMULATOR_INTERVAL_SECONDS: int = 8
    CONFIRMATION_TTL_SECONDS: int = 300
    HIGH_VALUE_THRESHOLD: int = 2000
    ENABLE_LOCAL_WHISPER: bool = True

    PORT: int = 8000
    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:8000"
    CORS_ORIGIN_REGEX: str = r"^https://.*\.vercel\.app$"

    @property
    def dataset_dir(self) -> Path:
        return PROJECT_ROOT / "twiggy_genie_v1"

    @property
    def frontend_dist_dir(self) -> Path:
        return PROJECT_ROOT / "frontend" / "dist"

    @property
    def resolved_database_url(self) -> str:
        raw = (self.DATABASE_URL or "").strip()
        if not raw:
            db_path = (PROJECT_ROOT / "twiggy.db").resolve()
            return f"sqlite:///{db_path.as_posix()}"
        if raw.startswith("postgres://"):
            return "postgresql+psycopg://" + raw[len("postgres://") :]
        if raw.startswith("postgresql://") and "+psycopg" not in raw and "+asyncpg" not in raw:
            return "postgresql+psycopg://" + raw[len("postgresql://") :]
        return raw

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
