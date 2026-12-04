# BCE LMS Student Phase 1 — v1.7.2

## Changes

- Added a persistent FTS5 full-text index for reviewed/published course knowledge chunks.
- Added insert, update and delete synchronization triggers for the index.
- AI document retrieval now uses SQLite FTS5/BM25 ranking scoped to the student's enrolled classes and approved/published material, retaining exact source IDs for citations.
- Retained token-overlap retrieval as a compatibility fallback.
- Added regression coverage for index creation and synchronization.
- Updated health/version metadata and release status documentation.

## Verification

- Automated tests: 136 passed, 0 failed.
- Additive migration tested against a disposable copy of the preserved database.
- Migration copy integrity: `ok`.
- Original database hash remained unchanged.

## Known limitations

This does not complete binary PDF/PPT/DOCX ingestion, antivirus scanning, browser push, PostgreSQL/Prisma migration, production deployment, or independent security testing. See `PHASE1-STATUS.md` for the complete open-items list.
