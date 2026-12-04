# BCE LMS Production Migration — Phase 1 Architecture

Status: architecture and application scaffolding created; no production deployment or database migration has been run.

## Selected platform

- Web: React + Vite + TypeScript + Tailwind CSS, deployed to Cloudflare Pages.
- API: Hono on Cloudflare Workers. Do not deploy a long-running Express listener to Workers.
- Data: Supabase-hosted PostgreSQL.
- Database connectivity: Cloudflare Hyperdrive in front of Supabase PostgreSQL is the preferred first implementation to provide connection pooling and Worker-to-Postgres connectivity. Use a Prisma driver adapter compatible with the pinned Prisma version and Hyperdrive binding. Keep a direct/session-mode Supabase connection for Prisma migration tooling where required. Validate TLS, IPv4/IPv6 reachability, pooling behavior, and transaction semantics before enabling writes.
- Edge security: Cloudflare TLS, WAF managed rules, rate limiting, bot controls where available, and origin/service access restrictions.
- Domain: deferred.

## Trust boundaries

1. Browser is untrusted. No database credentials, service-role keys, AI keys, or privileged tokens ship to Vite.
2. Worker is the API trust boundary. It validates input, authenticates sessions, enforces role + resource scope, applies rate limits, and writes security audit events.
3. Supabase Postgres is private data storage. The service-role secret is Worker-only. Enable least privilege and database-side constraints; do not expose service-role credentials to the client.
4. AI providers receive only minimum necessary, consented, role-scoped context. Admin insights remain aggregate and suppress small cohorts.

## Migration principles

- Keep v1.21.0 source and its SQLite database as a read-only rollback reference.
- Do not point the legacy app and new app at the same mutable database.
- Build and verify domain-by-domain; preserve IDs/relationships and audit history during migration.
- Reconcile row counts and representative records before cutover.
- Keep a tested rollback path until college acceptance.

## Domain migration order

1. Identity, users, sessions, MFA, profiles, audit log.
2. Departments, courses, academic terms, classes, enrolments, timetable.
3. Attendance, assessments, exams, submissions, grades, moderation/history.
4. Learning modules, course materials, recordings, notifications, calendar.
5. Doubts/discussions, placement, certificates, support and AI workflows.

## Phase 1 acceptance criteria

- React web workspace, Worker API workspace, Prisma PostgreSQL schema and deployment configuration exist.
- Existing v1.21.0 test suite remains green.
- No credentials are committed.
- Production secrets, Supabase connectivity, full schema parity, data migration, WAF configuration and production deployment remain explicitly unverified until configured and tested with the institution's accounts.

## Schema parity warning

The Prisma schema in this phase is a **target-schema foundation**, not a complete representation of every v1.21.0 SQLite table. The source contains additional tables for MFA, profiles, attendance, assessments, exams, grade review, learning, materials, notifications, certificates, placements, and more. Those models and their exact constraints must be mapped from the source migrations before generating a production migration. Do not run `prisma migrate deploy` against a production Supabase project yet. The legacy schema uses SQLite integer IDs and some text-based audit fields; conversion must preserve relationships and map role/status values explicitly.

## Database connectivity references

- Cloudflare recommends Hyperdrive for traditional hosted relational databases and lists Supabase as a supported integration.
- Supabase recommends pooled connections for serverless/edge workloads and direct connections for migrations and backup/restore workflows.
- Prisma documents separate pooled and direct connection strings for Supabase deployments.
