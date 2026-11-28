import hashlib
import json
from datetime import UTC, datetime
from decimal import Decimal
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db
from app.dependencies import get_public_user
from app.models import (
    BrokerConnection,
    BrokerSymbolMapping,
    CanonicalInstrument,
    MarketBar,
    MarketDepthSnapshot,
    MarketDataEvent,
    MarketTick,
    User,
)
from app.mt5 import validate_bar, validate_tick


router = APIRouter(prefix="/api/v1/mt5", tags=["mt5"])
settings = get_settings()


class ConnectionRequest(BaseModel):
    broker_id: str = Field(pattern=r"^(vantage|exness)$")
    name: str = Field(min_length=1, max_length=100)
    terminal_id: str = Field(min_length=1, max_length=100)
    server: str = Field(default="", max_length=255)
    account_masked: str = Field(default="", max_length=32)
    connector_token: str | None = Field(default=None, min_length=16, max_length=256)


class TickRequest(BaseModel):
    broker_symbol: str = Field(min_length=1, max_length=64)
    bid: Decimal = Field(gt=0)
    ask: Decimal = Field(gt=0)
    last: Decimal | None = Field(default=None, ge=0)
    volume: int | None = Field(default=None, ge=0)
    volume_real: Decimal | None = Field(default=None, ge=0)
    source_timestamp: datetime
    source_metadata: dict | None = None


class BarRequest(BaseModel):
    broker_symbol: str = Field(min_length=1, max_length=64)
    timeframe: str = Field(min_length=2, max_length=8)
    open: Decimal = Field(gt=0)
    high: Decimal = Field(gt=0)
    low: Decimal = Field(gt=0)
    close: Decimal = Field(gt=0)
    tick_volume: int = Field(default=0, ge=0)
    real_volume: Decimal | None = Field(default=None, ge=0)
    source_timestamp: datetime
    source_metadata: dict | None = None


class DepthRequest(BaseModel):
    broker_symbol: str = Field(min_length=1, max_length=64)
    source_timestamp: datetime
    depth: dict
    source_metadata: dict | None = None


class MappingRequest(BaseModel):
    canonical_id: str = Field(min_length=1, max_length=64)
    display_name: str = Field(min_length=1, max_length=128)
    asset_class: str = Field(min_length=1, max_length=32)
    broker_symbol: str = Field(min_length=1, max_length=64)
    digits: int | None = Field(default=None, ge=0, le=12)
    point: Decimal | None = Field(default=None, gt=0)
    tick_size: Decimal | None = Field(default=None, gt=0)
    contract_size: Decimal | None = Field(default=None, gt=0)
    metadata: dict | None = None


def _connector_authorized(connection: BrokerConnection, token: str | None) -> bool:
    if not token or token not in settings.mt5_connector_tokens:
        return False
    token_id = hashlib.sha256(token.encode("utf-8")).hexdigest()[:16]
    return connection.connector_token_id == token_id


def _connection_payload(record: BrokerConnection) -> dict:
    return {
        "id": record.id,
        "broker_id": record.broker_id,
        "name": record.name,
        "terminal_id": record.terminal_id,
        "server": record.server,
        "account_masked": record.account_masked,
        "status": record.status,
        "last_success_at": record.last_success_at.isoformat() if record.last_success_at else None,
        "metadata": record.health_metadata,
    }


def _archive_event(
    provider: str,
    connection_id: str,
    broker_symbol: str,
    event_type: str,
    source_timestamp: datetime,
    payload: dict,
) -> MarketDataEvent:
    normalized_time = (
        source_timestamp.replace(tzinfo=UTC)
        if source_timestamp.tzinfo is None
        else source_timestamp.astimezone(UTC)
    )
    encoded_payload = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    fingerprint = hashlib.sha256(encoded_payload.encode("utf-8")).hexdigest()
    return MarketDataEvent(
        provider=provider,
        market="cfd",
        symbol=broker_symbol.upper(),
        event_type=event_type,
        event_key=f"{connection_id}:{normalized_time.isoformat()}:{fingerprint}",
        source_timestamp_ms=int(normalized_time.timestamp() * 1000),
        payload={
            "connection_id": connection_id,
            "volume_semantics": "broker_tick_or_real_volume",
            "data": payload,
        },
    )


@router.post("/connections", status_code=201)
async def create_connection(
    request: ConnectionRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_public_user),
) -> dict:
    connector_token_id = ""
    if request.connector_token is not None:
        if request.connector_token not in settings.mt5_connector_tokens:
            raise HTTPException(status_code=422, detail="Unknown connector token")
        connector_token_id = hashlib.sha256(
            request.connector_token.encode("utf-8")
        ).hexdigest()[:16]
    record = BrokerConnection(
        id=str(uuid4()),
        broker_id=request.broker_id,
        name=request.name,
        terminal_id=request.terminal_id,
        server=request.server,
        account_masked=request.account_masked,
        status="disconnected",
        connector_token_id=connector_token_id,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return _connection_payload(record)


@router.get("/connections")
async def list_connections(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_public_user),
) -> dict:
    result = await db.execute(select(BrokerConnection).order_by(BrokerConnection.updated_at.desc()))
    return {"connections": [_connection_payload(record) for record in result.scalars().all()]}


@router.post("/connections/{connection_id}/disconnect")
async def disconnect_connection(
    connection_id: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_public_user),
) -> dict:
    record = await db.get(BrokerConnection, connection_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Broker connection not found")
    record.status = "disconnected"
    record.updated_at = datetime.now(UTC)
    await db.commit()
    await db.refresh(record)
    return _connection_payload(record)


@router.post("/connections/{connection_id}/ticks")
async def ingest_tick(
    connection_id: str,
    request: TickRequest,
    x_connector_token: str | None = Header(default=None, alias="X-Connector-Token"),
    db: AsyncSession = Depends(get_db),
) -> dict:
    record = await db.get(BrokerConnection, connection_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Broker connection not found")
    if not _connector_authorized(record, x_connector_token):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Connector not authorized")
    try:
        tick = validate_tick(request.model_dump(mode="python"))
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.add(MarketTick(
        broker_connection_id=connection_id,
        broker_symbol=request.broker_symbol.upper(),
        bid=tick["bid"],
        ask=tick["ask"],
        last=tick["last"],
        volume=request.volume,
        volume_real=request.volume_real,
        source_timestamp=tick["source_timestamp"],
        source_metadata=request.source_metadata,
    ))
    db.add(_archive_event(
        provider=record.broker_id,
        connection_id=connection_id,
        broker_symbol=request.broker_symbol,
        event_type="mt5_tick",
        source_timestamp=tick["source_timestamp"],
        payload={
            "bid": tick["bid"],
            "ask": tick["ask"],
            "last": tick["last"],
            "tick_volume": request.volume,
            "real_volume": request.volume_real,
            "source_metadata": request.source_metadata,
        },
    ))
    record.status = "connected"
    record.last_success_at = datetime.now(UTC)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return {"accepted": True, "duplicate": True}
    return {"accepted": True, "duplicate": False}


@router.post("/connections/{connection_id}/bars")
async def ingest_bars(
    connection_id: str,
    requests: list[BarRequest],
    x_connector_token: str | None = Header(default=None, alias="X-Connector-Token"),
    db: AsyncSession = Depends(get_db),
) -> dict:
    record = await db.get(BrokerConnection, connection_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Broker connection not found")
    if not _connector_authorized(record, x_connector_token):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Connector not authorized")
    accepted = 0
    duplicates = 0
    for request in requests[:1000]:
        try:
            bar = validate_bar(request.model_dump(mode="python"))
        except (KeyError, ValueError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        try:
            async with db.begin_nested():
                db.add(MarketBar(
                    broker_connection_id=connection_id,
                    broker_symbol=request.broker_symbol.upper(),
                    timeframe=bar["timeframe"],
                    open=bar["open"],
                    high=bar["high"],
                    low=bar["low"],
                    close=bar["close"],
                    tick_volume=bar["tick_volume"],
                    real_volume=request.real_volume,
                    source_timestamp=bar["source_timestamp"],
                    source_metadata=request.source_metadata,
                ))
                db.add(_archive_event(
                    provider=record.broker_id,
                    connection_id=connection_id,
                    broker_symbol=request.broker_symbol,
                    event_type="mt5_bar",
                    source_timestamp=bar["source_timestamp"],
                    payload={
                        "timeframe": bar["timeframe"],
                        "open": bar["open"],
                        "high": bar["high"],
                        "low": bar["low"],
                        "close": bar["close"],
                        "tick_volume": bar["tick_volume"],
                        "real_volume": request.real_volume,
                        "source_metadata": request.source_metadata,
                    },
                ))
                await db.flush()
            accepted += 1
        except IntegrityError:
            duplicates += 1
            continue
    record.status = "connected"
    record.last_success_at = datetime.now(UTC)
    await db.commit()
    return {"accepted": accepted, "duplicates": duplicates}


@router.post("/connections/{connection_id}/depth")
async def ingest_depth(
    connection_id: str,
    request: DepthRequest,
    x_connector_token: str | None = Header(default=None, alias="X-Connector-Token"),
    db: AsyncSession = Depends(get_db),
) -> dict:
    record = await db.get(BrokerConnection, connection_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Broker connection not found")
    if not _connector_authorized(record, x_connector_token):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Connector not authorized")
    normalized_time = request.source_timestamp
    if normalized_time.tzinfo is None:
        normalized_time = normalized_time.replace(tzinfo=UTC)
    else:
        normalized_time = normalized_time.astimezone(UTC)
    db.add(MarketDepthSnapshot(
        broker_connection_id=connection_id,
        broker_symbol=request.broker_symbol.upper(),
        source_timestamp=normalized_time,
        depth=request.depth,
        source_metadata=request.source_metadata,
    ))
    db.add(_archive_event(
        provider=record.broker_id,
        connection_id=connection_id,
        broker_symbol=request.broker_symbol,
        event_type="mt5_depth_snapshot",
        source_timestamp=normalized_time,
        payload={
            "depth": request.depth,
            "source_metadata": request.source_metadata,
        },
    ))
    await db.commit()
    return {"accepted": True}


@router.put("/connections/{connection_id}/mappings")
async def put_mapping(
    connection_id: str,
    request: MappingRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_public_user),
) -> dict:
    record = await db.get(BrokerConnection, connection_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Broker connection not found")
    result = await db.execute(
        select(CanonicalInstrument).where(
            CanonicalInstrument.canonical_id == request.canonical_id
        )
    )
    instrument = result.scalar_one_or_none()
    if instrument is None:
        instrument = CanonicalInstrument(
            canonical_id=request.canonical_id,
            display_name=request.display_name,
            asset_class=request.asset_class,
        )
        db.add(instrument)
        await db.flush()
    result = await db.execute(
        select(BrokerSymbolMapping).where(
            BrokerSymbolMapping.broker_connection_id == connection_id,
            BrokerSymbolMapping.broker_symbol == request.broker_symbol.upper(),
        )
    )
    mapping = result.scalar_one_or_none()
    if mapping is None:
        mapping = BrokerSymbolMapping(
            broker_connection_id=connection_id,
            canonical_instrument_id=instrument.id,
            broker_symbol=request.broker_symbol.upper(),
        )
        db.add(mapping)
    mapping.digits = request.digits
    mapping.point = request.point
    mapping.tick_size = request.tick_size
    mapping.contract_size = request.contract_size
    mapping.metadata_json = request.metadata
    await db.commit()
    await db.refresh(mapping)
    return {
        "broker_connection_id": mapping.broker_connection_id,
        "canonical_instrument_id": mapping.canonical_instrument_id,
        "broker_symbol": mapping.broker_symbol,
        "digits": mapping.digits,
        "point": str(mapping.point) if mapping.point is not None else None,
        "tick_size": str(mapping.tick_size) if mapping.tick_size is not None else None,
        "contract_size": str(mapping.contract_size) if mapping.contract_size is not None else None,
    }


@router.get("/ticks")
async def list_latest_ticks(
    broker_id: str | None = None,
    symbol: str | None = None,
    limit: int = 100,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_public_user),
) -> dict:
    result = await db.execute(select(BrokerConnection))
    connections = result.scalars().all()
    allowed = {
        record.id
        for record in connections
        if broker_id is None or record.broker_id == broker_id
    }
    result = await db.execute(
        select(MarketTick)
        .order_by(MarketTick.source_timestamp.desc())
        .limit(max(1, min(limit, 1000)))
    )
    ticks = [
        tick for tick in result.scalars().all()
        if tick.broker_connection_id in allowed
        and (symbol is None or tick.broker_symbol == symbol.upper())
    ]
    return {
        "ticks": [
            {
                "broker_connection_id": tick.broker_connection_id,
                "broker_symbol": tick.broker_symbol,
                "bid": str(tick.bid),
                "ask": str(tick.ask),
                "last": str(tick.last) if tick.last is not None else None,
                "tick_volume": tick.volume,
                "real_volume": str(tick.volume_real) if tick.volume_real is not None else None,
                "source_timestamp": tick.source_timestamp.isoformat(),
            }
            for tick in ticks
        ]
    }


@router.get("/bars")
async def list_bars(
    broker_id: str,
    symbol: str,
    timeframe: str = "M1",
    limit: int = 1000,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_public_user),
) -> dict:
    if timeframe not in {
        "M1", "M2", "M3", "M4", "M5", "M6", "M10", "M12", "M15", "M20",
        "M30", "H1", "H2", "H3", "H4", "H6", "H8", "H12",
        "D1", "W1", "MN1",
    }:
        raise HTTPException(status_code=422, detail="Unsupported timeframe")
    connections = (await db.execute(
        select(BrokerConnection).where(BrokerConnection.broker_id == broker_id)
    )).scalars().all()
    if not connections:
        return {"broker_id": broker_id, "symbol": symbol.upper(), "timeframe": timeframe, "candles": []}
    connection_ids = [record.id for record in connections]
    result = await db.execute(
        select(MarketBar)
        .where(
            MarketBar.broker_connection_id.in_(connection_ids),
            MarketBar.broker_symbol == symbol.upper(),
            MarketBar.timeframe == timeframe,
        )
        .order_by(MarketBar.source_timestamp.desc())
        .limit(max(1, min(limit, 1000)))
    )
    bars = list(reversed(result.scalars().all()))
    return {
        "broker_id": broker_id,
        "symbol": symbol.upper(),
        "timeframe": timeframe,
        "candles": [
            {
                "time": int(bar.source_timestamp.timestamp()),
                "open": str(bar.open),
                "high": str(bar.high),
                "low": str(bar.low),
                "close": str(bar.close),
                "tick_volume": bar.tick_volume,
                "real_volume": str(bar.real_volume) if bar.real_volume is not None else None,
            }
            for bar in bars
        ],
    }
