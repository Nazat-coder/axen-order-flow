# Milestone 06 - Risk and Paper Trading

## Delivered

- Exchange market-order lot-size and minimum-notional validation from Binance Spot/USD-M
  `exchangeInfo`, cached for five minutes.
- Authenticated Spot and USD-M Futures paper market orders, priced from Binance public ticker
  data.
- Per-user simulated USDT account, exact-decimal order ledger, positions, fees and realized PnL.
- Client-order idempotency, append-only audit events, and position rebuilding from the order ledger.
- Persistent global paper kill switch.
- Configurable maximum order notional, daily realized-loss limit, open-position cap, fee rate,
  initial paper balance and futures initial-margin rate.
- Paper Trading UI for login/registration, order simulation, account/risk status, positions,
  recent fills, kill switch and reconciliation.

## Safety and execution semantics

- `LIVE_TRADING_ENABLED` defaults to `false`; this milestone does not contain a Binance order
  submission adapter and never sends private exchange requests.
- All order routes are named and reported as paper execution and require authentication.
- A paper market order fills immediately at the latest public ticker last price, with configured
  fees. It does not simulate spread, slippage, latency, partial fills, funding or liquidation.
- Spot sells cannot create short positions. Futures positions use signed quantity and configured
  initial margin for a basic balance check.
- Risk controls reject new orders before the order is committed and persist a typed risk event.
- Exchange testnet execution, limit orders and live execution remain future work.

## API

See [API_DOCUMENTATION.md](../API_DOCUMENTATION.md) and interactive `/docs`:

- `POST /api/v1/trading/paper/orders`
- `GET /api/v1/trading/paper/account`
- `GET /api/v1/trading/paper/orders`
- `GET /api/v1/trading/paper/positions`
- `POST /api/v1/trading/paper/reconcile`
- `GET /api/v1/trading/risk`
- `POST /api/v1/trading/risk/kill-switch`

## Verification

Focused backend tests cover exchange quantity/notional filters, bearer authentication, exact
decimal persistence, idempotent retry, Spot short-sale rejection, kill-switch rejection and
position reconciliation. The broader backend/frontend test suites and production build are
tracked in `TESTING.md`.
