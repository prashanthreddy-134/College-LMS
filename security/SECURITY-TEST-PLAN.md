# Security Test Plan

## Existing automated coverage
The v1.15.0 archive includes Node test suites for authentication/security, role authorization, profile privacy, class/enrolment isolation, exams, materials, AI, storage, deployment configuration and UI surfaces. The baseline suite is run with `npm test`.

## CI checks added in this release
- Unit/integration suite and JavaScript syntax checks.
- npm dependency audit (high severity gate).
- Semgrep SAST.
- Gitleaks secret scanning.
- Trivy filesystem/dependency/configuration scan.

## Required but environment-dependent
- OWASP ZAP DAST against a deployed staging URL.
- Real PostgreSQL/Prisma migration and RLS tests if/when architecture migration is approved.
- Production Cloudflare WAF/origin-bypass verification.
- Private object storage and live malware scanner integration tests.
- Browser E2E/accessibility audit and independent penetration test.
- Encrypted backup restore drill.

Do not report these environment-dependent checks as passed until evidence is attached to a release.
