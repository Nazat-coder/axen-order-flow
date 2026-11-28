# Database Documentation

## Implemented relational tables

The current SQLAlchemy models and Alembic revisions define these application tables:

| Table | Purpose |
|---|---|
| `roles` | Role names such as `viewer`, `operator`, and `admin`. New registrations receive `viewer`. |
| `users` | User email, password hash, role reference, active state and timestamps. |
| `revoked_tokens` | Revoked JWT `jti` and expiration epoch; expired rows are pruned on logout requests. |
| `audit_logs` | Authentication and application action records. |
| `symbols` | Symbol metadata used by persisted strategy signals. |
| `strategies` | User-owned strategy names/status. |
| `strategy_versions` | Versioned JSON strategy definitions. |
| `strategy_signals` | Signal identity, status, event payload, expiry and idempotency key. |
| `paper_accounts` | User-scoped simulated balance. |
| `paper_orders` | Paper fills with client-order idempotency and exact decimal strings. |
| `paper_positions` | User/market/symbol paper position and realized PnL. |
| `trading_controls` | Singleton global paper kill-switch state. |
| `risk_events` | Paper order rejection reason and metadata. |

The `encrypted_credentials`, exchange order/trade ledger, live positions, alerts, user settings,
and workspace tables shown in earlier design material are **not implemented ORM tables** and
there is no exchange-credential API. No market trades, candles, order books, footprints or
liquidity history are persisted by the current application.

## Migrations and runtime

Alembic revision chain:

1. `0001_initial`
2. `0002_strategy_signal_events`
3. `0003_revoked_access_tokens`

Apply migrations before starting a deployment:

```powershell
python -m alembic -c database\alembic.ini upgrade head
```

The local default is SQLite; Docker Compose uses PostgreSQL. `Base.metadata.create_all()` at
application startup can create missing objects for local development, but does not migrate or
alter existing schemas. Production schema changes must use reviewed Alembic migrations.

Redis persistence is configured in Compose using append-only files on a named volume, but no
application component currently uses Redis. There are no TimescaleDB hypertables, backup
scheduler, retention process, or tested point-in-time recovery configuration.

## Backup requirements

Back up PostgreSQL consistently and include the Compose volume and protected encryption/signing
secrets in the disaster-recovery plan. Redis can be reconstructed from authoritative data today,
but future stateful use requires its own recovery policy. See [Backup and Recovery](BACKUP_RECOVERY.md).
