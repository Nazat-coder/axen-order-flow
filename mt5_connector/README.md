# AXEN MT5 Read-Only Connector Agent

This Windows-only agent connects to a broker's local MetaTrader 5 terminal and sends only
tick, candle, and market-depth observations to AXEN. It has no order or position operations.

## Configuration

Set environment variables:

- `AXEN_BACKEND_URL`
- `AXEN_MT5_CONNECTION_ID`
- `AXEN_MT5_CONNECTOR_TOKEN`
- `AXEN_MT5_SYMBOLS` (comma-separated)
- `AXEN_MT5_LOGIN` (optional)
- `AXEN_MT5_PASSWORD` (optional, never logged)
- `AXEN_MT5_SERVER` (optional)
- `AXEN_MT5_POLL_SECONDS` (default `5`)

Register the same connector token with `MT5_CONNECTOR_TOKENS` on the AXEN backend.
