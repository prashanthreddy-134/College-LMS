# BCE LMS Student Phase 1 — Release status v1.9.1

## Release verification

- Automated test suite: 193/193 passing on Node.js 22.16.0.
- SQLite additive migration tested on a disposable copy of the preserved institution database.
- Migration-copy integrity check: `ok`.
- Preserved database counts on the migration copy: 3 users, 3 sessions, 14 audit records.
- Original preserved database SHA-256 before and after the migration-copy test: `65c787e5765b0adb4be4a1c8c74452ac3f2886818aa5849708d1d5ee90f17d90`.
- FTS5 course knowledge index is created and synchronized with insert/update/delete triggers.
- v1.7.3 added teacher-facing PDF upload. v1.7.4 extends secure original-file ingestion to PDF, DOCX and PPTX, includes bounded OCR for image-only PDFs (maximum 10 pages), rejects macro/embedded-object/external-link packages, validates archive structure/size, and keeps all content quarantined until staff approval. Scanner absence or failure rejects uploads.
- Release archive excludes `.env`, database files, backups, `.git`, and `node_modules`.

## Implemented student workflows

- Authentication, server-side sessions, forced password change, logout, role checks and staff MFA.
- Student dashboard, profile, enrolled classes, learning modules, progress, assignments, submissions, deadlines, grades and feedback.
- MCQ quizzes with server-side grading; timed exams with server-authoritative duration, answer persistence, auto-submit, descriptive grading, feedback and re-evaluation requests.
- Attendance, timetable, recordings, announcements, notifications, calendar, extension requests, doubt discussions, course feedback and subject analytics.
- Attendance correction and certificate request lifecycle with authorized staff decisions.
- Certificate PDF issuance with embedded scannable QR verification, signed claims, verification lookup, revocation/reissue and an administrator-configurable eligibility policy engine.
- Placement profile, job board, applications and application status tracking.
- Course materials listing, in-app PDF reader and short-lived private-object download links when storage is configured.
- AI study companion modes for tutoring, study plans, practice, quizzes, flashcards, summaries, exam preparation, doubt solving and placement/interview preparation.
- AI context is limited to the authenticated student's enrolled classes and own permitted academic data. AI provider credentials remain server-side; consent and rate limits are enforced.
- Published course knowledge chunks are now indexed using SQLite FTS5/BM25 retrieval, with exact source identifiers retained for grounded citations. Token-overlap retrieval remains a fallback.
- Email notification queue supports explicit opt-in, privacy-safe generic content, retries/backoff and send-time consent/address rechecks. A real provider is required for live sending.



## v1.9.1 additions

- Added local `.env` loading for application startup, admin bootstrap and backup commands using Node 22's built-in env-file support. Tests do not load `.env`.
- Expanded Git and Docker ignore rules to exclude `.env`, `.env.*`, database files, backups and private-key files while allowing the placeholder `.env.example`. Compose now passes `.env` only to the API; Caddy receives only `LMS_DOMAIN`.
- Added `npm run setup-secrets`, which writes missing TOTP, VAPID and Ed25519 certificate keys directly into `.env`, never prints the generated values, preserves existing keys and applies POSIX mode 0600.
- Startup validates complete private object-storage configuration, HTTPS provider endpoints, VAPID key matching and Ed25519 certificate key matching. Removed the legacy `OPENAI_API_KEY` fallback; only `AI_API_KEY` is used.
- Added automated configuration/secret-handling tests and static accessibility regression tests.
- Automated tests: 193/193 passing.
- Local SQLite backup/restore verified on a disposable migrated copy; original preserved DB hash unchanged.
- React/Vite/Express/PostgreSQL/Prisma migration remains unimplemented and explicitly OPEN.

## v1.9.0 additions

- Automated test suite: 181/181 passing on Node.js 22.16.0.

- Added a same-origin student service worker for push event display and click-through to the student portal.
- Added student-owned browser push subscription registration and removal endpoints, public VAPID key exposure only when configured, HTTPS-only allowlisted push-service endpoints, encryption-key shape validation, and cross-account subscription ownership protection.
- Enabling the browser-push preference now requires a registered subscription; removing the final subscription disables the preference.
- Added automated tests for role scoping, HTTPS endpoint validation, key validation, subscription ownership and removal, and service-worker delivery.
- Implemented outbound Web Push using native Node.js crypto (P-256 ECDH, RFC 8291 aes128gcm payload encryption and ES256 VAPID JWT), privacy-safe generic payloads, queued delivery, retry/backoff, 404/410 stale-subscription cleanup, and a background worker. VAPID key-pair validation and a key-generation script are included. Real provider delivery from the college production domain still requires VAPID secrets and a real browser/device test.
- Added admin-only advisory resume-to-job matching using exact normalized skill overlap. It shows matched/missing skills and a percentage only; it does not shortlist, reject or rank candidates for automatic decisions. College-defined selection policy and human review remain mandatory.

## v1.8.8 additions

- Added a student in-app PDF reader overlay. Students can preview published PDF course materials without immediately leaving the LMS; the reader requests a fresh 60-second signed URL through the existing enrollment-authorized endpoint.
- Reader uses a sandboxed iframe, `no-referrer`, closes by button/backdrop/Escape, and clears the signed URL when closed.
- Student UI Content Security Policy now allows framing only from the configured HTTPS storage origin; it does not add wildcard frame origins.
- Image-only DOCX/PPTX now receive bounded OCR: after scanning and package validation, LibreOffice renders to PDF in an isolated temporary profile, then Poppler/Tesseract OCR processes at most 10 pages at 100 DPI and 1600 px. The production Docker image installs LibreOffice Writer/Impress and English Tesseract data. Native in-app Office preview remains unimplemented.
- Automated tests: 171/171 passing. A manual local integration check also converted image-only DOCX and PPTX fixtures and recovered their embedded text through OCR.

## Not yet complete — Phase 1 remains OPEN

1. Private course-material lifecycle is implemented in code: browser uploads use a short-lived staging key; the server verifies size/MIME, downloads and scans the bytes, promotes those exact bytes to a separate private final key, verifies the final object digest, and never serves the browser-writable staging key. It includes version history/restoration, soft deletion, delayed staging cleanup and a 30-day final-object purge. Production bucket credentials/CORS, private-access policy and ClamAV signature freshness are not verified. OCR for image-only DOCX/PPTX is now supported using bounded LibreOffice rendering and Tesseract; PDF and Office OCR are each limited to 10 pages per upload.
2. Browser push implementation is complete in code: subscription lifecycle, service worker, RFC 8291 encryption, ES256 VAPID, queue, retry/backoff and stale endpoint cleanup. Production VAPID configuration and a real browser/device delivery verification remain outstanding.
3. Live production integration validation for AI, email and private object storage; provider credentials and verified domains/buckets must be configured by the college.
4. Full architecture migration to React/Vite/Tailwind + Express + PostgreSQL/Prisma. Current runtime remains Node native HTTP + SQLite + HTML/CSS/JS.
5. Certificate QR generation and a configurable eligibility-policy engine are implemented in code. The college must supply/approve actual eligibility thresholds and certificate-type applicability; production signing keys, LMS_DOMAIN and key rotation still require institutional configuration and verification. Ed25519 signatures and tamper verification are implemented for new certificates when keys are configured; historical certificates remain explicitly unsigned.
6. Private resume upload, server-side scan, text extraction, conservative structured parsing, application attachment, admin-only private review, structured human interview rubric and advisory job-to-resume skill overlap are implemented in code. Live storage/scanner verification and college-approved selection policy remain.
7. Authenticated real-time doubt-discussion updates use per-class Server-Sent Events (SSE), with participant-only delivery, reconnect support, per-user connection caps, session-expiry limits and stream closure on logout/reset/disable. Scoped presence and per-participant unread counts are implemented in the API and student/teacher UI. Live-class provider integration remains outstanding.
8. Trend-based early-warning support indicators now compare recent/previous attendance and published-grade performance, and have student self-view plus teacher/admin review and follow-up history. This is a transparent heuristic, not a validated predictive ML model; model development and academic validation remain outstanding.
9. Cross-browser browser-driven E2E, formal accessibility audit, SAST/DAST, dependency/container scans and independent penetration test.
10. Production deployment verification, WAF configuration, monitoring/alerting and demonstrated backup restore/rollback drill.

## Release gate

This release is an improved Student Phase 1 codebase, not a declaration that Phase 1 is finished. Do not begin the Teacher/Admin portal expansion until all remaining items are implemented or formally accepted as out of scope, the institution's integrations are configured, and the production security/acceptance gate is passed.

## Data safety

- Existing real users, sessions and audit records are preserved.
- Database changes are additive. No destructive reset or account recreation is included.
- Apply migrations to a verified backup first. The original preserved DB file is not part of the release archive.


## v1.8.7 additions

- Closed a presigned-upload replay/overwrite gap: the browser receives a short-lived URL for a unique staging object only. After validation and malware scanning, the server uploads the exact scanned bytes to a separate final object key that is never exposed to the browser. Student download URLs target only the final key.
- The server verifies final object size, MIME and SHA-256 by retrieving the promoted object again.
- Upload completion uses an atomic pending-to-scanning state transition to prevent duplicate concurrent completion.
- Staging keys are retained in metadata for a delayed cleanup sweep even after immediate deletion, because the browser PUT URL may remain valid briefly and be replayed. Abandoned uploads expire; failed cleanup is retried.
- Rejected uploads are scheduled for retention cleanup. Metadata is not purged while a staging object still needs cleanup.
- Added tests for staging/final key separation, replay isolation, final-object digest verification and abandoned staging cleanup.
- Automated tests: 168/168 passing.

## v1.8.6 additions

- Expanded student-support analytics with recent-versus-prior 30-day attendance comparisons and latest-three-versus-prior-three published-grade trends.
- Student dashboard now displays its own support indicators and flags.
- Teacher class view and admin student-services view now display enrolled-student indicators and allow staff to record support outcomes and evidence-based notes.
- Teacher/admin views include support-review history; existing role/class scoping remains enforced.
- Score explicitly identifies itself as a transparent heuristic, not a probability or validated prediction. No automated academic/disciplinary action is taken.
- Automated tests: 166/166 passing.

## v1.8.5 additions

- Certificate PDFs now embed a scannable QR code pointing to the public certificate verification endpoint. The QR matrix is generated locally using the vendored BSD-licensed `qrcode` Python core; no third-party QR service receives student data.
- Production requires `LMS_DOMAIN` as a valid hostname; Docker installs Python 3 for QR generation.
- Added an administrator-configurable certificate eligibility policy for selected certificate types: minimum attendance, minimum published-grade percentage and/or all learning modules complete.
- Eligibility is computed from recorded academic data and displayed with the actual/required values. Issuance and reissue are blocked when an active configured policy is not met.
- If no active policy applies to a certificate type, the administrator must provide a documented manual eligibility review note of at least 20 characters. The system does not invent college rules.
- QR was decoded locally from a rendered certificate PDF and matched the exact verification URL.
- Automated tests: 164/164 passing.

## v1.8.4 additions

- Added authenticated per-class Server-Sent Events for live doubt-thread messages and replies.
- Delivery is limited to the thread owner and assigned class teacher; other enrolled students do not receive private thread content.
- Student and teacher portals subscribe while a class is open and refresh the discussion list on events.
- Connections are limited to three per account and 500 total, expire at the earlier of session expiry or 30 minutes, and close immediately on logout, password reset, MFA reset or account disable.
- Caddy reverse proxy uses low-latency flushing for event streams.
- This is SSE-based real-time discussion delivery. Scoped presence and unread synchronization were added in v1.9.0; live-class provider integration remains outstanding.
- Automated tests: 161/161 passing.

## v1.8.3 additions

- Added private student resume uploads for PDF and DOCX using short-lived presigned PUT URLs.
- Server verifies object size/MIME, retrieves the file privately, requires malware scan and text extraction, and only then marks the resume ready.
- Extracted text is parsed conservatively for contact fields, skills, education, experience, projects and summary sections. Parsing is advisory; no automated hiring or eligibility decision is made.
- Students can attach their own ready resume to placement applications. Resume files and parsed text are visible only to placement administrators for an application.
- Added 60-second private resume download links and a structured human interview rubric (technical, communication, problem-solving and role-fit scores) with recommendation and notes.
- Student deletion immediately hides the resume and starts a 30-day retention period; a worker purges expired private objects and detaches the deleted resume from retained application records.
- Automated tests: 157/157 passing.

## v1.8.2 additions

- Added a versioned private course-material lifecycle for PDF, DOCX and PPTX uploads.
- Staff receive short-lived presigned PUT URLs; browser uploads go directly to the private object store, not through the LMS application server.
- Completion verifies object size and MIME type, retrieves the file privately, and requires malware scanning/document validation before marking it clean.
- Clean uploads remain quarantined until the owning teacher or an administrator publishes them.
- Replacement versions preserve history; staff can restore retained published versions.
- Soft deletion hides a material immediately and starts a 30-day retention period. A background worker purges expired private objects and metadata.
- Teacher console now includes upload, review, publication, replacement and deletion controls.
- CSP allows the configured HTTPS storage origin only; bucket CORS must still be configured for the exact LMS origin.
- Automated tests: 151/151 passing.

## v1.8.1 additions

- New certificate issuances and reissues can be signed using Ed25519 keys stored in the hosting secret manager. The certificate claims are canonicalized and signed; the public verification endpoint checks the signature and detects modified claims.
- Production certificate issuance fails closed if signing is not configured. Legacy certificates remain identifiable as unsigned; they are not silently upgraded or represented as signed.
- Added additive SQLite columns for signature, signing key ID, public key and signed claims.
- Added tests for valid signatures, claim tampering, unsigned legacy certificates and invalid key configuration.
- Automated tests: 147/147 passing.

## v1.8.0 additions

- Added transparent, explainable academic-support indicators per enrolled class: attendance percentage, overdue assignments, published-grade average and module completion.
- Student can view their own indicators. Teachers can view only their own classes; administrators can view all enrolled classes.
- Staff can record a support follow-up outcome and note. Review history is scoped to the teacher's own classes or administrators.
- Risk indicators are advisory only. They do not change grades, attendance, enrolment, eligibility, or student account status, and must not be used as the sole basis for academic or disciplinary decisions.
- Automated tests: 146/146 passing on Node.js 22.16.0.

Phase 1 remains OPEN. Real browser push delivery verification, college-approved certificate eligibility settings, production signing-key/domain verification, live-class provider integration, React/Express/PostgreSQL migration, formal security/accessibility testing and production validation are still outstanding. Private material and resume workflows are implemented in code but their live storage and scanner configuration are not verified; advisory exact-skill matching is implemented but is not an automated hiring decision.


## v1.9.1 security/configuration update
- Local `.env` loading is enabled for application startup and admin bootstrap. Tests do not load `.env`.
- `.env` and `.env.*` are ignored by Git and Docker; `.env.example` contains placeholders only.
- Added a local-only secret setup utility that writes TOTP, VAPID and Ed25519 signing keys into `.env` without printing them and applies POSIX mode 0600.
- Startup validation now checks complete private-storage configuration, HTTPS endpoints, AI/email provider transport, VAPID key matching and Ed25519 key matching.
- Removed the `OPENAI_API_KEY` compatibility fallback; only `AI_API_KEY` is read.
- Added regression tests for environment-file loading, secret-file ignore rules, credential validation and public-asset secret scanning.
- Full React/Express/PostgreSQL/Prisma migration remains unimplemented; this release is still the native HTTP/SQLite application.

## v1.15.0 current increment — bulk academic account provisioning
- Added administrator-only CSV preview and commit workflow for student and faculty accounts.
- Preview is side-effect free. Commit revalidates after acquiring the SQLite write lock and writes account/profile rows atomically.
- Username and temporary password are generated server-side; temporary passwords are returned only in the immediate commit response, and first-login password change remains enforced.
- Duplicate email/roll number detection, department-code validation, strict roles, row/size limits and malformed CSV rejection are covered by API tests.
- Current automated suite: 207/207 passing on Node.js 22.16.0.
- Overall LMS and production release are still OPEN. The React/Vite/Express/PostgreSQL/Prisma migration, remaining institutional workflows, live integrations, WAF/origin lock-down, external security testing and production recovery drills are not complete.
