"""Read-only MT5 connector agent.

Run only on a Windows host with MetaTrader 5 terminal and the optional MetaTrader5 package.
This module intentionally exposes no order, position, or account-trading operations.
"""

from __future__ import annotations

import os
import time
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx

try:
    import MetaTrader5 as mt5
except ImportError:
    mt5 = None


def utc_timestamp(value: int | float | datetime) -> str:
    if isinstance(value, datetime):
        parsed = value
    else:
        parsed = datetime.fromtimestamp(float(value), tz=UTC)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC).isoformat()


class MT5ConnectorAgent:
    def __init__(self) -> None:
        self.backend_url = os.getenv("AXEN_BACKEND_URL", "http://127.0.0.1:8000").rstrip("/")
        self.connection_id = os.getenv("AXEN_MT5_CONNECTION_ID", "")
        self.connector_token = os.getenv("AXEN_MT5_CONNECTOR_TOKEN", "")
        self.symbols = [
            symbol.strip().upper()
            for symbol in os.getenv("AXEN_MT5_SYMBOLS", "").split(",")
            if symbol.strip()
        ]
        self.poll_seconds = max(1, int(os.getenv("AXEN_MT5_POLL_SECONDS", "5")))

    def _headers(self) -> dict[str, str]:
        return {"X-Connector-Token": self.connector_token}

    def connect(self) -> dict[str, Any]:
        if mt5 is None:
            return {"status": "terminal_unavailable", "error": "MetaTrader5 package is unavailable"}
        login = int(os.getenv("AXEN_MT5_LOGIN", "0"))
        password = os.getenv("AXEN_MT5_PASSWORD")
        server = os.getenv("AXEN_MT5_SERVER")
        initialized = mt5.initialize(
            login=login or None,
            password=password or None,
            server=server or None,
        )
        if not initialized:
            return {"status": "authentication_failed", "error": "Terminal initialization failed"}
        account = mt5.account_info()
        terminal = mt5.terminal_info()
        if account is None or terminal is None:
            return {"status": "terminal_unavailable", "error": "Terminal metadata unavailable"}
        return {
            "status": "connected",
            "server": getattr(account, "server", ""),
            "account_masked": f"******{str(login)[-4:]}" if login else "",
            "terminal_version": getattr(terminal, "build", None),
        }

    def health(self) -> dict[str, Any]:
        if mt5 is None:
            return {"status": "terminal_unavailable", "latency_ms": None}
        terminal = mt5.terminal_info()
        if terminal is None:
            return {"status": "terminal_unavailable", "latency_ms": None}
        return {
            "status": "connected" if getattr(terminal, "connected", False) else "disconnected",
            "latency_ms": getattr(terminal, "ping_last", None),
        }

    def ingest_tick(self, client: httpx.Client, symbol: str) -> bool:
        if mt5 is None:
            return False
        tick = mt5.symbol_info_tick(symbol)
        if tick is None:
            return False
        payload = {
            "broker_symbol": symbol,
            "bid": str(getattr(tick, "bid")),
            "ask": str(getattr(tick, "ask")),
            "last": str(getattr(tick, "last")) if getattr(tick, "last", 0) else None,
            "volume": int(getattr(tick, "volume", 0)) or None,
            "volume_real": None,
            "source_timestamp": utc_timestamp(getattr(tick, "time", datetime.now(UTC))),
            "source_metadata": {"provider": "meta_trader_5", "read_only": True},
        }
        response = client.post(
            f"{self.backend_url}/api/v1/mt5/connections/{self.connection_id}/ticks",
            headers=self._headers(),
            json=payload,
        )
        return response.status_code in {200, 201}

    def discover_symbols(self) -> list[dict[str, Any]]:
        if mt5 is None:
            return []
        symbols = mt5.symbols_get() or []
        return [
            {
                "name": getattr(symbol, "name", ""),
                "digits": getattr(symbol, "digits", None),
                "point": str(getattr(symbol, "point", 0)) or None,
                "trade_mode": getattr(symbol, "trade_mode", None),
                "description": getattr(symbol, "description", ""),
            }
            for symbol in symbols
        ]

    def ingest_historical_bars(
        self,
        client: httpx.Client,
        symbol: str,
        timeframe: str = "M1",
    ) -> bool:
        if mt5 is None:
            return False
        timeframe_map = {
            "M1": mt5.TIMEFRAME_M1,
            "M5": mt5.TIMEFRAME_M5,
            "M15": mt5.TIMEFRAME_M15,
            "M30": mt5.TIMEFRAME_M30,
            "H1": mt5.TIMEFRAME_H1,
            "H4": mt5.TIMEFRAME_H4,
            "D1": mt5.TIMEFRAME_D1,
            "W1": mt5.TIMEFRAME_W1,
            "MN1": mt5.TIMEFRAME_MN1,
        }
        mt5_timeframe = timeframe_map.get(timeframe.upper())
        if mt5_timeframe is None:
            return False
        end = datetime.now(UTC)
        start = end - timedelta(days=7)
        rates = mt5.copy_rates_range(symbol, mt5_timeframe, start, end)
        if rates is None:
            return False
        payload = [
            {
                "broker_symbol": symbol,
                "timeframe": timeframe.upper(),
                "open": str(rate.open),
                "high": str(rate.high),
                "low": str(rate.low),
                "close": str(rate.close),
                "tick_volume": int(rate.tick_volume),
                "real_volume": int(rate.real_volume) or None,
                "source_timestamp": utc_timestamp(int(rate.time)),
                "source_metadata": {"provider": "meta_trader_5", "history": True},
            }
            for rate in rates
        ]
        if not payload:
            return True
        response = client.post(
            f"{self.backend_url}/api/v1/mt5/connections/{self.connection_id}/bars",
            headers=self._headers(),
            json=payload,
        )
        return response.status_code in {200, 201}

    def ingest_historical_ticks(
        self,
        client: httpx.Client,
        symbol: str,
    ) -> bool:
        if mt5 is None:
            return False
        end = datetime.now(UTC)
        start = end - timedelta(hours=1)
        ticks = mt5.copy_ticks_range(symbol, start, end, mt5.COPY_TICKS_ALL)
        if ticks is None:
            return True
        for tick in ticks[-1000:]:
            bid = float(getattr(tick, "bid", 0))
            ask = float(getattr(tick, "ask", 0))
            if bid <= 0 or ask <= 0:
                continue
            payload = {
                "broker_symbol": symbol,
                "bid": str(bid),
                "ask": str(ask),
                "last": str(getattr(tick, "last")) if getattr(tick, "last", 0) else None,
                "volume": int(getattr(tick, "volume", 0)) or None,
                "volume_real": None,
                "source_timestamp": utc_timestamp(int(getattr(tick, "time", int(end.timestamp())))),
                "source_metadata": {"provider": "meta_trader_5", "history": True},
            }
            response = client.post(
                f"{self.backend_url}/api/v1/mt5/connections/{self.connection_id}/ticks",
                headers=self._headers(),
                json=payload,
            )
            if response.status_code not in {200, 201}:
                return False
        return True

    def ingest_market_depth(
        self,
        client: httpx.Client,
        symbol: str,
    ) -> bool:
        if mt5 is None:
            return False
        if not mt5.market_book_add(symbol):
            return True
        try:
            book = mt5.market_book_get(symbol) or []
        finally:
            mt5.market_book_release(symbol)
        if not book:
            return True
        payload = {
            "broker_symbol": symbol,
            "source_timestamp": datetime.now(UTC).isoformat(),
            "depth": {
                "levels": [
                    {
                        "type": getattr(level, "type", None),
                        "price": str(getattr(level, "price", "0")),
                        "volume": int(getattr(level, "volume", 0)),
                        "volume_real": (
                            float(getattr(level, "volume_real", 0))
                            if getattr(level, "volume_real", 0)
                            else None
                        ),
                    }
                    for level in book
                ]
            },
            "source_metadata": {"provider": "meta_trader_5", "market_depth": True},
        }
        response = client.post(
            f"{self.backend_url}/api/v1/mt5/connections/{self.connection_id}/depth",
            headers=self._headers(),
            json=payload,
        )
        return response.status_code in {200, 201}

    def run(self) -> None:
        if not self.connection_id or not self.connector_token:
            raise RuntimeError("Connector connection ID and token are required")
        if mt5 is not None:
            mt5_result = self.connect()
            if mt5_result["status"] != "connected":
                raise RuntimeError(mt5_result["status"])
        with httpx.Client(timeout=10) as client:
            for symbol in self.symbols:
                self.ingest_historical_bars(client, symbol)
                self.ingest_historical_ticks(client, symbol)
                self.ingest_market_depth(client, symbol)
            while True:
                for symbol in self.symbols:
                    if not self.ingest_tick(client, symbol):
                        continue
                time.sleep(self.poll_seconds)


if __name__ == "__main__":
    MT5ConnectorAgent().run()
