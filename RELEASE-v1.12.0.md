# BCE LMS — Integrated Phase 1 + Phase 2 Release v1.12.0

## Scope
This is an additive update to the same LMS application. It preserves the v1.10.0 faculty content authoring and v1.11.0 question-bank functionality.

## Phase 2 feature delivered
- Teachers can select active question-bank items from the current class to assemble an exam.
- Server-side validation rejects duplicate, archived, missing and cross-class question IDs.
- The exam stores a snapshot of question content and answer keys, so later bank edits do not mutate an existing exam.
- Each attempt retains the existing randomized question/option order, server-owned clock, autosaved answers and answer-key isolation.
- Teachers and administrators can view drafts; students only see published exams.
- Teachers can publish or unpublish exams before any student attempt exists. Exam definitions lock after the first attempt.
- Teacher portal now includes an exam builder and exam schedule/list controls.

## Verification
- Automated tests: 202 passed, 0 failed on Node.js 22.16.0.
- New integration coverage: bank selection, archived/cross-class rejection, answer-key privacy, draft visibility, publish controls and post-attempt immutability.
- JavaScript syntax checks passed for modified source and portal scripts.

## Not production approval
The eight Phase 2 workstreams are not complete. PostgreSQL/Prisma and React migration, remaining academic/admin workflows, external service configuration, Docker/PostgreSQL restore tests, formal security/accessibility audits, production deployment and recovery drills remain open. See `IMPLEMENTATION_ROADMAP.md`.
