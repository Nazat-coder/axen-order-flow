import asyncio
import json
from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal

import httpx
import websockets
from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from app.config import get_settings
from app.order_flow import normalize_aggregate_trade
from app.signal_engine import signal_engine


Market = Literal["spot", "futures"]


class MarketService:
    def __init__(self) -> None:
        self.settings = get_settings()
        self.tickers: dict[tuple[Market, str], dict] = {}
        self.connections: set[WebSocket] = set()
        self.tasks: set[asyncio.Task] = set()
        self.running = False

    async def start(self) -> None:
        self.running = True
        for market in ("spot", "futures"):
            self.tasks.add(asyncio.create_task(self.reconcile_loop(market)))
            for symbol in self.settings.symbols_for_market(market):
                self.tasks.add(asyncio.create_task(self.websocket_loop(market, symbol)))

    async def stop(self) -> None:
        self.running = False
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        self.tasks.clear()

    def _base(self, market: Market) -> tuple[str, str]:
        if market == "spot":
            return self.settings.spot_rest_base, "api/v3/ticker/24hr"
        return self.settings.futures_rest_base, "fapi/v1/ticker/24hr"

    async def fetch_ticker(self, market: Market, symbol: str) -> dict:
        symbol = symbol.upper()
        rest_base, path = self._base(market)
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(
                f"{rest_base}/{path}",
                params={"symbol": symbol},
            )
        if response.status_code == 418 or response.status_code == 429:
            raise HTTPException(status_code=503, detail="Binance rate limit reached")
        if response.status_code >= 400:
            raise HTTPException(
                status_code=502,
                detail=f"Binance REST returned HTTP {response.status_code}",
            )
        try:
            payload = response.json()
        except ValueError as exc:
            raise HTTPException(status_code=502, detail="Invalid Binance REST response") from exc
        return normalize_rest(market, payload)

    async def fetch_klines(
        self,
        market: Market,
        symbol: str,
        interval: str,
        limit: int,
        end_time: int | None = None,
    ) -> list[dict]:
        rest_base = (
            self.settings.spot_rest_base
            if market == "spot"
            else self.settings.futures_rest_base
        )
        path = "api/v3/klines" if market == "spot" else "fapi/v1/klines"
        params: dict[str, str | int] = {
            "symbol": symbol.upper(),
            "interval": interval,
            "limit": limit,
        }
        if end_time is not None:
            params["endTime"] = end_time
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.get(
                f"{rest_base}/{path}",
                params=params,
            )
        if response.status_code in (418, 429):
            raise HTTPException(status_code=503, detail="Binance rate limit reached")
        if response.status_code >= 400:
            raise HTTPException(
                status_code=502,
                detail=f"Binance klines returned HTTP {response.status_code}",
            )
        try:
            payload = response.json()
        except ValueError as exc:
            raise HTTPException(status_code=502, detail="Invalid Binance klines response") from exc
        return [normalize_kline(item) for item in payload]

    async def fetch_aggregate_trades(
        self,
        market: Market,
        symbol: str,
        limit: int,
        end_time: int | None = None,
        from_id: int | None = None,
    ) -> list[dict]:
        rest_base = (
            self.settings.spot_rest_base
            if market == "spot"
            else self.settings.futures_rest_base
        )
        path = "api/v3/aggTrades" if market == "spot" else "fapi/v1/aggTrades"
        params: dict[str, str | int] = {
            "symbol": symbol.upper(),
            "limit": limit,
        }
        if end_time is not None:
            params["endTime"] = end_time
        if from_id is not None:
            params["fromId"] = from_id
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.get(f"{rest_base}/{path}", params=params)
        if response.status_code in (418, 429):
            raise HTTPException(status_code=503, detail="Binance rate limit reached")
        if response.status_code >= 400:
            raise HTTPException(
                status_code=502,
                detail=f"Binance aggregate trades returned HTTP {response.status_code}",
            )
        try:
            payload = response.json()
        except ValueError as exc:
            raise HTTPException(
                status_code=502,
                detail="Invalid Binance aggregate trades response",
            ) from exc
        if not isinstance(payload, list) or any(not isinstance(trade, dict) for trade in payload):
            raise HTTPException(
                status_code=502,
                detail="Invalid Binance aggregate trades response",
            )
        try:
            return [normalize_aggregate_trade(market, trade) for trade in payload]
        except (TypeError, ValueError) as exc:
            raise HTTPException(
                status_code=502,
                detail="Invalid Binance aggregate trades response",
            ) from exc

    async def proxy_kline_stream(
        self,
        websocket: WebSocket,
        market: Market,
        symbol: str,
        interval: str,
    ) -> None:
        base = (
            self.settings.spot_ws_base
            if market == "spot"
            else self.settings.futures_ws_base
        )
        stream = f"{base}/ws/{symbol.lower()}@kline_{interval}"
        await websocket.accept()
        try:
            async with websockets.connect(stream, ping_interval=20, ping_timeout=20) as upstream:
                async for message in upstream:
                    payload = json.loads(message)
                    await websocket.send_json(normalize_kline_ws(payload))
        except WebSocketDisconnect:
            return
        except (websockets.ConnectionClosed, OSError, json.JSONDecodeError):
            await websocket.close(code=1011, reason="Exchange kline stream disconnected")

    async def reconcile_loop(self, market: Market) -> None:
        while self.running:
            for symbol in self.settings.symbols_for_market(market):
                try:
                    ticker = await self.fetch_ticker(market, symbol)
                    await self.publish(ticker)
                except (HTTPException, httpx.HTTPError):
                    await asyncio.sleep(1)
            await asyncio.sleep(15)

    async def websocket_loop(self, market: Market, symbol: str) -> None:
        symbol = symbol.lower()
        base = (
            self.settings.spot_ws_base
            if market == "spot"
            else self.settings.futures_ws_base
        )
        stream = f"{base}/ws/{symbol}@ticker"
        delay = 1
        while self.running:
            try:
                async with websockets.connect(stream, ping_interval=20, ping_timeout=20) as socket:
                    delay = 1
                    async for message in socket:
                        try:
                            payload = json.loads(message)
                            ticker = normalize_ws(market, payload)
                            await self.publish(ticker)
                        except (json.JSONDecodeError, ValueError):
                            continue
            except (websockets.ConnectionClosed, OSError, asyncio.TimeoutError):
                await asyncio.sleep(delay)
                delay = min(delay * 2, 30)

    async def publish(self, ticker: dict) -> None:
        key = (ticker["market"], ticker["symbol"])
        ticker["timestamp"] = datetime.now(UTC).isoformat()
        self.tickers[key] = ticker
        from app.routers.order_flow import service as order_flow_service

        await signal_engine.on_market_update(
            ticker,
            lambda: order_flow_service.snapshot_for(ticker["market"], ticker["symbol"]),
        )
        stale = []
        for connection in self.connections:
            try:
                await connection.send_json(ticker)
            except (WebSocketDisconnect, RuntimeError):
                stale.append(connection)
        for connection in stale:
            self.connections.discard(connection)

    def snapshot(self, market: Market) -> list[dict]:
        return [
            dict(ticker)
            for (ticker_market, _), ticker in sorted(self.tickers.items())
            if ticker_market == market
        ]

    async def connect(self, websocket: WebSocket, market: Market) -> None:
        await websocket.accept()
        self.connections.add(websocket)
        for ticker in self.snapshot(market):
            await websocket.send_json(ticker)


def decimal_string(value: object) -> str:
    if value is None:
        return "0"
    try:
        return format(Decimal(str(value)), "f")
    except Exception as exc:
        raise ValueError("Invalid Binance numeric value") from exc


def normalize_rest(market: Market, payload: dict) -> dict:
    try:
        return {
            "market": market,
            "symbol": str(payload["symbol"]).upper(),
            "last_price": decimal_string(payload["lastPrice"]),
            "bid": decimal_string(payload.get("bidPrice")),
            "ask": decimal_string(payload.get("askPrice")),
            "high": decimal_string(payload["highPrice"]),
            "low": decimal_string(payload["lowPrice"]),
            "base_volume": decimal_string(payload["volume"]),
            "quote_volume": decimal_string(payload["quoteVolume"]),
            "price_change": decimal_string(payload["priceChange"]),
            "price_change_percent": decimal_string(payload["priceChangePercent"]),
            "trade_count": int(payload.get("count", 0)),
        }
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="Incomplete Binance REST ticker") from exc


def normalize_ws(market: Market, payload: dict) -> dict:
    try:
        if market == "spot":
            fields = {
                "symbol": payload["s"],
                "last_price": payload["c"],
                "bid": payload["b"],
                "ask": payload["a"],
                "high": payload["h"],
                "low": payload["l"],
                "base_volume": payload["v"],
                "quote_volume": payload["q"],
                "price_change": payload["p"],
                "price_change_percent": payload["P"],
                "trade_count": payload["n"],
                "event_time": payload["E"],
            }
        else:
            fields = {
                "symbol": payload["s"],
                "last_price": payload["c"],
                "bid": payload["b"],
                "ask": payload["a"],
                "high": payload["h"],
                "low": payload["l"],
                "base_volume": payload["v"],
                "quote_volume": payload["q"],
                "price_change": payload["p"],
                "price_change_percent": payload["P"],
                "trade_count": payload.get("n", 0),
                "event_time": payload["E"],
            }
        return {
            "market": market,
            "symbol": str(fields["symbol"]).upper(),
            "last_price": decimal_string(fields["last_price"]),
            "bid": decimal_string(fields["bid"]),
            "ask": decimal_string(fields["ask"]),
            "high": decimal_string(fields["high"]),
            "low": decimal_string(fields["low"]),
            "base_volume": decimal_string(fields["base_volume"]),
            "quote_volume": decimal_string(fields["quote_volume"]),
            "price_change": decimal_string(fields["price_change"]),
            "price_change_percent": decimal_string(fields["price_change_percent"]),
            "trade_count": int(fields["trade_count"]),
        }
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        raise ValueError("Incomplete Binance ticker WebSocket payload") from exc


def normalize_kline(payload: list) -> dict:
    if len(payload) < 11:
        raise HTTPException(status_code=502, detail="Incomplete Binance kline")
    try:
        return {
            "time": int(payload[0]) // 1000,
            "open": float(payload[1]),
            "high": float(payload[2]),
            "low": float(payload[3]),
            "close": float(payload[4]),
            "volume": float(payload[5]),
            "quote_volume": str(payload[7]),
            "trade_count": int(payload[8]),
            "closed": int(payload[6]) < int(datetime.now(UTC).timestamp() * 1000),
        }
    except (TypeError, ValueError, OverflowError) as exc:
        raise HTTPException(status_code=502, detail="Invalid Binance kline values") from exc


def normalize_kline_ws(payload: dict) -> dict:
    try:
        kline = payload["k"]
        return {
            "time": int(kline["t"]) // 1000,
            "open": float(kline["o"]),
            "high": float(kline["h"]),
            "low": float(kline["l"]),
            "close": float(kline["c"]),
            "volume": float(kline["v"]),
            "quote_volume": str(kline["q"]),
            "trade_count": int(kline["n"]),
            "closed": bool(kline["x"]),
        }
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        raise ValueError("Invalid Binance kline WebSocket payload") from exc
