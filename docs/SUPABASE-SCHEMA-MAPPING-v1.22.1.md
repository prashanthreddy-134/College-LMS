# Supabase schema mapping — v1.22.1

## Scope

This release updates the Prisma data model to map the five existing `public` tables reported by the project owner on 2026-12-03:

- `profiles`
- `departments`
- `courses`
- `enrollments`
- `audit_logs`

It does not run SQL against Supabase, create migrations, rename tables, or modify database data.

## Mapping

| Prisma model | Existing table | Primary key |
|---|---|---|
| `Profile` | `profiles` | `id uuid` |
| `Department` | `departments` | `id uuid` |
| `Course` | `courses` | `id uuid` |
| `Enrollment` | `enrollments` | `id uuid` |
| `AuditLog` | `audit_logs` | `id uuid` |

All existing column names are mapped using `@map` where the Prisma field uses camelCase. Existing PostgreSQL types are represented as UUID, TEXT, BOOLEAN, JSONB and TIMESTAMPTZ.

## Important limits

- The owner supplied column metadata and foreign-key relationships. Unique constraints, check constraints, triggers, indexes, grants, RLS expressions and delete/update actions have not all been independently verified. The Prisma schema therefore does not invent unique constraints for email/course code/department code.
- The five observed RLS policies must be reviewed separately. Prisma access through a service-role connection bypasses RLS; never expose the service-role key to browser code.
- `databaseConfigured: true` from the Worker health route confirms only that environment variables are present. It is not a live database connectivity test.
- The existing Worker still has only a health endpoint. This schema update does not implement authentication, business APIs, or frontend integration.
- Do not run `prisma migrate dev`, `prisma migrate deploy`, `db push`, or destructive SQL against the existing Supabase project as part of this mapping step.

## Required next verification

1. Confirm the complete foreign-key list and their `ON DELETE` / `ON UPDATE` actions.
2. Export constraints, indexes, triggers and RLS policy expressions.
3. Run Prisma schema validation locally with the project's pinned Prisma 6.19 dependency.
4. Compare Prisma introspection output against the live database using a read-only connection before planning additive migrations.
5. Build a compatibility layer for the existing legacy API and the new Worker before moving production traffic.
