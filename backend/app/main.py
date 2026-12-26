from __future__ import annotations

import asyncio
import contextlib
import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, select
from starlette.routing import Route

from backend.app.api.auth import router as auth_router
from backend.app.api.chat import router as chat_router
from backend.app.api.commerce import router as commerce_router
from backend.app.api.voice import router as voice_router, warmup_whisper_model
from backend.app.core.config import get_settings
from backend.app.db.database import Base, SessionLocal, engine
from backend.app.db.models import Dish, Restaurant
from backend.app.db.seed import seed_database
from backend.app.mcp_server import create_mcp_transport, set_main_event_loop
from backend.app.services.simulator import run_order_simulator_loop


def create_app() -> FastAPI:
    settings = get_settings()
    session_manager, mcp_asgi_app = create_mcp_transport()

    @contextlib.asynccontextmanager
    async def lifespan(_app: FastAPI):
        Base.metadata.create_all(bind=engine)
        with SessionLocal() as db:
            seed_database(db)

        set_main_event_loop(asyncio.get_running_loop())
        stop_event = asyncio.Event()
        sim_task = asyncio.create_task(run_order_simulator_loop(stop_event))
        if not os.environ.get("PYTEST_CURRENT_TEST"):
            asyncio.create_task(asyncio.to_thread(warmup_whisper_model))
        try:
            async with session_manager.run():
                yield
        finally:
            stop_event.set()
            try:
                await sim_task
            except Exception:
                pass
            set_main_event_loop(None)

    app = FastAPI(
        title="Twiggy Genie Commerce & MCP Server",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_origin_regex=settings.CORS_ORIGIN_REGEX.strip() or None,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Mcp-Session-Id", "X-Spoken-Text"],
    )

    app.include_router(auth_router)
    app.include_router(commerce_router)
    app.include_router(chat_router)
    app.include_router(voice_router)

    # Mount Streamable HTTP MCP endpoint directly without 307 trailing-slash redirects
    app.router.routes.append(Route("/mcp", endpoint=mcp_asgi_app))
    app.router.routes.append(Route("/mcp/", endpoint=mcp_asgi_app))

    @app.get("/health")
    def health():
        with SessionLocal() as db:
            rest_count = db.scalar(select(func.count(Restaurant.id))) or 0
            dish_count = db.scalar(select(func.count(Dish.id))) or 0
        return {"status": "ok", "restaurants": rest_count, "dishes": dish_count}

    dist_dir = settings.frontend_dist_dir
    if dist_dir.exists() and (dist_dir / "index.html").exists():
        assets_dir = dist_dir / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        def serve_spa(full_path: str):
            if full_path.startswith(("api/", "mcp", "ws/", "health")):
                return JSONResponse({"detail": "Not Found"}, status_code=404)
            candidate = dist_dir / full_path
            if full_path and candidate.exists() and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(dist_dir / "index.html"))

    return app


app = create_app()
