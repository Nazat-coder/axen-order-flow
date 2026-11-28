import asyncio
import json
import logging
import time
from collections import defaultdict
from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal

import httpx
import websockets
from fastapi import WebSocket, WebSocketDisconnect
from websockets.exceptions import WebSocketException

from app.config import get_settings
from app.liquidity import LiquidityHeatmap


Market = Literal["spot", "futures"]
logger = logging.getLogger(__name__)
MAX_BOOK_LEVELS = 5_000
MAX_FOOTPRINT_BARS = 120
MAX_VOLUME_PROFILE_LEVELS = 20_000


def dec(value: object) -> Decimal:
    return Decimal(str(value))


class OrderBookEngine:
    def __init__(self) -> None:
        self.last_update_id: int | None = None
        self.bids: dict[Decimal, Decimal] = {}
        self.asks: dict[Decimal, Decimal] = {}
        self.synced = False

    def initialize(self, payload: dict) -> None:
        self.last_update_id = int(payload["lastUpdateId"])
        self.bids = {
            dec(price): dec(quantity)
            for price, quantity in payload.get("bids", [])
            if dec(quantity) != 0
        }
        self.asks = {
            dec(price): dec(quantity)
            for price, quantity in payload.get("asks", [])
            if dec(quantity) != 0
        }
        self.synced = True

    def apply_diff(self, payload: dict) -> bool:
        if not self.synced:
            return False
        first = int(payload.get("U", payload.get("pu", 0)))
        final = int(payload["u"])
        if final <= (self.last_update_id or 0):
            return True
        if first > (self.last_update_id or 0) + 1:
            self.synced = False
            return False

        for price, quantity in payload.get("b", payload.get("bids", [])):
            level = dec(price)
            size = dec(quantity)
            if size == 0:
                self.bids.pop(level, None)
            else:
                self.bids[level] = size
        for price, quantity in payload.get("a", payload.get("asks", [])):
            level = dec(price)
            size = dec(quantity)
            if size == 0:
                self.asks.pop(level, None)
            else:
                self.asks[level] = size
        self.last_update_id = final
        if len(self.bids) > MAX_BOOK_LEVELS or len(self.asks) > MAX_BOOK_LEVELS:
            self.synced = False
            return False
        return True

    def snapshot(self, depth: int = 20) -> dict:
        bids = [
            [format(price, "f"), format(quantity, "f")]
            for price, quantity in sorted(self.bids.items(), reverse=True)[:depth]
        ]
        asks = [
            [format(price, "f"), format(quantity, "f")]
            for price, quantity in sorted(self.asks.items())[:depth]
        ]
        bid_quantity = sum((quantity for _, quantity in sorted(self.bids.items(), reverse=True)[:depth]), Decimal(0))
        ask_quantity = sum((quantity for _, quantity in sorted(self.asks.items())[:depth]), Decimal(0))
        return {
            "synced": self.synced,
            "lastUpdateId": self.last_update_id,
            "bids": bids,
            "asks": asks,
            "imbalance": (
                float((bid_quantity - ask_quantity) / (bid_quantity + ask_quantity))
                if bid_quantity + ask_quantity != 0
                else 0.0
            ),
        }


def apply_buffered_depth_updates(
    book: OrderBookEngine,
    updates: list[dict],
) -> bool | None:
    if not book.synced or book.last_update_id is None:
        return False

    start = next(
        (index for index, update in enumerate(updates) if int(update["u"]) > book.last_update_id),
        None,
    )
    if start is None:
        return None

    first = updates[start]
    if not int(first["U"]) <= book.last_update_id + 1 <= int(first["u"]):
        return False
    return all(book.apply_diff(update) for update in updates[start:])


class TradeAnalytics:
    def __init__(self, bin_size: Decimal | None = None) -> None:
        if bin_size is not None and (not bin_size.is_finite() or bin_size <= 0):
            raise ValueError("Volume profile bin size must be a positive finite number")
        self.bin_size = bin_size
        self.trades: list[dict] = []
        self.seen_trade_ids: set[int] = set()
        self.cvd = Decimal(0)
        self.cumulative_volume = Decimal(0)
        self.cumulative_price_volume = Decimal(0)
        self.footprint: dict[int, dict] = {}
        self.volume_profile: dict[Decimal, dict] = {}
        self.volume_profile_truncated = False

    def add_trade(self, trade: dict) -> bool:
        trade_id = int(trade["id"])
        if trade_id in self.seen_trade_ids:
            return False
        self.seen_trade_ids.add(trade_id)
        if len(self.seen_trade_ids) > 100_000:
            oldest = min(self.seen_trade_ids)
            self.seen_trade_ids.discard(oldest)

        price = dec(trade["price"])
        if self.bin_size is None:
            self.bin_size = (
                Decimal("1").scaleb(price.adjusted() - 4)
                if price > 0
                else Decimal("1")
            )
        quantity = dec(trade["quantity"])
        buyer_aggressor = bool(trade["buyer_aggressor"])
        timestamp_ms = int(trade["timestamp_ms"])
        delta = quantity if buyer_aggressor else -quantity
        self.cvd += delta
        self.cumulative_volume += quantity
        self.cumulative_price_volume += price * quantity

        event = {
            "id": trade_id,
            "timestamp": trade["timestamp"],
            "timestamp_ms": timestamp_ms,
            "price": str(price),
            "quantity": str(quantity),
            "buyer_aggressor": buyer_aggressor,
            "delta": str(delta),
        }
        self.trades.append(event)
        if len(self.trades) > 50_000:
            self.trades.pop(0)

        bar_start = timestamp_ms - (timestamp_ms % 60_000)
        bar = self.footprint.setdefault(
            bar_start,
            {"timestamp_ms": bar_start, "buy": Decimal(0), "sell": Decimal(0), "levels": defaultdict(lambda: [Decimal(0), Decimal(0)])},
        )
        while len(self.footprint) > MAX_FOOTPRINT_BARS:
            self.footprint.pop(min(self.footprint))
        level = (price // self.bin_size) * self.bin_size
        if buyer_aggressor:
            bar["buy"] += quantity
            bar["levels"][level][0] += quantity
        else:
            bar["sell"] += quantity
            bar["levels"][level][1] += quantity

        if level not in self.volume_profile and len(self.volume_profile) >= MAX_VOLUME_PROFILE_LEVELS:
            self.volume_profile.pop(next(iter(self.volume_profile)))
            self.volume_profile_truncated = True
        profile = self.volume_profile.setdefault(level, {"buy": Decimal(0), "sell": Decimal(0)})
        if buyer_aggressor:
            profile["buy"] += quantity
        else:
            profile["sell"] += quantity
        return True

    def snapshot(self) -> dict:
        bars = []
        for bar_start in sorted(self.footprint)[-120:]:
            bar = self.footprint[bar_start]
            levels = [
                {
                    "price": format(price, "f"),
                    "buy": format(values[0], "f"),
                    "sell": format(values[1], "f"),
                    "delta": format(values[0] - values[1], "f"),
                }
                for price, values in sorted(bar["levels"].items())
            ]
            bars.append({
                "timestamp_ms": bar_start,
                "buy": format(bar["buy"], "f"),
                "sell": format(bar["sell"], "f"),
                "delta": format(bar["buy"] - bar["sell"], "f"),
                "levels": levels,
            })

        profile = [
            {
                "price": format(price, "f"),
                "buy": format(values["buy"], "f"),
                "sell": format(values["sell"], "f"),
                "volume": format(values["buy"] + values["sell"], "f"),
                "delta": format(values["buy"] - values["sell"], "f"),
            }
            for price, values in sorted(self.volume_profile.items())
        ]
        vwap = (
            self.cumulative_price_volume / self.cumulative_volume
            if self.cumulative_volume != 0
            else Decimal(0)
        )
        poc = max(profile, key=lambda level: Decimal(level["volume"])) if profile else None
        return {
            "cvd": format(self.cvd, "f"),
            "cumulative_volume": format(self.cumulative_volume, "f"),
            "vwap": format(vwap, "f"),
            "trade_count": len(self.trades),
            "recent_trades": self.trades[-40:],
            "footprint": bars,
            "volume_profile": profile,
            "volume_profile_truncated": self.volume_profile_truncated,
            "poc": poc,
        }


class OrderFlowService:
    def __init__(self) -> None:
        self.settings = get_settings()
        self.books: dict[tuple[Market, str], OrderBookEngine] = {}
        self.analytics: dict[tuple[Market, str], TradeAnalytics] = {}
        self.tasks: set[asyncio.Task] = set()
        self.running = False
        self.connections: dict[WebSocket, tuple[Market, str]] = {}
        self.heatmaps: dict[tuple[Market, str], LiquidityHeatmap] = {}
        self.last_broadcast: dict[tuple[Market, str], float] = {}

    def key(self, market: Market, symbol: str) -> tuple[Market, str]:
        return market, symbol.upper()

    def book(self, market: Market, symbol: str) -> OrderBookEngine:
        key = self.key(market, symbol)
        return self.books.setdefault(key, OrderBookEngine())

    def analytics_for(
        self, market: Market, symbol: str, bin_size: str | None = None
    ) -> TradeAnalytics:
        key = self.key(market, symbol)
        if key not in self.analytics:
            self.analytics[key] = TradeAnalytics(dec(bin_size) if bin_size is not None else None)
        return self.analytics[key]

    def heatmap(self, market: Market, symbol: str) -> LiquidityHeatmap:
        key = self.key(market, symbol)
        return self.heatmaps.setdefault(key, LiquidityHeatmap())

    def snapshot_for(self, market: Market, symbol: str) -> dict:
        return {
            "book": self.book(market, symbol).snapshot(depth=100),
            "analytics": self.analytics_for(market, symbol).snapshot(),
            "liquidity": self.heatmap(market, symbol).snapshot(),
        }

    def rest_base(self, market: Market) -> str:
        return self.settings.spot_rest_base if market == "spot" else self.settings.futures_rest_base

    async def start(self) -> None:
        self.running = True
        for market in ("spot", "futures"):
            for symbol in self.settings.symbols_for_market(market):
                self.tasks.add(asyncio.create_task(self.order_book_loop(market, symbol)))
                self.tasks.add(asyncio.create_task(self.aggregated_trade_loop(market, symbol)))

    async def stop(self) -> None:
        self.running = False
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        self.tasks.clear()

    async def seed_trades(self, market: Market, symbol: str) -> None:
        rest = self.rest_base(market)
        path = "api/v3/aggTrades" if market == "spot" else "fapi/v1/aggTrades"
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(f"{rest}/{path}", params={"symbol": symbol.upper(), "limit": 1000})
            response.raise_for_status()
            payload = response.json()
        analytics = self.analytics_for(market, symbol)
        for trade in payload:
            analytics.add_trade(normalize_aggregate_trade(market, trade))

    async def fetch_depth_snapshot(self, market: Market, symbol: str) -> dict:
        path = "api/v3/depth" if market == "spot" else "fapi/v1/depth"
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(
                f"{self.rest_base(market)}/{path}",
                params={"symbol": symbol.upper(), "limit": 100},
            )
            response.raise_for_status()
            return response.json()

    async def refresh_rest(self, market: Market, symbol: str) -> None:
        try:
            snapshot = await self.fetch_depth_snapshot(market, symbol)
            self.book(market, symbol).initialize(snapshot)
        except (httpx.HTTPError, KeyError, ValueError, TypeError) as exc:
            logger.warning("Could not refresh order book for %s %s: %s", market, symbol, exc)

        try:
            await self.seed_trades(market, symbol)
        except httpx.HTTPError as exc:
            logger.warning("Could not refresh aggregate trades for %s %s: %s", market, symbol, exc)

    async def order_book_loop(self, market: Market, symbol: str) -> None:
        ws_base = self.settings.spot_ws_base if market == "spot" else self.settings.futures_ws_base
        stream = (
            f"{ws_base}/ws/{symbol.lower()}@depth"
            if market == "spot"
            else f"{ws_base}/ws/{symbol.lower()}@depth@100ms"
        )
        while self.running:
            try:
                async with websockets.connect(stream, ping_interval=20, ping_timeout=20) as socket:
                    book = self.book(market, symbol)
                    book.synced = False
                    buffered_updates: list[dict] = []
                    snapshot: dict | None = None
                    snapshot_task = asyncio.create_task(
                        self.fetch_depth_snapshot(market, symbol)
                    )
                    try:
                        async for message in socket:
                            payload = json.loads(message)
                            if snapshot is None:
                                buffered_updates.append(payload)
                                if not snapshot_task.done():
                                    continue
                                snapshot = await snapshot_task
                                book.initialize(snapshot)

                            if not book.synced:
                                synchronized = apply_buffered_depth_updates(
                                    book,
                                    buffered_updates,
                                )
                                if synchronized is None:
                                    continue
                                if not synchronized:
                                    break
                                buffered_updates.clear()
                            elif not book.apply_diff(payload):
                                break

                            book_snapshot = book.snapshot(depth=100)
                            self.heatmap(market, symbol).add_snapshot(
                                int(time.time() * 1000),
                                book_snapshot["bids"][:20],
                                book_snapshot["asks"][:20],
                            )
                            await self.broadcast(market, symbol)
                    finally:
                        if not snapshot_task.done():
                            snapshot_task.cancel()
                            await asyncio.gather(snapshot_task, return_exceptions=True)
                        elif snapshot is None:
                            await snapshot_task
                    if not book.synced:
                        await asyncio.sleep(1)
            except (
                httpx.HTTPError,
                WebSocketException,
                OSError,
                asyncio.TimeoutError,
                json.JSONDecodeError,
                KeyError,
                ValueError,
            ) as exc:
                logger.warning(
                    "Order-book stream reconnecting for %s %s: %s",
                    market,
                    symbol,
                    exc,
                )
                await asyncio.sleep(2)

    async def aggregated_trade_loop(self, market: Market, symbol: str) -> None:
        try:
            await self.seed_trades(market, symbol)
        except httpx.HTTPError as exc:
            logger.warning(
                "Could not seed aggregate trades for %s %s: %s",
                market,
                symbol,
                exc,
            )
            await asyncio.sleep(2)
        ws_base = self.settings.spot_ws_base if market == "spot" else self.settings.futures_ws_base
        stream = f"{ws_base}/ws/{symbol.lower()}@aggTrade"
        while self.running:
            try:
                async with websockets.connect(stream, ping_interval=20, ping_timeout=20) as socket:
                    async for message in socket:
                        try:
                            payload = json.loads(message)
                            trade = normalize_aggregate_trade(market, payload)
                        except (json.JSONDecodeError, KeyError, ValueError) as exc:
                            logger.warning(
                                "Ignoring invalid aggregate trade for %s %s: %s",
                                market,
                                symbol,
                                exc,
                            )
                            continue
                        self.analytics_for(market, symbol).add_trade(trade)
                        await self.broadcast(market, symbol)
            except (WebSocketException, OSError, asyncio.TimeoutError) as exc:
                logger.warning(
                    "Aggregate-trade stream reconnecting for %s %s: %s",
                    market,
                    symbol,
                    exc,
                )
                await asyncio.sleep(2)

    async def broadcast(self, market: Market, symbol: str) -> None:
        if not self.connections:
            return
        key = self.key(market, symbol)
        now = time.monotonic()
        if now - self.last_broadcast.get(key, 0) < 0.25:
            return
        self.last_broadcast[key] = now
        payload = {
            "market": market,
            "symbol": symbol.upper(),
            "book": self.book(market, symbol).snapshot(),
            "analytics": self.analytics_for(market, symbol).snapshot(),
            "liquidity": self.heatmap(market, symbol).snapshot(),
        }
        stale = []
        for connection, subscription in self.connections.items():
            if subscription != key:
                continue
            try:
                await connection.send_json(payload)
            except (WebSocketDisconnect, RuntimeError):
                stale.append(connection)
        for connection in stale:
            self.connections.pop(connection, None)


def normalize_aggregate_trade(market: Market, payload: dict) -> dict:
    try:
        timestamp_ms = int(payload.get("T", payload.get("time", 0)))
        return {
            "id": int(payload.get("a", payload.get("i", payload.get("l", 0)))),
            "price": str(payload["p"]),
            "quantity": str(payload["q"]),
            "buyer_aggressor": not bool(payload["m"]),
            "timestamp_ms": timestamp_ms,
            "timestamp": datetime.fromtimestamp(timestamp_ms / 1000, tz=UTC).isoformat(),
        }
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        raise ValueError("Invalid aggregate trade payload") from exc
