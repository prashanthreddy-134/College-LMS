# BCE LMS Student Phase 1 — v1.8.2

## Included
- Versioned private course-material lifecycle for PDF, DOCX and PPTX.
- Staff-only presigned PUT initiation to private S3-compatible storage; the browser uploads directly to the configured bucket.
- Server-side completion checks the stored object size and MIME type, retrieves the bounded object and requires malware scan/document validation before marking it clean.
- Files remain quarantined until an authorized class teacher or administrator publishes them.
- Replacement history, current-version selection, previous-version restoration and immediate soft deletion.
- A 30-day retention period followed by a background worker that deletes expired objects from private storage and removes their metadata.
- Teacher UI for uploads, scan status, publication, rejection, replacement and deletion.
- CSP permits only the configured HTTPS storage origin for direct browser uploads; bucket CORS must independently allow the exact LMS origin and required methods/headers.

## Verification
- Automated suite: 151 tests passed, 0 failed.
- Added tests cover upload initiation, scan-before-publication, version replacement, history, restore, soft deletion and expiry purge.
- SQLite migration tested on a disposable copy of the preserved database.
- Original database remains untouched and is not included in the release archive.

## Not verified here
- Live S3/R2 bucket credentials, CORS policy, real browser-to-bucket PUT and object-store DELETE.
- Production ClamAV installation and current signature database.
- Live production deployment or restore/rollback drill.
- This release does not close Student Phase 1. See PHASE1-STATUS.md and STUDENT-ACCEPTANCE-CHECKLIST.md.
