import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app import order_flow as order_flow_module
from app.market_data_archive import ARCHIVE_STREAM_KEY, MarketDataArchive
from app.models import Base, MarketDataEvent
from app.order_flow import OrderFlowService


@pytest.fixture
async def archive_session_factory():
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


@pytest.mark.asyncio
async def test_archive_persists_raw_events_and_deduplicates_retries(
    archive_session_factory,
) -> None:
    archive = MarketDataArchive(archive_session_factory)
    await archive.start()
    try:
        snapshot = {"lastUpdateId": 10, "bids": [["100", "2"]], "asks": []}
        diff = {"U": 11, "u": 12, "E": 1_000, "b": [["100", "3"]], "a": []}
        normalized_trade = {
            "id": 42,
            "timestamp_ms": 2_000,
            "price": "100",
            "quantity": "1",
            "buyer_aggressor": True,
        }

        await archive.record_depth_snapshot("spot", "btcusdt", snapshot)
        await archive.record_depth_diff("spot", "btcusdt", diff)
        await archive.record_depth_diff("spot", "btcusdt", diff)
        await archive.record_aggregate_trade(
            "spot",
            "btcusdt",
            {"a": 42, "T": 2_000},
            normalized_trade,
        )
        await asyncio.wait_for(archive.queue.join(), timeout=5)

        async with archive_session_factory() as session:
            events = (
                await session.scalars(
                    select(MarketDataEvent).order_by(MarketDataEvent.id)
                )
            ).all()

        assert [(event.event_type, event.event_key) for event in events] == [
            ("depth_snapshot", "10"),
            ("depth_diff", "11:12"),
            ("aggregate_trade", "42"),
        ]
        assert events[1].sequence_start == 11
        assert events[1].sequence_end == 12
        assert events[1].payload == diff
        assert events[2].payload["normalized"] == normalized_trade
        assert archive.persisted_events == 3
    finally:
        await archive.stop()


@pytest.mark.asyncio
async def test_archive_retention_removes_only_expired_events(
    archive_session_factory,
) -> None:
    now = datetime.now(UTC)
    async with archive_session_factory() as session:
        session.add_all([
            MarketDataEvent(
                provider="binance",
                market="spot",
                symbol="BTCUSDT",
                event_type="depth_snapshot",
                event_key="1",
                sequence_start=1,
                sequence_end=1,
                received_at=now - timedelta(days=8),
                payload={"lastUpdateId": 1},
            ),
            MarketDataEvent(
                provider="binance",
                market="spot",
                symbol="BTCUSDT",
                event_type="depth_snapshot",
                event_key="2",
                sequence_start=2,
                sequence_end=2,
                received_at=now,
                payload={"lastUpdateId": 2},
            ),
        ])
        await session.commit()

    archive = MarketDataArchive(archive_session_factory)
    await archive._sweep_expired_events()

    async with archive_session_factory() as session:
        count = await session.scalar(select(func.count()).select_from(MarketDataEvent))

    assert count == 1


@pytest.mark.asyncio
async def test_archive_query_is_bounded_and_never_claims_replay_readiness(
    archive_session_factory,
) -> None:
    received_at = datetime.now(UTC)
    async with archive_session_factory() as session:
        session.add_all([
            MarketDataEvent(
                provider="binance",
                market="spot",
                symbol="BTCUSDT",
                event_type="depth_snapshot",
                event_key="10",
                sequence_start=10,
                sequence_end=10,
                received_at=received_at,
                payload={"lastUpdateId": 10},
            ),
            MarketDataEvent(
                provider="binance",
                market="spot",
                symbol="BTCUSDT",
                event_type="depth_diff",
                event_key="11:12",
                sequence_start=11,
                sequence_end=12,
                received_at=received_at,
                payload={"U": 11, "u": 12},
            ),
        ])
        await session.commit()

    archive = MarketDataArchive(archive_session_factory)
    result = await archive.query_events(
        provider="binance",
        market="spot",
        symbol="btcusdt",
        start=received_at - timedelta(seconds=1),
        end=received_at + timedelta(seconds=1),
        after_id=0,
        limit=1,
    )

    assert len(result["events"]) == 1
    assert result["has_more"] is True
    assert result["next_cursor"] == result["events"][0]["id"]
    assert result["replay_ready"] is False
    assert result["replay_status"] == "not_verified"


@pytest.mark.asyncio
async def test_archive_query_keeps_cfd_provider_and_volume_provenance_separate(
    archive_session_factory,
) -> None:
    received_at = datetime.now(UTC)
    async with archive_session_factory() as session:
        session.add(MarketDataEvent(
            provider="exness",
            market="cfd",
            symbol="XAUUSD",
            event_type="mt5_tick",
            event_key="connection:tick",
            source_timestamp_ms=1_000,
            received_at=received_at,
            payload={"volume_semantics": "broker_tick_or_real_volume"},
        ))
        await session.commit()

    archive = MarketDataArchive(archive_session_factory)
    result = await archive.query_events(
        provider="exness",
        market="cfd",
        symbol="xauusd",
        start=received_at - timedelta(seconds=1),
        end=received_at + timedelta(seconds=1),
        after_id=0,
        limit=10,
    )

    assert result["provider"] == "exness"
    assert result["market"] == "cfd"
    assert result["events"][0]["payload"]["volume_semantics"] == (
        "broker_tick_or_real_volume"
    )


@pytest.mark.asyncio
async def test_archive_replay_reconstructs_depth_and_trade_analytics_deterministically(
    archive_session_factory,
) -> None:
    start = datetime(2026, 1, 1, tzinfo=UTC)
    end = start + timedelta(minutes=1)
    events = [
        MarketDataEvent(
            provider="binance",
            market="spot",
            symbol="BTCUSDT",
            event_type="depth_snapshot",
            event_key="100",
            sequence_start=100,
            sequence_end=100,
            received_at=start - timedelta(seconds=1),
            payload={
                "lastUpdateId": 100,
                "bids": [["100", "2"]],
                "asks": [["101", "1"]],
            },
        ),
        MarketDataEvent(
            provider="binance",
            market="spot",
            symbol="BTCUSDT",
            event_type="depth_diff",
            event_key="101:102",
            sequence_start=101,
            sequence_end=102,
            received_at=start + timedelta(seconds=1),
            payload={"U": 101, "u": 102, "b": [["100", "3"]], "a": []},
        ),
        MarketDataEvent(
            provider="binance",
            market="spot",
            symbol="BTCUSDT",
            event_type="aggregate_trade",
            event_key="trade-1",
            source_timestamp_ms=int((start + timedelta(seconds=2)).timestamp() * 1000),
            received_at=start + timedelta(seconds=2),
            payload={
                "normalized": {
                    "id": 1,
                    "timestamp": (start + timedelta(seconds=2)).isoformat(),
                    "timestamp_ms": int(
                        (start + timedelta(seconds=2)).timestamp() * 1000
                    ),
                    "price": "100",
                    "quantity": "2",
                    "buyer_aggressor": True,
                }
            },
        ),
    ]
    async with archive_session_factory() as session:
        session.add_all(events)
        await session.commit()

    archive = MarketDataArchive(archive_session_factory)
    first = await archive.replay_order_flow("spot", "BTCUSDT", start, end, 100)
    second = await archive.replay_order_flow("spot", "BTCUSDT", start, end, 100)

    assert first == second
    assert first["replay_ready"] is True
    assert first["replay_status"] == "verified"
    assert first["book"]["bids"][0] == ["100", "3"]
    assert first["analytics"]["cvd"] == "2"
    assert first["coverage"]["aggregate_trades"] == 1
    assert first["full_order_flow_replay_ready"] is False
    assert first["coverage"]["trade_completeness"] == "unproven"
    assert first["coverage"]["full_window_proven"] is False


@pytest.mark.asyncio
async def test_coverage_manifest_reports_observed_ranges_without_overclaiming_completeness(
    archive_session_factory,
) -> None:
    start = datetime(2026, 1, 1, tzinfo=UTC)
    end = start + timedelta(minutes=1)
    events = [
        MarketDataEvent(
            provider="binance",
            market="spot",
            symbol="BTCUSDT",
            event_type="depth_snapshot",
            event_key="100",
            sequence_start=100,
            sequence_end=100,
            received_at=start - timedelta(seconds=2),
            payload={"lastUpdateId": 100, "bids": [], "asks": []},
        ),
        MarketDataEvent(
            provider="binance",
            market="spot",
            symbol="BTCUSDT",
            event_type="depth_diff",
            event_key="101:101",
            sequence_start=101,
            sequence_end=101,
            received_at=start + timedelta(seconds=1),
            payload={"U": 101, "u": 101, "b": [], "a": []},
        ),
        MarketDataEvent(
            provider="binance",
            market="spot",
            symbol="BTCUSDT",
            event_type="aggregate_trade",
            event_key="trade-1",
            source_timestamp_ms=int((start + timedelta(seconds=2)).timestamp() * 1000),
            received_at=start + timedelta(seconds=2),
            payload={
                "normalized": {
                    "id": 1,
                    "timestamp": (start + timedelta(seconds=2)).isoformat(),
                    "timestamp_ms": int(
                        (start + timedelta(seconds=2)).timestamp() * 1000
                    ),
                    "price": "100",
                    "quantity": "1",
                    "buyer_aggressor": True,
                }
            },
        ),
    ]
    async with archive_session_factory() as session:
        session.add_all(events)
        await session.commit()

    manifest = await MarketDataArchive(archive_session_factory).coverage_manifest(
        "spot",
        "BTCUSDT",
        start,
        end,
        100,
    )

    assert manifest["source"] == (
        "derived_on_request_from_persisted_market_data_events"
    )
    assert manifest["depth_replay_ready"] is True
    assert manifest["full_window_coverage_proven"] is False
    assert manifest["full_order_flow_replay_ready"] is False
    assert manifest["coverage"]["depth_diffs"] == 1
    assert manifest["coverage"]["aggregate_trades"] == 1
    assert manifest["coverage"]["trade_completeness"] == "unproven"
    assert manifest["coverage"]["last_depth_sequence"] == 101


@pytest.mark.asyncio
async def test_archive_replay_rejects_recorded_depth_gaps(
    archive_session_factory,
) -> None:
    start = datetime(2026, 1, 1, tzinfo=UTC)
    end = start + timedelta(minutes=1)
    async with archive_session_factory() as session:
        session.add_all([
            MarketDataEvent(
                provider="binance",
                market="spot",
                symbol="BTCUSDT",
                event_type="depth_snapshot",
                event_key="100",
                sequence_start=100,
                sequence_end=100,
                received_at=start - timedelta(seconds=1),
                payload={"lastUpdateId": 100, "bids": [], "asks": []},
            ),
            MarketDataEvent(
                provider="binance",
                market="spot",
                symbol="BTCUSDT",
                event_type="depth_gap",
                event_key="100:105:106",
                sequence_start=105,
                sequence_end=106,
                received_at=start + timedelta(seconds=1),
                payload={"expected_sequence": 101},
            ),
        ])
        await session.commit()

    result = await MarketDataArchive(archive_session_factory).replay_order_flow(
        "spot",
        "BTCUSDT",
        start,
        end,
        100,
    )

    assert result["replay_ready"] is False
    assert result["replay_status"] == "sequence_gap"


@pytest.mark.asyncio
async def test_archive_replay_reports_missing_snapshot_and_event_limit(
    archive_session_factory,
) -> None:
    start = datetime(2026, 1, 1, tzinfo=UTC)
    end = start + timedelta(minutes=1)
    archive = MarketDataArchive(archive_session_factory)

    missing = await archive.replay_order_flow("spot", "BTCUSDT", start, end, 10)
    assert missing["replay_status"] == "missing_snapshot"

    async with archive_session_factory() as session:
        session.add_all([
            MarketDataEvent(
                provider="binance",
                market="spot",
                symbol="BTCUSDT",
                event_type="depth_snapshot",
                event_key="100",
                sequence_start=100,
                sequence_end=100,
                received_at=start - timedelta(seconds=1),
                payload={"lastUpdateId": 100, "bids": [], "asks": []},
            ),
            MarketDataEvent(
                provider="binance",
                market="spot",
                symbol="BTCUSDT",
                event_type="depth_diff",
                event_key="101:101",
                sequence_start=101,
                sequence_end=101,
                received_at=start + timedelta(seconds=1),
                payload={"U": 101, "u": 101, "b": [], "a": []},
            ),
        ])
        await session.commit()

    limited = await archive.replay_order_flow("spot", "BTCUSDT", start, end, 1)
    assert limited["replay_ready"] is False
    assert limited["replay_status"] == "event_limit_exceeded"


@pytest.mark.asyncio
async def test_archive_replay_rejects_resnapshot_inside_requested_window(
    archive_session_factory,
) -> None:
    start = datetime(2026, 1, 1, tzinfo=UTC)
    end = start + timedelta(minutes=1)
    async with archive_session_factory() as session:
        session.add_all([
            MarketDataEvent(
                provider="binance",
                market="spot",
                symbol="BTCUSDT",
                event_type="depth_snapshot",
                event_key="100",
                sequence_start=100,
                sequence_end=100,
                received_at=start - timedelta(seconds=1),
                payload={"lastUpdateId": 100, "bids": [], "asks": []},
            ),
            MarketDataEvent(
                provider="binance",
                market="spot",
                symbol="BTCUSDT",
                event_type="depth_snapshot",
                event_key="102",
                sequence_start=102,
                sequence_end=102,
                received_at=start + timedelta(seconds=1),
                payload={"lastUpdateId": 102, "bids": [], "asks": []},
            ),
        ])
        await session.commit()

    result = await MarketDataArchive(archive_session_factory).replay_order_flow(
        "spot",
        "BTCUSDT",
        start,
        end,
        100,
    )

    assert result["replay_ready"] is False
    assert result["replay_status"] == "resnapshot_boundary"


@pytest.mark.asyncio
async def test_order_flow_service_archives_rest_snapshots_and_seed_trades(
    archive_session_factory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    snapshot = {"lastUpdateId": 10, "bids": [["100", "2"]], "asks": []}
    trade = {"a": 42, "p": "100", "q": "1", "T": 2_000, "m": False}

    class FakeResponse:
        def __init__(self, payload):
            self.payload = payload

        def raise_for_status(self) -> None:
            return None

        def json(self):
            return self.payload

    class FakeAsyncClient:
        def __init__(self, timeout):
            self.timeout = timeout

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, traceback):
            return None

        async def get(self, url, params):
            return FakeResponse(snapshot if "depth" in url else [trade])

    monkeypatch.setattr(order_flow_module.httpx, "AsyncClient", FakeAsyncClient)
    archive = MarketDataArchive(archive_session_factory)
    service = OrderFlowService(archive=archive)
    await archive.start()
    try:
        await service.fetch_depth_snapshot("spot", "BTCUSDT")
        await service.seed_trades("spot", "BTCUSDT")
        await asyncio.wait_for(archive.queue.join(), timeout=5)

        async with archive_session_factory() as session:
            events = (
                await session.scalars(
                    select(MarketDataEvent).order_by(MarketDataEvent.event_type)
                )
            ).all()

        assert [event.event_type for event in events] == [
            "aggregate_trade",
            "depth_snapshot",
        ]
        assert events[0].event_key == "42"
        assert events[1].event_key == "10"
    finally:
        await archive.stop()


class FakeRedisStream:
    def __init__(self):
        self.entries = []
        self.pending = {}
        self.counter = 0
        self.flushed = asyncio.Event()

    async def ping(self):
        return True

    async def xgroup_create(self, *args, **kwargs):
        return True

    async def xadd(self, stream, fields):
        self.counter += 1
        entry_id = f"{self.counter}-0"
        self.entries.append((entry_id, fields))
        return entry_id

    async def xreadgroup(self, group, consumer, streams, count, block=None):
        requested_id = next(iter(streams.values()))
        if requested_id == ">":
            selected = self.entries[:count]
            self.entries = self.entries[count:]
            self.pending.update({entry_id: fields for entry_id, fields in selected})
            return [(ARCHIVE_STREAM_KEY, selected)] if selected else []
        selected = [
            (entry_id, fields)
            for entry_id, fields in self.pending.items()
            if entry_id in self.pending
        ][:count]
        return [(ARCHIVE_STREAM_KEY, selected)] if selected else []

    async def xautoclaim(self, *args, **kwargs):
        return ["0-0", [], []]

    async def xack(self, stream, group, *entry_ids):
        self.acked = entry_ids
        return len(entry_ids)

    async def xdel(self, stream, *entry_ids):
        for entry_id in entry_ids:
            self.pending.pop(entry_id, None)
        self.flushed.set()
        return len(entry_ids)

    async def aclose(self):
        return None


@pytest.mark.asyncio
async def test_redis_stream_acknowledges_only_after_database_persist(
    archive_session_factory,
) -> None:
    redis = FakeRedisStream()
    archive = MarketDataArchive(archive_session_factory, redis_client=redis)
    await archive.start()
    try:
        await archive.record_depth_snapshot(
            "spot",
            "BTCUSDT",
            {"lastUpdateId": 10, "bids": [], "asks": []},
        )
        await asyncio.wait_for(redis.flushed.wait(), timeout=5)

        async with archive_session_factory() as session:
            event = await session.scalar(select(MarketDataEvent))

        assert event is not None
        assert event.event_key == "10"
        assert redis.acked
        assert archive.redis_stream_pending == 0
    finally:
        await archive.stop()
