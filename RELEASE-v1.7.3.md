# Release v1.7.3 — Student Phase 1 incremental security update

## Added
- Teacher/admin PDF upload endpoint and teacher portal upload form.
- Strict 8 MB upload cap, base64 validation, PDF magic/trailer checks and SHA-256 content deduplication.
- Mandatory ClamAV scan before extraction. Scanner missing, stale/unavailable database, infection or execution failure rejects the upload (fail closed).
- Bounded `pdftotext` extraction with timeout/output limits and temporary-file cleanup.
- Extracted content remains quarantined, indexed for retrieval only after existing staff review and publication workflow.
- Docker image installs ClamAV and Poppler; startup attempts to refresh virus definitions. If refresh fails, uploads remain unavailable rather than bypassing scanning.

## Verification
- Node syntax checks pass.
- Automated tests: 139 passed, 0 failed.
- Tests include PDF signature/size validation, scanner fail-closed behavior and staff-scoped quarantine workflow.

## Known limitations
- Only PDF upload is supported in this release. DOCX/PPTX extraction, OCR, retained original file storage/versioning and scanner monitoring remain open.
- This execution environment does not have `clamscan` installed, so a real malware scan was not run here. Docker installs the scanner; production must verify current definitions before enabling uploads.
- This is not completion of Student Phase 1. See `PHASE1-STATUS.md`.
