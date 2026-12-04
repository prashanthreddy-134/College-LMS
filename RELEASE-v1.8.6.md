# BCE LMS Student Phase 1 — v1.8.6

## Included
- Added recent-versus-prior 30-day attendance comparisons and latest-three-versus-prior-three published-grade trends to the academic-support indicators.
- Student dashboard shows only the student's own indicators and explanations.
- Teacher class view shows only enrolled students in the teacher's assigned class; admin view covers college-wide enrolments.
- Teacher and admin can record support outcomes and evidence-based notes; review history is visible within their authorized scope.
- The score is explicitly a transparent heuristic, not a probability or validated prediction. It never changes grades, attendance, eligibility, enrolment or account status.

## Verification
- Automated suite: 166 passed, 0 failed.
- Added trend comparison tests and student/teacher/admin UI coverage.
- Existing owner/class authorization and support review audit tests continue to pass.

## Not implemented
- A validated machine-learning prediction model. Historical training data, bias assessment, calibration, institutional approval and ongoing model monitoring are prerequisites; a fabricated probability would be misleading.
- Full browser-driven E2E and formal accessibility audits.
