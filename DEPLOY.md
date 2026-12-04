# Deployment runbook: BCE LMS

## Before you start (hard requirements)

> This runbook deploys the current native HTTP + SQLite release only. It does not mean the requested React/Vite + Express + PostgreSQL/Prisma migration is complete. Do not treat it as final Phase 1 production acceptance.
- Written approval from Brindavan College of Engineering, with a named administrator and a named data owner.
- The college's approved academic data (departments, courses, sections, faculty, student roster). Do not load invented or scraped data.
- A server you control with Docker and Docker Compose installed, and a domain name pointing at it (for example lms.<college domain>).
- Ports 80 and 443 open to the internet. Port 3000 must stay closed.
- The privacy notice and retention rules approved by the college (India's Digital Personal Data Protection Act, 2023).

## 1. Prepare the server
    git clone <your private repository> bce-lms && cd bce-lms
    cp .env.example .env          # set LMS_DOMAIN and college settings; never commit .env.
    npm run setup-secrets       # writes missing TOTP, VAPID and Ed25519 keys directly into .env.
    # Add AI/email/R2 provider credentials to .env only. Production requires a complete HTTPS private-storage configuration.
    # Docker Compose sets TRUST_PROXY=1 for its trusted Caddy proxy; leave it 0 for direct local runs.

## 2. Preserve and import the existing database (important)
The v1.9.1 source ZIP intentionally excludes `data/lms.db` and all account data. **Never commit the institution database to GitHub or a public repository.** Transfer the existing database to the private server using an approved secure channel (SFTP/SSH or the college's managed file-transfer system), then place it in the project `data/` directory. Do not reset it or create a second administrator unless the college confirms the database is empty. Back up the transferred file before migration:

    cp -p data/lms.db data/lms.pre-upgrade.db
    chmod 600 data/lms.db data/lms.pre-upgrade.db

Build the image, then import the existing database into the persistent Docker volume **before** the first API start. Run this only when `/data/lms.db` does not already exist in the volume:

    docker compose build
    docker compose run --rm --no-deps -v "$PWD/data:/import:ro" --entrypoint sh api -c \
      'test ! -e /data/lms.db && cp /import/lms.db /data/lms.db && chmod 600 /data/lms.db'

If the persistent volume already contains the live college database, do not run the import command; back it up and upgrade that volume in place. The application runs additive `CREATE TABLE IF NOT EXISTS` migrations at startup. It does not intentionally reset users or sessions. On POSIX systems the application sets the database directory to mode 0700 and the database file to mode 0600. Verify account counts and sign-in with the college data owner before reopening access.

## 3. Start the stack

Production startup refuses to proceed unless `LMS_DOMAIN`, `TOTP_KEY` and the full private storage credential set are configured. Compose loads the protected `.env` into the API container only; Caddy receives `LMS_DOMAIN` only. The real `.env` is not copied into the image.
    docker compose up -d
    docker compose ps             # both services should be "running"
    curl -s https://<LMS_DOMAIN>/api/health    # expect {"ok":true,"service":"bce-lms","version":"1.9.1"}

Caddy obtains the TLS certificate automatically on the first request. Check `docker compose logs caddy` if the certificate does not appear.

## 4. Administrator account
If the imported database already has an administrator, use that existing account. Only on a verified empty database should the college bootstrap one administrator:

    docker compose run --rm -e ADMIN_PASSWORD='<10+ characters, chosen by you>' api \
      node scripts/create-admin.js <username> "<Full Name>"

Then sign in at https://<LMS_DOMAIN>/admin/ and provision accounts from the admin console.

## 5. Smoke test (about 15 minutes)
- Admin signs in (and changes a temporary password if prompted), then verifies existing accounts before provisioning any new ones.
- Teacher signs in at /teacher/, creates a class, enrols the student, publishes a module and a quiz.
- Student signs in at /student/, completes the module, takes the quiz, sees attendance and timetable, updates contact details, and sees only their own published grades.
- Teacher records an unpublished grade for an enrolled student, then publishes it; the student sees it and receives an in-app notification.
- Admin creates a department, academic term and calendar event; verify audience visibility.
- Wrong passwords lock out after five attempts. A disabled account cannot sign in.
- `docker compose logs api` shows no stack traces.

## 6. Backups (daily, and before every upgrade)
    docker compose exec api node scripts/backup.js /data/backups
Copy the backup files off the server, encrypted, to a second location. Test a restore at least once a month:
copy a backup to a scratch machine, start the API with DB_FILE pointing at it, and check that you can sign in.

## 7. Upgrades
    git pull && docker compose build && docker compose up -d
Back up first. Run the test suite (`npm test`) before deploying a new version. Roll back by checking out the previous commit and rebuilding.

## 8. Email notification delivery
Set `EMAIL_API_KEY`, `EMAIL_FROM`, and optionally `EMAIL_API_URL` in the private server `.env` using an approved Resend-compatible email provider. Verify the sender domain with that provider. Students must have a valid email in their profile and explicitly enable email notifications. Messages are intentionally generic and never include grades, attendance details, or private notification text. Delivery attempts are queued and retried with bounded backoff. Without provider credentials, email jobs remain pending and no message is sent.

## 9. Network perimeter and operations checklist
- Renew nothing manually: Caddy renews certificates.
- Keep port 3000 private; only the reverse proxy should reach the API. Restrict SSH to administrator IPs and expose only 80/443 at the origin.
- If using Cloudflare, proxy the DNS record, enable the managed WAF ruleset and DDoS protections, apply rate limits/challenges to repeated `/api/login` attempts, and monitor Security Events. Keep Caddy and the origin firewall configured so the origin is not directly exposed to arbitrary internet clients. Cloudflare WAF is a separate perimeter service; Caddy alone is not a WAF.
- Encrypt server disks/volumes and encrypt backups before off-site storage. Keep encryption keys outside the server and repository. Test restores.
- Do not store Aadhaar, government identity numbers, medical details or unrelated sensitive data in this LMS. Collect only data approved by the college.
- Keep the host OS and Docker patched. Rebuild the image monthly so the Node.js base image gets its security fixes.
- Review the security log (admin console, Audit log) weekly. Look for repeated login failures and unexpected admin actions.
- Rotate the college administrator's password on any staff change.

## Known gaps before production use (see SECURITY.md and PHASE1-STATUS.md)
- Browser Web Push subscription and server-side VAPID delivery are implemented in code. Configure VAPID keys in the protected server environment and verify delivery on a real HTTPS browser/device. Email delivery requires an approved provider, verified sender domain, and real student email addresses.
- Private material lifecycle now supports direct-to-object-storage uploads, scan-before-publication, version history, restoration, soft deletion and a 30-day purge worker. Live bucket credentials/CORS and malware-scanner signature freshness still require production verification.
- Resume upload/parsing/review are implemented in code; live storage/scanner validation remains. Doubt discussions now have authenticated SSE live updates; Socket.IO/WebSocket transport, presence/unread synchronization and live-class provider integration remain incomplete.
- The database remains SQLite in a single container. PostgreSQL Row-Level Security is not implemented; application-level row ownership checks are tested, but they are not a substitute for database RLS.
- The application is still native Node HTTP + SQLite + HTML/CSS/JavaScript. React/Vite/Tailwind + Express + PostgreSQL/Prisma migration remains outstanding.
- No independent penetration test, formal accessibility audit or full cross-browser browser-driven acceptance run has been completed.
- No production WAF, external alerting, or verified production restore/rollback drill has been completed.

## What this package does not include
- A hosting account, a domain or a server. These come from the college or from you.
- The college's approval, its academic data, and its branding.
- A configured Cloudflare WAF account/ruleset, managed firewall, independent penetration test, or external security monitoring service.
- React/Vite + Express + PostgreSQL/Prisma migration, vector/semantic RAG, live-class provider, parent portal or native mobile app. Resume upload/parsing/evaluation and authenticated browser Web Push are implemented in application code but require live provider verification. AI requires a server-side provider key; email requires a configured provider; published material downloads require private S3-compatible storage credentials.

## 10. Private course-material storage lifecycle
Configure the private S3-compatible bucket using `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` and `STORAGE_REGION` in the hosting secret manager. Never make the bucket public. The teacher console uses a five-minute presigned PUT URL for a unique staging key only. The server verifies the staged object, downloads it privately for ClamAV/document validation, promotes the exact scanned bytes to a separate final key that the browser never receives, and verifies the final object size, MIME and SHA-256. Only that final key can be published or downloaded. The staging key is retained for a delayed cleanup sweep because a presigned PUT URL can be replayed until it expires.

Configure bucket CORS for the exact LMS origin only:
- Allowed origin: `https://<LMS_DOMAIN>` (no wildcard)
- Allowed methods: `PUT`, `HEAD`, `GET`
- Allowed request headers: `Content-Type`
- Exposed response headers: `Content-Length`, `Content-Type`

The LMS CSP adds only the configured HTTPS storage origin to `connect-src`. The bucket must still enforce its own CORS policy. Test upload, malware rejection, staging-key replay isolation, final-object promotion and digest verification, publication, replacement, version restore, student download, abandoned-upload cleanup and 30-day purge on a staging bucket before production. Deleted objects are permanently removed by the retention worker after the 30-day period; keep independent backups if the college retention policy requires longer preservation.

## 11. Private placement resumes
Placement resumes use the same private S3-compatible bucket and storage credentials. The student uploads a PDF or DOCX through a five-minute presigned PUT URL. The server checks object metadata, scans and extracts text before activating the resume. Placement administrators can access a resume only when it is attached to an application; original-file download links expire after 60 seconds. Student deletion hides the resume immediately and schedules object deletion after 30 days. Confirm this retention period against the college's approved privacy policy before production use. Resume parsing is heuristic and advisory; eligibility and hiring decisions must remain human-reviewed under college-approved rules.


## 12. Certificate QR and eligibility policy
Set `LMS_DOMAIN` to the public HTTPS hostname only (for example `lms.college.edu`, without scheme or path). Production startup validates this setting. Certificate PDFs embed a QR code pointing to `https://<LMS_DOMAIN>/api/certificates/verify/<verification-code>`; QR generation is local and uses the vendored BSD-licensed Python QR core. The Docker image installs Python 3. Configure Ed25519 `CERT_SIGNING_PRIVATE_KEY`, `CERT_SIGNING_PUBLIC_KEY` and `CERT_SIGNING_KEY_ID` in the hosting secret manager; never commit the private key. Plan a documented key-rotation process and retain historical public keys for verification.

The administrator certificate eligibility form is intentionally unconfigured by default. The college must approve which certificate types use attendance, published-grade and module-completion criteria, then enter the approved thresholds. Do not activate guessed thresholds. If no active policy applies, certificate approval/reissue requires a documented manual eligibility review note.

## 13. Local and production secret handling
- Local development: copy `.env.example` to `.env`, then run `npm run setup-secrets`. The script writes missing TOTP, VAPID and Ed25519 signing keys directly into `.env`; it does not print secret values. Keep the file owner-only (POSIX mode 0600).
- Enter third-party credentials (AI, email, R2) into `.env` locally only. Do not paste credentials into chat, source files, HTML, Vite `VITE_*` variables, screenshots, issue trackers or commit history.
- Production: inject the same environment variable names through the host's encrypted secret manager, or mount a protected `.env` outside the container image. Do not `COPY .env` into Docker. The Docker build context explicitly excludes `.env*`.
- The application refuses partial storage credential sets and insecure HTTP provider endpoints, and verifies VAPID and Ed25519 key pairs before startup.
