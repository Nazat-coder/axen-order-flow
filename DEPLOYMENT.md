# Deployment Guide

## Status and scope

The Compose stack is a hardened **staging template**, not a verified production deployment.
It requires strong credentials and valid TLS files, uses PostgreSQL, persistent Redis AOF,
migration-on-startup, non-root backend, a private database network, and Nginx TLS termination.
Docker was unavailable during this audit; images, Compose startup, migrations in containers,
TLS negotiation, monitoring and recovery have not been tested. No staging environment or
Binance Testnet credentials were provided. Do not treat this configuration as production
approval.

Live trading is disabled. Binance Testnet and automated exchange execution are not implemented.

## Local development

Follow [Installation](INSTALLATION.md). Local settings use SQLite and development CORS defaults.
Keep local credentials separate from any staging or production keys.

## Free development preview (Render)

`render-free.yaml` defines a single free Docker web service that builds and serves both the
frontend and API from the same origin. Create a Render Blueprint from this repository and select
`render-free.yaml` as its Blueprint file. The configuration creates no paid database, Redis,
custom domain, or other paid resource.

This is a disposable development preview, **not production hosting**:

- Render sleeps a free web service after 15 minutes without inbound traffic; its next request can
  take about a minute to start the service.
- The SQLite database is on ephemeral storage and is lost when the service sleeps, restarts, or
  redeploys. User accounts, paper orders, and archived market data therefore do not persist.
- The free service has limited CPU/memory and a monthly free-instance-hours cap.

Do not use this preview for live execution or as durable account storage. Live trading remains
disabled. The existing paid staging/production configuration in `render.yaml` is unchanged.

## Staging prerequisites

1. A dedicated host and DNS name with firewall-controlled inbound ports 80/443.
2. Docker Engine and Docker Compose v2 on a supported Linux host.
3. TLS certificate chain and matching private key provisioned by a trusted certificate
   management process.
4. A protected `deployment/.env` containing independently generated values for
   `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET` (at least 32 characters), and
   `CORS_ORIGINS` as a JSON list of the exact HTTPS staging origins.
5. Absolute host paths for `TLS_CERT_FILE` and `TLS_KEY_FILE`.
6. A tested database backup target and an operator responsible for restore verification.

Create deployment configuration:

```powershell
Copy-Item deployment\.env.example deployment\.env
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Generate distinct secrets; enter them into the protected deployment secret store or `.env`.
Do not share production secret values or commit `deployment/.env`. Example environment files
are templates only.

Run on the staging host:

```powershell
Set-Location deployment
docker compose config
docker compose up --build -d
docker compose ps
docker compose logs --tail 100 backend frontend
```

`docker compose config` renders secrets into its output; inspect privately and do not paste
the output into tickets or public logs.

## Network and TLS

- Only Nginx should be published. PostgreSQL, Redis and the API have no host port mappings.
- Nginx redirects HTTP to HTTPS and proxies REST and WebSocket traffic.
- Validate the certificate hostname/chain and WSS behavior from a client outside the host.
- Restrict inbound traffic to the intended ingress and administration addresses.
- Do not enable `LIVE_TRADING_ENABLED`; this application has no verified exchange execution path.

## Migrations and health

The backend container runs Alembic `upgrade head` before Uvicorn. Readiness is served at
`/api/v1/ready` and checks database connectivity; `/api/v1/health` is a liveness response.
Review migration SQL and run a tested backup before each upgrade. Startup migration rollback and
multi-instance migration coordination have not been validated; use one backend during migration.

## Operations, monitoring, and recovery

Compose includes container restart policies and health checks but no metrics, alerting, centralized
log store, scheduled backup, worker, or recovery automation. Uvicorn/container logs are the only
basic operational output. Establish monitoring and restore drills before production use.
See [Backup and Recovery](BACKUP_RECOVERY.md) and [Troubleshooting](TROUBLESHOOTING.md).

## Rollback

1. Stop routing new traffic to the application.
2. Preserve database and container logs for investigation.
3. Restore a verified database backup or deploy a compatible prior application image.
4. Do not run Alembic downgrade against user data without a reviewed recovery plan.
5. Verify `/api/v1/ready`, authentication, paper account isolation, and live-trading-disabled
   status before reopening staging traffic.
