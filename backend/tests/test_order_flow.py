from decimal import Decimal

import pytest

from app.order_flow import (
    OrderBookEngine,
    TradeAnalytics,
    apply_buffered_depth_updates,
    normalize_aggregate_trade,
)
from app import order_flow as order_flow_module
from app.liquidity import LiquidityHeatmap
from app.routers.order_flow import validate_symbol
from fastapi import HTTPException


def test_order_book_snapshot_and_diff() -> None:
    book = OrderBookEngine()
    book.initialize({
        "lastUpdateId": 100,
        "bids": [["100", "2"], ["99", "1"]],
        "asks": [["101", "3"], ["102", "1"]],
    })

    assert book.apply_diff({
        "U": 101,
        "u": 102,
        "b": [["100", "1"], ["98", "4"]],
        "a": [["101", "0"], ["103", "2"]],
    })
    snapshot = book.snapshot(10)
    assert snapshot["synced"] is True
    assert snapshot["lastUpdateId"] == 102
    assert snapshot["bids"][0] == ["100", "1"]
    assert snapshot["asks"][0] == ["102", "1"]


def test_order_book_gap_requires_resync() -> None:
    book = OrderBookEngine()
    book.initialize({"lastUpdateId": 100, "bids": [], "asks": []})
    assert book.apply_diff({"U": 103, "u": 104, "b": [], "a": []}) is False
    assert book.synced is False


def test_order_book_resyncs_when_retained_levels_exceed_limit(monkeypatch) -> None:
    monkeypatch.setattr(order_flow_module, "MAX_BOOK_LEVELS", 1)
    book = OrderBookEngine()
    book.initialize({"lastUpdateId": 100, "bids": [["100", "1"]], "asks": []})

    assert book.apply_diff({"U": 101, "u": 101, "b": [["99", "1"]], "a": []}) is False
    assert book.synced is False


def test_buffered_order_book_updates_bridge_snapshot_id() -> None:
    book = OrderBookEngine()
    book.initialize({"lastUpdateId": 100, "bids": [["100", "1"]], "asks": []})
    updates = [
        {"U": 99, "u": 100, "b": [], "a": []},
        {"U": 101, "u": 102, "b": [["100", "2"]], "a": []},
        {"U": 102, "u": 104, "b": [["99", "3"]], "a": []},
    ]

    assert apply_buffered_depth_updates(book, updates) is True
    snapshot = book.snapshot()
    assert snapshot["lastUpdateId"] == 104
    assert snapshot["bids"][:2] == [["100", "2"], ["99", "3"]]


def test_buffered_order_book_updates_reject_sequence_gap() -> None:
    book = OrderBookEngine()
    book.initialize({"lastUpdateId": 100, "bids": [], "asks": []})

    assert apply_buffered_depth_updates(
        book,
        [{"U": 103, "u": 104, "b": [], "a": []}],
    ) is False


def test_duplicate_aggregate_trade_is_rejected() -> None:
    analytics = TradeAnalytics(Decimal("1"))
    trade = {
        "id": 42,
        "price": "100",
        "quantity": "2",
        "buyer_aggressor": True,
        "timestamp_ms": 60_001,
        "timestamp": "2026-01-01T00:01:00.001+00:00",
    }
    assert analytics.add_trade(trade) is True
    assert analytics.add_trade(trade) is False
    snapshot = analytics.snapshot()
    assert snapshot["cvd"] == "2"
    assert snapshot["vwap"] == "100"
    assert snapshot["trade_count"] == 1
    assert snapshot["recent_trades"][0]["timestamp_ms"] == 60_001


def test_delta_cvd_vwap_footprint_and_volume_profile() -> None:
    analytics = TradeAnalytics(Decimal("10"))
    trades = [
        (1, "100", "2", True),
        (2, "110", "3", False),
        (3, "100", "5", True),
    ]
    for trade_id, price, quantity, buyer in trades:
        analytics.add_trade({
            "id": trade_id,
            "price": price,
            "quantity": quantity,
            "buyer_aggressor": buyer,
            "timestamp_ms": 60_000 + trade_id,
            "timestamp": "2026-01-01T00:01:00+00:00",
        })

    snapshot = analytics.snapshot()
    assert snapshot["cvd"] == "4"
    assert snapshot["vwap"] == "103"
    assert len(snapshot["footprint"]) == 1
    assert len(snapshot["volume_profile"]) == 2
    assert snapshot["poc"]["volume"] == "7"


def test_trade_analytics_bounds_history_and_volume_profile(monkeypatch) -> None:
    monkeypatch.setattr(order_flow_module, "MAX_FOOTPRINT_BARS", 2)
    monkeypatch.setattr(order_flow_module, "MAX_VOLUME_PROFILE_LEVELS", 2)
    analytics = TradeAnalytics(Decimal("1"))

    for trade_id, timestamp_ms, price in (
        (1, 60_000, "100"),
        (2, 120_000, "101"),
        (3, 180_000, "102"),
    ):
        analytics.add_trade({
            "id": trade_id,
            "price": price,
            "quantity": "1",
            "buyer_aggressor": True,
            "timestamp_ms": timestamp_ms,
            "timestamp": "2026-01-01T00:01:00+00:00",
        })

    snapshot = analytics.snapshot()
    assert len(analytics.footprint) == 2
    assert len(analytics.volume_profile) == 2
    assert snapshot["volume_profile_truncated"] is True
    assert [level["price"] for level in snapshot["volume_profile"]] == ["101", "102"]


def test_order_flow_symbol_allowlist_and_invalid_bin_size() -> None:
    assert validate_symbol("futures", "xauusdt") == "XAUUSDT"
    with pytest.raises(HTTPException) as error:
        validate_symbol("spot", "XAUUSDT")
    assert error.value.status_code == 422
    with pytest.raises(ValueError, match="positive finite"):
        TradeAnalytics(Decimal("0"))


@pytest.mark.parametrize(
    ("prices", "expected_levels", "expected_bin_size"),
    [
        (("3574.45", "3574.65"), ["3574.4", "3574.6"], Decimal("0.1")),
        (("0.50314", "0.50316"), ["0.50314", "0.50316"], Decimal("0.00001")),
    ],
)
def test_default_volume_profile_bins_adapt_to_price_precision(
    prices: tuple[str, str],
    expected_levels: list[str],
    expected_bin_size: Decimal,
) -> None:
    analytics = TradeAnalytics()
    for trade_id, price in enumerate(prices, start=1):
        analytics.add_trade({
            "id": trade_id,
            "price": price,
            "quantity": "1",
            "buyer_aggressor": True,
            "timestamp_ms": 60_000 + trade_id,
            "timestamp": "2026-01-01T00:01:00+00:00",
        })

    snapshot = analytics.snapshot()
    assert analytics.bin_size == expected_bin_size
    assert [level["price"] for level in snapshot["volume_profile"]] == expected_levels


@pytest.mark.parametrize(
    ("market", "payload"),
    [
        ("spot", {"a": 123, "p": "100", "q": "2", "T": 1000, "m": False}),
        ("futures", {"a": 456, "p": "101", "q": "3", "T": 2000, "m": True}),
    ],
)
def test_aggregate_trade_normalization(market: str, payload: dict) -> None:
    trade = normalize_aggregate_trade(market, payload)
    assert trade["id"] == payload["a"]
    assert trade["buyer_aggressor"] is (not payload["m"])


def test_missing_aggregate_fields_are_rejected() -> None:
    with pytest.raises(ValueError):
        normalize_aggregate_trade("spot", {})


def test_liquidity_heatmap_tracks_history_and_largest_wall() -> None:
    heatmap = LiquidityHeatmap(limit=10)
    heatmap.add_snapshot(
        1000,
        [["100", "5"], ["99", "12"]],
        [["101", "3"], ["102", "20"]],
    )
    heatmap.add_snapshot(
        2000,
        [["100", "8"], ["99", "9"]],
        [["101", "4"], ["102", "25"]],
    )

    snapshot = heatmap.snapshot()
    assert len(snapshot["history"]) == 2
    assert snapshot["synced"] is True
    assert {wall["side"] for wall in snapshot["walls"]} == {"bid", "ask"}
    bid_wall = next(wall for wall in snapshot["walls"] if wall["side"] == "bid")
    ask_wall = next(wall for wall in snapshot["walls"] if wall["side"] == "ask")
    assert bid_wall["quantity"] == "9"
    assert ask_wall["quantity"] == "25"


def test_liquidity_heatmap_bounds_live_stream_payload_history() -> None:
    heatmap = LiquidityHeatmap()
    for timestamp in range(100):
        heatmap.add_snapshot(timestamp, [["100", "1"]], [["101", "1"]])

    assert len(heatmap.snapshot()["history"]) == 80
