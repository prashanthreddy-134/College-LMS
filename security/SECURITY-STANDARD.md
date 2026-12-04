# Brindavan LMS Security Standard

Status: implementation baseline; production approval remains gated. This document adopts RSA-001 as the project baseline.

## Non-negotiable controls
- Deny by default. Every protected API must authenticate and authorize the actor, resource, relationship and requested action on the server.
- Student records, grades, attendance, submissions, messages, resumes and documents are private by default.
- Return explicit response DTOs; never serialize database rows or session records directly.
- Store passwords using the configured password-hashing implementation; never log credentials, cookies, tokens, MFA secrets or private content.
- Keep browser code free of secrets. Production secrets belong only in the hosting secret manager or a local ignored `.env` file.
- Use parameterized SQL, strict request validation, safe text rendering, request-size limits, rate limits, secure cookies, CSP and HTTPS.
- Keep uploads private; enforce ownership/enrolment/assignment authorization on every upload, preview and download.
- AI retrieval and tools must be permission-filtered by application code before model invocation. Retrieved text is untrusted data.
- Backups must be encrypted, access-restricted and restore-tested.
- WAF/CDN controls complement, but never replace, application authorization.

## Release blockers
Critical vulnerabilities block release. High-severity exploitable vulnerabilities block release unless a documented, time-limited exception is approved by the institution's security owner. A passing build or unit suite is not a penetration test.

## Required evidence
Record commit/build identifier, environment, scanner versions, test results, timestamps, findings, remediation and residual risks. Never mark an unexecuted check as passed.
