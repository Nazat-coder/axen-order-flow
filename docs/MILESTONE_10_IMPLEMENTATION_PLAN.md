# Milestone 10 - MT5 Broker Data Integration and CFD Charting

## Architecture Audit

- Existing market data uses FastAPI, SQLAlchemy, PostgreSQL/SQLite, Redis, WebSocket, and React.
- Existing chart views are reusable through a broker-neutral `source + instrument + timeframe`
  selection contract.
- Existing Binance data remains the default provider and must not be replaced or mixed with CFD data.
- Paper trading and live trading restrictions remain unchanged. MT5 order execution is out of scope.
- This environment has no Vantage or Exness terminal, demo credentials, or installed Windows MT5
  terminal. Live broker acceptance is therefore blocked and must not be reported as passed.

## Implementation

1. Add a provider-neutral MT5/CFD backend domain:
   connectors, terminals, instruments, symbol mappings, ticks, bars, health, subscriptions,
   depth snapshots, and watchlists.
2. Add authenticated FastAPI ingestion and management endpoints. Connector ingestion requires a
   separately registered connector credential and is isolated from browser password credentials.
3. Add a Windows connector agent. It optionally imports `MetaTrader5`, communicates read-only
   market APIs, prevents order functions, normalizes timestamps to UTC, deduplicates ticks/bars,
   and reports stale/disconnected/terminal states.
4. Add a broker-neutral frontend market-data provider contract and CFD UI:
   connections, instrument explorer, market watch, comparison, health, and chart source selection.
5. Reuse the existing chart for CFD bars only. Never mix provider candles or mark CFD broker
   tick volume as centralized exchange volume.

## Validation Gates

- Unit-test provider normalization, duplicate prevention, UTC conversion, stale detection,
  read-only restrictions, and broker isolation.
- Run the complete backend/frontend suites and production builds.
- Live Vantage/Exness demo acceptance requires terminals and credentials supplied in a Windows
  environment. It cannot be validated here.

## Current Status

Milestone 10 implementation has backend persistence, provider normalization, authenticated
ingestion, read-only Windows connector support, CFD UI, and chart source selection. Live broker
connections, historical ranges, symbol discovery, latency measurements, depth availability,
Vantage/Exness demo results, and screenshots remain unverified until a Windows MT5 terminal is
provided.
