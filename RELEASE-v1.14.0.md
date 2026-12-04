# BCE LMS — Security Engineering Baseline v1.14.0

## Scope
Additive security engineering release based on the integrated v1.13.0 project. Existing application runtime, database schema, user data and portals are unchanged.

## Delivered
- Added project security standard, architecture/trust-boundary model, threat model, data classification, privacy requirements, RBAC target matrix, API inventory guidance, LLM security requirements, incident response, backup/recovery, deployment gates, test plan and exception register.
- Added GitHub Actions security workflow for functional tests, syntax checks, npm audit, Semgrep, Gitleaks and Trivy.
- Added Semgrep rules for unsafe HTML sinks, dynamic code and committed private-key blocks.

## Verification
- Baseline `npm test` was run against v1.13.0 before this additive documentation/CI change: 203 passed, 0 failed.
- CI workflow has not been executed by GitHub in this environment.
- External DAST, WAF/origin verification, production provider checks and independent penetration testing remain open.

## Explicit non-completion
This release does not migrate to React/Vite/Express/PostgreSQL/Prisma and does not claim all academic workflows or production security gates are complete. See `IMPLEMENTATION_ROADMAP.md` and `security/`.
