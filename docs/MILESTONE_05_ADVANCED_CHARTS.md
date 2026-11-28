# Milestone 05 - Advanced Charts

## Implemented

- Canvas-based live footprint visualization from aggregate-trade level data.
- Canvas-based liquidity depth heatmap using synchronized order-book snapshots.
- Bid and ask intensity rendering.
- Liquidity wall detection and visual wall lines.
- Multi-panel chart workspace.
- 2-panel and 3-panel layout modes.
- Adjustable 2-panel split ratio persisted in local storage.
- Chart layout state persisted across browser sessions.

## Data behavior

Footprint cells are calculated from Binance aggregate trades and grouped into one-minute bars.
The heatmap is seeded from the synchronized public depth snapshot and updated by subsequent
depth diffs. Walls are detected from the largest latest bid and ask quantity.

## Verification

- Backend tests: 18 passed.
- Backend Ruff: all checks passed.
- Frontend TypeScript and Vite build passed.
- Live liquidity endpoint returned 94 history snapshots with 2 detected walls.
- Live footprint and volume-profile APIs returned populated bars and levels.
