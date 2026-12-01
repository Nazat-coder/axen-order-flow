# Milestone 11 - AXEN Indicator & Analytics Engine PRO

## Status

Milestone 11 is **in progress and not complete**. This audit preserves Milestones 1-10 and
reuses the existing chart, market-data, order-flow, volume-profile, strategy, and backtest
implementations. A limited first indicator slice is implemented below; the full catalog,
alert engine, multi-timeframe support, and strategy/backtest integration remain open.

## Existing implementation audit

| Area | Reusable implementation | Current limitation |
| --- | --- | --- |
| Chart/rendering | `frontend/src/LiveTradingChart.tsx`, `frontend/src/chart-engine/`, Lightweight Charts, Canvas overlays | Live chart overlays and Advanced Charts are separate render paths; no general indicator-layer manager or performance panel |
| Calculations | `frontend/src/indicators.ts`, `frontend/src/footprint.ts`, `frontend/src/trades.ts` | Calculations are not all represented by one capability-aware public registry |
| Registry | `frontend/src/chart-engine/indicatorRegistry.ts` | Registry covers implemented indicators only; the full Milestone 11 catalog is not registered |
| Market data | Binance Spot/USD-M public candles, trades, book and live order flow; Vantage/Exness MT5 connector and broker candles/ticks | Historical depth is not archived; optional derivatives metrics and provider-specific volume provenance are incomplete |
| Volume profile | Session/period helpers, fixed-range profiles, levels, POC/VAH/VAL, HVN/LVN | Some profiles use trade levels while candle-derived profiles are estimates; profile completeness varies by feed |
| Footprint/order flow | Trade-side classification, footprint aggregation, CVD, book imbalance, live liquidity snapshots | Not all historical order-flow data is stored; absorption/exhaustion are heuristic or unavailable |
| Automation/backtesting | Milestone 7 rule strategies, signals, cost-aware closed-candle SMA backtest | Not a general indicator condition/backtest engine; historical order-flow replay is unavailable |
| CFD integration | Milestone 10 broker connector, read-only tick/candle normalization, provider-specific chart source | Vantage/Exness live-terminal acceptance and provider-specific tick-volume semantics remain unverified |

Milestones 7, 9, and 10 documentation reports partial/in-progress status and known limitations;
Milestone 8 documents production and test constraints. None of those milestones are being
replaced or treated as complete by this work.

## Indicator implementation matrix

Status definitions: **IMPLEMENTED AND TESTED** means a real calculation has focused automated
tests; **PARTIALLY IMPLEMENTED** means only an existing component or a limited data/calculation
path is present; **NOT IMPLEMENTED** means there is no verified implementation. Status is as of
the current source tree, not a promise of completion.

| Group | Indicators and current status | Data and repaint/limitation notes |
| --- | --- | --- |
| Moving averages | SMA, EMA, WMA, VWMA, RMA, HMA — **IMPLEMENTED AND TESTED**. DEMA, TEMA — **NOT IMPLEMENTED**. | Candle close; VWMA uses the source candle's reported volume. Current candle updates can change values. |
| Trend | Supertrend — **IMPLEMENTED AND TESTED**. Ichimoku Cloud, Parabolic SAR, ADX, +DI, -DI, Aroon, Choppiness Index — **NOT IMPLEMENTED**. | Supertrend uses Wilder ATR seeded from the first period of true ranges, starts with the upper band, trails final bands, and flips against the current final band. It updates on the live candle. |
| VWAP family | UTC-session VWAP — **PARTIALLY IMPLEMENTED**. Daily/weekly/monthly VWAP, Anchored/Rolling/Multi-Anchor VWAP, standard-deviation bands — **NOT IMPLEMENTED**. | Existing calculation resets by UTC day and weights by candle-reported volume. MT5 volume source and tick-vs-real-volume labeling need explicit data provenance. |
| Market structure | Swing High/Low — **PARTIALLY IMPLEMENTED** in Advanced Charts. Higher High/Low, Lower High/Low, BOS, CHOCH, MSS, protected/internal/external structure — **NOT IMPLEMENTED**. | Confirmed non-repainting structure and confirmation-delay contracts are not yet unified. |
| Momentum and volatility | RSI — **IMPLEMENTED AND TESTED**. Bollinger Bands — **IMPLEMENTED AND TESTED**. MACD, Stochastic, Stochastic RSI, CCI, Williams %R, Momentum, ROC, MFI, TSI, Ultimate Oscillator, ATR, True Range, Keltner/Donchian Channels, Historical Volatility, Squeeze Momentum, ATR Trailing Stop, Volatility Regime Detector — **NOT IMPLEMENTED** as user-facing indicators. | RSI is Wilder-smoothed and uses closes. BB uses an SMA and population standard deviation. Both recalculate the current candle. ATR is currently an internal Supertrend dependency only. |
| Basic volume | Volume bars — **PARTIALLY IMPLEMENTED** in the chart. Volume MA, Relative Volume, Relative Volume at Time, Volume Oscillator, Volume Spike, Up/Down Candle Volume, Session Volume — **NOT IMPLEMENTED** as registered indicators. | Candle volume is not equivalent to executed aggressor-side volume. |
| Volume profile | Fixed/visible/session/daily/weekly/monthly/composite/anchored profiles — **PARTIALLY IMPLEMENTED** across existing chart/order-flow components. | Trade-derived levels are available for limited live history; candle-derived estimates must remain labeled estimated. No persistent historical depth archive exists. |
| Profile levels and analytics | POC, VAH, VAL, HVN, LVN, value area, developing/naked POC — **PARTIALLY IMPLEMENTED**. Volume delta, delta percentage, buy/sell volume, CVD — **PARTIALLY IMPLEMENTED**. Volume divergence — **NOT IMPLEMENTED**. | CVD/footprint use the existing bounded live trade feed. Candle OHLC is not used to invent bid/ask executions. |
| Footprint | Bid×Ask, Delta, Volume, cluster/imbalance modes, stacked/diagonal/horizontal imbalance, candle/price-level delta, volume-at-price, per-candle POC, unfinished-auction heuristic — **PARTIALLY IMPLEMENTED** in the current footprint engine/chart. | Binance aggressor-side trade data is available live. Historical coverage is limited; unfinished-auction and absorption-style labels are heuristics. |
| CVD | Spot/Futures CVD, current session stream — **PARTIALLY IMPLEMENTED**. Combined CVD, reset controls, divergence/trend/slope/MA variants — **NOT IMPLEMENTED**. | Do not combine Spot and Futures units without a documented normalization/weighting method. |
| Absorption/exhaustion | Buy/sell absorption proxies, buying/selling/delta/volume exhaustion, price-response analysis — **NOT IMPLEMENTED** as validated indicators. | Any future implementation must be labeled heuristic unless supported by complete trade and book evidence. |
| Liquidity analytics | Current book imbalance and short-window live depth heatmap — **PARTIALLY IMPLEMENTED**. Walls/concentration/add/pull/sweep/persistence/strength/depth imbalance/large-order detection — **PARTIALLY IMPLEMENTED** only where existing live depth exposes a comparable measure; validated historical versions — **NOT IMPLEMENTED**. | Only synchronized, available depth may be used; depth history is in-memory and bounded, not an archive. |
| Large trade analytics | Recent trade prints — **PARTIALLY IMPLEMENTED**. Large-trade detector, distributions, aggressive clusters, bursts, frequency/intensity — **NOT IMPLEMENTED** as configurable indicators. | Per-instrument thresholds and a valid trade feed are required. |
| SMC and liquidity | Swing structure — **PARTIALLY IMPLEMENTED**. BOS/CHOCH/MSS, buy/sell-side liquidity, equal highs/lows, pools, sweeps, stop-run proxy, inducement, reclaim, FVG/iFVG/BPR/displacement, order/breaker/mitigation/rejection blocks, premium/discount/equilibrium/dealing range/OTE — **NOT IMPLEMENTED**. | Must use explicit confirmation/invalidation rules; order blocks cannot imply verified institutional orders. |
| Sessions and levels | UTC-session VWAP — **PARTIALLY IMPLEMENTED**. Opening Range High/Low — **IMPLEMENTED AND TESTED** for a complete UTC-day opening window in loaded OHLC candles. Previous day/week/month levels, opens, Asian/London/New York sessions, Initial Balance, ADR/AWR, previous-session VWAP, kill zones, backgrounds, range statistics — **NOT IMPLEMENTED**. | ORB is provisional until the configured window closes, requires complete candle coverage, and uses UTC day boundaries; broker sessions, exchange-specific sessions, DST, and custom sessions are not applied. |
| Binance-specific | Existing Spot/USD-M candles/trades/book — **PARTIALLY IMPLEMENTED**. Open interest/change, funding/history, liquidations/clusters, long/short ratio, spot/futures differences, basis/mark premium, taker buy/sell analytics — **NOT IMPLEMENTED** as indicator modules. | Availability and historical coverage must be verified endpoint by endpoint before exposing an indicator. |
| MT5 CFD-specific | Broker ticks/candles and provider chart selection — **PARTIALLY IMPLEMENTED**. Spread/tick-volume analytics, divergence, feed latency/session state, contract information — **NOT IMPLEMENTED** as indicator modules. | Broker tick volume must not be presented as centralized exchange volume; live Vantage/Exness verification remains outstanding. |
| Market intelligence | Existing explainable rule-baseline analysis — **PARTIALLY IMPLEMENTED**. Regime, configurable scores, MTF bias, efficiency, anomaly/quality/confluence scores, calibrated confidence/accuracy/drift — **NOT IMPLEMENTED**. | Existing confidence is not a calibrated probability. No trained model or out-of-sample evaluation is claimed. |

## Implemented first slice

- Central registry metadata for implemented indicators: category, version, requirements, sources,
  configuration default, and current-bar/session repaint behavior.
- RSI (Wilder, period setting), Supertrend (ATR period and multiplier), Bollinger Bands (period and
  standard-deviation setting), and UTC-day Opening Range (window length setting).
- Native chart lines for Supertrend and BB; a synchronized RSI subpanel; confirmed ORH/ORL Canvas
  overlay. Historical candles are calculated; the current candle updates as new data arrives.
- Source support in this slice is OHLC candles from Binance, Vantage, or Exness chart feeds. It
  does not add volume-dependent calculations or claim execution data for MT5.
- Focused calculation and registry tests are in `frontend/src/indicators.test.ts` and
  `frontend/src/chart-engine/chartEngine.test.ts`.

## Remaining phases

1. Complete registry/capability metadata and the indicator inventory.
2. Implement core technical indicators (remaining trend, momentum, volatility, and MA variants).
3. Complete volume/volume-profile provenance and analytics.
4. Complete validated order-flow indicators against available live/history data.
5. Add confirmed market-structure/SMC detectors.
6. Add session levels, configurable sessions, timezone/DST support, and ORB session modes.
7. Add verified Binance/CFD-specific data integrations.
8. Add indicator library, settings, persistence/templates, and indicator-level alerts.
9. Integrate supported calculations with Strategy Builder and historical backtesting without
   look-ahead bias.
10. Benchmark, complete regression tests, document repaint/data limits, and report each indicator
    with an explicit completion status.

## Explicitly out of scope until separately supported

- Historical order-book/depth replay where depth was never archived.
- Fabricating trade-side volume from candle OHLC.
- Calling broker tick activity exchange-traded volume.
- Treating technical scores as guaranteed profit probabilities.
- Letting indicators or alerts bypass the existing risk manager or submit live orders.
