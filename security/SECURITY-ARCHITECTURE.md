# Security Architecture

## Current verified runtime
The current v1.15.0 application is a same-origin Node.js native HTTP service, SQLite database and static HTML/CSS/JavaScript portals. It is not yet React/Vite, Express, PostgreSQL or Prisma. This is intentional until a tested migration can preserve IDs, password hashes, MFA ciphertext, sessions, audit history, constraints and search behaviour.

## Trust boundaries
1. Browser to edge/reverse proxy: TLS, WAF, DDoS controls, bot/rate controls.
2. Edge to origin: restrict origin ingress to trusted proxy paths where the hosting provider supports it; validate forwarded headers only from trusted proxies.
3. Browser to API: same-origin session cookie, CSRF/origin controls for state-changing cookie-authenticated operations, strict request validation.
4. API to database: parameterized SQLite operations and private filesystem permissions. Production database access must not be exposed publicly.
5. API to object storage/scanner/email/push/AI: outbound allowlists, HTTPS, bounded timeouts, least-privilege credentials, redacted logs.
6. AI retrieval: authorize document/course/user access before retrieval content enters model context; model output never grants permissions.

## Production edge checklist
- Enable Cloudflare managed WAF rules and DDoS protection; add tailored rate limits for login, password recovery, upload, AI and administrative APIs.
- Use TLS Full (strict), HSTS after HTTPS validation, DNSSEC where supported, and origin lockdown. Do not expose an origin hostname that bypasses the proxy.
- Configure exact allowed origins; no wildcard CORS with credentials.
- Keep database, backup and storage buckets private. Restrict outbound traffic and metadata-service access where supported.
- Keep staging and production isolated, with separate secrets and data.

These provider controls require actual account configuration and external verification; application source code alone cannot enable them.
