# Backup and Recovery Guide

## Current status

The Compose template uses a named PostgreSQL volume and persistent Redis AOF volume, but the
repository has no scheduled backup, off-host copy, point-in-time recovery, or automated restore
verification. Redis is not currently used by the app. Treat backup and disaster recovery as
operator-managed and not yet production-verified.

## PostgreSQL logical backup

Run from the deployment directory on an authorized host:

```powershell
docker compose exec -T postgres pg_dump -U axen -d axen -Fc > axen-$(Get-Date -Format yyyyMMdd-HHmmss).dump
```

Protect the backup as sensitive account and strategy data. Copy it to encrypted, access-controlled
off-host storage and retain checksums and restore metadata. Do not place backups in a public web
directory or commit them.

## Restore drill

Restore into an isolated PostgreSQL instance or fresh staging database first:

```powershell
Get-Content .\axen-backup.dump -AsByteStream | docker compose exec -T postgres pg_restore -U axen -d axen --clean --if-exists
```

The restore example is destructive to the target database. Confirm the target is an isolated
recovery database before running; do not restore over production without an approved incident plan.
Verify Alembic revision, `/api/v1/ready`, authentication, user-owned strategy/paper isolation,
and kill-switch state before directing traffic to a restored instance.

## Recovery secrets and keys

Retain securely versioned copies of the production JWT secret and TLS private key. A JWT secret
rotation invalidates all existing sessions. PostgreSQL/Redis passwords must be recoverable through
the approved secrets-management process. Never include secret values in backup tickets or logs.

## Redis

Redis AOF is enabled and stored on the `redis_data` volume in Compose. There is no application
state in Redis today. Before relying on Redis for state, document persistence mode, backup cadence,
restore procedure and consistency behavior, then test crash recovery.

## Recovery limitations

Database backup scheduling, encryption, offsite retention, RPO/RTO targets, corruption recovery,
and a full restore exercise have not been implemented or verified. Define them with the deployment
owner before production use.
