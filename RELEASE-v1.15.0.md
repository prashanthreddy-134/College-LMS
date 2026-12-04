# BCE LMS v1.15.0 — Academic administration increment

## Delivered
- Admin Accounts UI supports bulk student/faculty import through CSV.
- Added side-effect-free preview and separate commit endpoints.
- Validates names, roles, email, roll number, department code, semester, row widths, duplicate values and existing profile conflicts.
- Limits uploads to 256 KB and 500 rows.
- Generates usernames and random temporary passwords server-side; requires first-login password change.
- Uses an atomic transaction and revalidates under the write lock before committing.
- Added automated authorization, data-integrity, parser and import regression tests.

## Verification
- Node.js 22.16.0
- `npm test`: 207 passed, 0 failed
- Changed JavaScript syntax checks: passed
- No production database, hosting, WAF or external provider was accessed or changed.

## Not complete / release blockers
- Runtime remains native Node HTTP + SQLite + plain HTML/CSS/JS. React/Vite/Tailwind + Express + PostgreSQL/Prisma migration is still open.
- Remaining college workflows and integrations are tracked in `IMPLEMENTATION_ROADMAP.md` and `PHASE1-STATUS.md`.
- WAF/origin lockdown, production storage/scanner, email/push/AI provider verification, browser E2E, SAST/DAST, independent penetration test, backup restore drill and institutional sign-off remain required.
