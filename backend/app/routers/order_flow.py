import re
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect

from app.order_flow import MAX_SHARED_SNAPSHOT_AGE_SECONDS, OrderFlowService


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


@router.get("/archive/status")
async def archive_status() -> dict:
    return {
        **service.archive.status(),
        "shared_state_enabled": service.settings.market_data_shared_state_enabled,
        "collector_role": (
            "leader"
            if service.collecting and service.coordinator is not None
            else "follower"
            if service.coordinator is not None
            else "single_process"
        ),
        "shared_state_error": service.last_shared_state_error,
        "depth_gap_count": service.depth_gap_count,
        "last_depth_gap_at": service.last_depth_gap_at,
        "shared_snapshot_max_age_seconds": MAX_SHARED_SNAPSHOT_AGE_SECONDS,
        "stale_shared_snapshots": sum(
            1
            for market, symbol in service.shared_snapshots
            if not service.has_fresh_shared_snapshot(market, symbol)
        ),
    }


def use_shared_state_or_raise(market: str, symbol: str) -> None:
    if (
        service.settings.market_data_shared_state_enabled
        and not service.collecting
        and not service.has_fresh_shared_snapshot(market, symbol)
    ):
        raise HTTPException(
            status_code=503,
            detail="Shared order-flow snapshot is not available yet",
        )


@router.get("/archive/{market}/{symbol}")
async def archived_market_data(
    market: str,
    symbol: str,
    provider: str = Query(default="binance", pattern="^(binance|vantage|exness)$"),
    from_ms: int = Query(ge=0),
    to_ms: int = Query(ge=0),
    after_id: int = Query(default=0, ge=0),
    limit: int = Query(default=200, ge=1, le=1_000),
) -> dict:
    if provider == "binance":
        validate_market(market)
        symbol = validate_symbol(market, symbol)
    elif market != "cfd" or re.fullmatch(r"[A-Za-z0-9._-]{1,64}", symbol) is None:
        raise HTTPException(
            status_code=422,
            detail="Broker archives require a valid CFD symbol",
        )
    if to_ms < from_ms:
        raise HTTPException(status_code=422, detail="to_ms must be >= from_ms")

    try:
        start = datetime.fromtimestamp(from_ms / 1000, tz=UTC)
        end = datetime.fromtimestamp(to_ms / 1000, tz=UTC)
    except (OSError, OverflowError, ValueError) as exc:
        raise HTTPException(status_code=422, detail="Invalid archive time range") from exc
    max_window = service.archive.retention_days * 86_400
    if end - start > timedelta(seconds=max_window):
        raise HTTPException(
            status_code=422,
            detail="Archive query window exceeds configured retention",
        )
    return await service.archive.query_events(
        provider=provider,
        market=market,
        symbol=symbol,
        start=start,
        end=end,
        after_id=after_id,
        limit=limit,
    )


@router.get("/archive/replay/{market}/{symbol}")
async def replay_archived_order_flow(
    market: str,
    symbol: str,
    from_ms: int = Query(ge=0),
    to_ms: int = Query(ge=0),
    max_events: int = Query(default=50_000, ge=1, le=50_000),
) -> dict:
    validate_market(market)
    symbol = validate_symbol(market, symbol)
    if to_ms < from_ms:
        raise HTTPException(status_code=422, detail="to_ms must be >= from_ms")
    try:
        start = datetime.fromtimestamp(from_ms / 1000, tz=UTC)
        end = datetime.fromtimestamp(to_ms / 1000, tz=UTC)
    except (OSError, OverflowError, ValueError) as exc:
        raise HTTPException(status_code=422, detail="Invalid replay time range") from exc
    max_window = service.archive.retention_days * 86_400
    if end - start > timedelta(seconds=max_window):
        raise HTTPException(
            status_code=422,
            detail="Replay window exceeds configured retention",
        )
    return await service.archive.replay_order_flow(
        market=market,
        symbol=symbol,
        start=start,
        end=end,
        max_events=max_events,
    )


@router.get("/archive/coverage/{market}/{symbol}")
async def archived_market_data_coverage(
    market: str,
    symbol: str,
    from_ms: int = Query(ge=0),
    to_ms: int = Query(ge=0),
    max_events: int = Query(default=50_000, ge=1, le=50_000),
) -> dict:
    validate_market(market)
    symbol = validate_symbol(market, symbol)
    if to_ms < from_ms:
        raise HTTPException(status_code=422, detail="to_ms must be >= from_ms")
    try:
        start = datetime.fromtimestamp(from_ms / 1000, tz=UTC)
        end = datetime.fromtimestamp(to_ms / 1000, tz=UTC)
    except (OSError, OverflowError, ValueError) as exc:
        raise HTTPException(status_code=422, detail="Invalid coverage time range") from exc
    max_window = service.archive.retention_days * 86_400
    if end - start > timedelta(seconds=max_window):
        raise HTTPException(
            status_code=422,
            detail="Coverage window exceeds configured retention",
        )
    return await service.archive.coverage_manifest(
        market=market,
        symbol=symbol,
        start=start,
        end=end,
        max_events=max_events,
    )


@router.get("/{market}/{symbol}/book")
async def order_book(market: str, symbol: str, depth: int = 20) -> dict:
    validate_market(market)
    symbol = validate_symbol(market, symbol)
    depth = max(1, min(depth, 100))
    if not service.settings.market_data_shared_state_enabled or service.collecting:
        await service.refresh_rest(market, symbol)
    use_shared_state_or_raise(market, symbol)
    book = service.snapshot_for(market, symbol)["book"]
    bids = book["bids"][:depth]
    asks = book["asks"][:depth]
    return {
        "market": market,
        "symbol": symbol.upper(),
        **book,
        "bids": bids,
        "asks": asks,
    }


@router.get("/{market}/{symbol}/analytics")
async def analytics(
    market: str,
    symbol: str,
    bin_size: str = Query(default="1", min_length=1, max_length=32),
) -> dict:
    validate_market(market)
    symbol = validate_symbol(market, symbol)
    if not service.settings.market_data_shared_state_enabled or service.collecting:
        await service.refresh_rest(market, symbol)
    use_shared_state_or_raise(market, symbol)
    try:
        analytics_snapshot = (
            service.snapshot_for(market, symbol)["analytics"]
            if service.settings.market_data_shared_state_enabled
            and not service.collecting
            else service.analytics_for(market, symbol, bin_size).snapshot()
        )
        return {
            "market": market,
            "symbol": symbol.upper(),
            **analytics_snapshot,
        }
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Invalid bin size") from exc


@router.get("/{market}/{symbol}/liquidity")
async def liquidity(market: str, symbol: str) -> dict:
    validate_market(market)
    symbol = validate_symbol(market, symbol)
    use_shared_state_or_raise(market, symbol)
    return {
        "market": market,
        "symbol": symbol.upper(),
        **service.snapshot_for(market, symbol)["liquidity"],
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
    if (
        service.settings.market_data_shared_state_enabled
        and not service.collecting
        and not service.has_fresh_shared_snapshot(market, symbol)
    ):
        await websocket.close(code=1013, reason="Shared order-flow snapshot unavailable")
        return
    service.connections[websocket] = (market, symbol)
    try:
        await websocket.send_json(service.snapshot_payload(market, symbol))
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        service.connections.pop(websocket, None)
