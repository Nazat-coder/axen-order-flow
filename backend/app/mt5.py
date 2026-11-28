from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Protocol


SUPPORTED_TIMEFRAMES = {
    "M1", "M2", "M3", "M4", "M5", "M6", "M10", "M12", "M15", "M20",
    "M30", "H1", "H2", "H3", "H4", "H6", "H8", "H12",
    "D1", "W1", "MN1",
}


class ReadOnlyMarketDataProvider(Protocol):
    def connect(self) -> dict: ...
    def disconnect(self) -> dict: ...
    def health(self) -> dict: ...
    def get_symbols(self) -> list[dict]: ...
    def get_symbol_info(self, symbol: str) -> dict: ...
    def get_historical_ticks(
        self,
        symbol: str,
        start: datetime,
        end: datetime,
    ) -> list[dict]: ...
    def get_historical_bars(
        self,
        symbol: str,
        timeframe: str,
        start: datetime,
        end: datetime,
    ) -> list[dict]: ...
    def subscribe_ticks(self, symbols: list[str]) -> dict: ...
    def unsubscribe_ticks(self, symbols: list[str]) -> dict: ...
    def subscribe_depth(self, symbol: str) -> dict: ...
    def unsubscribe_depth(self, symbol: str) -> dict: ...


def utc_datetime(value: datetime | str | int) -> datetime:
    if isinstance(value, int):
        parsed = datetime.fromtimestamp(value, tz=UTC)
    elif isinstance(value, datetime):
        parsed = value
    else:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def finite_decimal(value: object) -> Decimal:
    try:
        parsed = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("Invalid numeric market-data value") from exc
    if not parsed.is_finite():
        raise ValueError("Market-data values must be finite")
    return parsed


def validate_tick(payload: dict) -> dict:
    bid = finite_decimal(payload["bid"])
    ask = finite_decimal(payload["ask"])
    if bid <= 0 or ask <= 0:
        raise ValueError("Bid and ask must be positive")
    if ask < bid:
        raise ValueError("Ask must not be lower than bid")
    last = finite_decimal(payload["last"]) if payload.get("last") is not None else None
    if last is not None and last < 0:
        raise ValueError("Last price must not be negative")
    return {
        **payload,
        "bid": bid,
        "ask": ask,
        "last": last,
        "source_timestamp": utc_datetime(payload["source_timestamp"]),
    }


def validate_bar(payload: dict) -> dict:
    timeframe = str(payload["timeframe"]).upper()
    if timeframe not in SUPPORTED_TIMEFRAMES:
        raise ValueError("Unsupported MT5 timeframe")
    prices = {
        name: finite_decimal(payload[name])
        for name in ("open", "high", "low", "close")
    }
    if any(price <= 0 for price in prices.values()):
        raise ValueError("Candlestick prices must be positive")
    if prices["high"] < max(prices["open"], prices["close"], prices["low"]):
        raise ValueError("High must cover candle values")
    if prices["low"] > min(prices["open"], prices["close"], prices["high"]):
        raise ValueError("Low must cover candle values")
    return {
        **payload,
        **prices,
        "timeframe": timeframe,
        "tick_volume": max(0, int(payload.get("tick_volume", 0))),
        "source_timestamp": utc_datetime(payload["source_timestamp"]),
    }


class MT5ProviderBase:
    broker_id: str

    def __init__(self, terminal_id: str, broker_id: str) -> None:
        self.terminal_id = terminal_id
        self.broker_id = broker_id

    def connect(self) -> dict:
        return {"broker_id": self.broker_id, "terminal_id": self.terminal_id, "status": "terminal_required"}

    def disconnect(self) -> dict:
        return {"broker_id": self.broker_id, "terminal_id": self.terminal_id, "status": "disconnected"}


class VantageMT5Provider(MT5ProviderBase):
    broker_id = "vantage"

    def __init__(self, terminal_id: str) -> None:
        super().__init__(terminal_id, self.broker_id)


class ExnessMT5Provider(MT5ProviderBase):
    broker_id = "exness"

    def __init__(self, terminal_id: str) -> None:
        super().__init__(terminal_id, self.broker_id)
