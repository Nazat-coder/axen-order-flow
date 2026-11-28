import time
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Literal
from uuid import uuid4

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db
from app.dependencies import get_current_user
from app.market import Market
from app.models import (
    AuditLog,
    PaperAccount,
    PaperOrder,
    PaperPosition,
    RiskEvent,
    TradingControl,
    User,
)
from app.routers.market import service as market_service
from app.trading import SymbolFilters


router = APIRouter(prefix="/api/v1/trading", tags=["paper trading"])
settings = get_settings()
filter_cache: dict[tuple[str, str], tuple[float, SymbolFilters]] = {}


class PaperOrderRequest(BaseModel):
    market: Market
    symbol: str = Field(min_length=3, max_length=32, pattern=r"^[A-Za-z0-9]+$")
    side: Literal["BUY", "SELL"]
    quantity: Decimal = Field(gt=0)
    client_order_id: str | None = Field(default=None, min_length=1, max_length=36)


class KillSwitchRequest(BaseModel):
    enabled: bool


async def symbol_filters(market: Market, symbol: str) -> SymbolFilters:
    key = (market, symbol)
    cached = filter_cache.get(key)
    if cached and time.monotonic() - cached[0] < 300:
        return cached[1]
    base = settings.spot_rest_base if market == "spot" else settings.futures_rest_base
    path = "api/v3/exchangeInfo" if market == "spot" else "fapi/v1/exchangeInfo"
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(f"{base}/{path}", params={"symbol": symbol})
        if response.status_code >= 400:
            raise HTTPException(
                status_code=502,
                detail=f"Binance exchange filters returned HTTP {response.status_code}",
            )
        filters = SymbolFilters.from_exchange_info(response.json())
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Binance exchange filters unavailable") from exc
    except (ValueError, InvalidOperation) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    filter_cache[key] = (time.monotonic(), filters)
    return filters


def _order_payload(order: PaperOrder) -> dict:
    return {
        "id": order.id,
        "client_order_id": order.client_order_id,
        "market": order.market,
        "symbol": order.symbol,
        "side": order.side,
        "type": "MARKET",
        "quantity": str(order.quantity),
        "fill_price": str(order.fill_price),
        "fee": str(order.fee),
        "realized_pnl": str(order.realized_pnl),
        "status": order.status,
        "created_at": order.created_at.isoformat(),
        "execution_mode": "paper",
    }


async def _reject(
    db: AsyncSession,
    user_id: int,
    code: str,
    message: str,
    status_code: int = status.HTTP_422_UNPROCESSABLE_CONTENT,
) -> None:
    db.add(RiskEvent(user_id=user_id, code=code, message=message))
    await db.commit()
    raise HTTPException(status_code=status_code, detail=message)


async def _account(db: AsyncSession, user_id: int) -> PaperAccount:
    result = await db.execute(
        select(PaperAccount).where(PaperAccount.user_id == user_id).with_for_update()
    )
    account = result.scalar_one_or_none()
    if account is None:
        account = PaperAccount(user_id=user_id, balance=settings.paper_initial_balance)
        db.add(account)
        await db.flush()
    return account


@router.get("/risk")
async def risk_status(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    control_result = await db.execute(select(TradingControl).where(TradingControl.id == 1))
    control = control_result.scalar_one_or_none()
    positions_result = await db.execute(
        select(PaperPosition).where(
            PaperPosition.user_id == user.id,
            PaperPosition.quantity != 0,
        )
    )
    positions = positions_result.scalars().all()
    today = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    orders_result = await db.execute(
        select(PaperOrder).where(
            PaperOrder.user_id == user.id,
            PaperOrder.created_at >= today,
        )
    )
    daily_net = sum(
        (order.realized_pnl - order.fee for order in orders_result.scalars()),
        Decimal("0"),
    )
    return {
        "execution_mode": "paper",
        "paper_trading_enabled": settings.paper_trading_enabled,
        "live_trading_enabled": settings.live_trading_enabled,
        "kill_switch_enabled": bool(control and control.kill_switch_enabled),
        "limits": {
            "max_order_notional": str(settings.max_order_notional),
            "max_daily_loss": str(settings.max_daily_loss),
            "max_open_positions": settings.max_open_positions,
            "fee_rate": str(settings.paper_fee_rate),
            "futures_initial_margin_rate": str(settings.futures_initial_margin_rate),
        },
        "open_positions": len(positions),
        "daily_net_realized_pnl": str(daily_net),
        "daily_loss_limit_reached": daily_net <= -settings.max_daily_loss,
    }


@router.post("/risk/kill-switch")
async def set_kill_switch(
    request: KillSwitchRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if not request.enabled and user.role.name not in {"admin", "operator"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators or operators may disable the global kill switch",
        )
    result = await db.execute(
        select(TradingControl).where(TradingControl.id == 1).with_for_update()
    )
    control = result.scalar_one_or_none()
    if control is None:
        control = TradingControl(id=1, kill_switch_enabled=request.enabled)
        db.add(control)
    else:
        control.kill_switch_enabled = request.enabled
    control.updated_at = datetime.now(UTC)
    db.add(
        AuditLog(
            user_id=user.id,
            action="trading.kill_switch",
            resource="paper_trading",
            audit_metadata={"enabled": request.enabled},
        )
    )
    await db.commit()
    return {"kill_switch_enabled": control.kill_switch_enabled, "execution_mode": "paper"}


@router.post("/paper/orders", status_code=status.HTTP_201_CREATED)
async def submit_paper_order(
    request: PaperOrderRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if not settings.paper_trading_enabled:
        raise HTTPException(status_code=503, detail="Paper trading is disabled")
    symbol = request.symbol.upper()
    client_order_id = request.client_order_id or str(uuid4())
    previous_result = await db.execute(
        select(PaperOrder).where(
            PaperOrder.user_id == user.id,
            PaperOrder.client_order_id == client_order_id,
        )
    )
    previous = previous_result.scalar_one_or_none()
    if previous is not None:
        matches = {
            "market": previous.market == request.market,
            "symbol": previous.symbol == symbol,
            "side": previous.side == request.side,
            "quantity": Decimal(str(previous.quantity)).quantize(
                Decimal(1).scaleb(request.quantity.as_tuple().exponent)
            ) == request.quantity,
        }
        same_request = all(matches.values())
        if not same_request:
            raise HTTPException(status_code=409, detail="Client order ID was already used")
        return _order_payload(previous)

    control_result = await db.execute(select(TradingControl).where(TradingControl.id == 1))
    control = control_result.scalar_one_or_none()
    if control and control.kill_switch_enabled:
        await _reject(db, user.id, "KILL_SWITCH", "Trading kill switch is enabled", 423)

    try:
        filters = await symbol_filters(request.market, symbol)
        ticker = await market_service.fetch_ticker(request.market, symbol)
        price = Decimal(ticker["last_price"])
        filters.validate_market_order(request.quantity, price)
    except ValueError as exc:
        await _reject(db, user.id, "EXCHANGE_FILTER", str(exc))
    except HTTPException as exc:
        await _reject(
            db,
            user.id,
            "EXCHANGE_DATA_UNAVAILABLE",
            str(exc.detail),
            exc.status_code,
        )

    quantity = request.quantity
    notional = quantity * price
    if notional > settings.max_order_notional:
        await _reject(db, user.id, "ORDER_NOTIONAL_LIMIT", "Order exceeds max notional")

    positions_result = await db.execute(
        select(PaperPosition).where(PaperPosition.user_id == user.id).with_for_update()
    )
    positions = positions_result.scalars().all()
    position = next(
        (
            item
            for item in positions
            if item.market == request.market and item.symbol == symbol
        ),
        None,
    )
    open_positions = sum(item.quantity != 0 for item in positions)
    if (position is None or position.quantity == 0) and open_positions >= settings.max_open_positions:
        await _reject(db, user.id, "POSITION_LIMIT", "Maximum open positions reached")

    side_sign = Decimal("1") if request.side == "BUY" else Decimal("-1")
    current_quantity = position.quantity if position else Decimal("0")
    resulting_quantity = current_quantity + side_sign * quantity
    if request.market == "spot" and resulting_quantity < 0:
        await _reject(db, user.id, "INSUFFICIENT_POSITION", "Spot sells cannot open short positions")

    projected_realized = Decimal("0")
    if position and current_quantity * side_sign < 0:
        closed_quantity = min(abs(current_quantity), quantity)
        projected_realized = closed_quantity * (price - position.entry_price) * (
            Decimal("1") if current_quantity > 0 else Decimal("-1")
        )
    elif position and request.market == "spot" and request.side == "SELL":
        projected_realized = (price - position.entry_price) * quantity

    daily_since = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    daily_result = await db.execute(
        select(PaperOrder).where(
            PaperOrder.user_id == user.id,
            PaperOrder.created_at >= daily_since,
        )
    )
    daily_net = sum(
        (item.realized_pnl - item.fee for item in daily_result.scalars()),
        Decimal("0"),
    )
    fee = notional * settings.paper_fee_rate
    if daily_net + projected_realized - fee <= -settings.max_daily_loss:
        await _reject(db, user.id, "DAILY_LOSS_LIMIT", "Daily loss limit reached")

    account = await _account(db, user.id)
    realized_pnl = Decimal("0")
    if request.market == "spot":
        if request.side == "BUY":
            required = notional + fee
            if account.balance < required:
                await _reject(db, user.id, "INSUFFICIENT_BALANCE", "Insufficient paper balance")
            account.balance -= required
            if position is None:
                position = PaperPosition(
                    user_id=user.id,
                    market=request.market,
                    symbol=symbol,
                    quantity=Decimal("0"),
                    entry_price=Decimal("0"),
                )
                db.add(position)
            position.entry_price = (
                (current_quantity * position.entry_price + quantity * price)
                / (current_quantity + quantity)
            )
        else:
            realized_pnl = (price - position.entry_price) * quantity
            account.balance += notional - fee
            position.realized_pnl += realized_pnl
    else:
        if position is None:
            position = PaperPosition(
                user_id=user.id,
                market=request.market,
                symbol=symbol,
                quantity=Decimal("0"),
                entry_price=Decimal("0"),
            )
            db.add(position)
        old_entry_price = position.entry_price
        margin_used = sum(
            (
                abs(item.quantity) * item.entry_price * settings.futures_initial_margin_rate
                for item in positions
                if item.market == "futures" and item.quantity != 0
            ),
            Decimal("0"),
        )
        old_margin = (
            abs(current_quantity) * old_entry_price * settings.futures_initial_margin_rate
        )
        if current_quantity == 0 or current_quantity * side_sign > 0:
            position.entry_price = (
                (abs(current_quantity) * position.entry_price + quantity * price)
                / (abs(current_quantity) + quantity)
            )
        else:
            closed_quantity = min(abs(current_quantity), quantity)
            realized_pnl = closed_quantity * (price - position.entry_price) * (
                Decimal("1") if current_quantity > 0 else Decimal("-1")
            )
            if abs(resulting_quantity) > 0 and current_quantity * resulting_quantity < 0:
                position.entry_price = price
            elif resulting_quantity == 0:
                position.entry_price = Decimal("0")
            position.realized_pnl += realized_pnl
        new_margin = (
            abs(resulting_quantity)
            * (position.entry_price or price)
            * settings.futures_initial_margin_rate
        )
        if account.balance + realized_pnl - fee < margin_used - old_margin + new_margin:
            await _reject(db, user.id, "INSUFFICIENT_MARGIN", "Insufficient paper futures margin")
        account.balance += realized_pnl - fee

    position.quantity = resulting_quantity
    position.updated_at = datetime.now(UTC)
    account.updated_at = datetime.now(UTC)
    order = PaperOrder(
        id=str(uuid4()),
        user_id=user.id,
        client_order_id=client_order_id,
        market=request.market,
        symbol=symbol,
        side=request.side,
        quantity=quantity,
        fill_price=price,
        fee=fee,
        realized_pnl=realized_pnl,
        status="filled",
    )
    db.add(order)
    db.add(
        AuditLog(
            user_id=user.id,
            action="trading.paper_order_filled",
            resource=order.id,
            audit_metadata={
                "market": request.market,
                "symbol": symbol,
                "side": request.side,
                "quantity": str(quantity),
                "fill_price": str(price),
            },
        )
    )
    await db.commit()
    await db.refresh(order)
    return _order_payload(order)


@router.get("/paper/orders")
async def list_paper_orders(
    limit: int = Query(default=100, ge=1, le=500),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    result = await db.execute(
        select(PaperOrder)
        .where(PaperOrder.user_id == user.id)
        .order_by(PaperOrder.created_at.desc())
        .limit(limit)
    )
    return {"orders": [_order_payload(order) for order in result.scalars()]}


@router.get("/paper/account")
async def paper_account(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    result = await db.execute(select(PaperAccount).where(PaperAccount.user_id == user.id))
    account = result.scalar_one_or_none()
    return {
        "balance": str(account.balance if account else settings.paper_initial_balance),
        "currency": "USDT",
        "execution_mode": "paper",
    }


@router.get("/paper/positions")
async def paper_positions(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    result = await db.execute(
        select(PaperPosition).where(
            PaperPosition.user_id == user.id,
            PaperPosition.quantity != 0,
        )
    )
    return {
        "positions": [
            {
                "market": item.market,
                "symbol": item.symbol,
                "quantity": str(item.quantity),
                "entry_price": str(item.entry_price),
                "realized_pnl": str(item.realized_pnl),
                "updated_at": item.updated_at.isoformat(),
            }
            for item in result.scalars()
        ]
    }


@router.post("/paper/reconcile")
async def reconcile_paper_positions(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    result = await db.execute(
        select(PaperOrder)
        .where(PaperOrder.user_id == user.id)
        .order_by(PaperOrder.created_at, PaperOrder.id)
    )
    rebuilt: dict[tuple[str, str], tuple[Decimal, Decimal, Decimal]] = {}
    for order in result.scalars():
        key = (order.market, order.symbol)
        quantity, entry, realized = rebuilt.get(
            key, (Decimal("0"), Decimal("0"), Decimal("0"))
        )
        delta = order.quantity if order.side == "BUY" else -order.quantity
        next_quantity = quantity + delta
        next_realized = realized + order.realized_pnl
        if order.market == "spot":
            if order.side == "BUY":
                entry = (
                    (quantity * entry + order.quantity * order.fill_price)
                    / next_quantity
                )
        elif quantity == 0 or quantity * delta > 0:
            entry = (
                (abs(quantity) * entry + order.quantity * order.fill_price)
                / (abs(quantity) + order.quantity)
            )
        elif next_quantity == 0:
            entry = Decimal("0")
        elif quantity * next_quantity < 0:
            entry = order.fill_price
        rebuilt[key] = (next_quantity, entry, next_realized)

    current_result = await db.execute(
        select(PaperPosition).where(PaperPosition.user_id == user.id)
    )
    current = {
        (item.market, item.symbol): item for item in current_result.scalars()
    }
    for key, values in rebuilt.items():
        quantity, entry, realized = values
        position = current.pop(key, None)
        if position is None:
            position = PaperPosition(user_id=user.id, market=key[0], symbol=key[1])
            db.add(position)
        position.quantity = quantity
        position.entry_price = entry
        position.realized_pnl = realized
        position.updated_at = datetime.now(UTC)
    for stale in current.values():
        await db.delete(stale)
    await db.commit()
    return {"status": "reconciled", "positions": len(rebuilt), "execution_mode": "paper"}
