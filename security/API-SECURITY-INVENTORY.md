# API Security Inventory

The API is implemented as a native HTTP router and delegated feature modules under `src/`. Route inventory must be regenerated and reviewed whenever routes change.

Review each route for: HTTP method/path, authentication requirement, role, resource ownership/relationship check, request schema, response DTO, rate limit, CSRF/origin requirement, audit event, data classification, file/third-party side effects and negative authorization tests.

Required negative cases include anonymous access, student A accessing student B, student outside a class accessing class resources, teacher outside an assignment accessing class resources, non-admin accessing admin endpoints, mass assignment of role/academic fields, and stale/revoked sessions.

## v1.15.0 additions
| Method | Path | Access | Security notes |
|---|---|---|---|
| POST | `/api/admin/import/preview` | Admin | JSON-only, 256 KB body cap, 500-row cap, strict CSV header and field validation, side-effect free |
| POST | `/api/admin/import/commit` | Admin | Revalidates under `BEGIN IMMEDIATE`; generated identifiers and temporary credentials; user/profile rows committed atomically; audit event; temporary password change required |
