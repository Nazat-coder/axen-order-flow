from collections import defaultdict
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from time import monotonic

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi import Request
from fastapi.responses import FileResponse, JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from redis.exceptions import RedisError

from app.config import get_settings
from app.database import SessionLocal, engine
from app.models import Base, Role
from app.routers.auth import router as auth_router
from app.routers.market import router as market_router, service as market_service
from app.routers.order_flow import router as order_flow_router, service as order_flow_service
from app.routers.automation import router as automation_router
from app.routers.trading import router as trading_router
from app.routers.mt5 import router as mt5_router


settings = get_settings()
frontend_dist = Path(__file__).resolve().parents[2] / "frontend-dist"


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with SessionLocal() as session:
        result = await session.execute(select(Role).where(Role.name == "viewer"))
        if result.scalar_one_or_none() is None:
            session.add(Role(name="viewer"))
            await session.commit()
    start_market_services = settings.app_env != "test"
    await order_flow_service.archive.start()
    try:
        if start_market_services:
            await order_flow_service.start()
            await market_service.start()
        yield
    finally:
        if start_market_services:
            await market_service.stop()
            await order_flow_service.stop()
        else:
            await order_flow_service.archive.stop()


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="Institutional cryptocurrency order flow analytics and trading API",
    lifespan=lifespan,
)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        response.headers["Cache-Control"] = "no-store"
        return response


class AuthRateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app):
        super().__init__(app)
        self.requests: dict[str, list[float]] = defaultdict(list)

    async def dispatch(self, request: Request, call_next):
        if request.url.path.startswith("/api/v1/auth/login") or request.url.path.startswith(
            "/api/v1/auth/register"
        ):
            client = request.client.host if request.client else "unknown"
            now = monotonic()
            window = [timestamp for timestamp in self.requests[client] if now - timestamp < 60]
            if len(window) >= 10:
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Too many authentication requests"},
                )
            window.append(now)
            self.requests[client] = window
        return await call_next(request)


app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(AuthRateLimitMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-CSRF-Token"],
)

app.include_router(auth_router)
app.include_router(market_router)
app.include_router(order_flow_router)
app.include_router(automation_router)
app.include_router(trading_router)
app.include_router(mt5_router)


@app.get("/api/v1/health")
async def health() -> dict:
    return {
        "status": "ok",
        "service": settings.app_name,
        "version": settings.app_version,
        "environment": settings.app_env,
        "live_trading_enabled": settings.live_trading_enabled,
        "timestamp_utc": datetime.now(UTC).isoformat(),
    }


@app.get("/api/v1/ready")
async def ready() -> dict:
    try:
        async with engine.connect() as connection:
            await connection.exec_driver_sql("SELECT 1")
    except SQLAlchemyError:
        return JSONResponse(
            status_code=503,
            content={"status": "not_ready", "database": "unavailable"},
        )
    if settings.market_data_shared_state_enabled:
        try:
            coordinator = order_flow_service.coordinator
            if coordinator is None:
                raise RedisError("Order-flow Redis coordinator is not initialized")
            await coordinator.redis.ping()
            if order_flow_service.last_shared_state_error is not None:
                raise RedisError(order_flow_service.last_shared_state_error)
        except RedisError:
            return JSONResponse(
                status_code=503,
                content={"status": "not_ready", "database": "ok", "redis": "unavailable"},
            )
    return {
        "status": "ready",
        "database": "ok",
        "redis": (
            "ok" if settings.market_data_shared_state_enabled else "not_required"
        ),
        "live_trading_enabled": settings.live_trading_enabled,
        "timestamp_utc": datetime.now(UTC).isoformat(),
    }


@app.get("/api/v1/capabilities")
async def capabilities() -> dict:
    return {
        "public_market_data": "foundation",
        "spot_trading": "disabled",
        "futures_trading": "disabled",
        "paper_trading": "enabled" if settings.paper_trading_enabled else "disabled",
        "order_flow": "live",
        "automation": "live",
        "ai_analytics": "transparent-rule-baseline",
        "database": "configured",
    }


@app.get("/{path:path}", include_in_schema=False)
async def serve_frontend(path: str) -> FileResponse:
    if path == "api" or path.startswith("api/"):
        raise HTTPException(status_code=404)

    index_file = frontend_dist / "index.html"
    if not index_file.is_file():
        raise HTTPException(status_code=404)

    requested_file = (frontend_dist / path).resolve()
    if frontend_dist in requested_file.parents and requested_file.is_file():
        return FileResponse(requested_file)
    return FileResponse(index_file)
