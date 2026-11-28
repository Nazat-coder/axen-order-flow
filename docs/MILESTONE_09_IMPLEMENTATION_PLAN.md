# Milestone 09 - Chart Engine Implementation Plan

## Architecture Audit

- The application is React, TypeScript, and Vite. The live chart in
  `frontend/src/LiveTradingChart.tsx` uses `lightweight-charts` with Canvas overlays for
  footprint, liquidity, volume profile, and trade bubbles.
- `frontend/src/AdvancedCharts.tsx` has separate Canvas renderers for candles, footprint, and
  recent depth snapshots. It fetches candles and tickers by polling and receives order flow
  through the existing `App.tsx` WebSocket connection.
- `frontend/src/footprint.ts` and `frontend/src/indicators.ts` contain tested reusable
  calculations, including trade-side footprint aggregation, imbalances, moving averages,
  VWAP, and volume-profile levels. Candle-based profile estimates are explicitly marked
  estimated.
- Backend market REST APIs fetch Binance candles and aggregate trades on demand. The order-flow
  service consumes Binance depth and aggregate-trade streams and provides sequence-checked live
  books, CVD, footprint, profile, and a bounded recent-depth history.
- Market and depth history are not persisted. The in-memory liquidity view is a short live
  snapshot window, not a historical depth archive. Historical depth replay is therefore
  unavailable until data is collected and persisted.
- No shared chart-engine API, native drawing system, chart preference model/API, synchronized
  multi-chart workspace, or chart-to-execution adapter exists. Several top-level engine folders
  are placeholders.
- The Advanced Charts profile panel labels its live in-memory profile as a session profile, but
  the backend profile is not reset at UTC session boundaries. The UI also does not currently
  consume the API's profile-truncation flag; provenance and completeness must be corrected before
  presenting session POC/VAH/VAL as authoritative.
- Paper trading exists, but an exchange execution engine and Binance Testnet adapter do not.
  Chart trading must remain paper-only unless a separately verified execution adapter is later
  implemented. Live trading stays disabled.
- Current browser inspection showed the Advanced Charts page receiving live BTCUSDT Spot data
  (300 candles, synced depth, and trade-derived footprint values).

## Decisions

- Build a native Canvas 2D chart engine incrementally alongside the existing renderer.
  Keep `lightweight-charts` as the working adapter/fallback until feature parity and regression
  tests justify migration; do not remove it up front.
- Prefer the existing FastAPI market/order-flow data services over introducing duplicate
  exchange connections. Add a single typed frontend data contract and make source/time coverage
  visible to renderers.
- Save chart preferences locally for guests and synchronize them to an authenticated user's
  account when signed in. Server persistence requires a chart-settings API and reviewed
  Alembic migration.
- Use Canvas 2D first. Add WebGL or workers only for measured bottlenecks, with benchmark
  evidence and a fallback path.
- Never display absent depth history as replayable data, or describe estimated candle profiles
  as trade-derived Bid/Ask volume.

## Phases and Acceptance Gates

1. **9.1 - Core foundation (implemented):** typed bars, scale transforms, viewport fit/zoom/pan,
   renderer contract, Canvas resize/DPI handling, and a requestAnimationFrame scheduler are in
   `frontend/src/chart-engine/`. Six focused tests cover transforms, viewport operations, OHLC
   validation, and frame coalescing/cleanup. Existing charts were not replaced.
2. **9.2 - Candles and interactions (implemented; browser verification pending):** Integrated
   the Canvas OHLC renderer into Advanced Charts, including price/time axes, volume bars,
   crosshair, fit-to-loaded-data, wheel zoom, drag pan, current-price marker, and optional live
   depth/swing overlays. Existing candle and order-book feeds are reused; panning is limited to
   the 300 currently loaded candles.
3. **9.3 - Indicators and drawings:** registry and adapters around the existing indicator
   functions; add drawing primitives and undo/redo. Persist guest preferences locally and
   authenticated preferences through a new API/model/migration. Test serialization, ownership,
   and restoration.
4. **9.4 - Volume Profile:** use trade-derived levels where available; retain explicit
   estimated/partial/truncated provenance; validate session boundaries, tick aggregation, POC,
   value area, HVN, and LVN.
5. **9.5 - Footprint:** use Binance aggregate-trade aggressor-side classification and existing
   tested calculations; make aggregation and data coverage explicit. Add dense-level and
   zero-volume tests.
6. **9.6 - Liquidity Heatmap:** render actual sequenced order-book snapshots and clearly label
   the current live-only history. Test snapshot/diff recovery and ensure no historical-depth
   claims without archived data.
7. **9.7 - Order-flow panels:** add synchronized CVD, delta, volume, and VWAP panels using the
   current stream. Treat Open Interest, funding, liquidations, and combined-exchange data as
   unavailable until their source feeds are implemented and validated.
8. **9.8 - Multi-chart workspace:** independent chart instances and explicit symbol, timeframe,
   crosshair, range, and drawing synchronization; save/restore layouts; test subscription
   cleanup and panel lifecycle.
9. **9.9 - Trading integration:** expose only supported paper-trading chart actions, routed
   through existing risk validation and confirmation. No Testnet/live chart orders until their
   adapters and centralized execution permission are implemented and independently tested.
10. **9.10 - Replay, performance, and release:** replay only available candles/trades; depth
    replay only from a new verified archive. Add large-history, burst, multi-panel, and memory
    benchmarks, complete responsive visual checks, and update API/data/deployment documentation.

Each phase must pass its focused automated tests and frontend build before the next phase. The
existing chart remains available until the new renderer meets its interaction and data-integrity
acceptance criteria.

## Current Status

Milestone 09 is **in progress, not complete**. Phases 9.1 and 9.2 are implemented and their
chart core tests pass. Phase 9.3 now includes a registered indicator catalog, validated drawing
serialization, undo/redo history, native canvas drawing primitives, an Advanced Charts drawing
toolbar, and symbol/timeframe-scoped local persistence. Server-side authenticated drawing
persistence, volume-profile native rendering, footprint native rendering, workspace
synchronization, replay, and release gates remain open.

## Verification

- Backend: 50 tests passed; Ruff passed.
- Frontend: 29 tests passed; TypeScript/Vite production build passed.
- Frontend lint is currently blocked because `eslint` is not installed or declared in the
  frontend package manifest. No lint dependency was added during the audit.
- Docker, staging, Testnet, historical depth recording, and performance benchmarks are not
  verified by this plan.
