# Student Phase — Acceptance Checklist

This is the Student-only release gate. `[x]` means implemented in this codebase; `[~]` means partial or dependent on a later phase/provider; `[ ]` means not implemented.

## Student learning and academic records
- [x] Student dashboard, profile/contact details, enrolled courses/classes and module progress.
- [x] Learning module list and existing HTTPS learning-resource links.
- [~] Student-only material listing and 60-second S3-compatible signed downloads; PDF/DOCX/PPTX uploads use a private staging key, server-side malware/document validation, promotion to a separate final key, final SHA-256 verification, quarantine, version history/restoration, soft deletion, abandoned-stage cleanup and 30-day retention purge. Live R2 credentials/CORS/private-bucket policy and ClamAV definition freshness still require staging verification; image-only Office OCR and an in-app PDF reader are implemented, while native Office preview remains incomplete.
- [x] Assignment submissions, deadlines, late flags, extension requests and status.
- [x] MCQ quizzes and server-side grading.
- [x] Timed exam attempts, randomization, autosave, resume, API-enforced expiry, MCQ grading and descriptive submission. A background worker finalizes expired attempts every 15 seconds while the service runs.
- [~] Descriptive grading, teacher feedback and one-time re-evaluation appeals are implemented with teacher review UI; rubric templates, accommodations and proctoring remain.
- [x] Published results/grades and feedback visibility.
- [x] Attendance reports, minimum threshold alerts and correction request tracking.
- [~] Attendance correction backend review and one-time decisions are implemented with role/ownership checks and student notification; dedicated staff review UI remains.
- [x] Timetable, calendar, announcements, notifications and recordings.
- [x] Class-scoped doubt discussions and teacher replies.
- [x] Course feedback with one submission per class.
- [x] Certificate request, admin approval/rejection, generated PDF, verification-code lookup, owner download, revoke and reissue are implemented.
- [~] Ed25519 signing, tamper verification, locally generated scannable QR codes and an admin-configurable eligibility engine are implemented. The college must approve and enter the actual criteria/type mapping; production signing keys, LMS_DOMAIN, key rotation and live issuance verification remain.

## AI and student development
- [x] AI tutor, study planner, practice, flashcards, summaries, exam prep, doubt solving, placement prep and interview practice.
- [x] AI-generated 3–10 question MCQ practice quiz with schema validation and ungraded browser scoring; no official grade mutation.
- [x] AI placement preparation and interview practice modes.
- [x] Explicit consent, server-side key, per-student rate limit and no prompt/answer persistence.
- [x] Keyword retrieval from enrolled modules and staff-reviewed/published extracted-text chunks, with source IDs returned to the student.
- [~] Chunking, FTS5/BM25 retrieval, exact source IDs and snippets are implemented for staff-reviewed/published content from extracted text and PDF/DOCX/PPTX ingestion; embeddings/vector retrieval remain; image-only Office OCR is implemented with a bounded LibreOffice/Tesseract path.
- [~] Transparent trend-based early-warning support indicators compare attendance and grade trends; student self-view and teacher/admin review/history UI are implemented. This remains a heuristic, not a validated predictive ML model.
- [x] XP, levels, streaks and badges computed from actual student activity.
- [x] Placement profile and AI coaching.
- [~] Job listings, applications, private PDF/DOCX resume upload, malware scan, text extraction, conservative parsing, admin-only access and structured human interview evaluation are implemented in code. Live storage/scanner configuration and college-approved eligibility matching/selection rules remain.

## Communication and preferences
- [x] In-app notification list and read state.
- [x] Per-student notification preference settings.
- [~] Privacy-safe email queue, explicit opt-in, send-time consent checks and retry/backoff are implemented; live provider verification, bounce handling and operational monitoring remain.
- [x] Web push subscription lifecycle, same-origin service worker, VAPID ES256 signing, RFC 8291 payload encryption, privacy-safe queued delivery, retry/backoff and stale-endpoint cleanup.
- [~] Live browser/device delivery test after the college configures VAPID keys on its production HTTPS domain.
- [~] Live browser/device push delivery test after college VAPID keys and HTTPS production domain are configured. Automated cryptographic and queue tests pass; external provider delivery remains unverified.
- [x] Class-scoped doubt threads/replies work over authenticated HTTP with authenticated SSE live updates, scoped presence and per-participant unread synchronization in student and teacher portals.
- [~] Live-class provider integration and institutional timetable/meeting provider verification remain.

## Quality, security and operations
- [x] Role checks, server-side sessions, owner-scoped student data, audit events, input validation and security headers in existing app.
- [x] Automated API tests for new timed exams, achievements, notification preferences, placement profile and AI source retrieval.
- [ ] Browser-driven E2E, accessibility audit and supported-browser testing.
- [ ] SAST/DAST, dependency/container vulnerability scans and independent penetration test.
- [ ] Production mail/push/AI provider integration tests.
- [ ] Verified production backup/restore drill and release approval.
- [ ] React/Vite/Tailwind + Express + PostgreSQL/Prisma target architecture migration.

## Phase gate

The Student phase is not complete while any required `[ ]` item remains. `[~]` items must be completed or explicitly excluded by the college before Phase 2 begins.


## v1.7.4 verification note
- Automated tests: 144 passed, 0 failed.
- Binary PDF/DOCX/PPTX course-knowledge ingestion, malware-scan-first quarantine, DOCX/PPTX XML text extraction, and bounded image-only PDF/Office OCR are covered by tests.
- Live ClamAV signature database, Docker image build, and production integration are not verified in this environment.

## v1.7.1 verification note
- New API coverage includes course knowledge review/publication and AI retrieval, descriptive exam grading/re-evaluation, placement jobs/applications, certificate PDF/verification/revocation/reissue, and background expiry.
- These additions do not close the Student phase: binary document upload/scanning, email/push, semantic RAG, architecture migration and production audits remain open.


## v1.8.1 verification note
- Automated tests: 147 passed, 0 failed.
- Ed25519 signature verification and tamper detection tested with generated test keys.
- Additive migration tested against a disposable copy of the preserved database: integrity `ok`; users 3, sessions 3, audit records 14.
- Original preserved database SHA-256 remains `65c787e5765b0adb4be4a1c8c74452ac3f2886818aa5849708d1d5ee90f17d90`.
- Live production signing keys, QR rendering, college eligibility policy and production issuance are not verified.


## v1.8.2 material lifecycle verification
- [x] Private object-store upload initiation using short-lived presigned PUT URLs.
- [x] Server-side completion verifies stored object size/MIME, retrieves bounded bytes and requires scanner/document validation.
- [x] Clean uploads remain quarantined until authorized teacher/admin publication.
- [x] Version history, replacement, restore, soft deletion and 30-day retention purge worker.
- [~] Live storage credentials, bucket CORS and production antivirus signature database require hosting-side verification.
- Automated suite: 151 passed, 0 failed.


## v1.8.3 resume and placement verification
- [x] Student-owned private PDF/DOCX upload using short-lived presigned PUT URLs.
- [x] Server-side object size/MIME verification, malware scan and text extraction before activation.
- [x] Conservative parsing of contact fields, skills, education, experience, projects and summary text.
- [x] Application attachment of the student's own active scanned resume; placement administrators only can retrieve original files and parsed content.
- [x] Structured human interview evaluation with four competency scores, recommendation and notes.
- [x] Student deletion hides immediately and triggers a 30-day retention purge worker.
- [~] Live object-storage credentials/CORS, production ClamAV signatures and college-defined eligibility rules remain external acceptance requirements.
- Automated suite: 157 passed, 0 failed.


## v1.8.4 real-time discussion verification
- [x] Authenticated class SSE endpoint enforces student enrolment and teacher class ownership.
- [x] Thread content is delivered only to the thread owner and assigned teacher, not other students in the class.
- [x] Student and teacher consoles refresh the discussion list on live events.
- [x] Three connections per account, 500 total, session-expiry/30-minute lifetime and logout/reset/disable closure.
- [x] Per-class SSE presence and per-participant unread message synchronization are implemented; live-class provider integration remains external.
- Automated suite: 161 passed, 0 failed.


## v1.8.5 certificate QR and eligibility verification
- [x] Certificate PDFs embed a scannable QR pointing to the verification endpoint; decoded locally from a rendered PDF and matched the expected URL.
- [x] QR generation uses vendored BSD-licensed code locally; no external QR API receives student data.
- [x] Admin can configure per-certificate-type eligibility rules for attendance, published grades and module completion.
- [x] Issuance/reissue blocks when an active applicable policy fails; no-policy cases require a documented manual review note.
- [~] College must supply approved rules; production `LMS_DOMAIN`, Ed25519 key management/rotation and live deployment verification remain.
- Automated suite: 164 passed, 0 failed.


## v1.8.6 student-risk analytics verification
- [x] Recent 30-day vs prior 30-day attendance trend indicators.
- [x] Latest-three vs previous-three published-grade trend indicators.
- [x] Student self-view; teacher class-scoped and admin college-wide review UI.
- [x] Staff support outcome/note recording and review history.
- [~] Score remains a transparent heuristic, not a validated predictive model; institutional academic validation and any ML model remain outstanding.
- Automated suite: 166 passed, 0 failed.


## v1.8.7 material lifecycle hardening
- [x] Browser upload URL targets a unique staging key only; final object key is never disclosed to the browser.
- [x] Server scans the staged bytes, promotes the exact scanned bytes to a distinct final key, and verifies final size, MIME and SHA-256 before staff can publish.
- [x] Delayed cleanup retains staging-key metadata past the PUT URL expiry to remove objects recreated by a late URL replay. Abandoned and rejected uploads are cleaned up; final metadata is retained until all associated staging objects are removed.
- [x] Version restore, student class authorization, private download URL expiry, quarantine and retention paths are covered by automated tests.
- [ ] Live Cloudflare R2 staging-bucket upload/download/delete test, exact-origin CORS verification, private-bucket/public-access check and production ClamAV definition freshness verification. These require college-owned storage credentials and deployment access.
- [ ] Image-only DOCX/PPTX OCR and the in-app PDF reader are implemented; native DOCX/PPTX in-app preview remains outside this item’s completed scope.


## v1.8.8 PDF reader acceptance

- [x] Student PDF preview opens only through the authenticated, enrolled-class material download endpoint.
- [x] Reader uses a short-lived signed URL and clears it on close.
- [x] Student UI CSP permits the configured storage origin only; no wildcard frame source is introduced.
- [ ] Live Cloudflare R2 browser preview verified on the deployed LMS origin.
- [x] Bounded OCR for image-only DOCX/PPTX implemented using isolated LibreOffice rendering, Poppler and Tesseract (maximum 10 pages).
- [ ] Live production container verifies current ClamAV definitions and image-only Office OCR.
- [ ] DOCX/PPTX in-app preview implemented (still download-only).
