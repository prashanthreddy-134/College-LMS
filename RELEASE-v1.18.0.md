# BCE LMS v1.18.0 — Admin AI aggregate insights

## Delivered
- Admin-only institutional insights assistant in the Admin overview.
- Aggregate-only provider context: active student/teacher totals, class/enrolment totals, course-level attendance aggregates and published-grade aggregates.
- Suppression of course groups with fewer than five enrolled students.
- No student names, usernames, IDs, contact information, individual marks, individual attendance rows or comments are sent to the provider.
- Explicit consent, role checks, bounded prompt, per-admin rate limiting, server-side provider credentials and action-only audit event.
- Review-only AI output; no automated individual academic, disciplinary, staffing or financial decisions.
- Student AI and Teacher AI remain included.

## Verification
- Node.js 22.16.0
- Automated tests: 214 passed, 0 failed.
- `node --check` passed for `src/ai.js`, `public/admin/app.js`, `public/student/app.js`, and `public/teacher/app.js`.
- ZIP archive integrity verified after packaging.

## Important limitations
This release is not production-ready. Live AI provider calls, production storage/scanner, email and push delivery, Cloudflare controls, architecture migration, browser E2E, formal accessibility, SAST/DAST, independent penetration testing, backup restore/rollback drills and institutional acceptance remain unverified or incomplete. See `COMPLETION-STATUS-v1.18.0.md`, `PHASE1-STATUS.md` and `IMPLEMENTATION_ROADMAP.md`.
