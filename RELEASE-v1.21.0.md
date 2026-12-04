# BCE LMS v1.21.0 Release Notes

## Added
- Student result review requests for published grades.
- Admin-only review decision queue with approve/reject controls and mandatory decision notes.
- Transactional grade updates and grade-change history for approved changes.
- Student-visible review status and in-app decision notifications.

## Security and integrity
- Students can request reviews only for their own published grades.
- Duplicate pending requests are blocked by a partial unique index.
- Only administrators can decide reviews and access institution-wide history.
- Replacement marks are validated against the original maximum mark.
- Grade update, history insert, decision and notification are committed in one transaction.

## Verification
- `npm test`: 221 passed, 0 failed.
- JavaScript syntax checks passed.
- This is a development release, not a production-ready deployment. See `COMPLETION-STATUS-v1.21.0.md` for remaining architecture, infrastructure and external verification requirements.
