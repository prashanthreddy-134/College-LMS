# Deployment Security Gates

Before production:
- Configure HTTPS/TLS, HSTS, strict CSP, secure cookies, exact-origin policy and trusted-proxy settings.
- Enable edge WAF managed rules, DDoS protection, bot/rate controls and origin lockdown; verify direct-origin bypass is blocked.
- Store all credentials in the hosting secret manager; use unique staging/production secrets and least-privilege service accounts.
- Keep database, storage and backups private; verify network ingress/egress rules.
- Disable debug mode; run as non-root; use minimal images, read-only filesystem and resource limits where supported.
- Verify live malware scanning, private upload/download, email, push and AI provider configuration using test accounts and non-sensitive fixtures.
- Run CI security scans, API authorization tests, browser E2E, DAST and independent penetration testing.
- Perform encrypted backup restore and deployment rollback drills.
- Obtain institutional security, privacy and academic-owner sign-off.
