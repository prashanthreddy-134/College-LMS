# Threat Model

## Assets
Student identity/contact data; guardian contacts; attendance; grades; exam questions/answers; submissions; course files; private messages; resumes; sessions; MFA material; signing keys; backups; AI prompts/context; administrator actions.

## Actors
Unauthenticated internet users, authenticated students, teachers, administrators, compromised accounts, malicious insiders, compromised third-party providers and automated bots.

## Highest-priority abuse cases
- Student changes an object ID to read another student's grades, attendance, submissions, messages or files (IDOR/BOLA).
- Teacher accesses an unassigned class or changes marks outside the teacher's authority.
- Student or teacher self-assigns an admin role through mass assignment or weak admin endpoints.
- Publicly accessible object storage or long-lived signed URLs disclose documents/resumes.
- Session theft, CSRF, brute force or credential stuffing compromises accounts.
- Malicious PDF/Office/archive upload exploits parsers, malware scanner gaps or decompression limits.
- Prompt injection in course content causes AI data disclosure or unauthorized tool use.
- SQL injection, XSS, SSRF, path traversal, unsafe redirects or oversized requests compromise service integrity/availability.
- Direct-origin access bypasses WAF; leaked secrets expose database, storage or AI provider.
- Unprotected exports, logs, backups or analytics disclose personal information.

## Required mitigations and tests
Enforce backend role + object + relationship checks; test cross-user and cross-class negative cases. Use explicit DTOs, request schemas, parameterized queries, safe DOM text APIs, CSRF/origin protections, session rotation/revocation, throttling, private storage and short-lived authorized downloads. Scan uploads in isolation with size/type/signature limits. Apply AI retrieval authorization before model invocation and deny tool access by default. Restrict origin/database/network access and test restoration from encrypted backups.

## Residual risk
WAF tuning, production storage ACLs, provider credentials, external penetration testing, infrastructure scans, restore drills and independent privacy/legal review cannot be verified from this source archive. Track them as deployment gates.
