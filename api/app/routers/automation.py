from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai_analytics import MarketFeatures, analyze_market
from app.automation import StrategyDefinition, backtest_ma
from app.config import get_settings
from app.database import get_db
from app.dependencies import get_current_user
from app.models import Strategy, StrategySignal, StrategyVersion, Symbol, User
from app.strategy_conditions import validate_expression
from app.routers.market import service as market_service
from app.routers.order_flow import service as order_flow_service


router = APIRouter(prefix="/api/v1/automation", tags=["automation"])
settings = get_settings()


class StrategyRequest(BaseModel):
    name: str = Field(default="Crossover", min_length=1, max_length=100)
    symbol: str = Field(default="BTCUSDT", min_length=3, max_length=32)
    market: Literal["spot", "futures"] = "spot"
    interval: Literal[
        "1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h",
        "8h", "12h", "1d", "3d", "1w", "1M",
    ] = "1h"
    fast_period: int = Field(default=9, ge=2, le=500)
    slow_period: int = Field(default=21, ge=3, le=1000)
    stop_loss_percent: Decimal = Field(default=Decimal("2"), gt=0, le=100)
    take_profit_percent: Decimal = Field(default=Decimal("4"), gt=0, le=100)
    initial_capital: Decimal = Field(default=Decimal("10000"), gt=0)
    limit: int = Field(default=500, ge=100, le=1000)
    start_time: int | None = Field(default=None, ge=0)
    end_time: int | None = Field(default=None, ge=0)
    commission_rate: Decimal = Field(default=Decimal("0.0004"), ge=0, lt=1)
    slippage_bps: Decimal = Field(default=Decimal("2"), ge=0, le=1000)
    funding_rate_bps_per_8h: Decimal = Field(default=Decimal("0"), ge=-1000, le=1000)
    risk_percent: Decimal = Field(default=Decimal("1"), gt=0, le=100)


class StrategyRecordRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    symbol: str = Field(min_length=3, max_length=32, pattern=r"^[A-Za-z0-9]+$")
    market: Literal["spot", "futures"]
    interval: str = Field(default="1m", min_length=2, max_length=3)
    direction: Literal["long", "short"] = "long"
    entry_conditions: dict | None = None
    confirmation_conditions: dict | None = None
    invalidation_conditions: dict | None = None
    stop_loss_percent: Decimal = Field(default=Decimal("2"), gt=0, le=100)
    take_profit_percent: Decimal = Field(default=Decimal("4"), gt=0, le=100)
    cooldown_seconds: int = Field(default=60, ge=1, le=86_400)
    signal_expiration_seconds: int = Field(default=900, ge=10, le=604_800)
    fast_period: int | None = Field(default=None, ge=2, le=500)
    slow_period: int | None = Field(default=None, ge=3, le=1000)


class DuplicateStrategyRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)


def _strategy_definition(request: StrategyRecordRequest) -> dict:
    try:
        if request.entry_conditions is not None:
            validate_expression(request.entry_conditions)
        elif (
            request.fast_period is None
            or request.slow_period is None
            or request.fast_period >= request.slow_period
        ):
            raise ValueError("Provide valid entry_conditions or fast_period below slow_period")
        if request.confirmation_conditions is not None:
            validate_expression(request.confirmation_conditions)
        if request.invalidation_conditions is not None:
            validate_expression(request.invalidation_conditions)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    return {
        "symbol": request.symbol.upper(),
        "market": request.market,
        "timeframe": request.interval,
        "direction": request.direction,
        "entry_conditions": request.entry_conditions,
        "confirmation_conditions": request.confirmation_conditions,
        "invalidation_conditions": request.invalidation_conditions,
        "stop_loss_percent": str(request.stop_loss_percent),
        "take_profit_percent": str(request.take_profit_percent),
        "cooldown_seconds": request.cooldown_seconds,
        "signal_expiration_seconds": request.signal_expiration_seconds,
        "strategy_type": (
            "conditions" if request.entry_conditions is not None else "moving_average_crossover"
        ),
        "fast_period": request.fast_period,
        "slow_period": request.slow_period,
    }


async def _latest_version(db: AsyncSession, strategy_id: int) -> StrategyVersion | None:
    result = await db.execute(
        select(StrategyVersion)
        .where(StrategyVersion.strategy_id == strategy_id)
        .order_by(StrategyVersion.version.desc())
        .limit(1)
    )
    return result.scalar_one_or_none()


def _strategy_payload(strategy: Strategy, version: StrategyVersion | None) -> dict:
    return {
        "id": strategy.id,
        "name": strategy.name,
        "status": strategy.status,
        "version": version.version if version else None,
        "definition": version.definition if version else None,
        "created_at": strategy.created_at.isoformat(),
        "updated_at": strategy.updated_at.isoformat(),
    }


async def _owned_strategy(
    db: AsyncSession,
    owner_id: int,
    strategy_id: int,
) -> Strategy:
    result = await db.execute(
        select(Strategy).where(Strategy.id == strategy_id, Strategy.owner_id == owner_id)
    )
    strategy = result.scalar_one_or_none()
    if strategy is None:
        raise HTTPException(status_code=404, detail="Strategy not found")
    return strategy


@router.post("/backtest")
async def backtest(request: StrategyRequest) -> dict:
    if request.market not in ("spot", "futures"):
        raise HTTPException(status_code=422, detail="Unsupported market")
    if (
        request.start_time is not None
        and request.end_time is not None
        and request.start_time >= request.end_time
    ):
        raise HTTPException(status_code=422, detail="start_time must be earlier than end_time")
    base = settings.spot_rest_base if request.market == "spot" else settings.futures_rest_base
    path = "api/v3/klines" if request.market == "spot" else "fapi/v1/klines"
    params: dict[str, str | int] = {
        "symbol": request.symbol.upper(),
        "interval": request.interval,
        "limit": request.limit,
    }
    if request.start_time is not None:
        params["startTime"] = request.start_time
    if request.end_time is not None:
        params["endTime"] = request.end_time
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.get(
                f"{base}/{path}",
                params=params,
            )
            response.raise_for_status()
            klines = response.json()
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Binance historical klines unavailable") from exc

    if not isinstance(klines, list):
        raise HTTPException(status_code=502, detail="Invalid Binance historical kline response")
    timestamps: list[int] = []
    opens: list[Decimal] = []
    highs: list[Decimal] = []
    lows: list[Decimal] = []
    closes: list[Decimal] = []
    now_ms = int(datetime.now(UTC).timestamp() * 1000)
    try:
        for kline in klines:
            if not isinstance(kline, list) or len(kline) < 7:
                raise ValueError("Incomplete kline")
            open_time = int(kline[0])
            close_time = int(kline[6])
            if close_time >= now_ms:
                continue
            if request.start_time is not None and open_time < request.start_time:
                continue
            if request.end_time is not None and close_time > request.end_time:
                continue
            timestamp = open_time // 1000
            if timestamps and timestamp <= timestamps[-1]:
                raise ValueError("Kline timestamps must be strictly increasing")
            timestamps.append(timestamp)
            opens.append(Decimal(str(kline[1])))
            highs.append(Decimal(str(kline[2])))
            lows.append(Decimal(str(kline[3])))
            closes.append(Decimal(str(kline[4])))
    except (TypeError, ValueError, InvalidOperation) as exc:
        raise HTTPException(status_code=502, detail="Invalid Binance historical kline values") from exc

    definition = StrategyDefinition(
        name=request.name,
        fast_period=request.fast_period,
        slow_period=request.slow_period,
        stop_loss_percent=request.stop_loss_percent,
        take_profit_percent=request.take_profit_percent,
    )
    try:
        result = backtest_ma(
            timestamps,
            closes,
            definition,
            request.initial_capital,
            opens=opens,
            highs=highs,
            lows=lows,
            commission_rate=request.commission_rate,
            slippage_bps=request.slippage_bps,
            funding_rate_bps_per_8h=request.funding_rate_bps_per_8h,
            risk_percent=request.risk_percent,
            apply_funding=request.market == "futures",
            allow_short=request.market == "futures",
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    result["symbol"] = request.symbol.upper()
    result["market"] = request.market
    result["interval"] = request.interval
    result["source"] = "Binance public closed historical klines"
    result["data_availability"] = {
        "closed_candles": True,
        "history_truncated": len(klines) >= request.limit,
        "historical_executed_trades": False,
        "historical_footprint": False,
        "historical_order_book": False,
        "historical_liquidity_events": False,
        "funding_rate": (
            "user-specified estimate" if request.market == "futures" else "not applicable"
        ),
    }
    return result


class AIRequest(BaseModel):
    market: Literal["spot", "futures"]
    symbol: str = Field(min_length=3, max_length=32, pattern=r"^[A-Za-z0-9]+$")


@router.get("/strategies/templates")
async def strategy_templates() -> dict:
    return {
        "templates": [
            {
                "id": "orderflow-momentum",
                "name": "Order-flow momentum",
                "description": "Long signal when price change and synchronized book imbalance agree.",
                "direction": "long",
                "entry_conditions": {
                    "all": [
                        {"condition": {"metric": "price_change_percent", "operator": "gt", "value": "0.5"}},
                        {"condition": {"metric": "order_book_imbalance", "operator": "gt", "value": "0.15"}},
                    ]
                },
            },
            {
                "id": "delta-confirmation",
                "name": "Delta confirmation",
                "description": "Long signal when positive footprint delta confirms price strength.",
                "direction": "long",
                "entry_conditions": {
                    "all": [
                        {"condition": {"metric": "price_change_percent", "operator": "gt", "value": "0"}},
                        {"condition": {"metric": "delta_percent", "operator": "gt", "value": "10"}},
                    ]
                },
            },
        ]
    }


@router.post("/strategies", status_code=status.HTTP_201_CREATED)
async def create_strategy(
    request: StrategyRecordRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    strategy = Strategy(owner_id=user.id, name=request.name, status="disabled")
    db.add(strategy)
    await db.flush()
    version = StrategyVersion(
        strategy_id=strategy.id,
        version=1,
        definition=_strategy_definition(request),
    )
    db.add(version)
    await db.commit()
    await db.refresh(strategy)
    return _strategy_payload(strategy, version)


@router.get("/strategies")
async def list_strategies(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    latest = (
        select(
            StrategyVersion.strategy_id.label("strategy_id"),
            func.max(StrategyVersion.version).label("version"),
        )
        .group_by(StrategyVersion.strategy_id)
        .subquery()
    )
    result = await db.execute(
        select(Strategy, StrategyVersion)
        .outerjoin(latest, latest.c.strategy_id == Strategy.id)
        .outerjoin(
            StrategyVersion,
            (StrategyVersion.strategy_id == Strategy.id)
            & (StrategyVersion.version == latest.c.version),
        )
        .where(Strategy.owner_id == user.id)
        .order_by(Strategy.updated_at.desc(), Strategy.id.desc())
    )
    return {
        "strategies": [
            _strategy_payload(strategy, version)
            for strategy, version in result.all()
        ]
    }


@router.put("/strategies/{strategy_id}")
async def update_strategy(
    strategy_id: int,
    request: StrategyRecordRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    strategy = await _owned_strategy(db, user.id, strategy_id)
    latest = await _latest_version(db, strategy.id)
    strategy.name = request.name
    strategy.updated_at = datetime.now(UTC)
    version = StrategyVersion(
        strategy_id=strategy.id,
        version=(latest.version + 1) if latest else 1,
        definition=_strategy_definition(request),
    )
    db.add(version)
    await db.commit()
    await db.refresh(strategy)
    return _strategy_payload(strategy, version)


@router.get("/strategies/{strategy_id}/versions")
async def strategy_versions(
    strategy_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    strategy = await _owned_strategy(db, user.id, strategy_id)
    result = await db.execute(
        select(StrategyVersion)
        .where(StrategyVersion.strategy_id == strategy.id)
        .order_by(StrategyVersion.version.desc())
    )
    return {
        "versions": [
            {
                "version": version.version,
                "definition": version.definition,
                "created_at": version.created_at.isoformat(),
            }
            for version in result.scalars()
        ]
    }


@router.post("/strategies/{strategy_id}/duplicate", status_code=status.HTTP_201_CREATED)
async def duplicate_strategy(
    strategy_id: int,
    request: DuplicateStrategyRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    original = await _owned_strategy(db, user.id, strategy_id)
    latest = await _latest_version(db, original.id)
    if latest is None:
        raise HTTPException(status_code=409, detail="Strategy has no definition to duplicate")
    duplicate = Strategy(
        owner_id=user.id,
        name=request.name or f"{original.name} copy",
        status="disabled",
    )
    db.add(duplicate)
    await db.flush()
    version = StrategyVersion(
        strategy_id=duplicate.id,
        version=1,
        definition=dict(latest.definition),
    )
    db.add(version)
    await db.commit()
    await db.refresh(duplicate)
    return _strategy_payload(duplicate, version)


@router.post("/strategies/{strategy_id}/enable")
async def enable_strategy(
    strategy_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    strategy = await _owned_strategy(db, user.id, strategy_id)
    latest = await _latest_version(db, strategy.id)
    if latest is None or latest.definition.get("entry_conditions") is None:
        raise HTTPException(
            status_code=422,
            detail="An event-driven strategy needs supported entry conditions before enabling",
        )
    strategy.status = "enabled"
    strategy.updated_at = datetime.now(UTC)
    await db.commit()
    return _strategy_payload(strategy, latest)


@router.post("/strategies/{strategy_id}/disable")
async def disable_strategy(
    strategy_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    strategy = await _owned_strategy(db, user.id, strategy_id)
    strategy.status = "disabled"
    strategy.updated_at = datetime.now(UTC)
    await db.commit()
    return _strategy_payload(strategy, await _latest_version(db, strategy.id))


@router.delete("/strategies/{strategy_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_strategy(
    strategy_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    strategy = await _owned_strategy(db, user.id, strategy_id)
    versions_result = await db.execute(
        select(StrategyVersion).where(StrategyVersion.strategy_id == strategy.id)
    )
    versions = versions_result.scalars().all()
    version_ids = [version.id for version in versions]
    if version_ids:
        signals_result = await db.execute(
            select(StrategySignal).where(StrategySignal.strategy_version_id.in_(version_ids))
        )
        for signal in signals_result.scalars():
            await db.delete(signal)
    for version in versions:
        await db.delete(version)
    await db.delete(strategy)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/signals")
async def list_signals(
    market: Literal["spot", "futures"] | None = None,
    symbol: str | None = Query(default=None, min_length=3, max_length=32),
    signal_status: Literal["provisional", "confirmed", "invalidated", "expired"] | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    statement = (
        select(StrategySignal)
        .join(StrategyVersion, StrategySignal.strategy_version_id == StrategyVersion.id)
        .join(Strategy, StrategyVersion.strategy_id == Strategy.id)
        .join(Symbol, StrategySignal.symbol_id == Symbol.id)
        .where(Strategy.owner_id == user.id)
        .order_by(StrategySignal.created_at.desc())
        .limit(limit)
    )
    if market:
        statement = statement.where(Symbol.market == market)
    if symbol:
        statement = statement.where(Symbol.symbol == symbol.upper())
    result = await db.execute(statement)
    signals = result.scalars().all()
    now = datetime.now(UTC)
    expired = False
    for signal in signals:
        expires_at = signal.expires_at
        if expires_at and expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=UTC)
        if (
            expires_at
            and expires_at <= now
            and signal.status in {"provisional", "confirmed"}
        ):
            signal.status = "expired"
            signal.payload = {**signal.payload, "status": "expired"}
            signal.updated_at = now
            expired = True
    if expired:
        await db.commit()
    matching = [
        signal.payload
        for signal in signals
        if signal_status is None or signal.status == signal_status
    ]
    return {"signals": matching}


@router.post("/ai/analyze")
async def ai_analyze(request: AIRequest) -> dict:
    ticker = await market_service.fetch_ticker(request.market, request.symbol.upper())
    flow = order_flow_service.snapshot_for(request.market, request.symbol.upper())
    analytics = flow["analytics"]
    total_volume = Decimal(analytics["cumulative_volume"])
    cvd = Decimal(analytics["cvd"])
    result = analyze_market(
        MarketFeatures(
            price_change_percent=Decimal(ticker["price_change_percent"]),
            delta_ratio=cvd / total_volume if total_volume > 0 else None,
            imbalance=(
                Decimal(str(flow["book"]["imbalance"]))
                if flow["book"]["synced"]
                else None
            ),
        )
    )
    result["market"] = request.market
    result["symbol"] = ticker["symbol"]
    result["timestamp_utc"] = datetime.now(UTC).isoformat()
    result["data_quality"] = {
        "status": (
            "complete"
            if total_volume > 0 and flow["book"]["synced"]
            else "partial"
        ),
        "order_book_synced": flow["book"]["synced"],
        "trade_count": analytics["trade_count"],
        "source": "live Binance public REST and WebSocket data",
    }
    return result
