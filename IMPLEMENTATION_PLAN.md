# AXEN Implementation Plan

## Milestone 01 - Project Audit & Architecture

Status: implemented.

Completed:

- Inspected the empty workspace.
- Defined modular folder structure.
- Added backend and frontend baseline dependencies.
- Added database schema design and initial migration.
- Added Docker Compose topology.
- Added initial API health and configuration tests.
- Added architecture and development documentation.

Verified at this milestone:

- Repository structure is complete.
- Backend starts and exposes health/capability metadata.
- Backend tests pass: 2/2.
- Ruff lint passes.
- Frontend TypeScript and Vite production build passes.
- Docker CLI is not available in this environment, so Compose runtime validation remains pending.

## Milestone 02 - Foundation and Authentication

Status: implemented.

- Implemented PostgreSQL/SQLite SQLAlchemy runtime, user and role models.
- Implemented bcrypt password hashing and JWT access sessions.
- Added role assignment, bearer authentication and `/auth/me`.
- Added authentication audit events and per-IP auth rate limiting.
- Added login/register frontend workflow.
- Added Docker frontend service and migration startup.

## Milestone 03 - Binance and Market Data
Status: completed.

- Added Binance Spot public 24-hour REST adapter.
- Added Binance USD-M Futures public 24-hour REST adapter.
- Added reconnecting public ticker WebSocket streams.
- Added normalized backend REST and WebSocket market APIs.
- Added live Spot/Futures dashboard with search and stream status.
- Live market data remains separate from trading execution; live trading stays disabled.

- Consult official Binance REST and WebSocket specifications.
- Implement Spot and USD-M public base adapters.
- Implement trade, kline and aggregate trade streams.
- Add reconnection, sequence validation and Redis live state.

## Milestone 04 - Order Book and Order Flow
Status: completed.

- Implemented snapshot/diff synchronization and resync behavior.
- Added duplicate aggregate-trade protection.
- Implemented delta, CVD, footprint, VWAP and volume profile engines.
- Added order-flow REST and WebSocket APIs.

## Milestone 05 - Visualization and Workspaces
Status: completed.

- Built Canvas footprint and liquidity heatmap visualizations.
- Added live wall detection to the heatmap.
- Added 2-panel and 3-panel chart layouts.
- Added persisted panel split and layout preferences.

## Milestone 06 - Risk and Trading

Status: completed for authenticated paper execution.

Details: [Milestone 06 Risk and Paper Trading](docs/MILESTONE_06_TRADING.md).

- Added Binance exchange `MARKET_LOT_SIZE`/`LOT_SIZE` and minimum-notional validation.
- Added configurable per-order notional, daily realized-loss, open-position, and futures-margin checks.
- Added a persistent kill switch; activation blocks new paper orders.
- Added authenticated Spot and USD-M Futures paper market orders using the latest public Binance ticker.
- Added user-scoped paper balances, positions, filled-order history, idempotency keys, and audit events.
- Added position reconciliation from the persisted paper fill/order ledger.
- Added a Paper Trading UI with login/register, simulated orders, risk status, kill switch, fills, positions, and reconciliation.
- Live trading remains disabled and no exchange order endpoint or credentials are used.

Scope note: execution is paper-only and simulates immediate fills at the last public ticker price.
Exchange testnet, limit orders, partial fills, slippage simulation, and live execution remain out
of scope and must not be inferred from this milestone status.

## Milestone 07 - Strategies, Backtesting and AI
Status: partially implemented; advanced automation scope remains.

- Added authenticated strategy CRUD, immutable version history, templates, and enable/disable.
- Added a live rule signal engine with condition validation, signal deduplication/cooldown,
  expiry, provisional/confirmed/invalidation states, and persisted signal history.
- Improved SMA backtesting with closed-candle data, next-candle execution, costs, and metrics.
- Replaced hardcoded AI UI inputs with live public Binance price/order-flow analysis.
- Added Strategy Library, Signal Monitor, live analysis, and backtest controls.
- Automated execution, Testnet, trained AI, historical order-flow replay, advanced risk, and
  optimization remain incomplete. See [Milestone 07 details](docs/MILESTONE_07_AUTOMATION_AI.md).

## Milestone 08 - Production Hardening
Status: completed.

- Added backend readiness and container healthchecks.
- Added Nginx API and WebSocket proxy upgrade handling.
- Added PostgreSQL migration identity defaults.
- Added frontend QA test coverage.
- Added complete deployment and verification documentation.

## Milestone 09 - AXEN Chart Engine Pro
Status: in progress.

- Added native Canvas 2D chart core, scale transforms, viewport controls, and render scheduler.
- Integrated the native candlestick renderer into Advanced Charts with crosshair, depth,
  swing markers, wheel zoom, drag pan, and fit controls.
- Indicator/drawing registries, persistence, volume-profile and footprint native rendering,
  synchronized multi-chart workspace, and replay remain in implementation.
- Live automated trading remains disabled.
- See [Milestone 09 implementation plan](docs/MILESTONE_09_IMPLEMENTATION_PLAN.md).

## Milestone 10 - MT5 Broker Data and CFD Charting
Status: implementation started; live demo verification blocked.

- Reuse Binance and AXEN Chart architecture.
- Do not add MT5 order execution.
- Live Vantage/Exness acceptance requires Windows terminals and demo credentials.
- See [Milestone 10 implementation plan](docs/MILESTONE_10_IMPLEMENTATION_PLAN.md).
