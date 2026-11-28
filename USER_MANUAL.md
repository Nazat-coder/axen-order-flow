# User Manual

## Market data and charts

- **Live Chart** opens by default and displays Binance public market candles, ticker and the
  selected live overlays.
- **Market** lists configured Binance Spot or USD-M Futures symbols.
- **Order Flow** and **Advanced Charts** display available current order-book, trade, footprint,
  CVD, volume-profile and liquidity information.
- Select market, symbol and interval in the chart controls. A data-unavailable/syncing status
  means the source is not currently available; depth history is live and in-memory, not an
  archived historical book replay.

## Paper trading

1. Open **Paper Trading** and create an account or sign in.
2. Select Spot or USD-M Futures, symbol, side and quantity.
3. Submit only when you intend to create a virtual simulated fill.
4. Review virtual balance, fees, positions and order history.
5. Reconciliation rebuilds positions from the paper fill ledger.

Paper fills use the latest public ticker last price; they do not simulate spread, slippage, partial
fills, latency, funding settlement or liquidation. These are not exchange orders.

## Strategies and signals

The strategy workspace allows authenticated users to create, version, duplicate, enable and disable
supported rule strategies. Enabled strategies may emit informational signals from currently
available data. A signal is not an order and does not create an automated paper or exchange trade.
Unsupported metrics are unavailable rather than fabricated.

## Backtests and analysis

The current backtest is a limited SMA-crossover strategy on available public candles; entries occur
no earlier than the next candle open. Historical depth, footprint, trade and funding archives are
not available. Cost and Futures funding assumptions are estimates, and reported risk-adjusted
metrics are not annualized time-series statistics.

The AI analysis panel is a transparent rule baseline, not a trained or calibrated machine-learning
model and must not be used by itself for trading decisions.

## Safety controls

The global kill switch blocks new paper orders. Any authenticated user can turn it on; only a user
with an `admin` or `operator` role can turn it off. New users are assigned the viewer role.
Sign out when finished; logout invalidates that JWT.
