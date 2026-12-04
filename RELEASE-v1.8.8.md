# BCE LMS Student Phase 1 — v1.8.8

## Changes
- Added an in-app student PDF reader for published course materials.
- Preview uses the existing authenticated class-enrollment authorization and 60-second private signed URL.
- Added sandboxed iframe, no-referrer policy, explicit close controls and URL clearing on close.
- Added a strict CSP frame-src allowance for only the configured HTTPS storage origin.
- Added bounded OCR for image-only DOCX/PPTX using LibreOffice, Poppler and Tesseract (maximum 10 pages, 100 DPI, 1600px).
- Moved the production image to Debian slim and installed LibreOffice Writer/Impress plus English OCR data so Office OCR dependencies are present in production.

## Verification
- Node.js 22.16.0
- Automated tests: 171 passed, 0 failed.
- Manual integration check: image-only DOCX and PPTX fixtures converted and OCR text extracted successfully.
- JavaScript syntax checks passed.
- Original preserved database was not modified.

## Still open
- Live R2 bucket/CORS/private-access configuration and browser preview verification.
- ClamAV signature freshness in the production runtime.
- DOCX/PPTX in-app preview.
- Other Student Phase 1 items listed in `PHASE1-STATUS.md`.
