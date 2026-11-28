# AXEN ORDER FLOW PRO

Institutional cryptocurrency order flow analytics and trading platform.

## Current milestone

**Milestone 07 - Automation (partially implemented)**

Authenticated strategy management, live rule signals, closed-candle SMA backtesting, and
live-data explainable analysis are implemented. Automated order execution, Binance Testnet,
trained AI, historical order-flow replay, and advanced risk controls remain incomplete. See
[Milestone 07 details](docs/MILESTONE_07_AUTOMATION_AI.md).

Live execution is disabled by default. Authenticated Spot and USD-M Futures paper trading is
available; it simulates immediate fills using public Binance ticker prices. Binance testnet and
live order execution are not connected.

## Quick start

### Backend

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -e ".[dev]"
copy .env.example ..\.env
# Generate a persistent local secret, then set JWT_SECRET in ..\.env:
python -c "import secrets; print(secrets.token_urlsafe(48))"
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

API: http://127.0.0.1:8000
Documentation: http://127.0.0.1:8000/docs
Health: http://127.0.0.1:8000/api/v1/health

The live Market watchlist includes BTC, ETH, BNB, SOL, XRP, DOGE, ADA, TRX, LINK, AVAX,
DOT, and LTC USDT pairs on Spot and USD-M Futures. XAUUSDT is available on USD-M Futures
only. The chart symbol field also accepts other valid Binance symbols.

### Frontend

```powershell
cd frontend
npm install
npm run dev
```

Frontend: http://127.0.0.1:5173

## Live chart indicators

Open **Indicators** in the live chart toolbar to toggle the UTC-session VWAP and SMA, EMA,
WMA, VWMA, RMA, or HMA overlays. Each moving average has an editable period. The
**Volume profiles** section offers Visible Range (VRVP), current UTC Session, previous
completed UTC Daily, current UTC Weekly/Monthly, Composite (all loaded candles), and
Anchored profiles. Select **Anchored** and click a candle to set its start. Add **Fixed
Range Volume Profile (FRVP)** and click its start and end candles.

The **Profile levels** section toggles POC, 70% VAH/VAL, local HVN/LVN, the current
session's Developing POC, and untested prior Daily Naked POCs. Profile histograms use
trade-derived levels when available; candle-volume estimates are marked with `*`, and a
period only partially covered by loaded history is marked with `~`.

The Indicators menu also enables **Volume bubbles**: the latest 500 Binance aggregate
trades are plotted at price, colored by aggressor side, and sized by quote notional.
The chart offers 1s, 5s, 15s, and 30s candles aggregated from Binance aggregate trades on
both Spot and USD-M Futures. Each history request loads up to 1,000 trades; scroll left
to fetch earlier batches.

The live chart initially loads up to 1,000 Binance candles. Scroll or drag to the left
edge to load earlier candles in additional batches; loaded history stays available while
live candles continue updating.

The footprint toolbar offers **Bid×Ask**, **Delta**, **Volume**, and **Pro** views. Pro
highlights diagonal/stacked imbalances and the per-bar point of control. Imbalance
comparison (diagonal, horizontal, or both), ratio, minimum volume, and stack length are
configurable. Per-bar totals include delta percentage; the optional lower panel plots bar
delta and visible cumulative delta. Optional Absorption, Exhaustion, and Auction markers
are available in the footprint toolbar. These are footprint-based candidates: absorption
uses aggressive-volume dominance against candle direction, exhaustion compares the
aggressive volume at an extreme with its adjacent level, and unfinished auction marks
both-side activity at a bar extreme. They are not confirmed resting-liquidity signals.

### Docker

```powershell
cd deployment
Copy-Item .env.example .env
# Fill in strong secrets and TLS certificate/key paths in .env before running:
docker compose up --build -d
```

The Compose stack is a TLS-enabled deployment template and intentionally refuses empty
secrets or missing TLS files. It publishes only Nginx; PostgreSQL, Redis and the API stay
on private Docker networks. See [INSTALLATION.md](INSTALLATION.md) and
[DEPLOYMENT.md](DEPLOYMENT.md) before using a staging host.

### Paper trading

Open **Paper Trading**, create an account or log in, then submit simulated Spot or USD-M Futures
market orders. Exchange quantity/minimum-notional rules and configured risk limits are applied.
Paper accounts are user-scoped and persisted in the configured database. The kill switch blocks
new paper orders. These fills are simulations, not exchange orders, and do not model slippage or
partial fills.

## Repository layout

See `ARCHITECTURE.md` for module boundaries and `IMPLEMENTATION_PLAN.md` for the milestone sequence.

## Safety

- Live trading is disabled and no exchange order-placement adapter is connected.
- Withdrawal permissions must never be enabled.
- Keep JWT, database, Redis, and TLS private keys in protected deployment secrets; never commit them.
- Binance testnet/paper mode is required for execution testing.

## Documentation

- [Installation](INSTALLATION.md)
- [User manual](USER_MANUAL.md)
- [Architecture](ARCHITECTURE.md)
- [API](API_DOCUMENTATION.md)
- [Database](DATABASE_SCHEMA.md)
- [Security](SECURITY.md)
- [Deployment](DEPLOYMENT.md)
- [Backup and recovery](BACKUP_RECOVERY.md)
- [Troubleshooting](TROUBLESHOOTING.md)
