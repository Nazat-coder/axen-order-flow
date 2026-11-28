import asyncio
from contextlib import asynccontextmanager
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.database import get_db
from app.models import Base, Role, User
from app.routers.auth import router as auth_router
from app.routers.trading import router as trading_router
from app.routers import trading
from app.trading import SymbolFilters


def test_exchange_filters_validate_market_quantity_and_notional() -> None:
    filters = SymbolFilters(
        min_quantity=Decimal("0.01"),
        max_quantity=Decimal("100"),
        quantity_step=Decimal("0.01"),
        min_notional=Decimal("5"),
        price_tick=Decimal("0.1"),
    )

    filters.validate_market_order(Decimal("0.1"), Decimal("100"))
    with pytest.raises(ValueError, match="lot size"):
        filters.validate_market_order(Decimal("0.105"), Decimal("100"))
    with pytest.raises(ValueError, match="minimum notional"):
        filters.validate_market_order(Decimal("0.01"), Decimal("100"))


def test_paper_orders_are_authenticated_idempotent_and_killable(monkeypatch) -> None:
    async def fake_filters(market: str, symbol: str) -> SymbolFilters:
        return SymbolFilters(
            min_quantity=Decimal("0.001"),
            max_quantity=Decimal("100"),
            quantity_step=Decimal("0.001"),
            min_notional=Decimal("5"),
            price_tick=Decimal("0.01"),
        )

    async def fake_ticker(market: str, symbol: str) -> dict:
        return {"last_price": "100"}

    monkeypatch.setattr(trading, "symbol_filters", fake_filters)
    monkeypatch.setattr(trading.market_service, "fetch_ticker", fake_ticker)

    test_engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    test_sessions = async_sessionmaker(test_engine, expire_on_commit=False)

    async def override_get_db():
        async with test_sessions() as session:
            yield session

    @asynccontextmanager
    async def lifespan(test_app: FastAPI):
        async with test_engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with test_sessions() as session:
            result = await session.execute(select(Role).where(Role.name == "viewer"))
            if result.scalar_one_or_none() is None:
                session.add(Role(name="viewer"))
                await session.commit()
        yield

    test_app = FastAPI(lifespan=lifespan)
    test_app.include_router(auth_router)
    test_app.include_router(trading_router)
    test_app.dependency_overrides[get_db] = override_get_db
    with TestClient(test_app) as client:
        unauthenticated = client.get("/api/v1/trading/paper/account")
        assert unauthenticated.status_code == 401

        email = f"paper-{uuid4().hex}@example.com"
        register = client.post(
            "/api/v1/auth/register",
            json={"email": email, "password": "a-secure-test-password"},
        )
        assert register.status_code == 201
        login = client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": "a-secure-test-password"},
        )
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

        payload = {
            "market": "spot",
            "symbol": "BTCUSDT",
            "side": "BUY",
            "quantity": "0.1",
            "client_order_id": str(uuid4()),
        }
        order = client.post("/api/v1/trading/paper/orders", json=payload, headers=headers)
        duplicate = client.post("/api/v1/trading/paper/orders", json=payload, headers=headers)
        assert order.status_code == 201
        assert duplicate.status_code == 201, duplicate.json()
        assert duplicate.json()["id"] == order.json()["id"]
        assert order.json()["execution_mode"] == "paper"

        account = client.get("/api/v1/trading/paper/account", headers=headers).json()
        positions = client.get("/api/v1/trading/paper/positions", headers=headers).json()
        assert Decimal(account["balance"]) == Decimal("9989.9960000000")
        assert positions["positions"][0]["quantity"] == "0.1"

        invalid_sell = {
            **payload,
            "side": "SELL",
            "quantity": "0.2",
            "client_order_id": str(uuid4()),
        }
        rejected = client.post(
            "/api/v1/trading/paper/orders",
            json=invalid_sell,
            headers=headers,
        )
        assert rejected.status_code == 422

        kill = client.post(
            "/api/v1/trading/risk/kill-switch",
            json={"enabled": True},
            headers=headers,
        )
        assert kill.status_code == 200
        blocked = client.post(
            "/api/v1/trading/paper/orders",
            json={**payload, "client_order_id": str(uuid4())},
            headers=headers,
        )
        assert blocked.status_code == 423
        viewer_disable = client.post(
            "/api/v1/trading/risk/kill-switch",
            json={"enabled": False},
            headers=headers,
        )
        assert viewer_disable.status_code == 403

        async def promote_user() -> None:
            async with test_sessions() as session:
                user_result = await session.execute(select(User).where(User.email == email))
                user = user_result.scalar_one()
                role_result = await session.execute(select(Role).where(Role.name == "admin"))
                admin_role = role_result.scalar_one_or_none()
                if admin_role is None:
                    admin_role = Role(name="admin")
                    session.add(admin_role)
                    await session.flush()
                user.role_id = admin_role.id
                await session.commit()

        asyncio.run(promote_user())
        admin_disable = client.post(
            "/api/v1/trading/risk/kill-switch",
            json={"enabled": False},
            headers=headers,
        )
        assert admin_disable.status_code == 200

        reconciled = client.post(
            "/api/v1/trading/paper/reconcile",
            headers=headers,
        )
        assert reconciled.status_code == 200
        assert reconciled.json()["status"] == "reconciled"
    asyncio.run(test_engine.dispose())
