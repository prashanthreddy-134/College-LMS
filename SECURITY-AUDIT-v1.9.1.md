# Security audit summary — v1.9.1

## Checks completed in this environment
- 193 automated tests pass, including authentication/authorization, owner scoping, CSRF, injection, XSS sink checks, rate limiting, session handling, upload validation, malware-scan fail-closed behaviour, push cryptography, VAPID ownership, resume privacy and backup behaviour.
- Runtime/public/script static scan found no common provider API-key patterns, AWS access-key patterns or private PEM blocks.
- `.env`, `.env.*`, database files, backups and private key files are excluded by Git/Docker ignore rules; `.env.example` contains empty secret placeholders.
- `.env` loader verified using Node 22.16.0; local secret generation writes directly to `.env`, uses mode 0600 on POSIX, preserves existing values, validates generated key pairs, and does not print secret values.
- Production startup now requires a valid LMS domain, strong TOTP key and complete private object-storage credential set. Storage/email/AI provider URLs must use HTTPS; VAPID and Ed25519 key pairs are checked for matching public/private material.
- All JavaScript files in `src`, `public`, `scripts` and `test` pass `node --check`.
- Static HTML accessibility checks pass for labels, button names, document language, viewport, keyboard focus styling and reduced-motion support.

## Not completed / external assurance required
- No independent penetration test or third-party security review.
- No SAST/DAST or container image vulnerability scan. The npm registry was unreachable and Docker is not installed in this environment.
- No PostgreSQL row-level security because the app is still on SQLite.
- No browser-driven security test against the actual production origin; Chromium headless timed out in this environment.
- No WAF, origin firewall, log shipping, monitoring or alerting has been configured on a real hosting account.
- No production TLS, R2 private bucket/CORS or ClamAV signature freshness has been verified.

## Security conclusion
Application-level automated checks and secret-handling improvements pass. This is not a penetration-test report, production security certification or claim of being attack-proof. Phase 1 security acceptance remains OPEN.
