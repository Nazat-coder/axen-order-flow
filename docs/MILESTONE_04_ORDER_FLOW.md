# Milestone 04 - Order Flow Engine

## Implemented

- Synchronized Spot and USD-M Futures local order books.
- Snapshot/diff validation with sequence-gap resynchronization.
- Aggregate trade ingestion with duplicate trade protection.
- Buy/sell aggressor delta calculation.
- Cumulative Volume Delta (CVD).
- One-minute footprint aggregation.
- Session VWAP.
- Volume profile binning, POC and VA/L/H candidate data.
- REST endpoints for order books and analytics.
- Backend order-flow WebSocket snapshots.
- Live dashboard order book, CVD, VWAP, footprint and volume profile panels.

## Live data behavior

The engines consume public Binance depth and aggregate-trade streams. Initial trade history is
seeded from public aggregate-trade REST responses, while live updates come from WebSocket streams.
Sequence gaps trigger depth resynchronization.

## Safety

No trading or private account endpoints are enabled. Live market calculations remain public-data
only.

## Verification

- Backend tests: 17 passed.
- Ruff: all checks passed.
- Frontend production build passed.
- Live Spot depth and aggregate trade endpoints verified.
- Live order-flow WebSocket returned synchronized bids/asks, CVD, VWAP and volume profile.
