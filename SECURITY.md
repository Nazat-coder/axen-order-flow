# Security Guide

## Implemented protections

- Passwords are bcrypt-hashed; authenticated APIs resolve active users and load their role.
- JWTs expire and logout records their `jti` in the database; revoked identifiers are checked on
  authenticated requests.
- Production settings reject absent/short/default JWT signing secrets. Development generates a
  random process-local key when no local key is configured; set a persistent secret to preserve
  sessions across restarts.
- Authentication endpoints have a process-local request throttle; security headers and a
  configured CORS allowlist are applied.
- New users receive the viewer role. The global paper kill switch may be enabled by an
  authenticated user; only `admin`/`operator` roles may disable it.
- Trading endpoints are paper-only. No API credentials or exchange order-placement route are
  connected. `LIVE_TRADING_ENABLED` is false in deployment.
- Compose keeps PostgreSQL, Redis and the API off published host ports, uses required secrets,
  isolated networks, persistent Redis AOF, and a TLS-terminating Nginx template.
- SQLAlchemy parameterized statements are used for application database access.

## Deployment requirements

- Never use default or example credentials. Store JWT/database/Redis/TLS secrets in a managed
  secret store or an access-controlled host file; rotate them using a planned session/recovery
  procedure.
- Restrict TLS ingress and administrative access at the network firewall.
- Set exact HTTPS origins in `CORS_ORIGINS`; do not use wildcard origins with credentials.
- Keep exchange API keys out of this application until credential encryption, key management,
  authorization, and a separately reviewed execution service exist. Never grant withdrawal
  permissions.
- Back up and access-control the database, JWT secret, and TLS private key.

## Milestone 8 review findings and remediation

| Finding | Original risk | Remediation in this workspace | Verification |
|---|---|---|---|
| Default JWT signing values | Token forgery if deployed with a known secret | Production startup now requires an explicit 32+ character secret; development generates a random key when missing/default | Focused settings tests pending |
| Host-exposed database/Redis with weak defaults | Direct access to state and unauthenticated cache | Compose removes database/API host ports, requires credentials, enables Redis authentication/AOF, and separates private networks | Compose unavailable; config inspection only |
| Viewer could disable global kill switch | Unauthorized control of all paper order entry | Only `admin`/`operator` can disable; any authenticated user may enable | Focused API test pending |
| Logout did not invalidate JWT | Stolen token remained usable until expiry | Persist JWT `jti` revocations and reject revoked tokens | Focused auth test pending |
| HTTP-only app and direct backend port exposure | Credential/token interception | Compose publishes TLS-enabled Nginx only; HTTP redirects to HTTPS; backend remains private | TLS/container validation pending |

No findings were reported as Critical. Dependency vulnerability status, real network exposure,
container build behavior, TLS operation, and staging security posture were not verified.

## Known residual risks

- Login throttling is in-memory and per process; it is not distributed across workers/instances.
- Logout uses persistent per-token revocation lookups; cleanup occurs during logout, not a
  scheduled maintenance worker.
- There is no full RBAC management workflow; only the kill-switch disable action uses an
  explicit role gate.
- No CSRF protection is required for the current Bearer-token API; if browser cookie sessions
  are introduced, add CSRF defenses.
- Redis is configured but not consumed by the application.
- There is no centralized security event monitoring, alerting, or tested incident-response plan.
- No dependency advisory scan completed in this environment.
- No Testnet or live exchange order path exists; execution-specific safety requirements cannot
  be accepted as tested.

Re-run `pip-audit`/`npm audit`, backend and frontend tests, container scanning, TLS checks, and
the authorized staging acceptance workflow before deployment approval.
