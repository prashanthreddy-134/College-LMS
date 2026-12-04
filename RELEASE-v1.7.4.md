# BCE LMS Student Phase 1 — v1.7.4

## Changes
- Original course knowledge uploads now accept PDF, DOCX and PPTX.
- Office Open XML archives are validated as ZIP containers, checked for required package metadata, bounded by entry count and expanded size, and rejected if they contain macros, embedded objects or external links.
- DOCX/PPTX text extraction reads only document XML text nodes; it does not run macros or render document HTML.
- Image-only PDFs fall back to OCR after malware scanning, using Poppler rasterization and Tesseract, capped at 10 pages and 100 DPI.
- All uploaded documents remain quarantined pending staff academic review and publication.
- Teacher upload form supports PDF, DOCX and PPTX.
- Docker image installs ClamAV, Poppler, unzip and Tesseract.

## Verification
- Automated test suite: 144 passed, 0 failed.
- JavaScript syntax checks: all source and test files passed.
- Additive database migration tested on a disposable copy; integrity check passed.
- Original preserved database SHA-256 unchanged.
- Live ClamAV scan and Docker image build are not verified in this environment.

## Still open
Student Phase 1 is not complete. See PHASE1-STATUS.md and STUDENT-ACCEPTANCE-CHECKLIST.md for remaining implementation, integrations and production acceptance requirements.
