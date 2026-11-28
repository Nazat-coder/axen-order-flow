from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect

from app.order_flow import OrderFlowService


router = APIRouter(prefix="/api/v1/order-flow", tags=["order-flow"])
service = OrderFlowService()


def validate_market(market: str) -> str:
    if market not in ("spot", "futures"):
        raise HTTPException(status_code=422, detail="Unsupported market")
    return market


def validate_symbol(market: str, symbol: str) -> str:
    normalized = symbol.upper()
    if normalized not in service.settings.symbols_for_market(market):
        raise HTTPException(
            status_code=422,
            detail="Symbol is not configured for live order-flow data",
        )
    return normalized


@router.get("/{market}/{symbol}/book")
async def order_book(market: str, symbol: str, depth: int = 20) -> dict:
    validate_market(market)
    symbol = validate_symbol(market, symbol)
    depth = max(1, min(depth, 100))
    await service.refresh_rest(market, symbol)
    book = service.book(market, symbol)
    return {
        "market": market,
        "symbol": symbol.upper(),
        **book.snapshot(depth),
    }


@router.get("/{market}/{symbol}/analytics")
async def analytics(
    market: str,
    symbol: str,
    bin_size: str = Query(default="1", min_length=1, max_length=32),
) -> dict:
    validate_market(market)
    symbol = validate_symbol(market, symbol)
    await service.refresh_rest(market, symbol)
    try:
        return {
            "market": market,
            "symbol": symbol.upper(),
            **service.analytics_for(market, symbol, bin_size).snapshot(),
        }
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Invalid bin size") from exc


@router.get("/{market}/{symbol}/liquidity")
async def liquidity(market: str, symbol: str) -> dict:
    validate_market(market)
    symbol = validate_symbol(market, symbol)
    return {
        "market": market,
        "symbol": symbol.upper(),
        **service.heatmap(market, symbol).snapshot(),
    }


@router.websocket("/{market}/{symbol}/stream")
async def order_flow_stream(websocket: WebSocket, market: str, symbol: str) -> None:
    if market not in ("spot", "futures"):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        symbol = validate_symbol(market, symbol)
    except HTTPException:
        await websocket.close(code=1008, reason="Symbol is not configured")
        return
    service.connections[websocket] = (market, symbol)
    try:
        await websocket.send_json({
            "market": market,
            "symbol": symbol,
            "book": service.book(market, symbol).snapshot(),
            "analytics": service.analytics_for(market, symbol).snapshot(),
            "liquidity": service.heatmap(market, symbol).snapshot(),
        })
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        service.connections.pop(websocket, None)
