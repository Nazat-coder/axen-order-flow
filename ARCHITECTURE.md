# AXEN ORDER FLOW PRO Architecture

## Current implementation

```text
Browser: React + TypeScript + Vite
        | HTTPS REST / WSS
        v
Nginx TLS reverse proxy (Compose deployment)
        | private Docker edge network
        v
FastAPI application
  |-- authentication, JWT sessions, roles
  |-- market REST/WebSocket service (public Binance data)
  |-- order-flow service (in-memory book/trade analytics)
  |-- strategy/signal and candle backtest APIs
  |-- paper-trading and risk APIs (simulated fills only)
  |-- SQLAlchemy async persistence
        | private Docker data network
        +-- PostgreSQL (Compose) / SQLite (local default)
        +-- Redis (Compose persistence configured; not yet used by app services)

External: Binance public Spot and USD-M Futures REST/WebSocket endpoints
```

## Backend boundaries

- `backend/app/main.py`: FastAPI lifecycle, security headers, authentication request throttle,
  CORS, routers, health and readiness.
- `backend/app/routers/auth.py`: account registration, login, logout, token revocation and `/me`.
- `backend/app/market.py` and `routers/market.py`: public market snapshots, ticker, candles and
  feed connections.
- `backend/app/order_flow.py` and `routers/order_flow.py`: live order-book, trade, footprint,
  CVD, volume-profile and liquidity state.
- `backend/app/strategy_conditions.py`, `signal_engine.py`, `automation.py` and
  `routers/automation.py`: user-owned strategy definitions, informational signals and limited
  closed-candle SMA backtests.
- `backend/app/routers/trading.py` and `trading.py`: authenticated paper orders and basic risk
  controls. No exchange order adapter is connected.
- `backend/app/models.py`: relational ORM entities. Alembic migrations live in
  `database/migrations/versions/`.
- `frontend/src`: React workspaces for live charts, order flow, paper trading, and partial
  strategy/signal/backtest functionality.

The root `execution_engine`, `risk_engine`, `workers`, and several other module directories are
placeholders, not complete services. Redis is configured in environment/deployment but current
application code does not consume it. Market and order-flow snapshots are process-local memory;
horizontal API scaling is not safe for consistent signal evaluation or shared live state.

## Persistence

Alembic revisions `0001_initial_schema`, `0002_strategy_signal_events`, and
`0003_revoked_access_tokens` describe the currently managed relational schema. The local
development default is SQLite; Docker Compose uses PostgreSQL. There are no TimescaleDB
hypertables, historical book/trade archive, backup jobs, or application data-retention worker.
The ORM `create_all()` startup helper is not a schema migration mechanism.

## Safety and execution boundary

1. Public Binance market-data requests/streams are consumed by backend services.
2. The order-flow service derives analytics from current in-memory events and book snapshots.
3. Strategies may generate persisted informational signals from supported current metrics.
4. The backtest uses available public candles; it cannot replay archived depth.
5. Manual paper orders use the public ticker as a simulated fill price and persist to the DB.
6. There is no Testnet order adapter, strategy-to-order path, or live exchange order path.

Live trading must remain disabled. Signal creation is not authorization to place an order.
The paper kill switch is global and only administrators/operators may turn it off.

## Production constraints

- Deploy a single backend instance unless shared stream state, distributed throttling, and
  concurrency controls are implemented and verified.
- Configure persistent, backed-up PostgreSQL and Redis volumes; the Redis instance is not
  currently an application dependency.
- Put Nginx behind the intended trusted network boundary, supply valid TLS files, and restrict
  ports 80/443 at the host firewall.
- Configure strong `JWT_SECRET`, PostgreSQL and Redis passwords, and a production CORS allowlist.
- A Compose file is a deployment template, not proof of a tested or production-ready deployment.
