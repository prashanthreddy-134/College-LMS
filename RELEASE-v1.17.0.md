# BCE LMS v1.17.0

## Student AI improvements
- Added an academic progress coach using only the signed-in student's published grades and attendance summary.
- Added an assignment planner grounded in the student's upcoming assessment schedule.
- Added quick-start prompts for topic tutoring, weekly planning and progress review.
- Preserved explicit consent, server-side provider credentials, role checks, enrolment-scoped class context, bounded prompts, rate limits and audit events.
- AI remains advisory; it cannot change official grades, attendance, deadlines or placement decisions.

## Verification
- `node --check src/ai.js` passed.
- `node --check public/student/app.js` passed.
- `npm test`: 211 passed, 0 failed.

## Known release limitations
This increment does not complete the overall LMS production-readiness gates. The existing Node HTTP + SQLite architecture, PostgreSQL/Prisma migration, production provider approval, live AI-provider verification, deployment hardening, end-to-end browser testing and independent security testing remain separate work.
