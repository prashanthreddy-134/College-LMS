# BCE LMS v1.22.0 — Production Migration Foundation

## Scope

This release begins the Cloudflare + Supabase production migration while preserving the complete v1.21.0 application as the regression baseline and rollback reference.

### Added
- React + Vite + TypeScript + Tailwind frontend workspace at `apps/web`.
- Hono API foundation for Cloudflare Workers at `apps/api`.
- Worker health endpoint and explicit origin allowlist configuration.
- Initial PostgreSQL Prisma target-schema foundation for identity, sessions, audit events, departments, courses, classes, enrolments and grade records.
- Architecture, trust-boundary, migration-order and provider setup documentation.
- Static regression checks for the migration workspace and frontend secret exposure.

### Verification
- Existing and new automated Node test suite: 224 passed, 0 failed.
- Source application remains present and unchanged in `src/`, `public/` and the existing test suite.
- New React build, Worker typecheck/deploy, Prisma validation, Supabase connectivity and Cloudflare deployment were not run: dependencies/provider credentials are not available in this environment.

### Important limitations
- This is not the final migration. The Prisma schema is an initial target foundation, not complete source-schema parity.
- Do not apply Prisma migrations to a production Supabase database yet.
- Worker currently has health endpoint only; authentication, authorization, data APIs and production CORS domains are still to be implemented.
- The React app is a migration landing page, not yet the complete Student/Teacher/Admin portal implementation.
- No Cloudflare or Supabase resources have been provisioned, and no live deployment has occurred.
