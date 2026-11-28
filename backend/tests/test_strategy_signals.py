import asyncio
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.database import get_db
from app.models import Base, Role, Strategy, StrategySignal, StrategyVersion, User
from app.routers.auth import router as auth_router
from app.routers.automation import router as automation_router
from app.signal_engine import SignalEngine
from app.strategy_conditions import evaluate_expression, extract_live_metrics, validate_expression
import app.routers.automation as automation_module
import app.signal_engine as signal_engine_module


def condition(metric: str, operator: str, value: str) -> dict:
    return {
        "condition": {
            "metric": metric,
            "operator": operator,
            "value": value,
        }
    }


def test_condition_evaluator_supports_logic_crosses_and_missing_data() -> None:
    expression = {
        "all": [
            condition("current_price", "gt", "100"),
            {"not": condition("order_book_imbalance", "lt", "-0.5")},
        ]
    }
    result = evaluate_expression(
        expression,
        {
            "current_price": Decimal("101"),
            "order_book_imbalance": Decimal("0.1"),
        },
    )
    assert result.matched
    missing = evaluate_expression(
        condition("cvd", "cross_above", "10"),
        {"cvd": Decimal("11")},
    )
    assert not missing.matched
    assert missing.missing_metrics == ("cvd",)
    assert missing.evidence[0]["previous"] is None
    crossed = evaluate_expression(
        condition("cvd", "cross_above", "10"),
        {"cvd": Decimal("11")},
        {"cvd": Decimal("9")},
    )
    assert crossed.matched
    with pytest.raises(ValueError, match="Unsupported or unavailable metric"):
        validate_expression(condition("anchored_vwap", "gt", "100"))


def test_live_metrics_do_not_fabricate_unsynced_book_values() -> None:
    metrics = extract_live_metrics(
        {
            "last_price": "100",
            "price_change_percent": "1.25",
            "bid": "99.9",
            "ask": "100.1",
        },
        {
            "book": {"synced": False, "imbalance": 0.5},
            "analytics": {"cvd": "12", "vwap": "99"},
            "liquidity": {"walls": []},
        },
    )
    assert metrics["price_change_percent"] == Decimal("1.25")
    assert "order_book_imbalance" not in metrics


def test_backtest_api_excludes_incomplete_candles(monkeypatch) -> None:
    now_ms = int(datetime.now(UTC).timestamp() * 1000)
    closed = []
    closes = [100, 100, 100, 110]
    for index, close in enumerate(closes):
        open_time = now_ms - (len(closes) - index) * 3_600_000
        closed.append([
            open_time,
            str(close),
            str(max(close, close + 1)),
            str(min(close, close - 1)),
            str(close),
            "1",
            open_time + 3_599_999,
        ])
    current_open = now_ms
    closed.append([
        current_open,
        "110",
        "1000",
        "1",
        "999",
        "1",
        current_open + 3_599_999,
    ])

    class FakeResponse:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> list:
            return closed

    class FakeClient:
        def __init__(self, timeout: int) -> None:
            assert timeout == 15

        async def __aenter__(self):
            return self

        async def __aexit__(self, exception_type, exception, traceback) -> None:
            return None

        async def get(self, url: str, params: dict) -> FakeResponse:
            assert params["symbol"] == "BTCUSDT"
            return FakeResponse()

    monkeypatch.setattr(automation_module.httpx, "AsyncClient", FakeClient)
    app = FastAPI()
    app.include_router(automation_router)
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/automation/backtest",
            json={
                "name": "Closed candle test",
                "symbol": "BTCUSDT",
                "market": "spot",
                "interval": "1h",
                "fast_period": 2,
                "slow_period": 3,
                "stop_loss_percent": "5",
                "take_profit_percent": "10",
                "initial_capital": "10000",
                "limit": 100,
            },
        )
    assert response.status_code == 200, response.json()
    assert len(response.json()["equity_curve"]) == len(closes)
    assert response.json()["source"] == "Binance public closed historical klines"
    assert response.json()["data_availability"]["historical_order_book"] is False


def test_strategy_crud_is_authenticated_versioned_and_user_scoped(monkeypatch) -> None:
    async def fake_ticker(market: str, symbol: str) -> dict:
        return {
            "symbol": symbol,
            "price_change_percent": "1.5",
        }

    def fake_order_flow(market: str, symbol: str) -> dict:
        return {
            "book": {"synced": True, "imbalance": 0.25},
            "analytics": {
                "cvd": "8",
                "cumulative_volume": "20",
                "trade_count": 25,
            },
        }

    monkeypatch.setattr(automation_module.market_service, "fetch_ticker", fake_ticker)
    monkeypatch.setattr(automation_module.order_flow_service, "snapshot_for", fake_order_flow)
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def override_get_db():
        async with sessions() as session:
            yield session

    @asynccontextmanager
    async def lifespan(test_app: FastAPI):
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with sessions() as session:
            session.add(Role(name="viewer"))
            await session.commit()
        yield

    app = FastAPI(lifespan=lifespan)
    app.include_router(auth_router)
    app.include_router(automation_router)
    app.dependency_overrides[get_db] = override_get_db

    with TestClient(app) as client:
        assert client.get("/api/v1/automation/strategies").status_code == 401
        ai_result = client.post(
            "/api/v1/automation/ai/analyze",
            json={"market": "spot", "symbol": "BTCUSDT"},
        )
        assert ai_result.status_code == 200
        assert ai_result.json()["data_quality"]["status"] == "complete"
        assert ai_result.json()["probability"] is None
        assert client.post(
            "/api/v1/automation/ai/analyze",
            json={"price_change_percent": 99, "cvd": 999, "imbalance": 1},
        ).status_code == 422
        email = f"strategy-{uuid4().hex}@example.com"
        assert client.post(
            "/api/v1/auth/register",
            json={"email": email, "password": "secure-test-password-2026"},
        ).status_code == 201
        login = client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": "secure-test-password-2026"},
        )
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
        request = {
            "name": "Flow continuation",
            "symbol": "BTCUSDT",
            "market": "spot",
            "direction": "long",
            "entry_conditions": condition("price_change_percent", "gt", "1"),
            "confirmation_conditions": condition("cvd", "gt", "0"),
        }
        created = client.post(
            "/api/v1/automation/strategies",
            json=request,
            headers=headers,
        )
        assert created.status_code == 201, created.json()
        strategy_id = created.json()["id"]
        assert created.json()["version"] == 1
        assert created.json()["status"] == "disabled"

        updated = client.put(
            f"/api/v1/automation/strategies/{strategy_id}",
            json={**request, "name": "Flow continuation v2"},
            headers=headers,
        )
        assert updated.status_code == 200
        assert updated.json()["version"] == 2
        assert client.post(
            f"/api/v1/automation/strategies/{strategy_id}/enable",
            headers=headers,
        ).status_code == 200
        versions = client.get(
            f"/api/v1/automation/strategies/{strategy_id}/versions",
            headers=headers,
        )
        assert [item["version"] for item in versions.json()["versions"]] == [2, 1]

        duplicate = client.post(
            f"/api/v1/automation/strategies/{strategy_id}/duplicate",
            json={"name": "Flow copy"},
            headers=headers,
        )
        assert duplicate.status_code == 201
        assert duplicate.json()["status"] == "disabled"
        assert len(client.get("/api/v1/automation/strategies", headers=headers).json()["strategies"]) == 2

        deleted = client.delete(
            f"/api/v1/automation/strategies/{strategy_id}",
            headers=headers,
        )
        assert deleted.status_code == 204
        assert client.get(
            f"/api/v1/automation/strategies/{strategy_id}/versions",
            headers=headers,
        ).status_code == 404
    asyncio.run(engine.dispose())


def test_signal_generation_deduplicates_and_confirms_provisional(monkeypatch) -> None:
    async def run() -> None:
        engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            role = Role(name="viewer")
            db.add(role)
            await db.flush()
            user = User(
                email=f"signal-{uuid4().hex}@example.com",
                password_hash="unused",
                role_id=role.id,
            )
            db.add(user)
            await db.flush()
            strategy = Strategy(owner_id=user.id, name="Signal test", status="enabled")
            db.add(strategy)
            await db.flush()
            db.add(
                StrategyVersion(
                    strategy_id=strategy.id,
                    version=1,
                    definition={
                        "market": "spot",
                        "symbol": "BTCUSDT",
                        "direction": "long",
                        "entry_conditions": condition("price_change_percent", "gt", "0.5"),
                        "confirmation_conditions": condition("cvd", "gt", "100"),
                        "invalidation_conditions": condition("price_change_percent", "lt", "0"),
                        "stop_loss_percent": "2",
                        "take_profit_percent": "4",
                        "cooldown_seconds": 300,
                        "signal_expiration_seconds": 900,
                    },
                )
            )
            await db.commit()
        monkeypatch.setattr(signal_engine_module, "SessionLocal", sessions)
        service = SignalEngine()
        ticker = {
            "market": "spot",
            "symbol": "BTCUSDT",
            "last_price": "100",
            "price_change_percent": "1",
            "bid": "99.9",
            "ask": "100.1",
        }
        flow = {
            "book": {"synced": True, "imbalance": 0.2},
            "analytics": {
                "cvd": "10",
                "vwap": "99",
                "poc": {"price": "100"},
                "footprint": [{"buy": "10", "sell": "2", "delta": "8"}],
            },
            "liquidity": {"walls": []},
        }
        await service._evaluate(ticker, flow)
        flow["analytics"]["cvd"] = "120"
        await service._evaluate(ticker, flow)
        await service._evaluate(ticker, flow)

        async with sessions() as db:
            result = await db.execute(select(StrategySignal))
            signals = result.scalars().all()
            assert len(signals) == 1
            signal = signals[0]
            assert signal.status == "confirmed"
            assert signal.payload["status"] == "confirmed"
            assert signal.payload["signal_id"] == signal.signal_id
            assert signal.payload["data_quality_status"] == "complete"
            assert signal.payload["direction"] == "long"

        ticker["price_change_percent"] = "-1"
        await service._evaluate(ticker, flow)
        async with sessions() as db:
            result = await db.execute(select(StrategySignal))
            invalidated_signal = result.scalar_one()
            assert invalidated_signal.status == "invalidated"
            assert invalidated_signal.payload["status"] == "invalidated"
            assert invalidated_signal.payload["invalidation_evidence"]
        await engine.dispose()

    asyncio.run(run())


def test_signal_engine_skips_order_flow_snapshot_without_matching_strategy(monkeypatch) -> None:
    async def run() -> None:
        engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        monkeypatch.setattr(signal_engine_module, "SessionLocal", sessions)
        service = SignalEngine()
        await service._evaluate(
            {
                "market": "spot",
                "symbol": "BTCUSDT",
                "last_price": "100",
                "price_change_percent": "1",
                "bid": "99.9",
                "ask": "100.1",
            },
            lambda: pytest.fail("Order-flow snapshot should be lazy"),
        )
        await engine.dispose()

    asyncio.run(run())
