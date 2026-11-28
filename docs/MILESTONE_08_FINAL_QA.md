# Milestone 08 - Final QA and Deployment

## Local Verification

- Backend regression suite: **50 passed**. It was run with `APP_ENV=test` and an isolated
  temporary SQLite database.
- Backend Ruff: passed (`ruff check app tests`).
- Frontend tests: **26 passed**.
- Frontend TypeScript/Vite production build: passed.
- Frontend dependency audit: **0 vulnerabilities**.
- Backend `pip-audit --skip-editable`: **no known vulnerabilities**.
- Alembic upgrade to `0003_revoked_access_tokens`: passed against a disposable SQLite database.
- Order-flow resource guard tests verify bounded footprint/profile retention, order-book resync
  after the configured level cap, and rejection of symbols outside the configured live feeds.

## Security Remediation

- Production now requires a non-default JWT secret of at least 32 characters; development
  replaces an empty or placeholder secret with a random value.
- Logout revokes the token `jti` in the database; authenticated requests reject revoked tokens.
- Only `admin`/`operator` roles may disable the global paper kill switch. Any authenticated user
  can enable it.
- Compose keeps PostgreSQL, Redis, and the backend off published host ports; PostgreSQL and Redis
  passwords are required, Redis requires authentication and uses AOF persistence, and database
  services are on a private network.
- Nginx redirects HTTP to HTTPS and terminates TLS. Certificate/key files must be provided at
  deployment.
- The backend container runs as a non-root user.

## Order-Flow Resource Bounds

- Live order-flow endpoints accept only symbols configured for the requested market, preventing
  arbitrary requests from allocating per-symbol process state.
- The in-memory order book is marked unsynchronized when a side exceeds 5,000 levels; the stream
  loop must resnapshot instead of retaining unbounded depth.
- Footprint history retains at most 120 bars.
- Volume profile retains at most 20,000 price levels; older levels are evicted and the API reports
  `volume_profile_truncated: true` when this occurs.

## Not Verified / Production Blockers

- Docker is unavailable in the environment. Container builds, Compose parsing/startup, TLS
  handshakes, and PostgreSQL/Redis runtime behavior were not executed.
- No staging deployment was performed.
- Binance Testnet end-to-end execution was not run; no Testnet credentials were supplied.
- Live trading is not implemented/enabled. Strategy signals do not place exchange orders.
- Performance/load tests for concurrent WebSockets, event throughput, CPU/memory, and frontend
  responsiveness were not run.
- Backup/restore and recovery procedures were documented but not exercised.
- Order-flow state is process-local; Redis is configured but is not used as a shared state store.
  Horizontal scaling and failover are not validated.
- Historical order-book/depth archives, trained AI inference, and corresponding replay/optimization
  validation are unavailable.
- TestClient now uses `httpx2`, avoiding the previous Starlette deprecation warning for `httpx`.

## Assessment

Local source-level checks and tests pass, but the application is **not production-ready for
automated execution**. Staging, container/TLS verification, Testnet workflow validation, load
testing, and operational recovery testing remain acceptance requirements. Keep live automated
trading disabled.
