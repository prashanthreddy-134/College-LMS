# BCE LMS v1.19.0 — Admin Academic Operations

## Delivered
- Admin-only institutional timetable editing for an existing class.
- Teacher, room and enrolled-student conflict checks before schedule changes.
- Bulk student-to-class allocation with dry-run preview and atomic commit.
- Duplicate, disabled/non-student, existing-enrolment, capacity and student timetable validation.
- Admin College Setup UI for timetable edits and bulk allocation.
- Restored `.env.example` so setup and deployment tests work from the archive.
- Health endpoint now reports the package version dynamically.

## Verification
- Node.js 22.16.0
- `npm test`: 217 passed, 0 failed
- `node --check src/app.js`, `src/classes.js`, and `public/admin/app.js`: passed
- API integration tests cover admin-only access, conflict rejection, preview without writes, atomic commit, and UI wiring.

## Release status
This is an incremental development release. It is **not production-ready**. The existing runtime remains Node native HTTP + SQLite + HTML/CSS/JS. The React/Vite/Tailwind + Express + PostgreSQL/Prisma migration and external production/security acceptance gates are still open.
