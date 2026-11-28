from datetime import UTC, datetime

import pytest

from app.mt5 import (
    ExnessMT5Provider,
    SUPPORTED_TIMEFRAMES,
    VantageMT5Provider,
    utc_datetime,
    validate_bar,
    validate_tick,
)
from app.routers.mt5 import _archive_event


def test_mt5_tick_normalization_rejects_invalid_quotes() -> None:
    timestamp = datetime(2026, 1, 1, tzinfo=UTC)
    tick = validate_tick({
        "bid": "123.45",
        "ask": "123.55",
        "last": None,
        "source_timestamp": timestamp,
    })
    assert tick["bid"].as_tuple().digits == (1, 2, 3, 4, 5)
    assert utc_datetime(timestamp).tzinfo == UTC
    with pytest.raises(ValueError, match="Ask"):
        validate_tick({
            "bid": "123.55",
            "ask": "123.45",
            "last": None,
            "source_timestamp": timestamp,
        })


def test_mt5_bar_normalization_and_supported_timeframes() -> None:
    timestamp = datetime(2026, 1, 1, tzinfo=UTC)
    bar = validate_bar({
        "open": "100",
        "high": "105",
        "low": "99",
        "close": "104",
        "tick_volume": 250,
        "timeframe": "m15",
        "source_timestamp": timestamp,
    })
    assert bar["timeframe"] == "M15"
    assert bar["tick_volume"] == 250
    assert "M1" in SUPPORTED_TIMEFRAMES
    assert "MN1" in SUPPORTED_TIMEFRAMES
    with pytest.raises(ValueError, match="High"):
        validate_bar({
            "open": "100",
            "high": "101",
            "low": "99",
            "close": "104",
            "tick_volume": 250,
            "timeframe": "H1",
            "source_timestamp": timestamp,
        })


def test_mt5_providers_are_isolated_and_read_only() -> None:
    vantage = VantageMT5Provider("vantage-terminal")
    exness = ExnessMT5Provider("exness-terminal")
    assert vantage.broker_id == "vantage"
    assert exness.broker_id == "exness"
    assert vantage.connect()["status"] == "terminal_required"
    assert exness.disconnect()["status"] == "disconnected"
    forbidden_names = {"order_send", "buy", "sell", "position_modify", "account_trade"}
    public_api = set(dir(vantage)) | set(dir(exness))
    assert public_api.isdisjoint(forbidden_names)


def test_mt5_archive_envelope_preserves_broker_volume_semantics() -> None:
    event = _archive_event(
        provider="exness",
        connection_id="connection-1",
        broker_symbol="xauusd",
        event_type="mt5_tick",
        source_timestamp=datetime(2026, 1, 1, tzinfo=UTC),
        payload={"bid": "2000.1", "ask": "2000.2", "tick_volume": 4},
    )

    assert event.provider == "exness"
    assert event.market == "cfd"
    assert event.symbol == "XAUUSD"
    assert event.event_type == "mt5_tick"
    assert event.payload["volume_semantics"] == "broker_tick_or_real_volume"
