# BCE LMS Student Phase 1 — v1.8.7

## Course document lifecycle and private object storage hardening

- Browser uploads use a unique, short-lived staging object key only.
- The LMS verifies the staged object size and MIME, retrieves it privately, and requires malware/document validation before publication.
- The exact scanned bytes are promoted server-to-server to a separate final object key that is never disclosed to the browser.
- The promoted final object is retrieved again and verified for size, MIME and SHA-256 before the material can be published.
- A replay of the browser's still-valid PUT URL can only recreate the staging object; it cannot overwrite the final object delivered to students.
- Upload completion uses an atomic state transition to prevent concurrent duplicate completion.
- Staging keys remain scheduled for delayed cleanup after the presigned URL expires. Abandoned uploads are expired and cleaned; rejected uploads enter retention cleanup.
- Final metadata is not purged while a staging object still requires cleanup.
- Existing version history, restore, quarantine, class authorization, 60-second student download URLs, soft deletion and 30-day retention purge remain in place.

## Verification

- Automated tests: 168 passed, 0 failed on Node.js 22.16.0.
- Additive migration tested on a disposable copy of the preserved institution database: integrity `ok`; users 3, sessions 3, audit records 14.
- Original preserved database SHA-256 unchanged: `65c787e5765b0adb4be4a1c8c74452ac3f2886818aa5849708d1d5ee90f17d90`.

## Still required before marking the storage integration production-verified

- Configure the private S3-compatible bucket and scoped credentials in the hosting secret manager.
- Apply exact-origin bucket CORS and verify public bucket access is disabled.
- Run real staging-bucket upload, HEAD, private GET, server-side promotion, DELETE, replacement, restore and retention-purge tests.
- Confirm ClamAV definitions are current on the deployed container and verify a malware test file is rejected.
- Confirm the college's approved retention/deletion policy.

No storage credentials or student files are included in this release. The original database is not included or modified.
