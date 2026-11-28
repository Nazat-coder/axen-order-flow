# Milestone 12 - Market Data Infrastructure & Historical Data Engine

## Status

**Implementation delivered; operational acceptance remains in progress.** The backend now has a
bounded, duplicate-safe PostgreSQL/SQLite event archive, Redis Stream staging in shared-state
mode, single-collector ownership and shared order-flow snapshots, MT5 event normalization,
retention enforcement, bounded archive queries, and bounded deterministic depth/trade
reconstruction. Live Redis/PostgreSQL failover and sustained-load acceptance remain unverified.

## Accepted archive policy

- Retention: **7 days**, configured with `MARKET_DATA_ARCHIVE_RETENTION_DAYS` (1–365).
- Capture: raw aggregate trades, raw depth diffs, and REST depth snapshots at stream
  initialization/resynchronization.
- Current providers: Binance Spot and USD-M Futures, for symbols already configured by the
  backend. The event envelope records provider, market, symbol, event type, source timestamp,
  sequence range, ingestion timestamp, stable event key, and original payload.
- Vantage and Exness connector ticks, bars, and broker-provided depth are also stored with the
  same envelope fields and broker-specific volume semantics.
- Database: the existing async SQLAlchemy database URL. PostgreSQL is the production target;
  SQLite remains supported for local development and tests.

## Implemented in this phase

- `market_data_events` append-only event table and Alembic migration `0005_market_data_event_archive`.
- Batched inserts, stable event identity with conflict-safe deduplication, and a bounded in-memory
  writer queue. Database failures retain the current batch for retry and surface an error in
  `/api/v1/order-flow/archive/status`.
- Bounded retention sweeps that delete expired rows in batches.
- Spot/Futures aggregate-trade events are queued for archival from REST seed responses and live
  WebSocket updates. Raw depth diffs and REST snapshots enter the archive queue before they update
  the in-memory book; database commit happens asynchronously in batches.
- Added `GET /api/v1/order-flow/archive/{market}/{symbol}` with an explicit UTC ingestion-time
  window, configured-retention bound, 1,000-row page cap, and stable ID cursor. The response
  includes raw events, per-page depth sequence status, and `replay_ready: false`; it does not
  claim complete sequence coverage. The `provider` query parameter selects Binance, Vantage, or
  Exness events; CFD requests use `market=cfd`.
- Added `GET /api/v1/order-flow/archive/replay/{market}/{symbol}`. It selects the latest archived
  snapshot at or before the replay start, applies ordered depth diffs and aggregate trades, and
  caps processing at 50,000 events. Missing snapshots, event-limit overflow, sequence gaps, and
  resnapshot boundaries are returned as not replay-ready. A `verified` result means the captured
  depth chain reconstructed from that snapshot without a detected sequence break; it does not
  prove complete trade coverage or data that was never captured.
- Added `GET /api/v1/order-flow/archive/coverage/{market}/{symbol}`. It produces a bounded,
  on-demand manifest from persisted archive rows, including observed depth sequence/timestamp
  ranges and aggregate-trade source-time ranges. It explicitly reports depth-only readiness and
  leaves full-window and trade completeness unproven when collector coverage boundaries are absent.
- In shared-state mode, events are staged in a Redis Stream consumer group and acknowledged only
  after database commit; stable event keys make retried inserts idempotent. Redis persistence,
  crash recovery, and end-to-end loss bounds still depend on deployment configuration and require
  operational acceptance.
- When `MARKET_DATA_SHARED_STATE_ENABLED=true`, a token-checked Redis lease elects one order-flow
  collector. The leader publishes latest snapshots to Redis and followers relay those snapshots
  to their local WebSocket clients and read APIs. Lease loss stops collection; lease reacquisition
  restarts streams, which resnapshot before applying depth updates.
- Detected depth sequence failures are archived as `depth_gap` events before collector resync.
  The archive inspection API reports a gap when one appears in the queried page.
- Compose and Render now provision/configure Redis for shared-state mode. `/api/v1/ready` checks
  Redis as well as the database when the mode is enabled.
- The database migration is applied by the existing Docker startup command before the service
  starts.
- The collector is wired into the persistent `backend/app` service used by the Docker/Render
  deployment, not the duplicate serverless `api/app` tree. Vercel serverless instances must not
  be treated as continuous archive collectors.

## Data integrity and limits

- A captured REST snapshot plus subsequent raw depth diffs provides a replay boundary and
  sequence ranges. It does not imply full-market depth beyond the snapshot/API coverage; current
  snapshot requests are limited to 100 levels.
- Without shared-state mode, the archive writer queue is process-local until a database batch
  commits. In shared-state mode, Redis Stream entries are acknowledged/deleted after DB commit;
  lossless ingestion is not claimed until Redis persistence and crash/failover behavior are
  verified.
- Redis coordination currently covers the order-flow collector and views, not the separate market
  ticker polling service. Multi-worker ticker upstream duplication remains possible.
- Replay reconstructs archived data only and has no historical replay UI. The coverage manifest
  is derived on request rather than stored as an immutable snapshot. A replay result must not be
  interpreted as a complete market history or trade tape.
- Sequence status is checked only within the returned page; page boundaries, missing events before
  the first archived snapshot, and DB ingestion ordering gaps are not fully proven.
- Historical storage volume depends on symbol activity and raw depth frequency. Load/retention
  sizing on the production PostgreSQL instance remains unverified. Vercel serverless deployment
  has not been configured or verified for shared Redis mode; use the persistent backend collector.

## Next acceptance gates

1. Verify Redis persistence settings, DB outage recovery, consumer reclaim, worker crash recovery,
   and event-loss bounds before claiming lossless ingestion.
2. Persist collector start/stop/heartbeat coverage boundaries and trade-stream continuity markers;
   this is needed to prove quiet windows versus capture gaps and make manifests auditable over time.
3. Extend sequence/coverage evidence across archive-query pagination and verify deterministic
   replay against production-like samples; current replay reconstructs captured depth/trades but
   does not prove complete trade coverage.
4. Verify retention under sustained event volume, PostgreSQL write throughput, index/partition
   strategy, queue backpressure, process crash recovery, and multi-worker behavior.
5. Add provider-neutral contracts only as each provider's timestamp, sequence, and depth
   semantics are verified. MT5 tick volume and broker depth must remain distinct from exchange
   trade volume and Binance L2.

## Verification

Focused tests cover event identity/deduplication, raw payload and sequence persistence, bounded
queries and replay, gap/missing-snapshot/limit/resnapshot cases, 7-day expiration, MT5 provenance,
and Redis lease/snapshot/stream semantics using protocol fakes. No Redis server or Docker is
available in this environment, so live Redis/PostgreSQL failover, deployment readiness, broker
acceptance, and throughput soak remain unverified.
