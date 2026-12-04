# BCE LMS v1.16.0 — Teacher AI drafting assistant

## Delivered
- Added a teacher-only AI drafting endpoint for lesson plans, practice-question drafts, assessment rubrics and feedback drafts.
- Enforces teacher role, assigned-class ownership, explicit data-sharing consent, input limits and the existing per-user AI request budget.
- Sends only non-personal class metadata and the teacher's prompt to the configured provider; no student records are queried or transmitted.
- AI output is returned as an uncommitted draft. The teacher must review it; the endpoint cannot publish content, grade work or alter academic records.
- Added a teacher portal form and review-only result panel.
- Added authorization, class-scope, consent and provider-call regression tests.

## Verification
- Node.js v22.16.0.
- `npm test`: 209 passed, 0 failed.
- `node --check src/ai.js` and `node --check public/teacher/app.js`: passed.
- No schema migration; no database or student records modified.
- Provider behavior tested with a mocked HTTP response; live provider credentials and production integration are not verified.

## Explicit non-completion
The application remains Node native HTTP + SQLite + HTML/CSS/JS. React/Vite/Tailwind + Express + PostgreSQL/Prisma migration, remaining academic workflows, live integrations, formal security testing and production deployment remain open. This release is not production-approved.
