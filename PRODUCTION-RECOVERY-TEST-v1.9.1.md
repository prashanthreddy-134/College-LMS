# Deployment and recovery verification — v1.9.1

## Local checks passed
- Dockerfile, Compose and Caddy configuration are covered by automated tests.
- API container configuration uses a non-root `node` user, a read-only filesystem, dropped Linux capabilities, `no-new-privileges`, a private data volume and a health check.
- API is not published directly by Compose; Caddy is the public TLS reverse proxy.
- Backup uses SQLite `VACUUM INTO` and creates a private backup file (POSIX mode 0600).
- A backup was made from a disposable copy of the preserved DB, opened as a restore copy, and checked with `PRAGMA integrity_check`.
- Source and restored copies both returned `integrity_check=ok`; row counts matched for all 45 application tables.
- The original preserved DB SHA-256 was unchanged.

## Not verified
- No Docker daemon, PostgreSQL server or `psql` client is available here, so container image build, Compose deployment, PostgreSQL migration and container restore cannot be run.
- No college domain, hosting account, TLS certificate, WAF, R2 bucket, provider credentials, monitoring or alerting configuration is available.
- No live production deploy, traffic smoke test, rollback drill or off-site backup restore has been performed.

## Result
Local SQLite backup/restore passes on a disposable copy. Production deployment and recovery acceptance remains OPEN.
