# BCE LMS Student Phase 1 — v1.8.0

## Added
- Explainable per-class student support indicators using existing attendance, overdue assignment, published grade and module completion data.
- Student self-view at `GET /api/student/risk-summary`.
- Teacher/admin view at `GET /api/staff/student-risk` with optional `classId` scope.
- Teacher/admin follow-up recording at `POST /api/staff/student-risk/:studentId/:classId/review`.
- Teacher/admin follow-up history at `GET /api/staff/student-risk/reviews`.

## Safety and privacy
- Teachers can access only classes they teach.
- Students can access only their own indicators.
- Admins can view all classes.
- The score is an advisory support indicator, not an automated academic decision. It never changes student records.
- All schema changes are additive. Existing accounts, sessions and academic records are not reset.

## Verification
- Node.js 22.16.0.
- Automated tests: 146 passed, 0 failed.
- Migration tested on a disposable copy of the preserved database.
- No production deployment or third-party integration is claimed by this release.

## Remaining Phase 1 work
See `PHASE1-STATUS.md`. Phase 1 is still OPEN.
