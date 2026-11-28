# Milestone 03 - Binance Public Integration

## Implemented

- Binance Spot public 24-hour REST ticker integration.
- Binance USD-M Futures public 24-hour REST ticker integration.
- Reconnecting public ticker WebSocket streams for Spot and Futures.
- Normalized ticker fields for both markets.
- Backend REST snapshot and ticker endpoints.
- Backend WebSocket market streams.
- Live React dashboard with market switching, symbol search and stream status.

## Safety

This milestone provides public market data only. Live trading remains disabled, and no API
secrets or private exchange endpoints are used.

## Verification

- Backend: 10 tests passed.
- Backend Ruff: all checks passed.
- Frontend: TypeScript and Vite production build passed.
- Live external Spot REST: returned a BTCUSDT ticker.
- Live external Futures REST: returned a BTCUSDT ticker.
- Live backend Spot WebSocket: delivered ticker frames.
- Live backend Futures WebSocket: delivered ticker frames.
