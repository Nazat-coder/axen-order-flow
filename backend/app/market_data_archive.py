import asyncio
import json
import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from redis.asyncio import Redis
from redis.exceptions import RedisError, ResponseError
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import get_settings
from app.database import SessionLocal
from app.models import MarketDataEvent


logger = logging.getLogger(__name__)
ARCHIVE_PROVIDER = "binance"
RETENTION_SWEEP_INTERVAL_SECONDS = 300
RETENTION_DELETE_BATCH_SIZE = 10_000
RETENTION_MAX_BATCHES_PER_SWEEP = 10
ARCHIVE_STREAM_KEY = "axen:market-data:archive"
ARCHIVE_CONSUMER_GROUP = "postgres-archive-writers"
ARCHIVE_RECLAIM_IDLE_MS = 5_000


class MarketDataArchive:
    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession] | None = None,
        redis_client: Redis | None = None,
    ) -> None:
        settings = get_settings()
        self.session_factory = session_factory or SessionLocal
        self.redis_stream_enabled = (
            settings.market_data_shared_state_enabled or redis_client is not None
        )
        self.redis: Redis | None = redis_client
        self.redis_client_owned = redis_client is None
        self.consumer_id = uuid4().hex
        self.retention_days = settings.market_data_archive_retention_days
        self.batch_size = settings.market_data_archive_batch_size
        self.flush_interval = settings.market_data_archive_flush_interval_seconds
        self.queue_capacity = settings.market_data_archive_queue_size
        self.queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(
            maxsize=self.queue_capacity
        )
        self._task: asyncio.Task[None] | None = None
        self._stopping = False
        self.last_persisted_at: datetime | None = None
        self.persisted_events = 0
        self.failed_batches = 0
        self.last_error: str | None = None
        self.in_flight_events = 0
        self.redis_stream_pending = 0

    @property
    def running(self) -> bool:
        return self._task is not None and not self._task.done()

    def status(self) -> dict[str, Any]:
        if not self.running:
            state = "stopped"
        elif self.last_error is not None:
            state = "degraded"
        else:
            state = "running"
        return {
            "state": state,
            "retention_days": self.retention_days,
            "queued_events": self.queue.qsize(),
            "in_flight_events": self.in_flight_events,
            "queue_capacity": self.queue.maxsize,
            "persisted_events": self.persisted_events,
            "failed_batches": self.failed_batches,
            "last_persisted_at": (
                self.last_persisted_at.isoformat()
                if self.last_persisted_at is not None
                else None
            ),
            "last_error": self.last_error,
            "durable_stream_enabled": self.redis_stream_enabled,
            "stream_pending_events": self.redis_stream_pending,
        }

    async def start(self) -> None:
        if self.running:
            return
        self._stopping = False
        if self.redis_stream_enabled:
            if self.redis is None:
                self.redis = Redis.from_url(
                    get_settings().redis_url,
                    decode_responses=True,
                )
            try:
                await self.redis.ping()
                try:
                    await self.redis.xgroup_create(
                        ARCHIVE_STREAM_KEY,
                        ARCHIVE_CONSUMER_GROUP,
                        id="0",
                        mkstream=True,
                    )
                except ResponseError as exc:
                    if "BUSYGROUP" not in str(exc):
                        raise
            except RedisError:
                if self.redis_client_owned:
                    await self.redis.aclose()
                    self.redis = None
                raise
        self._task = asyncio.create_task(self._run(), name="market-data-archive")

    async def stop(self, drain_timeout_seconds: float = 15) -> None:
        task = self._task
        if task is None:
            return
        drained = False
        if self.running:
            self._stopping = True
            try:
                if self.redis_stream_enabled:
                    await asyncio.wait_for(task, timeout=drain_timeout_seconds)
                    drained = True
                else:
                    await asyncio.wait_for(
                        self.queue.join(),
                        timeout=drain_timeout_seconds,
                    )
                    drained = True
            except TimeoutError:
                logger.error(
                    "Market-data archive shutdown timed out with %d queued and %d in-flight events",
                    self.queue.qsize(),
                    self.in_flight_events,
                )
        if not task.done():
            task.cancel()
        result = await asyncio.gather(task, return_exceptions=True)
        if result and isinstance(result[0], BaseException) and not isinstance(
            result[0],
            asyncio.CancelledError,
        ):
            logger.error("Market-data archive task stopped unexpectedly: %s", result[0])
        self._task = None
        if self.redis is not None and self.redis_client_owned:
            try:
                await self.redis.aclose()
            except RedisError:
                logger.exception("Could not close market-data archive Redis client")
            self.redis = None
        if drained and self.queue.empty() and self.in_flight_events == 0:
            self.queue = asyncio.Queue(maxsize=self.queue_capacity)

    async def record_depth_snapshot(
        self,
        market: str,
        symbol: str,
        payload: dict[str, Any],
    ) -> None:
        sequence = int(payload["lastUpdateId"])
        await self._enqueue({
            "provider": ARCHIVE_PROVIDER,
            "market": market,
            "symbol": symbol.upper(),
            "event_type": "depth_snapshot",
            "event_key": str(sequence),
            "source_timestamp_ms": None,
            "sequence_start": sequence,
            "sequence_end": sequence,
            "payload": payload,
        })

    async def record_depth_diff(
        self,
        market: str,
        symbol: str,
        payload: dict[str, Any],
    ) -> None:
        first_sequence = int(payload["U"])
        final_sequence = int(payload["u"])
        source_timestamp = payload.get("E", payload.get("T"))
        await self._enqueue({
            "provider": ARCHIVE_PROVIDER,
            "market": market,
            "symbol": symbol.upper(),
            "event_type": "depth_diff",
            "event_key": f"{first_sequence}:{final_sequence}",
            "source_timestamp_ms": (
                int(source_timestamp) if source_timestamp is not None else None
            ),
            "sequence_start": first_sequence,
            "sequence_end": final_sequence,
            "payload": payload,
        })

    async def record_depth_gap(
        self,
        market: str,
        symbol: str,
        previous_sequence: int | None,
        payload: dict[str, Any],
    ) -> None:
        first_sequence = int(payload.get("U", 0))
        final_sequence = int(payload.get("u", 0))
        await self._enqueue({
            "provider": ARCHIVE_PROVIDER,
            "market": market,
            "symbol": symbol.upper(),
            "event_type": "depth_gap",
            "event_key": (
                f"{previous_sequence}:{first_sequence}:{final_sequence}"
            ),
            "source_timestamp_ms": (
                int(payload["E"])
                if payload.get("E") is not None
                else int(payload["T"])
                if payload.get("T") is not None
                else None
            ),
            "sequence_start": first_sequence,
            "sequence_end": final_sequence,
            "payload": {
                "previous_sequence": previous_sequence,
                "expected_sequence": (
                    previous_sequence + 1 if previous_sequence is not None else None
                ),
                "received": payload,
            },
        })

    async def record_aggregate_trade(
        self,
        market: str,
        symbol: str,
        raw_payload: dict[str, Any],
        normalized: dict[str, Any],
    ) -> None:
        await self._enqueue({
            "provider": ARCHIVE_PROVIDER,
            "market": market,
            "symbol": symbol.upper(),
            "event_type": "aggregate_trade",
            "event_key": str(normalized["id"]),
            "source_timestamp_ms": int(normalized["timestamp_ms"]),
            "sequence_start": None,
            "sequence_end": None,
            "payload": {"raw": raw_payload, "normalized": normalized},
        })

    async def query_events(
        self,
        provider: str,
        market: str,
        symbol: str,
        start: datetime,
        end: datetime,
        after_id: int,
        limit: int,
    ) -> dict[str, Any]:
        async with self.session_factory() as session:
            result = await session.execute(
                select(MarketDataEvent)
                .where(
                    MarketDataEvent.provider == provider,
                    MarketDataEvent.market == market,
                    MarketDataEvent.symbol == symbol.upper(),
                    MarketDataEvent.received_at >= start,
                    MarketDataEvent.received_at <= end,
                    MarketDataEvent.id > after_id,
                )
                .order_by(MarketDataEvent.id)
                .limit(limit + 1)
            )
            events = list(result.scalars())

        has_more = len(events) > limit
        page = events[:limit]
        counts: dict[str, int] = {}
        depth_sequence_status = "not_verifiable"
        last_sequence: int | None = None
        snapshot_count = 0
        gap_detected = False
        for event in page:
            counts[event.event_type] = counts.get(event.event_type, 0) + 1
            if event.event_type == "depth_snapshot":
                last_sequence = event.sequence_end
                snapshot_count += 1
            elif event.event_type == "depth_gap":
                gap_detected = True
            elif event.event_type == "depth_diff":
                if last_sequence is None:
                    continue
                if event.sequence_start is None or event.sequence_end is None:
                    gap_detected = True
                    continue
                if event.sequence_end <= last_sequence:
                    continue
                if not (
                    event.sequence_start
                    <= last_sequence + 1
                    <= event.sequence_end
                ):
                    gap_detected = True
                else:
                    last_sequence = event.sequence_end
        if gap_detected:
            depth_sequence_status = "gap_detected"
        elif last_sequence is not None:
            depth_sequence_status = (
                "resnapshot_boundary_present"
                if snapshot_count > 1
                else "verified_within_page"
            )

        return {
            "provider": provider,
            "market": market,
            "symbol": symbol.upper(),
            "window": {
                "basis": "received_at_utc",
                "start": start.isoformat(),
                "end": end.isoformat(),
            },
            "events": [
                {
                    "id": event.id,
                    "event_type": event.event_type,
                    "event_key": event.event_key,
                    "source_timestamp_ms": event.source_timestamp_ms,
                    "sequence_start": event.sequence_start,
                    "sequence_end": event.sequence_end,
                    "received_at": event.received_at.isoformat(),
                    "payload": event.payload,
                }
                for event in page
            ],
            "event_counts": counts,
            "depth_sequence_status": depth_sequence_status,
            "depth_snapshot_count": snapshot_count,
            "next_cursor": page[-1].id if has_more and page else None,
            "has_more": has_more,
            "replay_ready": False,
            "replay_status": "not_verified",
            "replay_reason": (
                "Snapshot-to-diff sequence coverage and collector gap tracking "
                "are not yet verified."
            ),
        }

    async def replay_order_flow(
        self,
        market: str,
        symbol: str,
        start: datetime,
        end: datetime,
        max_events: int,
    ) -> dict[str, Any]:
        from app.order_flow import OrderBookEngine, TradeAnalytics

        base_filters = (
            MarketDataEvent.provider == ARCHIVE_PROVIDER,
            MarketDataEvent.market == market,
            MarketDataEvent.symbol == symbol.upper(),
        )
        async with self.session_factory() as session:
            snapshot_result = await session.execute(
                select(MarketDataEvent)
                .where(
                    *base_filters,
                    MarketDataEvent.event_type == "depth_snapshot",
                    MarketDataEvent.received_at <= start,
                )
                .order_by(
                    MarketDataEvent.received_at.desc(),
                    MarketDataEvent.id.desc(),
                )
                .limit(1)
            )
            starting_snapshot = snapshot_result.scalar_one_or_none()
            if starting_snapshot is None:
                return {
                    "provider": ARCHIVE_PROVIDER,
                    "market": market,
                    "symbol": symbol.upper(),
                    "replay_ready": False,
                    "replay_status": "missing_snapshot",
                    "reason": "No archived depth snapshot exists at or before replay start.",
                }

            events_result = await session.execute(
                select(MarketDataEvent)
                .where(
                    *base_filters,
                    MarketDataEvent.received_at >= starting_snapshot.received_at,
                    MarketDataEvent.received_at <= end,
                    MarketDataEvent.event_type.in_([
                        "depth_snapshot",
                        "depth_diff",
                        "depth_gap",
                        "aggregate_trade",
                    ]),
                )
                .order_by(MarketDataEvent.received_at, MarketDataEvent.id)
                .limit(max_events + 1)
            )
            events = list(events_result.scalars())

        if len(events) > max_events:
            return {
                "provider": ARCHIVE_PROVIDER,
                "market": market,
                "symbol": symbol.upper(),
                "replay_ready": False,
                "replay_status": "event_limit_exceeded",
                "max_events": max_events,
            }

        book = OrderBookEngine()
        analytics = TradeAnalytics()
        depth_gap = False
        snapshot_count = 0
        depth_events = 0
        depth_diff_count = 0
        trade_events = 0
        trade_timestamps: list[int] = []
        first_depth_event_at: datetime | None = None
        last_depth_event_at: datetime | None = None
        for event in events:
            if event.event_type == "depth_snapshot":
                book.initialize(event.payload)
                snapshot_count += 1
                depth_events += 1
                first_depth_event_at = first_depth_event_at or event.received_at
                last_depth_event_at = event.received_at
            elif event.event_type == "depth_gap":
                depth_gap = True
                depth_events += 1
                first_depth_event_at = first_depth_event_at or event.received_at
                last_depth_event_at = event.received_at
            elif event.event_type == "depth_diff":
                depth_events += 1
                depth_diff_count += 1
                first_depth_event_at = first_depth_event_at or event.received_at
                last_depth_event_at = event.received_at
                if not book.apply_diff(event.payload):
                    depth_gap = True
            elif event.event_type == "aggregate_trade":
                normalized = event.payload.get("normalized")
                if not isinstance(normalized, dict):
                    continue
                try:
                    trade_time = int(normalized["timestamp_ms"])
                except (KeyError, TypeError, ValueError):
                    continue
                if int(start.timestamp() * 1000) <= trade_time <= int(
                    end.timestamp() * 1000
                ) and analytics.add_trade(normalized):
                    trade_events += 1
                    trade_timestamps.append(trade_time)

        resnapshot_boundary = snapshot_count > 1
        replay_ready = not depth_gap and not resnapshot_boundary and book.synced
        if depth_gap:
            replay_status = "sequence_gap"
        elif resnapshot_boundary:
            replay_status = "resnapshot_boundary"
        elif not book.synced:
            replay_status = "book_not_synchronized"
        else:
            replay_status = "verified"

        return {
            "provider": ARCHIVE_PROVIDER,
            "market": market,
            "symbol": symbol.upper(),
            "window": {
                "start": start.isoformat(),
                "end": end.isoformat(),
                "basis": "received_at_utc_for_depth_and_source_time_for_trades",
            },
            "replay_ready": replay_ready,
            "replay_status": replay_status,
            "coverage": {
                "depth_events": depth_events,
                "depth_diffs": depth_diff_count,
                "aggregate_trades": trade_events,
                "starting_snapshot_sequence": starting_snapshot.sequence_end,
                "snapshot_count": snapshot_count,
                "first_depth_event_at": (
                    first_depth_event_at.isoformat()
                    if first_depth_event_at is not None
                    else None
                ),
                "last_depth_event_at": (
                    last_depth_event_at.isoformat()
                    if last_depth_event_at is not None
                    else None
                ),
                "last_depth_sequence": book.last_update_id,
                "aggregate_trade_source_time_ms": {
                    "first": min(trade_timestamps) if trade_timestamps else None,
                    "last": max(trade_timestamps) if trade_timestamps else None,
                },
                "depth_scope": "exchange REST snapshot coverage plus subsequent diffs",
                "full_window_proven": False,
                "trade_completeness": "unproven",
            },
            "full_order_flow_replay_ready": False,
            "replay_scope": "depth_reconstruction_with_observed_trade_samples",
            "book": book.snapshot(depth=100),
            "analytics": analytics.snapshot(),
        }

    async def coverage_manifest(
        self,
        market: str,
        symbol: str,
        start: datetime,
        end: datetime,
        max_events: int,
    ) -> dict[str, Any]:
        replay = await self.replay_order_flow(
            market=market,
            symbol=symbol,
            start=start,
            end=end,
            max_events=max_events,
        )
        return {
            "manifest_version": 1,
            "generated_at": datetime.now(UTC).isoformat(),
            "source": "derived_on_request_from_persisted_market_data_events",
            "provider": replay["provider"],
            "market": market,
            "symbol": symbol.upper(),
            "window": replay.get(
                "window",
                {"start": start.isoformat(), "end": end.isoformat()},
            ),
            "status": replay["replay_status"],
            "depth_replay_ready": replay["replay_ready"],
            "full_window_coverage_proven": False,
            "full_order_flow_replay_ready": False,
            "coverage": replay.get("coverage", {}),
            "reason": (
                "The archive records observed events and sequence gaps, but does not "
                "persist collector heartbeat/coverage boundaries; absent events cannot "
                "therefore be distinguished from quiet periods."
            ),
        }

    async def _enqueue(self, event: dict[str, Any]) -> None:
        if self.redis_stream_enabled:
            if self.redis is None or self._stopping:
                raise RuntimeError("Market-data archive is not accepting events")
            event_with_time = {
                **event,
                "received_at": datetime.now(UTC).isoformat(),
            }
            await self.redis.xadd(
                ARCHIVE_STREAM_KEY,
                {"event": json.dumps(event_with_time, separators=(",", ":"), default=str)},
            )
            self.redis_stream_pending += 1
            return
        if not self.running or self._stopping:
            raise RuntimeError("Market-data archive is not accepting events")
        await self.queue.put({
            **event,
            "received_at": datetime.now(UTC),
        })

    async def _run(self) -> None:
        if self.redis_stream_enabled:
            await self._run_redis_stream()
            return
        next_retention_sweep = asyncio.get_running_loop().time()
        while True:
            if self._stopping and self.queue.empty():
                return
            try:
                first = await asyncio.wait_for(
                    self.queue.get(),
                    timeout=self.flush_interval,
                )
            except TimeoutError:
                if self._stopping:
                    return
                now = asyncio.get_running_loop().time()
                if now >= next_retention_sweep:
                    await self._sweep_expired_events()
                    next_retention_sweep = now + RETENTION_SWEEP_INTERVAL_SECONDS
                continue

            batch = [first]
            while len(batch) < self.batch_size:
                try:
                    batch.append(self.queue.get_nowait())
                except asyncio.QueueEmpty:
                    break

            retry_delay = 0.25
            self.in_flight_events = len(batch)
            while True:
                try:
                    inserted = await self._persist(batch)
                except asyncio.CancelledError:
                    for event in batch:
                        self.queue.put_nowait(event)
                        self.queue.task_done()
                    self.in_flight_events = 0
                    raise
                except (SQLAlchemyError, OSError, RuntimeError) as exc:
                    self.failed_batches += 1
                    self.last_error = type(exc).__name__
                    logger.exception(
                        "Could not persist %d market-data events; retaining batch for retry",
                        len(batch),
                    )
                    await asyncio.sleep(retry_delay)
                    retry_delay = min(retry_delay * 2, 10)
                else:
                    for _ in batch:
                        self.queue.task_done()
                    self.persisted_events += inserted
                    self.last_persisted_at = datetime.now(UTC)
                    self.last_error = None
                    self.in_flight_events = 0
                    break
            now = asyncio.get_running_loop().time()
            if now >= next_retention_sweep:
                await self._sweep_expired_events()
                next_retention_sweep = now + RETENTION_SWEEP_INTERVAL_SECONDS

    async def _run_redis_stream(self) -> None:
        if self.redis is None:
            raise RuntimeError("Market-data archive Redis stream is not connected")
        next_retention_sweep = asyncio.get_running_loop().time()
        while True:
            try:
                messages = await self._read_stream_batch()
                if not messages and self._stopping:
                    return
                if not messages:
                    now = asyncio.get_running_loop().time()
                    if now >= next_retention_sweep:
                        await self._sweep_expired_events()
                        next_retention_sweep = now + RETENTION_SWEEP_INTERVAL_SECONDS
                    await asyncio.sleep(0.1)
                    continue
                parsed = []
                message_ids = []
                for message_id, fields in messages:
                    event = json.loads(fields["event"])
                    event["received_at"] = datetime.fromisoformat(event["received_at"])
                    parsed.append(event)
                    message_ids.append(message_id)
                self.in_flight_events = len(parsed)
                inserted = await self._persist(parsed)
                await self.redis.xack(
                    ARCHIVE_STREAM_KEY,
                    ARCHIVE_CONSUMER_GROUP,
                    *message_ids,
                )
                await self.redis.xdel(ARCHIVE_STREAM_KEY, *message_ids)
                self.redis_stream_pending = max(
                    0,
                    self.redis_stream_pending - len(message_ids),
                )
                self.persisted_events += inserted
                self.last_persisted_at = datetime.now(UTC)
                self.last_error = None
                self.in_flight_events = 0
                now = asyncio.get_running_loop().time()
                if now >= next_retention_sweep:
                    await self._sweep_expired_events()
                    next_retention_sweep = now + RETENTION_SWEEP_INTERVAL_SECONDS
            except asyncio.CancelledError:
                raise
            except (
                SQLAlchemyError,
                RedisError,
                OSError,
                RuntimeError,
                ValueError,
                KeyError,
            ) as exc:
                self.failed_batches += 1
                self.last_error = type(exc).__name__
                logger.exception("Could not persist Redis-stream market-data events")
                if self._stopping:
                    return
                await asyncio.sleep(0.5)

    async def _read_stream_batch(self) -> list[tuple[str, dict[str, str]]]:
        if self.redis is None:
            raise RuntimeError("Market-data archive Redis stream is not connected")
        if self._stopping:
            pending = await self.redis.xreadgroup(
                ARCHIVE_CONSUMER_GROUP,
                self.consumer_id,
                {ARCHIVE_STREAM_KEY: "0"},
                count=self.batch_size,
            )
            if pending:
                return pending[0][1]
            claimed = await self.redis.xautoclaim(
                ARCHIVE_STREAM_KEY,
                ARCHIVE_CONSUMER_GROUP,
                self.consumer_id,
                ARCHIVE_RECLAIM_IDLE_MS,
                "0-0",
                count=self.batch_size,
            )
            if len(claimed) > 1 and claimed[1]:
                return claimed[1]
            new_events = await self.redis.xreadgroup(
                ARCHIVE_CONSUMER_GROUP,
                self.consumer_id,
                {ARCHIVE_STREAM_KEY: ">"},
                count=self.batch_size,
            )
            return new_events[0][1] if new_events else []

        new_events = await self.redis.xreadgroup(
            ARCHIVE_CONSUMER_GROUP,
            self.consumer_id,
            {ARCHIVE_STREAM_KEY: ">"},
            count=self.batch_size,
            block=1_000,
        )
        if new_events:
            return new_events[0][1]
        claimed = await self.redis.xautoclaim(
            ARCHIVE_STREAM_KEY,
            ARCHIVE_CONSUMER_GROUP,
            self.consumer_id,
            ARCHIVE_RECLAIM_IDLE_MS,
            "0-0",
            count=self.batch_size,
        )
        return claimed[1] if len(claimed) > 1 else []

    async def _persist(self, events: list[dict[str, Any]]) -> int:
        async with self.session_factory() as session:
            dialect = session.get_bind().dialect.name
            if dialect == "postgresql":
                statement = postgresql_insert(MarketDataEvent).values(events)
            elif dialect == "sqlite":
                statement = sqlite_insert(MarketDataEvent).values(events)
            else:
                raise RuntimeError(
                    f"Market-data archive does not support database dialect {dialect}"
                )
            statement = statement.on_conflict_do_nothing(
                index_elements=[
                    MarketDataEvent.provider,
                    MarketDataEvent.market,
                    MarketDataEvent.symbol,
                    MarketDataEvent.event_type,
                    MarketDataEvent.event_key,
                ]
            )
            result = await session.execute(statement)
            await session.commit()
            return max(result.rowcount or 0, 0)

    async def _sweep_expired_events(self) -> None:
        cutoff = datetime.now(UTC) - timedelta(days=self.retention_days)
        try:
            async with self.session_factory() as session:
                for _ in range(RETENTION_MAX_BATCHES_PER_SWEEP):
                    expired_ids = (
                        select(MarketDataEvent.id)
                        .where(MarketDataEvent.received_at < cutoff)
                        .order_by(MarketDataEvent.received_at)
                        .limit(RETENTION_DELETE_BATCH_SIZE)
                    )
                    result = await session.execute(
                        delete(MarketDataEvent).where(
                            MarketDataEvent.id.in_(expired_ids)
                        )
                    )
                    if not result.rowcount:
                        break
                await session.commit()
        except (SQLAlchemyError, OSError) as exc:
            self.failed_batches += 1
            self.last_error = type(exc).__name__
            logger.exception("Could not enforce market-data archive retention")
