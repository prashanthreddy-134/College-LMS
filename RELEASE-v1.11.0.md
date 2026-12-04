# BCE LMS — Integrated Phase 1 + Phase 2 Release v1.11.0

## Scope
This is an additive update to the same LMS application. Existing Phase 1 features and the v1.10.0 faculty course-content authoring workflow are retained.

## Phase 2 feature delivered
- Class-scoped central question bank for multiple-choice and descriptive questions.
- Question metadata: topic, difficulty, learning outcome, tags and marks.
- Teacher/admin create, list, revise and archive operations.
- Assigned-teacher and administrator authorization enforced on the server.
- Students and unrelated teachers cannot access question-bank management endpoints.
- Archived questions remain retained; destructive deletion is not used.
- Teacher portal includes authoring, listing and archive controls.

## Verification
- Automated tests: 200 passed, 0 failed on Node.js 22.16.0.
- New integration coverage: authorization, validation, edit, archive, descriptive-question handling and teacher portal controls.
- JavaScript syntax checks: passed.

## Remaining work
Randomized exam assembly from question-bank items, full React/Vite/Express/PostgreSQL/Prisma migration, additional Phase 1/2 workflows, formal security/accessibility audits, production deployment and recovery verification remain open. This release is not production approval.
