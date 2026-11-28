from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Literal


Market = Literal["spot", "futures"]


class BinanceNormalizationError(ValueError):
    pass


def decimal_value(value: object, field: str) -> Decimal:
    try:
        return Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise BinanceNormalizationError(f"Invalid numeric field: {field}") from exc


def normalize_spot_ticker(payload: dict) -> dict:
    try:
        return {
            "market": "spot",
            "symbol": str(payload["symbol"]).upper(),
            "last_price": decimal_value(payload["lastPrice"], "lastPrice"),
            "bid": decimal_value(payload.get("bidPrice", 0), "bidPrice"),
            "ask": decimal_value(payload.get("askPrice", 0), "askPrice"),
            "high": decimal_value(payload["highPrice"], "highPrice"),
            "low": decimal_value(payload["lowPrice"], "lowPrice"),
            "base_volume": decimal_value(payload["volume"], "volume"),
            "quote_volume": decimal_value(payload["quoteVolume"], "quoteVolume"),
            "price_change": decimal_value(payload["priceChange"], "priceChange"),
            "price_change_percent": decimal_value(payload["priceChangePercent"], "priceChangePercent"),
            "trade_count": int(payload["count"]),
            "timestamp": datetime.now(UTC),
        }
    except KeyError as exc:
        raise BinanceNormalizationError(f"Missing field: {exc.args[0]}") from exc


def normalize_futures_ticker(payload: dict) -> dict:
    try:
        return {
            "market": "futures",
            "symbol": str(payload["symbol"]).upper(),
            "last_price": decimal_value(payload["lastPrice"], "lastPrice"),
            "bid": decimal_value(payload.get("bidPrice", 0), "bidPrice"),
            "ask": decimal_value(payload.get("askPrice", 0), "askPrice"),
            "high": decimal_value(payload["highPrice"], "highPrice"),
            "low": decimal_value(payload["lowPrice"], "lowPrice"),
            "base_volume": decimal_value(payload["volume"], "volume"),
            "quote_volume": decimal_value(payload["quoteVolume"], "quoteVolume"),
            "price_change": decimal_value(payload["priceChange"], "priceChange"),
            "price_change_percent": decimal_value(payload["priceChangePercent"], "priceChangePercent"),
            "trade_count": int(payload.get("count", 0)),
            "timestamp": datetime.now(UTC),
        }
    except KeyError as exc:
        raise BinanceNormalizationError(f"Missing field: {exc.args[0]}") from exc


def normalize_spot_ws(payload: dict) -> dict:
    try:
        return {
            "market": "spot",
            "symbol": str(payload["s"]).upper(),
            "last_price": decimal_value(payload["c"], "c"),
            "bid": decimal_value(payload["b"], "b"),
            "ask": decimal_value(payload["a"], "a"),
            "high": decimal_value(payload["h"], "h"),
            "low": decimal_value(payload["l"], "l"),
            "base_volume": decimal_value(payload["v"], "v"),
            "quote_volume": decimal_value(payload["q"], "q"),
            "price_change": decimal_value(payload["p"], "p"),
            "price_change_percent": decimal_value(payload["P"], "P"),
            "trade_count": int(payload["n"]),
            "timestamp": datetime.fromtimestamp(int(payload["E"]) / 1000, tz=UTC),
        }
    except (KeyError, ValueError, OverflowError) as exc:
        raise BinanceNormalizationError("Invalid Spot ticker WebSocket payload") from exc


def normalize_futures_ws(payload: dict) -> dict:
    try:
        return {
            "market": "futures",
            "symbol": str(payload["s"]).upper(),
            "last_price": decimal_value(payload["c"], "c"),
            "bid": decimal_value(payload["b"], "b"),
            "ask": decimal_value(payload["a"], "a"),
            "high": decimal_value(payload["h"], "h"),
            "low": decimal_value(payload["l"], "l"),
            "base_volume": decimal_value(payload["v"], "v"),
            "quote_volume": decimal_value(payload["q"], "q"),
            "price_change": decimal_value(payload["p"], "p"),
            "price_change_percent": decimal_value(payload["P"], "P"),
            "trade_count": int(payload.get("n", 0)),
            "timestamp": datetime.fromtimestamp(int(payload["E"]) / 1000, tz=UTC),
        }
    except (KeyError, ValueError, OverflowError) as exc:
        raise BinanceNormalizationError("Invalid Futures ticker WebSocket payload") from exc
