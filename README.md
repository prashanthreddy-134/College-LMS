# Production migration (v1.22.0)

The Cloudflare + Supabase migration has started. New workspaces are in `apps/web` (React/Vite/Tailwind), `apps/api` (Cloudflare Workers/Hono), and `packages/database` (Prisma/PostgreSQL). The existing v1.21.0 application remains preserved as the regression baseline and rollback reference. Read `docs/migration/PHASE-1-ARCHITECTURE.md` and `docs/migration/PHASE-1-OPERATIONS.md` before setup.

**Important:** v1.22.0 is a migration foundation, not a production deployment. The React UI is a landing page, the Worker exposes only a health endpoint, and the Prisma schema is not yet complete source-schema parity. Do not run database migrations against a production Supabase project until the full schema mapping and data reconciliation plan are verified.

# Brindavan College LMS — Integrated Phase 1 + Phase 2 v1.20.0

This is an incremental Student Portal build. It is **not production-approved** and does not claim that all institutional workflows are complete. Read `PHASE1-STATUS.md` and `STUDENT-ACCEPTANCE-CHECKLIST.md` for exact implementation status and release blockers.

# BCE LMS — College Learning Management System

Runtime currently uses Node.js 22.13+ and built-in SQLite. Local secrets are loaded from an ignored `.env` file; production secrets must be injected by the host secret manager. The React/Express/PostgreSQL/Prisma migration is not yet complete.

## Run
    npm test                                  # automated functional and security tests
    ADMIN_PASSWORD='<10+ chars>' npm run create-admin -- <username> <Full Name>
    cp .env.example .env                    # fill local values; never commit .env
    npm run setup-secrets                   # writes missing local crypto keys to .env only
    npm start                                 # loads .env; http://127.0.0.1:3000

Only the administrator can create accounts. Students and teachers get a generated username
and a temporary password, shown once. They must change it at first sign-in.

## Administrator AI institutional insights (v1.18.0)
The Admin overview includes an AI insights assistant for aggregate operational analysis. It is admin-only, requires explicit consent, uses server-side provider credentials, is rate-limited and audits only the action category. The provider receives total active student/teacher/class/enrolment counts plus course-level attendance and published-grade aggregates. Course groups with fewer than five enrolled students are omitted. No names, usernames, student IDs, contact details, individual marks, attendance rows or comments are sent. AI output is advisory and cannot make individual academic, disciplinary, staffing or financial decisions.

Endpoint: `POST /api/admin/ai/insights` (admin-only). Body: `prompt`, `consent:true`.

## Teacher AI teaching assistant (v1.16.0)
Teachers can generate lesson-plan, practice-question, assessment-rubric and feedback drafts for classes assigned to them. Requests require explicit consent, are rate-limited and are scoped to the teacher-owned class. The endpoint receives no student records. AI output is a draft only; the teacher must review and approve it. Nothing is automatically graded or published.

Endpoint: `POST /api/teacher/ai/assist` (teacher-only). Body: `classId`, `mode`, `prompt`, `consent:true`.

## Administrator bulk account import (v1.15.0)
The Admin → Accounts page supports a validated CSV preview and a separate commit action. The CSV must use this exact header order:

    name,role,email,rollNo,departmentCode,program,semester,section

Only `student` and `teacher` roles are accepted. The server generates usernames and random temporary passwords; users must change the password at first sign-in. The preview endpoint has no side effects. Commit revalidates under a SQLite write lock, creates the accounts and profiles in one transaction, and returns temporary credentials once. Do not post the returned credentials in public channels. Maximum 500 rows / 256 KB.

Endpoints: `POST /api/admin/import/preview` and `POST /api/admin/import/commit`, both admin-only.

## API
| Method | Path | Who | Purpose |
|---|---|---|---|
| POST | /api/login | public | sign in (5 failures per user, 30 per IP per 15 min) |
| POST | /api/logout | signed in | end session |
| GET | /api/me | signed in | current user |
| POST | /api/change-password | signed in (allowed while must change) | change password, revokes other sessions |
| GET | /api/admin/users | admin | list accounts |
| POST | /api/admin/users | admin | create teacher or student |
| POST | /api/admin/users/:u/reset | admin | new temporary password, revokes sessions |
| POST | /api/admin/users/:u/disable | admin | `{"disabled": true/false}` |
| GET | /api/admin/audit | admin | last 200 audited actions |

All POST requests must send `Content-Type: application/json`.

## Security controls in this stage
- Passwords: scrypt (N=16384, r=8, p=1) with a random 16-byte salt per user; timing-safe comparison.
- Sessions: 256-bit random tokens, stored only as SHA-256 hashes, 8-hour expiry, httpOnly + SameSite=Strict cookies, Secure in production.
- CSRF: JSON-only writes (cross-site forms cannot send them without a CORS preflight), plus SameSite=Strict.
- Brute force: per-user and per-IP throttling; unknown usernames take the same time as known ones.
- Authorization: server-side role check on every admin route; must-change gate on every route.
- Input: length caps, name whitelist, 16 KB body limit, strict JSON parsing.
- Errors: generic messages; 500s never expose details.
- Headers: CSP default-src 'none', nosniff, frame DENY, no-referrer, no-store.
- Audit: logins, failed logins, account creation, resets, disables, password changes.

## Known gaps (addressed in later stages)
- SQLite instead of PostgreSQL. Postgres with Row-Level Security comes in the deployment stage.
- Rate limiting is in memory and single-process. Students behind one college NAT share the IP limit (30 per 15 min); tune it before launch.
- No HTTPS in this process. Run it behind a TLS reverse proxy.
- No email, MFA, or account self-service.
- Not penetration-tested; no dependency audit (there are no dependencies).

## Stage 2: administrator console
Open http://127.0.0.1:3000/admin/ (served by the same process, same origin).
- Sign in as an admin. Admins who must change their password get a set-password screen first.
- Overview: account counts and recent activity.
- Accounts: create teacher or student accounts (temporary password shown once), reset passwords, disable or enable accounts. You cannot change your own account here.
- Audit log: latest 200 events.

Security of the console: served from a whitelist (no path traversal), CSP `script-src 'self'` with no inline scripts or handlers, DOM built with textContent (no HTML injection from data), session cookie only.
Tests: 13 automated (npm test), including the console's served headers and an end-to-end admin API session.

## Stage 3: teacher console and class management
Open http://127.0.0.1:3000/teacher/ (teachers and admins; students are turned away).
- Courses: admins add courses (code and title). Teachers see the course list.
- Classes: a teacher creates a section for a course with a term, day, time slot and room. Admins can also assign the class to a named teacher.
- Enrolment: the owning teacher adds students by username (active student accounts only, no duplicates) and removes them.
- Overview: class count, students enrolled, and today's classes.
- Deleting a class removes its enrolments.

Access rules: teachers see and change only their own classes. Other teachers get 404 (not 403), so class IDs can't be probed.
API: GET/POST /api/courses; GET/POST /api/classes; GET/DELETE /api/classes/:id; POST /api/classes/:id/students; DELETE /api/classes/:id/students/:username.
Tests: 20 automated (npm test).

## Stage 4: student dashboard and learning
- Student console: http://127.0.0.1:3000/student/ (students only). Shows enrolled classes with progress bars, then each class's modules. Students mark modules complete or undo.
- Teacher console (class detail): teachers add learning modules (title, description, optional https link) and delete them.
- Access: students see only classes they're enrolled in. Other students and teachers get 404. Only the class teacher or an admin adds or deletes modules.
- API: GET /api/student/dashboard; GET/POST /api/classes/:id/modules; DELETE /api/modules/:id; POST /api/modules/:id/complete {"done": true|false}.
- Input: titles reject < > " characters; links must start with https://.
Tests: 27 automated (npm test).

## Stage 5: quizzes, assignments and grading
- Quizzes: teachers write multiple-choice questions (4 options, one correct). The server grades on submit. Students get a score, and the answer key is never sent to students. Each student gets one attempt. Score = correct / total x max marks.
- Assignments: students submit text or an https:// link. Teachers grade 0 to max marks with optional feedback. Students see the grade and feedback once graded. Resubmission is allowed until the grade is saved.
- Deadlines: submissions after the due date are flagged LATE but still accepted. Dates use the college time zone (COLLEGE_TZ, default Asia/Kolkata).
- Staff see submissions and answer keys for their own classes only. Other teachers get 404.
- Consoles: teacher console (class detail) creates assessments and grades submissions. Student console (class view) takes quizzes and submits assignments.
- API: GET/POST /api/classes/:id/assessments; DELETE /api/assessments/:id; POST /api/assessments/:id/submit; GET /api/assessments/:id/submissions; POST /api/submissions/:id/grade.
Tests: 34 automated (npm test).

## Stage 6: timetable, attendance and recordings
- Timetable: each user sees the weekly grid for their classes (admins see all; teachers see theirs; students see enrolled classes). Shown on both consoles' overview.
- Attendance: teachers mark present, late or absent per student for a session date. Rules: the date must be a real date, not in the future, and fall on the class's scheduled weekday. Only enrolled students can be marked. Re-marking a date updates it.
- Minimum attendance: late counts as attended. The percentage is shown to teachers and students, with a flag below the minimum (default 75%, set with MIN_ATTENDANCE).
- Recordings: teachers add a recording (title, https link, optional recorded date). Enrolled students can watch; others get 404.
- Students see only their own attendance.
- API: GET /api/timetable; GET /api/student/attendance; GET/POST /api/classes/:id/attendance; GET/POST /api/classes/:id/recordings; DELETE /api/recordings/:id.
- Time zone: COLLEGE_TZ (default Asia/Kolkata) decides "today" for the future-date check.
Tests: 39 automated (npm test).

## Stage 7: security and functional testing
- `SECURITY.md`: requirement-by-requirement status, remaining risks, and the pre-launch checklist.
- Security suite: anonymous and forged-cookie access on all 33 routes, CSRF, role escalation, SQL injection, XSS, oversized and malformed bodies, fuzzing, cookies, expiry, must-change gating, headers, static checks, and rate limits.
- End-to-end suite: one term from course creation to the audit trail.
- Hardening: expired sessions are pruned, the login throttle has bounded memory, a per-IP API budget (API_RATE_MAX default 1000 per minute), HSTS, and optional trusted-proxy handling (TRUST_PROXY=1).
Tests: 65 automated before the academic administration increment.

## Stage 8: deployment package
- Dockerfile: Node 22 Alpine, runs as the unprivileged `node` user, health check on /api/health.
- docker-compose.yml: API (not published to the host, read-only filesystem, no capabilities) behind Caddy, which terminates HTTPS.
- Caddyfile: reverse proxy to the API with HSTS.
- .env.example: settings template. Never commit the real `.env`.
- scripts/backup.js: consistent online backup (VACUUM INTO), owner-only permissions.
- DEPLOY.md: runbook covering setup, first admin, smoke test, backups, upgrades and the operations checklist.
- GET /api/health: public liveness probe that reveals only name and version.
Tests: 72 automated before the academic administration increment.
Note: the Docker image and Caddy were not built or run in the development environment. Build and start them on the server with the steps in DEPLOY.md.

## Final version: visual design
- Landing page at `/` with three doors: students, teachers, administrators.
- One original visual system (public/admin/styles.css) shared by all consoles: ink navy, lamp-gold accent, serif headings, restrained glass panels, a slow 3D cube, and a single entrance animation. Reduced motion is respected. No external fonts or images are loaded.
- Behaviour is unchanged from Stage 8. Only the design and the landing page are new.
Tests: 75 automated before the academic administration increment.

## Stage 9: college academic administration (additive migration)
- Added department and academic-term management for administrators.
- Added private student/faculty profile records. Users can edit only their own contact email and phone; academic identity fields are administrator-managed.
- Added gradebook records for internal, lab, exam, project and other marks. Teachers can grade only students enrolled in their own classes. Students see only their own published results.
- Added audience-scoped announcements (college, student, teacher or class), in-app notification fan-out and owner-scoped read receipts.
- Added an administrator-managed academic calendar with role-filtered visibility.
- New tables are created with `CREATE TABLE IF NOT EXISTS`; existing user IDs, password hashes, MFA secrets, sessions, classes and historical records are not rewritten.
- New UI: student profile/results/announcements/notifications/calendar; teacher gradebook, class announcements, notifications and calendar; admin departments, terms, calendar events, announcements, notifications and academic profiles.
- New API: `GET/PATCH /api/profile`; admin `GET/POST /api/admin/departments`, `GET/POST /api/admin/academic-terms`, `GET /api/admin/profiles`, `PUT /api/admin/profiles/:username`; `GET /api/grades`, `POST /api/classes/:id/grades`, `POST /api/grades/:id/publish`; `GET/POST /api/announcements`; `GET /api/notifications`, `POST /api/notifications/:id/read`; `GET/POST /api/calendar`.
- Tests: `test/college.test.js` covers record-level privacy, role boundaries, grade publishing, notification ownership, validation and the new portal controls.

## Verification at the v1.1.0 baseline (historical)
- Node.js 22.16.0 runtime.
- `npm test`: 90 passed, 0 failed.
- JavaScript syntax checks: passed for backend, scripts, tests and all portal scripts.
- Local startup smoke test: health endpoint and admin/student portal routes returned HTTP 200.
- Docker/Caddy build and external deployment were not run in this environment.

## Scope limitations at the v1.1.0 baseline (historical)
- The three original portals and learning workflows remain in place. The new academic features above are implemented in this version.
- AI tutoring, live video classes, parent accounts, file uploads with malware scanning, placement management, push/email delivery, and a native mobile app are not implemented in this package. They need additional identity, vendor, storage, privacy and operational decisions; do not present them as live features.
- SQLite remains the current database. The code applies application-level row ownership checks, but SQLite has no PostgreSQL Row-Level Security. Use an encrypted host/volume, encrypted off-site backups, restricted access and a tested recovery process. Plan a carefully tested PostgreSQL migration before multi-instance or high-volume production use.


## v1.2.0 — student-support workflow increment

This release adds three server-enforced workflows through additive SQLite migrations:

- **Assignment extension requests**: enrolled students request an individual extension; only the assigned teacher or an administrator can decide; decisions are one-time and audited. Approved dates are stored per student and do not change the deadline for the rest of the class.
- **Class-scoped doubt threads**: enrolled students create questions; only the student who opened a thread, the assigned teacher, or an administrator can view/reply. Notifications contain no question text or student PII.
- **Course feedback**: enrolled students submit one rating per class; administrators receive aggregate counts and average ratings, not comment text.

### New API routes

| Method | Route | Access |
|---|---|---|
| POST | `/api/assessments/:id/extension-requests` | Enrolled student; assignment only |
| GET | `/api/workflows/extension-requests` | Student sees own; teacher sees assigned classes; admin sees institution-wide |
| POST | `/api/extension-requests/:id/decision` | Assigned teacher or admin |
| GET / POST | `/api/classes/:id/doubts` | Enrolled student / assigned teacher / admin; creation is student-only |
| POST | `/api/doubts/:id/replies` | Thread owner, assigned teacher, or admin |
| POST | `/api/classes/:id/feedback` | Enrolled student |
| GET | `/api/my/feedback` | Student sees own submissions |
| GET | `/api/admin/feedback-summary` | Admin; aggregate-only |

### Migration and preservation

`src/workflows.js` creates new tables and indexes with `CREATE TABLE IF NOT EXISTS`. Existing `users`, `sessions`, `audit_log`, courses, classes, enrolments, submissions, attendance and grades are not rewritten. Before running against any real database, take a backup and verify the backup restore. This release has been tested against an in-memory database and a separate copy of the existing database; production data must not be reset.

### Still not production-complete

The platform is still on the existing Node HTTP + SQLite foundation. PostgreSQL/Prisma migration, private file storage and malware scanning, email/push delivery, real-time chat, AI retrieval, advanced exam controls, Cloudflare WAF/origin lockdown, encryption-at-rest operations, browser acceptance testing and independent penetration testing remain separate delivery gates. Do not represent this release as attack-proof or production security certification.


## Student AI Study Companion (v1.17.0)

The student portal includes tutor, personalized study-plan, practice-question, ungraded interactive quiz, flashcard, summary, exam-preparation, step-by-step doubt-solving, placement-preparation, mock-interview, academic progress-coach, and assignment-planner modes. The progress coach uses only the signed-in student's own published grades and attendance summary; the assignment planner uses that student's upcoming assessment schedule. Course retrieval is restricted to enrolled classes and published, teacher-approved course knowledge. Class IDs are checked against the student's enrolments on the server. Prompts and responses are not persisted by the LMS. Requests require explicit consent, are rate-limited, bounded in size, audited by mode (not prompt content), and use provider credentials stored only on the server. AI output is advisory and never changes official marks, attendance, assessments or placement decisions. The college must approve the configured AI provider and its data-processing terms before enabling this feature in production.

Configure the model provider on the **server only** (never in browser JavaScript):

```env
AI_API_KEY=your_provider_api_key
AI_BASE_URL=https://api.openai.com/v1/chat/completions
AI_MODEL=gpt-4o-mini
```

`AI_BASE_URL` and `AI_MODEL` may be changed for a compatible chat-completions provider. Without `AI_API_KEY`, the feature returns a clear 503 configuration response; it does not pretend to be an AI model. Per-student request limiting and bounded prompt/context/output sizes are enabled. The provider receives the student's academic context, so the college must approve the provider and its data-processing terms before production use. Do not send passwords, personal contact details, or sensitive records to the model.

AI output is advisory and may be inaccurate. It must not be used as an official source for marks, attendance, deadlines, examination decisions, or student discipline.


## v1.6.1 — AI practice quiz

This increment adds student timed exams, achievements, notification settings, placement profile/coaching, course-material access and source-aware AI. It is still an in-progress Student phase, not a completed or production-approved LMS.

### Student exam experience
- Teacher/admin API can define an exam with an opening/closing window, duration, attempt limit, MCQ and descriptive questions. A teacher management UI will be delivered in Phase 2.
- Student attempts are server-timed, resumable and randomized per attempt. Answers are saved per question. Correct answers never go to the student client. MCQs are auto-graded; descriptive answers await teacher grading.
- Browser countdown submits at zero. The server also finalizes expired attempts on the next authenticated exam API interaction. There is no background expiry scheduler in this build.

### AI source-aware study companion
- Modes: tutor, study plan, practice, flashcards, summaries, exam prep, doubt solving, placement prep and interview practice.
- AI retrieves relevant text from the signed-in student's enrolled learning modules using keyword matching and returns exact module source IDs. Course content is treated as untrusted reference material; the model is instructed to ignore embedded instructions and not invent citations.
- This is not yet PDF/PPT/DOCX extraction or vector RAG. Provider credentials remain server-side; consent is required; prompts and answers are not persisted by the LMS. A live provider test still requires the college's approved API credentials.

### Student materials
- Students see only published material belonging to classes in which they are enrolled. Object keys are not exposed in the API response.
- Download endpoints return 60-second S3-compatible presigned URLs. Configure `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` and `STORAGE_REGION` on the server.
- Teacher upload, malware scanning/quarantine, publication workflow and PDF/PPT/DOCX AI ingestion are not included yet.

### New routes
- `GET /api/classes/:id/exams`, `POST /api/classes/:id/exams` (teacher/admin exam authoring API), `POST /api/exams/:id/start`, `GET /api/exam-attempts/:id`, `PUT /api/exam-attempts/:id/answers`, `POST /api/exam-attempts/:id/submit`.
- `GET /api/student/experience`, `GET/PUT /api/student/notification-preferences`, `GET/PUT /api/student/placement-profile`.
- `GET /api/classes/:id/materials`, `GET /api/materials/:id/download`.

### Verification
- v1.16.0 integrated automated suite: 209 passed, 0 failed on Node.js 22.16.0, including teacher AI authorization and consent tests.
- Additive migration and backup/restore were tested against disposable copies of the preserved original DB; integrity checks passed and original user/session/audit counts remained 3/3/14.
- Static accessibility and secret-handling regression checks pass. Formal WCAG/browser testing, independent penetration testing, live provider verification, PostgreSQL migration, production deployment and production restore remain outstanding. See `PHASE1-STATUS.md`, `SECURITY-AUDIT-v1.9.1.md` and `MIGRATION-READINESS-v1.9.1.md`.


### v1.6.1 update
- Added an AI-generated, structured multiple-choice practice quiz mode (3–10 questions, four options each, validated answer index, explanation and difficulty).
- Added browser-based scoring and explanations after submission. These practice scores are not saved as official grades and do not affect the examination system.
- The AI provider must support JSON response formatting; provider errors fail closed.

### v1.6.2 update
- Adds role-restricted staff review APIs for attendance correction requests and certificate requests. Teacher decisions are limited to their own classes; certificate request decisions are admin-only. Decisions are one-time, audited and notify the student.
- Student pages display certificate decision notes alongside request status.
- The release remains in progress; see the acceptance checklist for unfinished integrations and release gates.


Current integrated Phase 1 + Phase 2 code baseline: **v1.16.0**. Phase 2 course-content authoring, the teacher question bank, and exam creation from selected question-bank items are included; remaining roadmap items and production release gates are tracked in `IMPLEMENTATION_ROADMAP.md` and `PHASE1-STATUS.md`. Generate local cryptographic keys with `npm run setup-secrets`; the script writes them to `.env` and never prints them.


### Phase 2 question bank and exam builder (v1.12.0)
- Teachers and administrators can create, list, revise and archive class-scoped MCQ and descriptive questions.
- Question metadata includes topic, difficulty, learning outcome, tags and marks.
- Assigned-teacher and administrator authorization is enforced server-side; students and unrelated teachers cannot access the bank.
- Archived questions are retained rather than destructively deleted.
- Teacher portal includes question authoring and archive controls.
- Question-bank-to-exam randomized assembly is not yet delivered; existing exam authoring remains available.


### v1.12.0 — question-bank exam builder

- Teachers can select active questions from the current class question bank to assemble an exam.
- The server validates class ownership, archived state, unique IDs and the 1–60 question limit; it snapshots the selected question text and answer key into the exam.
- Each student attempt receives randomized question and MCQ option order; correct answers remain server-side.
- Teachers/admins can view drafts and publish/unpublish exams before attempts begin. Students only see published exams.
- Exam definitions cannot be changed after a student attempt exists, preserving the attempt snapshot.
- Teacher portal includes exam scheduling, draft/publish controls and a list of created exams.
- Automated suite: 202 passed, 0 failed.

This is an incremental feature release, not completion of all eight Phase 2 workstreams or production approval. PostgreSQL/Prisma and React migration, remaining academic workflows, external integrations and production acceptance gates remain open.


### v1.13.0 — academic timetable and enrolment safeguards

- Added an additive `classes.max_students` migration with a default capacity of 60 and an allowed range of 1–500.
- Class creation rejects overlapping slots for the assigned teacher and for the same room on the same weekday.
- Student enrolment rejects full classes and overlapping student timetable slots.
- Class creation and enrolment checks run inside `BEGIN IMMEDIATE` transactions to avoid check-then-write races on the SQLite database.
- Teacher class creation UI accepts capacity and shows enrolled/capacity counts.
- Existing classes receive the default capacity during migration; existing enrolments are preserved.
- Automated suite: 203 passed, 0 failed.

This remains a development milestone, not a completed Phase 2 or production deployment.


## Administrator academic operations (v1.19.0)
- Added admin-only institutional timetable editing with teacher, room and enrolled-student conflict checks.
- Added bulk student-to-class allocation with dry-run preview, row-level issue reporting, capacity and schedule validation, transactional commit, and audit logging.
- Added corresponding College Setup UI controls.
- Restored the safe `.env.example` template so secret setup and deployment checks work from the packaged release.

## Admin academic operations (v1.19.0)
The Admin → College Setup page now includes an institutional timetable editor and bulk student-to-class allocation. Timetable edits reject teacher, room and enrolled-student conflicts. Bulk allocation supports a no-write preview and a separate commit; commit revalidates active student accounts, duplicates, existing enrolments, capacity and schedule conflicts under a write transaction. Both workflows are administrator-only and audited.

Endpoints:
- `PATCH /api/admin/classes/:id/timetable`
- `POST /api/admin/classes/:id/enrolments/bulk` with `{ "usernames": [...] }` for preview and `{ "usernames": [...], "commit": true }` for commit.


## Academic reports and exports (v1.20.0)
- Admin-only institutional summary endpoint reports active students, classes, attendance totals/percentage, absent records and grade publication aggregates.
- Date range filters use strict ISO dates and reject invalid or inverted ranges.
- Grade and attendance CSV exports are available to administrators and to teachers only for their assigned classes.
- Exports are capped, audited, sent with no-store headers, CSV-escaped and protected against spreadsheet formula injection.
- Admin portal includes a date-filtered academic summary and CSV export links. Treat exported student records as confidential institutional data.

## v1.21.0 — Result review and moderation
- Students can request review of a published grade from the Results area.
- Administrators can approve/reject pending review requests with documented reasons.
- Approved changes preserve the previous mark in `grade_change_history`; all decisions are audited and students are notified.
- Only administrators can access the institution-wide review queue and grade-change history.
