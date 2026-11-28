# Testing

## Backend

```powershell
cd backend
python -m pip install -e ".[dev]"
$env:APP_ENV = "test"
$env:DATABASE_URL = "sqlite+aiosqlite:///./test.db"
try {
    python -m pytest
    python -m ruff check app tests
} finally {
    Remove-Item Env:APP_ENV
    Remove-Item Env:DATABASE_URL
    Remove-Item .\test.db -ErrorAction SilentlyContinue
}
```

`APP_ENV=test` prevents test startup from opening live Binance market-data streams. Use a disposable
database for tests rather than a production or development database.

## Frontend

```powershell
cd frontend
npm install
npm run build
npm test
```

## Implemented paper trading coverage

- Binance symbol quantity/notional filter validation.
- Authenticated paper order submission and idempotent retry.
- User-scoped account and position state.
- Spot short-sale rejection, kill switch, and position reconciliation.

## Milestone 7 focused coverage

- Logical condition evaluation, cross conditions, and rejection of unsupported/unavailable data.
- Strategy authentication, user scoping, immutable version creation, duplication and deletion.
- Signal persistence, deduplication, provisional confirmation, invalidation state, and stable IDs.
- Order-flow snapshots are skipped unless an enabled strategy matches the incoming market update.
- Next-candle backtest entry, commission/slippage/funding estimates, and Spot short prevention.
- Historical backtest API excludes incomplete candles and reports unavailable order-book history.
- Live-data analysis endpoint rejects caller-supplied hardcoded features.
- Order-flow history/profile retention is bounded, oversized books require resynchronization, and
  live order-flow endpoints reject unconfigured symbols.

## Remaining future coverage

Automated paper-order pipeline, Binance Testnet integration, limit-order lifecycle, partial fills,
funding settlement, concurrent order serialization across multiple backend workers, advanced risk
controls, trained AI inference, historical order-flow replay, walk-forward/optimization/Monte
Carlo testing, and emergency-stop validation for real exchange orders.

The backend and frontend dependency audits and the Milestone 08 results are recorded in
`docs/MILESTONE_08_FINAL_QA.md`. Docker deployment, TLS, staging, Testnet, load, and backup/restore
checks must be executed in their respective environments before production acceptance.
