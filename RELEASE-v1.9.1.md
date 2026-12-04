# BCE LMS Student Phase 1 — v1.9.1

## Changes
- Local startup, admin bootstrap and backup commands load `.env` using Node 22's built-in env-file support.
- Added `npm run setup-secrets`, which generates missing TOTP, VAPID and Ed25519 certificate key material directly into `.env`, never prints secret values, preserves existing values, and applies POSIX mode 0600.
- Expanded `.gitignore` and `.dockerignore` to exclude `.env`, `.env.*`, databases, backups and private-key files while allowing the placeholder `.env.example`. Caddy receives only `LMS_DOMAIN`; application credentials are passed only to the API container.
- Added startup validation for complete private storage configuration, HTTPS-only provider endpoints, VAPID key matching and Ed25519 key matching.
- Removed the legacy `OPENAI_API_KEY` fallback; AI provider credentials are read only from `AI_API_KEY`.
- Added static accessibility regression checks for the four HTML portal documents.
- Added production recovery verification on a disposable migrated copy.

## Verification
- Node.js 22.16.0.
- Automated tests: 193 passed, 0 failed.
- Static accessibility checks: all four static portal pages declare language and viewport; 125 static form controls have programmatic labels; 54 static buttons have names; no static images are missing alt text; keyboard focus and reduced-motion rules are present.
- SQLite recovery check: source and backup integrity `ok`; 45 application tables' row counts match after backup/restore; backup mode 0600.
- Original preserved database SHA-256 unchanged.

## Important limitations
- This is still the native Node HTTP + SQLite + HTML/CSS/JavaScript runtime. React/Vite + Express + PostgreSQL/Prisma has not been migrated.
- Production R2, ClamAV, VAPID delivery, email/AI provider, TLS/WAF, monitoring and live browser/device verification require the college's actual environment and credentials.
- Chromium headless did not complete in this execution environment; browser-driven E2E and a formal WCAG/axe audit remain outstanding.
- No independent penetration test or SAST/DAST/container image scan has been performed.
- Production deployment and PostgreSQL restore drill are not verified.

This release must not be described as production-approved or as a completed Student Phase 1 acceptance release.
