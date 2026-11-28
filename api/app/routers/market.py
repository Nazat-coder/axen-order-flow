from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect

from app.market import MarketService


router = APIRouter(prefix="/api/v1/market", tags=["market"])
service = MarketService()


@router.get("/symbols")
async def symbols() -> dict:
    settings = service.settings
    return {
        "symbols": settings.market_symbols,
        "symbols_by_market": {
            "spot": settings.symbols_for_market("spot"),
            "futures": settings.symbols_for_market("futures"),
        },
        "markets": ["spot", "futures"],
    }


@router.get("/{market}/ticker/{symbol}")
async def ticker(market: str, symbol: str) -> dict:
    if market not in ("spot", "futures"):
        raise HTTPException(status_code=422, detail="Unsupported market")
    return await service.fetch_ticker(market, symbol.upper())


@router.get("/{market}/trades/{symbol}")
async def aggregate_trades(
    market: str,
    symbol: str,
    limit: int = Query(default=1000, ge=1, le=1000),
    end_time: int | None = Query(default=None, alias="endTime", ge=0),
    from_id: int | None = Query(default=None, alias="fromId", ge=0),
) -> dict:
    if market not in ("spot", "futures"):
        raise HTTPException(status_code=422, detail="Unsupported market")
    if end_time is not None and from_id is not None:
        raise HTTPException(status_code=422, detail="Use either endTime or fromId, not both")
    return {
        "market": market,
        "symbol": symbol.upper(),
        "trades": await service.fetch_aggregate_trades(
            market,
            symbol,
            limit,
            end_time,
            from_id,
        ),
    }


@router.get("/{market}/snapshot")
async def snapshot(market: str) -> dict:
    if market not in ("spot", "futures"):
        raise HTTPException(status_code=422, detail="Unsupported market")
    return {"market": market, "tickers": service.snapshot(market)}


@router.get("/{market}/klines/{symbol}")
async def klines(
    market: str,
    symbol: str,
    interval: str = "5m",
    limit: int = 500,
    end_time: int | None = Query(default=None, alias="endTime", ge=0),
) -> dict:
    if market not in ("spot", "futures"):
        raise HTTPException(status_code=422, detail="Unsupported market")
    if interval not in {
        "1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h",
        "8h", "12h", "1d", "3d", "1w", "1M",
    }:
        raise HTTPException(status_code=422, detail="Unsupported kline interval")
    if not 1 <= limit <= 1000:
        raise HTTPException(status_code=422, detail="Kline limit must be between 1 and 1000")
    rows = await service.fetch_klines(market, symbol, interval, limit, end_time)
    return {
        "market": market,
        "symbol": symbol.upper(),
        "interval": interval,
        "candles": rows,
    }


@router.websocket("/{market}/stream")
async def stream(websocket: WebSocket, market: str) -> None:
    if market not in ("spot", "futures"):
        await websocket.close(code=1008)
        return
    await service.connect(websocket, market)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        service.connections.discard(websocket)


@router.websocket("/{market}/{symbol}/kline/{interval}/stream")
async def kline_stream(websocket: WebSocket, market: str, symbol: str, interval: str) -> None:
    if market not in ("spot", "futures") or interval not in {
        "1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h",
        "8h", "12h", "1d", "3d", "1w", "1M",
    }:
        await websocket.close(code=1008)
        return
    await service.proxy_kline_stream(websocket, market, symbol, interval)
