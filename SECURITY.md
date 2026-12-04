# Security report: BCE LMS (Stages 1 to 9)

## Status
The automated controls below are implemented and tested. This is not a claim that the system is "completely secure" or attack-proof. The project contains real account records; keep the database confidential. Independent penetration testing, browser acceptance testing, infrastructure/WAF configuration and a college data-protection review remain mandatory before broad production use.

## Requirement-by-requirement status

| # | Requirement | Status | How | Evidence |
|---|---|---|---|---|
| 1 | No API keys, DB credentials or tokens in frontend code | Implemented | No secrets exist in code. Runtime secrets are read from environment variables. Local development loads `.env` with Node’s env-file support; `.env` and all `.env.*` variants are ignored by Git and Docker, except the placeholder `.env.example`. Production values must be supplied through the hosting provider’s encrypted secret settings or a protected `.env` mounted outside the image. | security.test: static scan of src and public |
| 2 | Secure authentication and authorisation | Implemented | Role checks on every route, first-login password change, disabled accounts lose access at once | stage1, stage2, e2e 8 |
| 3 | Protect every backend endpoint | Implemented | Every route refuses anonymous callers and forged cookies | security.test: 33-route inventory |
| 4 | Validate and sanitise all inputs | Implemented | Allow-list regexes, length caps, type checks, 16 KB body limit, strict JSON | security.test: fuzzing, oversized bodies |
| 5 | Prevent SQL injection, XSS, CSRF | Implemented | Parameterised SQL only. Output is text or JSON with nosniff. Strict CSP. Writes require application/json, plus SameSite=Strict cookies | security.test: injection payloads, form-post refusal, static scan |
| 6 | Database access policies and row-level security | Partial | Access rules enforced in application code and tested for profiles, grades, announcements and notifications. Database RLS is not available in SQLite; PostgreSQL migration and RLS policies remain outstanding. | To add with PostgreSQL at deployment (Stage 8) |
| 7 | Server-side admin authorisation | Implemented | `requireAdmin` on every admin route | stage1, security.test |
| 8 | Rate limiting against brute force and abuse | Implemented | Login: 5 failures per username, 30 per IP, per 15 min. All routes: 1000 requests per IP per minute. The login throttle ignores spoofed X-Forwarded-For unless TRUST_PROXY=1. | stage1, security.test (budget, spoofing) |
| 9 | Secure sessions and password hashing | Implemented | scrypt (N=16384) with per-user salt. 256-bit random session tokens stored only as SHA-256. httpOnly, SameSite=Strict, Secure in production. 8-hour expiry. Revoked on logout, password change, reset and disable. Expired rows pruned. | security.test (cookies, expiry, Secure flag), e2e 9 |
| 10 | HTTPS and security headers | Partial | Headers implemented and tested: CSP, HSTS, nosniff, frame DENY, no-referrer, no-store, Permissions-Policy and cross-origin isolation headers. TLS is terminated by Caddy in the deployment configuration, not by the Node process. | security.test (headers) |
| 11 | Secure file uploads/downloads | Partial | Student access to published material metadata is enrollment-scoped; download URLs are 60-second S3-compatible HTTPS presigned URLs. Staff uploads use short-lived presigned PUT URLs to private storage. The server verifies stored object metadata, retrieves the bounded file for malware scanning/document validation, and requires authorized publication. Version history, restoration, soft deletion and a 30-day purge worker are implemented. Private PDF/DOCX resume uploads use the same signed private-storage pattern, server-side scan and text extraction, student ownership, application-scoped administrator access and a 30-day deletion worker. Live bucket credentials/CORS and current production ClamAV signatures remain operator-verification requirements. | student-materials.test; storage configuration remains external |
| 12 | Error handling without internal details | Implemented | Generic 500 message. No stack traces in any response. | security.test (fuzzing, malformed bodies) |
| 13 | Security logs and monitoring | Partial | Audit log of privileged and security events, plus in-app notifications. No alerting, and no log shipping off the server. | stage1, e2e 10 |
| 14 | Dependencies kept updated and checked | Implemented, with an ongoing duty | No third-party npm packages are used. The QR generator core is vendored under BSD-3-Clause and the container includes Python 3; keep Node/Python/Alpine/ClamAV and Poppler patched. | package.json |
| 15 | Never disable security protections to make features work | Implemented | No protection is switched off anywhere, and the suite runs with every control on | all suites |
| 16 | Certificate integrity and eligibility | Partial | Ed25519 signatures, tamper verification, locally generated QR verification and configurable eligibility rules are implemented. College policy approval, production signing keys/domain and rotation are external acceptance gates. | certificate-signing and eligibility tests; QR decoded from rendered PDF |

## Remaining risks (highest first)
1. **No independent penetration test.** Automated tests cannot find everything a skilled attacker would.
2. **Single-process state.** Login throttling and the API budget live in one Node process; sessions and data live in SQLite. Multi-server deployment needs a shared store and PostgreSQL.
3. **Transport security is external.** Without TLS in front, cookies and passwords cross the network in the clear. TRUST_PROXY=1 must only be set when a proxy overwrites X-Forwarded-For.
4. **No breached-password check and no password expiry.** Two-step sign-in (TOTP) is required for administrators and teachers, with replay protection, encrypted secrets, a five-try limit, and admin reset. Students sign in with a password only.
5. **Stored free text** (module descriptions, assignment answers, instructions) is safe to display today because it is always rendered as text. A future rich-text or Markdown feature must add sanitisation first.
6. **Privacy operations remain college responsibilities.** The college must approve retention rules, notices, lawful purposes, data subject request handling and a breach-response procedure under applicable Indian data-protection law. Backups exist, but encryption and restore operations must be configured and tested by the operator.
7. **Browser behaviour is untested.** The consoles are syntax-checked and their APIs are tested, but no browser has run them.
8. **Live discussion streams are process-local.** SSE subscriptions are authenticated, participant-scoped, session-bounded and closed on logout/reset/disable, but multiple application replicas need a shared pub/sub broker.
9. **Admin bootstrap is manual.** The first administrator is created from the command line. Every later admin action is in the audit log.

## Test suites
- Stage tests: functional tests for account, class, learning, assessment, timetable, attendance and recording workflows.
- `test/security.test.js`: 16 tests covering anonymous access to all routes, CSRF, role escalation, SQL injection, XSS, oversized and malformed bodies, fuzzing, cookies, expiry, must-change gating, headers, static checks, and rate limits.
- `test/e2e.test.js`: end-to-end tests for one academic term, from provisioning to the audit trail.
- `test/college.test.js`: new profile privacy, departments, terms, grade publishing, announcement audience rules, notification ownership and calendar permissions.
Run all with `npm test`.

## Before broad production use checklist
- Written approval from the college, and a named administrator
- PostgreSQL with row-level security for multi-instance/high-volume deployment; encrypted host volumes and encrypted off-site backups with tested restore
- TLS 1.2+ at a reverse proxy; set NODE_ENV=production, TRUST_PROXY=1 only behind that proxy
- Local secrets only in an owner-private `.env` (0600 on POSIX); production secrets in the host secret manager or a protected file mounted outside the image. Never commit, bake into Docker, print, or expose them to the browser
- Independent penetration test, with findings fixed and retested
- MFA for admins and teachers
- Privacy notice for students, a retention schedule, and a breach-response procedure
- Monitoring on the audit log, with alerts on repeated login failures and admin actions
- Cloudflare WAF or equivalent managed WAF configured at the perimeter; Caddy is a TLS reverse proxy, not a WAF
- Browser-based acceptance tests for all three portals and an independent penetration test with findings fixed and retested

## Update: two-step sign-in and configuration checks
- Administrators and teachers must complete a six-digit authenticator code after the password. Students use a password only.
- Secrets are encrypted at rest (AES-256-GCM, key from TOTP_KEY). Codes cannot be replayed. Five wrong codes end the sign-in step.
- The server refuses to start in production without a TOTP_KEY of at least 32 characters, and rejects invalid rate or attendance settings.
- Tests: mfa.test.js (RFC 6238 vectors, replay, encryption, lockout, reset, config).


## Stage 9 security notes
- Profile endpoints separate self-service contact fields from administrator-managed academic fields. Admin profile views include guardian contact fields and must remain admin-only.
- Students receive only their own published grade rows. Teachers can create and publish grades only for enrolled students in classes they own; admins can manage college-wide records.
- Class announcements are visible only to the class teacher, enrolled students and admins. Notification reads are scoped to the signed-in owner.
- New data tables are additive; no existing user, password hash, MFA secret or session is intentionally rewritten by the schema migration. Take a backup before deployment.
- The SQLite database is not encrypted by this application at rest. The app sets its database directory/file to POSIX modes 0700/0600. Also use encrypted host storage/volumes and encrypted off-site backups, and never commit the database or secrets to a repository. TOTP secrets are separately encrypted with AES-256-GCM.
- The Caddy configuration adds security headers and TLS, but does not provide a full WAF. Configure Cloudflare WAF/DDoS/rate limiting separately if Cloudflare is used.
- The new test suite is automated application testing, not an independent security certification.


## v1.9.1 secret handling hardening
- `npm start`, `npm run create-admin` and the Docker startup script load a local `.env` file using Node 22's built-in `--env-file-if-exists` support. Tests deliberately do not load `.env`.
- `.gitignore` and `.dockerignore` exclude `.env` and `.env.*`; only the placeholder `.env.example` is allowed. Release archives must exclude all real env files, database files, private keys and backups.
- `npm run setup-secrets` creates missing TOTP, VAPID and Ed25519 certificate keys directly in `.env`, sets POSIX permissions to 0600, preserves existing keys, and never prints the generated values.
- Startup validation rejects partial object-storage credentials, non-HTTPS provider endpoints, mismatched VAPID keys and mismatched Ed25519 signing keys. AI provider credentials are accepted only from `AI_API_KEY`; the legacy `OPENAI_API_KEY` fallback was removed.
- The static public-asset scan checks for private PEM blocks and common provider-key patterns. This is a guardrail, not a substitute for a repository history scan or secret-scanning service. Compose passes `.env` only to the API container; Caddy receives only `LMS_DOMAIN`.
