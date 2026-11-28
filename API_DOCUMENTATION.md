# API Documentation

Interactive OpenAPI documentation is available at `/docs` and machine-readable schema at
`/openapi.json`.

## Authentication

- `POST /api/v1/auth/register` — create a viewer account.
- `POST /api/v1/auth/login` — return a time-limited bearer JWT.
- `POST /api/v1/auth/logout` — persistently revoke the presented JWT identifier (`jti`).
- `GET /api/v1/auth/me` — return the authenticated user and role.

Production requires an explicit `JWT_SECRET` of at least 32 characters. Database-backed token
revocation requires migration `0003_revoked_access_tokens`.

## Health

`GET /api/v1/health`

Returns service status, environment, backend version and the live-trading safety flag.

## Live order flow

The `/api/v1/order-flow/{market}/{symbol}/...` endpoints expose the in-memory Binance Spot or
USD-M Futures order book, trade analytics, and liquidity snapshot. Symbols must be present in the
configured symbol list for the selected market; unsupported symbols return HTTP 422. The analytics
endpoint accepts a positive finite `bin_size` query value, limited to 32 characters.

The live profile is bounded in memory. When its 20,000-level cap evicts old levels, the analytics
response includes `volume_profile_truncated: true`; this indicates that the profile is incomplete.
Historical depth is not archived, so this API must not be interpreted as historical order-book
data.

## Capabilities

`GET /api/v1/capabilities`

Returns the module and trading capability state for this milestone.

## Paper trading and risk

All trading routes require a bearer token from `/api/v1/auth/login`. They only operate on
simulated paper accounts; no Binance order is submitted.

- `GET /api/v1/trading/risk` — configured limits, kill-switch state, and daily realized PnL.
- `POST /api/v1/trading/risk/kill-switch` — body `{"enabled": true|false}`. Any authenticated user
  can enable the global paper kill switch; only `admin`/`operator` can disable it.
- `GET /api/v1/trading/paper/account` — user-scoped simulated USDT balance.
- `POST /api/v1/trading/paper/orders` — market order simulation; body includes `market`,
  `symbol`, `side`, `quantity`, and optional idempotency `client_order_id`.
- `GET /api/v1/trading/paper/orders` — recent filled simulated orders.
- `GET /api/v1/trading/paper/positions` — current user-scoped positions.
- `POST /api/v1/trading/paper/reconcile` — rebuild positions from the persisted order ledger.

Market orders validate Binance symbol lot-size and minimum-notional filters. Risk controls enforce
maximum order notional, daily realized-loss, open-position count, and futures initial margin.
See `/docs` for request/response schemas and HTTP error details.

## Automation, strategies, signals, and analysis

Strategy management and signal-history endpoints require a bearer token. Strategy execution is
signal-only; enabling a strategy does not submit paper, Testnet, or live orders.

- `GET /api/v1/automation/strategies/templates` — available condition templates.
- `POST /api/v1/automation/strategies` — create a user-owned strategy and version 1.
- `GET /api/v1/automation/strategies` — list the authenticated user's strategies.
- `PUT /api/v1/automation/strategies/{strategy_id}` — append an immutable definition version.
- `GET /api/v1/automation/strategies/{strategy_id}/versions` — version history.
- `POST /api/v1/automation/strategies/{strategy_id}/duplicate` — create a disabled copy.
- `POST /api/v1/automation/strategies/{strategy_id}/enable|disable` — control signal generation.
- `DELETE /api/v1/automation/strategies/{strategy_id}` — delete the owned strategy and its history.
- `GET /api/v1/automation/signals` — user-owned signal history, with market/symbol/status filters.
- `POST /api/v1/automation/backtest` — public closed-candle SMA backtest.
- `POST /api/v1/automation/ai/analyze` — body `{"market":"spot|futures","symbol":"BTCUSDT"}`;
  reads current public ticker and in-memory order-flow values, never user-supplied feature values.

Backtests accept optional `start_time` and `end_time` in Unix milliseconds, `commission_rate`
(fraction), `slippage_bps`, `risk_percent`, and `funding_rate_bps_per_8h`. The response identifies
data availability; historical order-book, footprint, executed-trade, and funding-rate archives are
not available. The AI endpoint is an explainable rule baseline, not a trained model or calibrated
probability service.
