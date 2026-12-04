# Brindavan College Academic Management Platform — Delivery Roadmap

## Delivery rule
This document is a build contract, not a claim that every listed feature is already implemented. The current codebase is the v1.1.0 foundation. Existing real users, sessions, and audit records must be retained. All schema changes must be additive, versioned, tested against a copy of the existing database, and accompanied by a rollback/restore procedure. Never reset production data to make a migration pass.

## Current foundation verified in the v1.1.0 codebase
- Separate Student, Teacher, and Admin entry points and role-aware API authorization.
- Password hashing, login throttling, server-side sessions, logout/session revocation, MFA/TOTP support, forced temporary-password change.
- Audit logging, security response headers, request-size limits, per-IP API request budgets.
- Courses/classes/enrolments, learning modules and progress, quizzes and assignments with submissions, grading, attendance, timetable, recordings.
- Departments, academic terms, profiles, grade records, announcements, notifications, academic calendar.
- Existing automated test suite previously passed 90/90 tests. This is regression evidence only, not a penetration-test result or proof of production readiness.

## Feature delivery matrix

### Student portal
- [x] Dashboard foundation, enrolled classes, learning progress, notifications.
- [x] Courses/classes, learning modules/material links, assignments/quizzes, submissions, results/grades, attendance, timetable, recordings, profile, announcements, calendar.
- [ ] Secure document/material upload and download with per-class authorization, malware scanning, file-type allowlists, size limits, private object storage, signed short-lived download URLs.
- [x] Assignment extension/late-submission request workflow with teacher decision and audit trail (v1.2.0 API; per-student approved deadline).
- [ ] Subject-level progress analytics and attendance-shortage alerts with configurable college policy.
- [x] Class-scoped doubt threads and teacher response workflow (v1.2.0 API; thread owner/assigned teacher access). Moderation and abuse controls remain pending.
- [ ] Push notifications (opt-in, revocable) and email delivery with templates, bounce handling, and no sensitive data in notification previews.
- [ ] Certificate eligibility rules, approval, tamper-evident verification URL/QR, and PDF generation.
- [x] Course feedback with one response per student/class and aggregate-only admin reporting (v1.2.0 API). Anonymity policy and expanded anti-abuse controls remain pending.

### Teacher / faculty portal
- [x] Assigned-class access, learning modules, assignments/quizzes, submissions, grading, attendance, timetable, announcements, grades.
- [ ] Course/chapter/topic authoring workflow with admin approval and version history.
- [ ] Material upload pipeline and private storage controls.
- [ ] Question bank with tags, outcomes, difficulty, ownership, reuse permissions, and randomized exam assembly.
- [ ] Exam scheduling, availability windows, accommodations, descriptive answers, rubric grading, re-open controls, and immutable grade-change history.
- [ ] Bulk attendance operations plus validated CSV/XLSX import/export, preview, duplicate detection, and audit logs.
- [ ] Scheduled announcements and class-scoped messaging/discussion moderation.
- [ ] Student/class performance reports with least-privilege access and privacy-safe exports.
- [ ] Plagiarism detection only through a vetted provider after privacy, retention, consent, and data-processing review; never silently upload student work to an unapproved service.

### Admin portal
- [x] User administration, role checks, departments, academic terms, class/course foundation, grade visibility, audit view, calendar and announcements.
- [ ] Account approval/invitation lifecycle, faculty assignment approval, generated institutional IDs, bulk CSV/XLSX import with dry-run and error report.
- [ ] Academic year/semester/section lifecycle, enrolment and subject-allocation workflows, capacity and conflict validation.
- [ ] Timetable builder with room/faculty/student conflict detection and publish/unpublish lifecycle.
- [ ] Central examination calendar, moderation, result approval/publishing, revaluation/grade-change workflow.
- [ ] Assignment and attendance oversight dashboards, departmental reports, export controls.
- [ ] Fine-grained permission matrix (not only broad role checks), permission-change approval, and admin action re-authentication.
- [ ] Login/session/device history, suspicious-activity alerts, account lock/recovery workflow.
- [ ] Backup/restore console with encrypted backups, immutable retention, restore drills, and strict operator authorization.
- [ ] Notification templates, delivery settings, retention schedules, privacy requests, and system configuration audit.

### Shared / advanced
- [x] Role-aware authentication, sessions, MFA foundation, audit, academic calendar, notifications, timetable, recordings.
- [ ] Real-time messaging/discussions using authenticated WebSocket channels and class-level authorization.
- [ ] Live-class provider integration; recorded video private delivery and access expiry.
- [ ] AI study assistant with document-level access checks, retrieval isolation by course/student permissions, prompt-injection defenses, citations to source material, retention controls, and opt-out. Do not train shared models on student data by default.
- [ ] Performance analytics with transparent indicators, human review, explainability, correction/appeal route, and no automated punitive decisions.
- [ ] Online exam hardening: server-authoritative timer, randomized question/option order, autosave, idempotent submission, accessibility accommodations, event logging. Tab-switch signals are not proof of cheating and must not be treated as such.
- [ ] Gamification with opt-out and no public disclosure of private grades or sensitive performance.
- [ ] Placement preparation module with coding/aptitude assessments, resources, and student-controlled profile sharing.

### Phase 1 — Student portal progress (v1.3.0 work in progress)
- Integrated the existing assignment-extension API into the student class UI, including request status and teacher decision display.
- Integrated class-scoped student doubt threads and replies into the student UI.
- Integrated one-time course feedback submission and the student's own feedback view.
- Added UI regression checks for these workflows and verified the existing backend authorization tests still pass.
- This is not completion of Phase 1: secure materials, certificate lifecycle, delivery-backed email/push, broader analytics, hardened exams, AI tutor, and placement preparation remain open.

## v1.2.0 delivery update
- Added additive schema and API support for assignment extension requests, private class-scoped doubt threads/replies, and course feedback aggregation.
- Added negative authorization tests for non-enrolled students, unrelated access, one-time decisions, and feedback comment privacy.
- Existing SQLite database copy was migrated and checked for integrity; existing core table row counts were preserved.

## Security and privacy baseline (release blockers)
1. **Threat model:** document assets, actors, trust boundaries, attack paths, abuse cases, and data classification before production release.
2. **Authorization:** deny by default; enforce role + object + relationship checks on every endpoint and every file operation. Students must only access their own records and enrolled classes; teachers only assigned classes; admin powers must be explicit and audited.
3. **Authentication:** strong password policy, breached-password screening where feasible, MFA enforcement for privileged roles, secure recovery, session rotation/revocation, idle and absolute expiry, login/device history, CSRF protection, and rate limits at both edge and application layers.
4. **Web security:** TLS, HSTS, strict CSP, secure cookies, CORS allowlist, CSRF tokens/origin validation where appropriate, input validation, parameterized SQL, output encoding, SSRF protection, safe redirects, dependency scanning, secret scanning, and security headers.
5. **Network edge:** Cloudflare WAF managed rules, rate limiting, bot controls where appropriate, DDoS protection, DNS/TLS configuration, origin lockdown so the origin cannot be reached around Cloudflare, and monitored security events. These require configuration in the actual Cloudflare account; application code cannot turn them on by itself.
6. **Student data privacy:** collect minimum necessary data; purpose-based access; encryption in transit and at rest; separate secrets; redact logs; retention/deletion schedules; export/access correction workflow; breach response; vendor DPAs; consent and notice for optional AI, proctoring, analytics, and notifications. No student PII or grades in URLs, public buckets, client bundles, analytics trackers, or verbose logs.
7. **Database:** production PostgreSQL for concurrent institutional workloads; least-privilege DB role; private networking; encrypted storage and backups; migrations with preflight checks; point-in-time recovery; tested restores. SQLite remains suitable only for local/demo/small single-instance use unless concurrency and operational constraints are explicitly accepted.
8. **File security:** private object storage, random object keys, strict allowlists, content sniffing, malware scanning/quarantine, size quotas, signed short-lived URLs, authorization on upload and download, and retention cleanup.
9. **Operations:** centralized structured logs with PII redaction, metrics, alerts, uptime checks, incident runbooks, patch cadence, dependency/container scanning, SBOM, least-privilege deployment, immutable backups, disaster-recovery objectives.
10. **Verification:** unit/integration tests, role-matrix negative tests, browser E2E tests, migration/restore tests, accessibility checks, SAST/dependency/container scans, DAST, and an independent penetration test before real student data goes live.

## Target architecture
- Frontend: React + Vite + TypeScript + accessible component system; three role-specific workspaces using a shared design system.
- API: Node.js + Express (or retain the current Node HTTP service only as a deliberate transitional choice); schema validation at the boundary; service/repository separation; OpenAPI contract.
- Database: PostgreSQL + Prisma migrations, with a rehearsed data migration from the existing SQLite database and reconciliation report.
- Authentication: server-managed secure sessions or carefully designed short-lived access + rotating refresh tokens; do not store long-lived credentials in browser localStorage.
- Files: private S3-compatible object storage; scanning worker.
- Realtime: Socket.IO/WebSocket gateway with per-room authorization.
- Notifications: queue-backed email and Web Push with opt-in and delivery status.
- Edge/deployment: Cloudflare WAF/DDoS + origin restrictions; application hosted on a managed platform/private container network; secrets supplied at runtime.
- Quality: Node test runner/Vitest, Playwright browser E2E, automated security/dependency checks, CI gates.

## Release gates
- Gate A: all core academic workflows implemented and role-matrix tests pass.
- Gate B: data migration reconciles every retained user/session/audit record and has a tested rollback/restore path.
- Gate C: privacy review, retention policy, vendor review, accessibility checks, and operational runbooks complete.
- Gate D: Cloudflare and origin controls verified from outside the network; security scans have no unresolved critical/high findings.
- Gate E: independent penetration test findings remediated; load, backup restore, and browser acceptance tests pass.

**Production status:** Not production-approved until all release gates are evidenced. Passing automated tests or enabling a WAF does not make a system attack-proof.


## Phase 1 AI implementation update

- [x] Student AI companion UI with tutor, study-plan, and practice modes.
- [x] Server-side model-provider integration; credentials are not exposed to browser code.
- [x] Student-scoped context: enrolled classes, course modules, published grades, attendance summary, and assessments.
- [x] Bounded prompts/context/output, per-student rate limiting, timeout, safe text rendering, and no LMS prompt persistence.
- [ ] Configure an approved AI provider key in the deployment environment and verify a live provider request.
- [ ] Add secure study-material ingestion and retrieval (PDF/PPT/DOCX extraction, malware scanning, access checks, chunking, embeddings/vector retrieval) before claiming document-grounded AI.
- [ ] Add AI-generated practice quizzes with server-side validation and explicit separation from live graded exams.
- [ ] Complete remaining Phase 1 workflows and browser/security release gates before Phase 2.


## Integrated Phase 2 delivery update — v1.10.0

### Delivered in this milestone
- Added course-level faculty content authoring for lessons, readings, videos and HTTPS resources.
- Added versioned content revisions and change notes.
- Added explicit draft → pending review → published/rejected lifecycle with administrator approval.
- Preserved the last approved student-facing version while a newer revision is being edited or reviewed.
- Added assigned-teacher and enrolled-student course-level authorization; unrelated teachers and unenrolled students cannot access the content.
- Added teacher authoring/version-history controls, administrator review controls, and student published-content display to the existing three portals.
- Added audit events for draft creation, revision, submission, publication, rejection and deletion.
- Added integration and portal-surface regression tests.

### Verification
- Automated suite: 197 tests passed in the v1.10.0 working tree.
- JavaScript syntax checks passed for the modified API modules and all three portal scripts.
- This is one integrated feature milestone, not completion of all Phase 2 requirements or production approval.

### Still open
- Question bank and randomized exam assembly.
- Advanced exam scheduling, accommodations, immutable grade-change history and exam hardening.
- Bulk attendance import/export and admin academic lifecycle workflows.
- Fine-grained permission matrix and privileged-action re-authentication.
- Timetable conflict builder and approval/publishing lifecycle.
- Realtime discussions, live-class provider integration, AI document retrieval, analytics validation and placement preparation expansion.
- React/Vite/Express/PostgreSQL/Prisma migration and production/security release gates.


## Integrated Phase 2 delivery update — v1.11.0

### Delivered in this milestone
- Added a class-scoped central question bank for MCQ and descriptive questions.
- Added question topic, difficulty, learning outcome, tags and marks metadata.
- Added create, list, update and archive APIs with assigned-teacher/admin authorization.
- Added teacher portal authoring and archive controls using safe text-node rendering.
- Archived questions are retained and cannot be edited, avoiding destructive removal from academic history.

### Verification
- Automated suite: 200 tests passed, 0 failed.
- New integration tests cover role restrictions, validation, editing, archiving and portal controls.
- JavaScript syntax checks passed.

### Still open for examination delivery
- Randomized assembly from approved question-bank items.
- Question reuse permissions across courses/classes and question ownership lifecycle.
- Exam scheduling, accommodations, audit-grade grade-change history and full browser E2E coverage.
- PostgreSQL/Prisma migration and production release gates.


## Integrated Phase 2 delivery update — v1.12.0

### Delivered in this milestone
- Teachers can assemble exams from selected active questions in the same class-scoped question bank.
- The server rejects duplicate, archived, missing and cross-class question IDs and snapshots approved question-bank records into the exam.
- Existing per-attempt server-side randomization, option randomization, authoritative timing, autosave, idempotent submission and answer-key isolation apply to question-bank exams.
- Teachers and administrators can list draft and published exams; students only receive published exams.
- Teachers can publish/unpublish an exam before the first attempt. Exam definitions are locked once any student attempt exists.
- Added teacher portal exam builder with local-time scheduling converted to explicit ISO timestamps.

### Verification
- Automated suite: 202 passed, 0 failed on Node.js 22.16.0.
- New integration tests cover bank-to-exam assembly, private answer keys, archived-question rejection, draft visibility, publication, and locking after the first attempt.
- JavaScript syntax checks passed for modified server and teacher portal scripts.

### Still open
- Cross-class question reuse with explicit permission grants and ownership transfer.
- Exam accommodations, richer rubric workflows, invigilator controls and immutable grade-change event history.
- Remaining academic administration, bulk operations, fine-grained permissions, operational controls and other Phase 2 features.
- React/Vite/Express/PostgreSQL/Prisma migration and Docker/PostgreSQL restore verification.
- Formal browser accessibility, SAST/DAST, external penetration testing, production deployment and recovery drills.


## Integrated Phase 2 delivery update — v1.13.0

### Delivered in this milestone
- Added a backwards-compatible `classes.max_students` column; existing classes migrate with a default capacity of 60.
- Class creation validates capacity and rejects overlapping assigned-teacher and room bookings on the same weekday.
- Student enrolment rejects classes at capacity and students with an overlapping class on that weekday.
- Capacity and schedule checks are protected by SQLite `BEGIN IMMEDIATE` transactions to prevent concurrent check-then-write races.
- Teacher class setup accepts a capacity value and displays enrolled/capacity counts.
- Fixed P-256 VAPID private-key serialization to retain the full 32-byte scalar, preventing rare leading-zero key validation failures.

### Verification
- Automated suite: 203 passed, 0 failed on Node.js 22.16.0.
- Added integration coverage for teacher conflicts, room conflicts, student timetable conflicts and class capacity.
- Existing class creation, enrolment and role-authorization tests pass.

### Still open in academic administration
- Explicit academic-term linkage for class sections and term lifecycle controls.
- Section lifecycle, bulk enrolment/import, subject allocation and timetable editing/publish workflows.
- Room and teacher conflict resolution UI, student conflict override policy, and college-approved capacity policies.
- Remaining admin permission, account approval and operational workflows.

## Security engineering baseline — v1.14.0

- [x] Add reusable security architecture, threat model, data classification, privacy requirements, RBAC target matrix, LLM security, incident response, backup/recovery, deployment gates, security test plan and exception register.
- [x] Add CI workflow definitions for functional tests, syntax checks, dependency audit, Semgrep, Gitleaks and Trivy.
- [ ] Execute the GitHub Actions workflow on the actual repository and remediate scanner findings.
- [ ] Configure and externally verify Cloudflare WAF, DDoS/rate controls, TLS, origin lockdown and alerts.
- [ ] Complete browser E2E, accessibility, DAST and independent penetration testing.
- [ ] Complete live storage/malware scanning, email/push/AI provider verification and encrypted backup restore drill.
- [ ] Complete academic administration workstreams and decide/execute the React + Express + PostgreSQL + Prisma migration with tested data preservation.

The v1.14.0 security files describe required controls and gates; they do not assert that provider-side controls or scans have already run.


## v1.15.0 increment — administrator bulk account import
- Added admin-only CSV preview and commit APIs for student/faculty account provisioning.
- Added strict header/row validation, 256 KB and 500-row limits, duplicate detection, department validation, server-generated usernames, random temporary passwords, and first-login password change.
- Commit revalidates while holding a SQLite write transaction to reduce concurrent duplicate-import races; user and academic-profile creation is atomic.
- Added an Admin UI workflow that separates preview from commit and displays generated credentials only in the immediate response.
- Added negative authorization, no-side-effect preview, account/profile creation, duplicate, malformed CSV and oversize tests.
- This increment does not close the broader React/Express/PostgreSQL migration, remaining academic workflows, or production security acceptance gates.


## Integrated Phase 2 / AI delivery update — v1.18.0

### Delivered in this milestone
- Added Admin AI institutional insights using aggregate academic and operational metrics only.
- Suppressed course cohorts below five; no individual student identifiers, contact details, marks, attendance rows or free-text records are sent to the provider.
- Added explicit consent, administrator-only authorization, bounded prompts, per-admin rate limiting, server-side credentials, action-only audit logging and review-only output.
- Student AI and Teacher AI remain available alongside the new Admin AI workflow.

### Verification
- Automated suite: 214 passed, 0 failed.
- Admin API/UI syntax checks passed; UI renders AI output with text nodes.

### Still open
- React/Vite/Tailwind + Express + PostgreSQL/Prisma migration and tested preservation/cutover.
- Remaining account approval, bulk enrolment, academic term/section lifecycle, timetable editing/publishing/conflict review, result moderation/revaluation, reporting/export, notification template administration and retention controls.
- Live AI, email, push, private storage and malware scanner validation with institution-approved providers.
- Cloudflare WAF/origin lockdown, production monitoring, browser E2E, formal accessibility, SAST/DAST, independent penetration test, restore/rollback drills and institutional acceptance.
