import pytest

from app.config import Settings
from app.market import MarketService, normalize_rest, normalize_ws
from app.market import normalize_kline, normalize_kline_ws


SPOT_REST = {
    "symbol": "BTCUSDT",
    "lastPrice": "67000.12",
    "bidPrice": "67000.11",
    "askPrice": "67000.13",
    "highPrice": "68000",
    "lowPrice": "66000",
    "volume": "1234.56",
    "quoteVolume": "82700000",
    "priceChange": "1000",
    "priceChangePercent": "1.51",
    "count": 12345,
}


SPOT_WS = {
    "e": "24hrTicker",
    "E": 1735689600000,
    "s": "BTCUSDT",
    "p": "1000",
    "P": "1.51",
    "c": "67000.12",
    "b": "67000.11",
    "a": "67000.13",
    "h": "68000",
    "l": "66000",
    "v": "1234.56",
    "q": "82700000",
    "n": 12345,
}


def test_spot_rest_normalization() -> None:
    ticker = normalize_rest("spot", SPOT_REST)
    assert ticker["market"] == "spot"
    assert ticker["symbol"] == "BTCUSDT"
    assert ticker["last_price"] == "67000.12"
    assert ticker["trade_count"] == 12345


def test_spot_websocket_normalization() -> None:
    ticker = normalize_ws("spot", SPOT_WS)
    assert ticker["market"] == "spot"
    assert ticker["symbol"] == "BTCUSDT"
    assert ticker["bid"] == "67000.11"
    assert ticker["ask"] == "67000.13"


def test_futures_websocket_normalization() -> None:
    ticker = normalize_ws("futures", SPOT_WS)
    assert ticker["market"] == "futures"
    assert ticker["base_volume"] == "1234.56"


def test_market_symbols_include_xau_only_for_futures() -> None:
    settings = Settings(_env_file=None)

    assert "XAUUSDT" not in settings.symbols_for_market("spot")
    assert "XAUUSDT" in settings.symbols_for_market("futures")


@pytest.mark.parametrize("payload", [{}, {"symbol": "BTCUSDT"}])
def test_incomplete_payload_is_rejected(payload: dict) -> None:
    with pytest.raises(ValueError):
        normalize_ws("spot", payload)


def test_kline_rest_normalization_matches_chart_contract() -> None:
    candle = normalize_kline([
        1_700_000_000_000,
        "100.0",
        "105.0",
        "98.0",
        "103.0",
        "25.5",
        1_700_000_899_999,
        "2600.0",
        123,
        "12.0",
        "1200.0",
        "0",
    ])
    assert candle["time"] == 1_700_000_000
    assert candle["open"] == 100
    assert candle["high"] == 105
    assert candle["low"] == 98
    assert candle["close"] == 103
    assert candle["volume"] == 25.5


def test_kline_websocket_normalization_matches_chart_contract() -> None:
    candle = normalize_kline_ws({
        "k": {
            "t": 1_700_000_000_000,
            "o": "100",
            "h": "105",
            "l": "98",
            "c": "103",
            "v": "25.5",
            "q": "2600",
            "n": 123,
            "x": False,
        },
    })
    assert candle == {
        "time": 1_700_000_000,
        "open": 100.0,
        "high": 105.0,
        "low": 98.0,
        "close": 103.0,
        "volume": 25.5,
        "quote_volume": "2600",
        "trade_count": 123,
        "closed": False,
    }


@pytest.mark.asyncio
async def test_fetch_klines_supports_paging_to_older_history(monkeypatch: pytest.MonkeyPatch) -> None:
    request: dict = {}

    class FakeResponse:
        status_code = 200

        def json(self) -> list:
            return [[
                1_700_000_000_000,
                "100",
                "105",
                "98",
                "103",
                "25.5",
                1_700_000_899_999,
                "2600",
                123,
                "12",
                "1200",
                "0",
            ]]

    class FakeClient:
        def __init__(self, timeout: int) -> None:
            assert timeout == 15

        async def __aenter__(self) -> "FakeClient":
            return self

        async def __aexit__(self, *_: object) -> None:
            return None

        async def get(self, url: str, params: dict) -> FakeResponse:
            request["url"] = url
            request["params"] = params
            return FakeResponse()

    monkeypatch.setattr("app.market.httpx.AsyncClient", FakeClient)
    candles = await MarketService().fetch_klines(
        "spot",
        "BTCUSDT",
        "1m",
        1000,
        end_time=1_700_000_000_000,
    )

    assert request["params"] == {
        "symbol": "BTCUSDT",
        "interval": "1m",
        "limit": 1000,
        "endTime": 1_700_000_000_000,
    }
    assert candles[0]["time"] == 1_700_000_000


@pytest.mark.asyncio
async def test_fetch_aggregate_trades_supports_paging_to_older_history(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    request: dict = {}

    class FakeResponse:
        status_code = 200

        def json(self) -> list:
            return [{
                "a": 77,
                "p": "3575.50",
                "q": "0.25",
                "T": 1_700_000_000_123,
                "m": True,
            }]

    class FakeClient:
        def __init__(self, timeout: int) -> None:
            assert timeout == 15

        async def __aenter__(self) -> "FakeClient":
            return self

        async def __aexit__(self, *_: object) -> None:
            return None

        async def get(self, url: str, params: dict) -> FakeResponse:
            request["url"] = url
            request["params"] = params
            return FakeResponse()

    monkeypatch.setattr("app.market.httpx.AsyncClient", FakeClient)
    trades = await MarketService().fetch_aggregate_trades(
        "futures",
        "xauusdt",
        1000,
        end_time=1_700_000_000_000,
    )

    assert request["url"].endswith("/fapi/v1/aggTrades")
    assert request["params"] == {
        "symbol": "XAUUSDT",
        "limit": 1000,
        "endTime": 1_700_000_000_000,
    }
    assert trades[0]["price"] == "3575.50"
    assert trades[0]["quantity"] == "0.25"
    assert trades[0]["buyer_aggressor"] is False
    assert trades[0]["timestamp_ms"] == 1_700_000_000_123


@pytest.mark.asyncio
async def test_fetch_aggregate_trades_supports_incremental_from_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    request: dict = {}

    class FakeResponse:
        status_code = 200

        def json(self) -> list:
            return []

    class FakeClient:
        def __init__(self, timeout: int) -> None:
            assert timeout == 15

        async def __aenter__(self) -> "FakeClient":
            return self

        async def __aexit__(self, *_: object) -> None:
            return None

        async def get(self, url: str, params: dict) -> FakeResponse:
            request["url"] = url
            request["params"] = params
            return FakeResponse()

    monkeypatch.setattr("app.market.httpx.AsyncClient", FakeClient)
    trades = await MarketService().fetch_aggregate_trades(
        "futures",
        "XAUUSDT",
        1000,
        from_id=123,
    )

    assert request["url"].endswith("/fapi/v1/aggTrades")
    assert request["params"] == {
        "symbol": "XAUUSDT",
        "limit": 1000,
        "fromId": 123,
    }
    assert trades == []
