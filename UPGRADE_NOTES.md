# BCE LMS Student Phase v1.7.1 — Upgrade notes

## Data preservation
- This is an additive schema upgrade. It creates new exam, student preference, placement profile and course-material metadata tables.
- Existing users, password hashes, sessions, audit records and academic rows are not intentionally rewritten.
- The distributable source ZIP excludes `data/lms.db`; transfer the institution's database separately over an approved secure channel.
- Test every upgrade against a copy of the institution database and verify account/session/audit counts before production use.

## Added in v1.6.0
- Student online exam attempts with server-authoritative start/expiry, randomized questions and MCQ options, answer autosave, resume, single submission, MCQ auto-grading and descriptive answer capture.
- Student achievements: XP, levels, activity streak and badges derived from recorded learning activities.
- Student notification preference controls. Delivery providers are not included/configured.
- Student placement profile plus AI placement-prep and interview-practice modes.
- AI keyword retrieval from enrolled course module text, with exact module source IDs in the response. This is not yet PDF/PPT/DOCX RAG.
- Student course-material listing and 60-second S3-compatible presigned download links for published material. Teacher upload, quarantine scanning and publication management remain for the Teacher phase.
- New owner-scope, role, validation, exam, storage-link and AI retrieval tests.

## Verification
- Automated tests: **112 passed, 0 failed** in the local Node.js 22 test run.
- JavaScript syntax checks: passed for the updated server and student client files.
- Additive migration tested against a copy of `BCE-LMS-original-preserved.db`: SQLite integrity `ok`; users 3, sessions 3 and audit rows 14 remained unchanged; new tables were created.
- No real AI provider, R2/S3 bucket, email/push provider, browser E2E environment or production hosting account was configured for this build.

## Not production-ready
The Student phase is still open. See `PHASE1-STATUS.md` and `STUDENT-ACCEPTANCE-CHECKLIST.md`. In particular, document ingestion/RAG, material upload/scanning, email/push delivery, certificate approval/issuance, attendance appeal decisions, descriptive exam grading, complete placement workflow, browser testing and independent security testing remain incomplete.

No application is attack-proof. SQLite is not encrypted by this app at rest and does not provide PostgreSQL Row-Level Security. Use encrypted server storage and encrypted off-site backups; configure Cloudflare WAF separately; and complete the college privacy review and independent penetration test before broad production use.


## v1.6.1
- Added structured AI-generated practice quizzes with schema validation and ungraded client-side scoring.
- No database migration is required.

## v1.6.2
- Adds teacher/admin decision endpoints for attendance correction appeals, with teacher class ownership enforcement, one-time decisions, audit records and student notifications.
- Adds admin-only certificate request decisions and student-visible decision notes.
- Expands regression coverage to 120 automated tests.


## v1.7.1
- Adds reviewed course knowledge chunks and grounded AI retrieval from extracted text. Original binary PDF/PPT/DOCX upload, parsing and malware scanning are not included.
- Adds descriptive exam grading, student results, re-evaluation appeals and a background expiry worker.
- Adds placement job listings, applications and status tracking.
- Adds certificate PDF generation, verification lookup, revocation and reissue.
- Schema changes are additive; always test on a database copy and preserve the original institution database.
- Run `npm test` before deployment. Current release verification is recorded in `TEST-RESULTS.txt`.
