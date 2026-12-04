# Phase 1 — Local setup and provider configuration

## Required local tools

- Node.js 22.13+
- npm
- Wrangler CLI (installed from the API workspace dependencies)
- Supabase project with PostgreSQL enabled

## Workspaces

- `apps/web`: React/Vite frontend
- `apps/api`: Hono Cloudflare Worker API
- `packages/database`: Prisma schema and migration tooling
- Existing root `src/`, `public/`, and `test/`: preserved v1.21.0 legacy application and regression suite

## Environment

Keep credentials out of Git. Use local `.env` files ignored by Git for development and Cloudflare Worker secrets for production. Required values will be finalized after connectivity strategy is tested:

- `DATABASE_URL`: Supabase pooled connection string for migration/runtime tooling where supported.
- `DIRECT_URL`: Supabase direct connection string for Prisma migration tooling.
- Worker secrets: Supabase server-side credentials only if the selected Worker database access method requires them.

Never use the Supabase `service_role` key in browser code. Rotate any secret that is accidentally exposed.

## Deploy order (not yet executed)

1. Create Supabase project and configure database password / network policy.
2. Configure a Cloudflare Hyperdrive binding for the Supabase Postgres endpoint. Validate Worker connectivity with a minimal SELECT 1 probe before adding application queries.
3. Validate the complete Prisma schema and generate the initial SQL migration against a disposable database; use a direct/session-mode connection for migrations and a pooled connection for runtime traffic.
4. Create Cloudflare Pages project for `apps/web` (build command `npm run build`, output `dist`).
5. Create Cloudflare Worker for `apps/api` and set production secrets with `wrangler secret put`.
6. Configure CORS to the exact Pages/custom-domain origins; never use wildcard origins with credentialed sessions.
7. Enable Cloudflare WAF/rate-limit rules and test them from an external client.
8. Deploy to a staging environment, run API/browser/security tests, then obtain college approval before production cutover.

No live resources have been provisioned by this document.
