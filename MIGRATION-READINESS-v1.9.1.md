# React / Vite / Express / PostgreSQL / Prisma migration readiness

## Current runtime
The shipped application still runs on Node's native HTTP server, built-in synchronous SQLite (`node:sqlite`), and plain HTML/CSS/JavaScript. It is not an Express or React application.

## Database inventory
The latest application migrations were applied to a disposable copy of the preserved database. The copy contains 50 SQLite tables in total: 45 application tables plus the five FTS5 virtual-table/internal tables used by course knowledge search.

The preserved data copy contains:
- users: 3
- sessions: 3
- audit_log: 14
- other application tables: currently empty

The original database was not modified. Its SHA-256 remains:
`65c787e5765b0adb4be4a1c8c74452ac3f2886818aa5849708d1d5ee90f17d90`

## Migration work still required
1. Introduce and validate Express middleware, route modules, request schemas, session/auth middleware and error handling.
2. Create and validate the Prisma PostgreSQL schema for all 45 application tables, preserving composite keys, unique constraints, foreign keys, check constraints, cascades and indexes.
3. Replace SQLite FTS5 and its triggers with PostgreSQL full-text search (or an explicitly approved search service), retaining source/document scoping.
4. Build a repeatable SQLite-to-PostgreSQL data migration that preserves user IDs, password hashes, MFA ciphertext, sessions and audit history; validate counts and referential integrity.
5. Convert every synchronous SQLite query and SQLite-specific SQL expression to async Prisma/parameterized PostgreSQL operations. This is a broad application rewrite, not a drop-in database URL change.
6. Add PostgreSQL row-level security policies where appropriate and prove them with cross-tenant/role tests.
7. Build the React + Vite + Tailwind client, replace the current static portals, and prove no secret values enter client bundles.
8. Run Prisma migration/rollback tests against a real PostgreSQL instance and browser/API E2E tests against the migrated runtime.

## Environment limitation encountered
- Docker, `psql` and a local PostgreSQL server are not installed in this execution environment.
- The npm registry was unreachable (`EAI_AGAIN`), and Express, React, Vite, Prisma and `pg` packages are not present in the local npm cache.
- Therefore dependencies could not be installed, Prisma schema could not be validated/generated, PostgreSQL migrations could not be run, and the application could not be switched safely to the requested stack here.

## Result
Migration is NOT complete. No empty Prisma scaffold is being represented as a completed migration. Continue only in a network-enabled development environment with a disposable PostgreSQL instance and full migration tests.
