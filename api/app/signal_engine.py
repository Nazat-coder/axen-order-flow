import hashlib
import logging
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from app.database import SessionLocal
from app.models import Strategy, StrategySignal, StrategyVersion, Symbol
from app.strategy_conditions import evaluate_expression, extract_live_metrics

logger = logging.getLogger(__name__)


class SignalEngine:
    def __init__(self) -> None:
        self.previous_metrics: dict[tuple[int, str, str], dict[str, Decimal]] = {}
        self.last_evaluated: dict[tuple[str, str], float] = {}
        self.active_strategies: list[tuple[int, int, int, dict]] = []
        self.last_strategy_refresh = 0.0

    async def on_market_update(
        self,
        ticker: dict,
        order_flow: dict | Callable[[], dict],
    ) -> None:
        market = ticker["market"]
        symbol = ticker["symbol"]
        key = (market, symbol)
        now_monotonic = time.monotonic()
        if now_monotonic - self.last_evaluated.get(key, 0) < 1:
            return
        self.last_evaluated[key] = now_monotonic
        try:
            await self._evaluate(ticker, order_flow)
        except (SQLAlchemyError, ValueError, KeyError, TypeError):
            logger.exception("Signal evaluation failed for %s %s", market, symbol)

    async def _evaluate(
        self,
        ticker: dict,
        order_flow: dict | Callable[[], dict],
    ) -> None:
        market = ticker["market"]
        symbol_text = ticker["symbol"].upper()
        now = datetime.now(UTC)
        async with SessionLocal() as db:
            strategies = await self._enabled_strategies(db)
            strategies = [
                strategy
                for strategy in strategies
                if strategy[3].get("market") == market
                and strategy[3].get("symbol") == symbol_text
                and strategy[3].get("entry_conditions")
            ]
            if not strategies:
                return
            if callable(order_flow):
                order_flow = order_flow()
            metrics = extract_live_metrics(ticker, order_flow)
            for strategy_id, version_id, version_number, definition in strategies:
                memory_key = (version_id, market, symbol_text)
                previous = self.previous_metrics.get(memory_key)
                self.previous_metrics[memory_key] = metrics.copy()
                symbol = await self._get_symbol(db, market, symbol_text)
                active_result = await db.execute(
                    select(StrategySignal).where(
                        StrategySignal.strategy_version_id == version_id,
                        StrategySignal.symbol_id == symbol.id,
                        StrategySignal.status.in_(("provisional", "confirmed")),
                    )
                )
                invalidation_expression = definition.get("invalidation_conditions")
                for active_signal in active_result.scalars():
                    expires_at = active_signal.expires_at
                    if expires_at and expires_at.tzinfo is None:
                        expires_at = expires_at.replace(tzinfo=UTC)
                    if expires_at and expires_at <= now:
                        active_signal.status = "expired"
                        active_signal.payload = {
                            **active_signal.payload,
                            "status": "expired",
                        }
                        active_signal.updated_at = now
                    elif invalidation_expression:
                        invalidation = evaluate_expression(
                            invalidation_expression,
                            metrics,
                            previous,
                        )
                        if invalidation.matched and not invalidation.missing_metrics:
                            active_signal.status = "invalidated"
                            active_signal.payload = {
                                **active_signal.payload,
                                "status": "invalidated",
                                "invalidation_evidence": list(invalidation.evidence),
                            }
                            active_signal.updated_at = now
                trigger = evaluate_expression(
                    definition["entry_conditions"],
                    metrics,
                    previous,
                )
                if not trigger.matched or trigger.missing_metrics:
                    continue

                confirmation_expression = definition.get("confirmation_conditions")
                confirmation = (
                    evaluate_expression(confirmation_expression, metrics, previous)
                    if confirmation_expression
                    else None
                )
                status = (
                    "confirmed"
                    if confirmation is None
                    or (confirmation.matched and not confirmation.missing_metrics)
                    else "provisional"
                )
                direction = definition["direction"]
                cooldown = int(definition.get("cooldown_seconds", 60))
                bucket = int(now.timestamp()) // cooldown
                signal_id = str(uuid4())
                key = hashlib.sha256(
                    f"{version_id}:{market}:{symbol_text}:{direction}:{bucket}".encode()
                ).hexdigest()
                existing_result = await db.execute(
                    select(StrategySignal).where(StrategySignal.idempotency_key == key)
                )
                existing = existing_result.scalar_one_or_none()
                payload = self._payload(
                    strategy_id,
                    version_number,
                    market,
                    symbol_text,
                    direction,
                    ticker,
                    definition,
                    trigger.evidence,
                    confirmation.evidence if confirmation else (),
                    status,
                    "complete" if not (confirmation and confirmation.missing_metrics) else "incomplete",
                    now,
                    signal_id,
                )
                if existing:
                    if existing.status == "provisional" and status == "confirmed":
                        existing.status = "confirmed"
                        payload["signal_id"] = existing.signal_id
                        existing.payload = payload
                        existing.updated_at = now
                    continue
                signal = StrategySignal(
                    strategy_version_id=version_id,
                    symbol_id=symbol.id,
                    signal=direction,
                    strength=Decimal("1") if status == "confirmed" else Decimal("0.5"),
                    idempotency_key=key,
                    signal_id=signal_id,
                    status=status,
                    payload=payload,
                    expires_at=now
                    + timedelta(seconds=int(definition.get("signal_expiration_seconds", 900))),
                )
                db.add(signal)
            await db.commit()

    async def _enabled_strategies(self, db) -> list[tuple[int, int, int, dict]]:
        now = time.monotonic()
        if now - self.last_strategy_refresh < 5:
            return self.active_strategies
        latest_version = (
            select(
                StrategyVersion.strategy_id.label("strategy_id"),
                func.max(StrategyVersion.version).label("version"),
            )
            .group_by(StrategyVersion.strategy_id)
            .subquery()
        )
        result = await db.execute(
            select(Strategy.id, StrategyVersion.id, StrategyVersion.version, StrategyVersion.definition)
            .join(StrategyVersion, StrategyVersion.strategy_id == Strategy.id)
            .join(
                latest_version,
                (latest_version.c.strategy_id == Strategy.id)
                & (latest_version.c.version == StrategyVersion.version),
            )
            .where(Strategy.status == "enabled")
        )
        self.active_strategies = [
            (strategy_id, version_id, version, definition)
            for strategy_id, version_id, version, definition in result.all()
        ]
        self.last_strategy_refresh = now
        return self.active_strategies

    @staticmethod
    async def _get_symbol(db, market: str, symbol_text: str) -> Symbol:
        result = await db.execute(
            select(Symbol).where(
                Symbol.exchange == "BINANCE",
                Symbol.market == market,
                Symbol.symbol == symbol_text,
            )
        )
        symbol = result.scalar_one_or_none()
        if symbol is None:
            quote_asset = "USDT" if symbol_text.endswith("USDT") else ""
            base_asset = symbol_text[:-4] if quote_asset else symbol_text
            symbol = Symbol(
                exchange="BINANCE",
                market=market,
                symbol=symbol_text,
                base_asset=base_asset,
                quote_asset=quote_asset,
            )
            db.add(symbol)
            await db.flush()
        return symbol

    @staticmethod
    def _payload(
        strategy_id: int,
        version: int,
        market: str,
        symbol: str,
        direction: str,
        ticker: dict,
        definition: dict,
        trigger_conditions: tuple[dict, ...],
        confirmation_conditions: tuple[dict, ...],
        signal_status: str,
        data_quality: str,
        timestamp: datetime,
        signal_id: str,
    ) -> dict:
        entry = Decimal(str(ticker["last_price"]))
        stop = Decimal(str(definition["stop_loss_percent"])) / Decimal("100")
        target = Decimal(str(definition["take_profit_percent"])) / Decimal("100")
        if direction == "long":
            stop_reference = entry * (Decimal("1") - stop)
            target_reference = entry * (Decimal("1") + target)
        else:
            stop_reference = entry * (Decimal("1") + stop)
            target_reference = entry * (Decimal("1") - target)
        return {
            "signal_id": signal_id,
            "symbol": symbol,
            "exchange": "BINANCE",
            "market_type": market,
            "direction": direction,
            "strategy_id": strategy_id,
            "strategy_version": version,
            "timestamp": timestamp.isoformat(),
            "expires_at": (
                timestamp
                + timedelta(seconds=int(definition.get("signal_expiration_seconds", 900)))
            ).isoformat(),
            "entry_reference": str(entry),
            "stop_loss_reference": str(stop_reference),
            "take_profit_reference": str(target_reference),
            "trigger_conditions": list(trigger_conditions),
            "confirmation_conditions": list(confirmation_conditions),
            "invalidation_conditions": definition.get("invalidation_conditions"),
            "signal_quality_score": "1" if signal_status == "confirmed" else "0.5",
            "data_quality_status": data_quality,
            "status": signal_status,
            "execution_mode": "signal_only",
        }


signal_engine = SignalEngine()
