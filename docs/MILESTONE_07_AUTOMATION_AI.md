# Milestone 07 - Automation, Backtesting and AI Intelligence

## Status

**Partially implemented.** The current release adds persistent rule-based strategy management,
live signal monitoring, a cost-aware SMA backtest, and an explainable live-data baseline. It is
not the full automated trading, machine-learning, historical replay, or testnet scope described
in the Milestone 7 request.

## Implemented

### Strategy management and signals

- Authenticated, user-scoped strategy create/list/edit/version/duplicate/delete and enable/disable.
- Read-only strategy templates.
- Bounded condition trees with `AND`, `OR`, `NOT`, `>`, `<`, `=`, cross-above and cross-below.
- Live metrics currently available: price, 24-hour price change, spread, aggressive buy/sell
  volume, footprint delta and delta percentage, CVD, synchronized book imbalance, VWAP, current
  POC, and detected liquidity-wall count.
- Event-driven evaluations on real Binance ticker updates, using current order-flow snapshots.
- Persistent unique signal IDs, deduplication/cooldown, expiry, provisional/confirmed/invalidated
  states, condition evidence, references, and signal history.
- Signals are informational only. Enabling a strategy does not submit an order.

### Backtesting

- Binance public historical candles, with incomplete/current candles excluded.
- Signals calculated from a closed bar are executed no earlier than the next candle open.
- Spot tests do not open short positions; USD-M Futures tests can.
- Candle high/low stop and target checks, risk-based position size, commission, slippage, and an
  optional user-specified Futures funding estimate.
- Net/gross PnL, win rate, profit factor, drawdown, trade-level Sharpe/Sortino estimates,
  expectancy, average R, holding duration, long/short breakdown, and equity curve.
- Results explicitly report that historical order-book, footprint, executed-trade, and liquidity
  event archives are unavailable.

### AI and UI

- The analysis screen now requests live public ticker and current order-flow data; it no longer
  sends hardcoded feature values.
- Output is an explainable weighted rule baseline. Its “confidence” is a bounded score, not a
  calibrated probability. No trained model is claimed.
- Strategy Builder/Library, Signal Monitor, live analysis, and backtest controls use backend
  responses and authenticated strategy APIs.

## API

- `GET /api/v1/automation/strategies/templates`
- `POST|GET /api/v1/automation/strategies`
- `PUT|DELETE /api/v1/automation/strategies/{strategy_id}`
- `GET /api/v1/automation/strategies/{strategy_id}/versions`
- `POST /api/v1/automation/strategies/{strategy_id}/duplicate`
- `POST /api/v1/automation/strategies/{strategy_id}/enable`
- `POST /api/v1/automation/strategies/{strategy_id}/disable`
- `GET /api/v1/automation/signals`
- `POST /api/v1/automation/backtest`
- `POST /api/v1/automation/ai/analyze` with `{"market":"spot|futures","symbol":"..."}`

Strategy and signal routes require a bearer token. AI analysis and historical public data use
public Binance endpoints.

## Known limitations and remaining work

- No automated paper order execution pipeline, centralized pre-trade permission gate, or
  strategy-to-paper-position performance attribution. Existing M6 paper orders remain manual.
- Signal history is available in the monitor; push notifications are not implemented.
- Binance Testnet is not connected; no Testnet credentials were present or used. Live trading
  remains disabled and no exchange order is submitted.
- No trained scikit-learn/XGBoost/ONNX models, training datasets, calibration, model registry, or
  drift monitoring. The rule baseline must not be used as an order trigger.
- Strategy conditions do not yet include regime/session classification, volatility bands,
  divergence, stacked imbalance, absorption, anchored VWAP, VAH/VAL, HVN/LVN, or relative volume.
  Unsupported/unavailable conditions are rejected rather than fabricated.
- No historical order-book/footprint archive exists, so depth-dependent strategies cannot be
  replayed in a backtest. The current backtest is SMA crossover only.
- No kline pagination beyond the Binance request limit, multi-timeframe replay, walk-forward or
  out-of-sample testing, parameter optimization, Monte Carlo analysis, or strategy comparison.
- Backtest Sharpe/Sortino are trade-return estimates, not annualized time-series ratios.
  Futures funding is an explicit user estimate, not historical exchange funding data.
- The UI does not yet include the requested separate optimization, risk-monitor, execution
  control-center, AI-training, or full performance-dashboard workspaces.

## Database migration

`database/migrations/versions/0002_strategy_signal_events.py` extends the existing
`strategy_signals` table with stable signal IDs, status, event payload, expiry, and update time.
Apply migrations before deployment:

```powershell
python -m alembic -c database\alembic.ini upgrade head
```

## Verification

Focused tests cover condition logic and unavailable metrics, authenticated strategy ownership,
versioning and duplication, provisional confirmation/deduplication, delayed backtest entry,
costs, spot short prevention, and exclusion of incomplete candles. See `TESTING.md` for current
suite results.
