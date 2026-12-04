# BCE LMS v1.22.1 — Authentication & Realtime Patch

This patch is for the existing `bce_lms_phase1_work` project only.

## Included fixes
1. Student, teacher, and admin portal startup no longer treats every `/api/me` failure as a logout.
   - HTTP 401 is treated as an invalid/expired session and asks the user to sign in.
   - Network/server failures show a retry control and explicitly state that the session was not cleared.
2. Assignment extension requests and decisions publish class-scoped Server-Sent Events to the student and assigned teacher only.
3. Student portal refreshes the visible extension-request status when the teacher decides.
4. Teacher class detail now includes an extension-request queue with approve/reject actions; it refreshes when a student submits a request.
5. Regression tests cover transient boot errors and extension-request realtime event contracts.

## Apply
From the project root (`bce_lms_phase1_work`), extract this ZIP and allow it to overwrite the included files. It contains only the changed source/UI/test files plus this README.

Then run:
```powershell
node --check .\src\workflows.js
node --check .\public\student\app.js
node --check .\public\teacher\app.js
node --check .\public\admin\app.js
npm test
```

## Database boundary
No database schema, migration, SQL, database file, or data was changed. No Supabase/Prisma files are included. No deployment was performed.

## Verification performed
- JavaScript syntax checks passed for all changed JavaScript source files.
- New focused regression tests: 5 passed, 0 failed.
- Full existing test suite against the supplied source tree: 229 passed, 0 failed.
- Browser/manual multi-user testing has not been performed. Verify with two separate accounts (student + assigned teacher) in separate browser sessions before production.
