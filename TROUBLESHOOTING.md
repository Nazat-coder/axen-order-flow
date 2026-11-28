# Troubleshooting Guide

## API unavailable

1. Check that the backend process/container is running.
2. Open `/api/v1/health` for liveness and `/api/v1/ready` for database readiness.
3. Inspect backend/container logs without publishing credentials or authorization headers.
4. Check `DATABASE_URL`, connectivity and applied Alembic migrations.

## Login rejected or sessions invalidated

- Confirm the account is active and the email is normalized.
- Confirm the API uses the intended persistent `JWT_SECRET`.
- In development, an automatically generated secret changes on process restart if none was
  configured; set a persistent secret to avoid invalidating sessions.
- A logged-out JWT is revoked and cannot be reused.
- Production startup rejects missing or short JWT secrets.

## Market data stale or unavailable

- Verify access to Binance public REST/WebSocket endpoints and the selected market/symbol.
- Confirm market and symbol are compatible (for example, XAUUSDT is configured for USD-M
  Futures only).
- Check service logs and the chart data status. Reconnecting feeds may temporarily show syncing.
- Order-book/liquidity history is in-memory and limited; it is not replayable historical data.

## Paper order rejected

Check authentication, kill-switch status, paper-trading configuration, symbol filters, minimum
notional, order-notional cap, daily loss limit, Spot short-sale rules, available paper balance,
and market data availability. Paper execution uses current public ticker data only.

## Compose startup fails

- Run `docker compose config` privately to validate syntax; output may contain expanded secret
  values and must not be shared.
- Ensure `deployment/.env` sets strong `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET`,
  JSON `CORS_ORIGINS`, and valid absolute TLS certificate/key paths.
- Ensure the host ports are available and certificate/key files are readable by the frontend
  container.
- Inspect health and logs for PostgreSQL, Redis, backend migration, and Nginx errors.

## Restore or migration issue

Stop rollout, preserve logs, and restore only into a verified isolated target first. Never run
destructive restore or downgrade commands against production without an approved recovery plan.
See [Backup and Recovery](BACKUP_RECOVERY.md).
