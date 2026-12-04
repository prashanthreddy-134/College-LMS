# BCE LMS Student Phase 1 — v1.8.3

## Included
- Student-owned private PDF/DOCX resume upload using short-lived presigned PUT URLs.
- Server-side object size/MIME verification, bounded private retrieval, malware scan and document text extraction before activation.
- Conservative structured parsing of email/phone patterns, skills, education, experience, projects and summary sections. This is an aid for human review, not an automated hiring decision.
- Students can attach their own current scanned resume to a placement application.
- Only placement administrators can retrieve an application-linked private resume and parsed content; original file links expire after 60 seconds.
- Structured interview evaluation with technical, communication, problem-solving and role-fit scores (0–5), an explicit recommendation and evidence-based notes.
- Student deletion hides the resume immediately and schedules permanent deletion after 30 days. A background worker removes the private object and detaches the deleted resume from retained application history.

## Verification
- Automated suite: 157 passed, 0 failed.
- Tests cover upload ownership, file-type validation, scan/extraction gating, application attachment, administrator-only resume access, structured evaluation validation, scanner failure and 30-day deletion/purge.
- JavaScript syntax checks pass for all source, test and browser scripts.

## Not verified here
- Live S3/R2 credentials, bucket CORS, real browser upload and object deletion.
- Production ClamAV installation and current signature database.
- College-approved eligibility matching rules and any live production deployment.
- Student Phase 1 remains open. See PHASE1-STATUS.md and STUDENT-ACCEPTANCE-CHECKLIST.md.
