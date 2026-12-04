# BCE LMS Student Phase 1 — v1.8.5

## Included
- Certificate PDFs embed a scannable QR code that opens the public verification endpoint.
- QR matrices are generated locally using the vendored BSD-licensed Python `qrcode` core. No third-party QR service receives student information.
- Production configuration requires `LMS_DOMAIN` as a valid hostname; the container installs Python 3 for local QR generation.
- Added admin-only configurable certificate eligibility rules for selected certificate types: minimum attendance percentage, minimum published-grade percentage and/or all learning modules complete.
- Eligibility evaluations show actual metrics and required thresholds. An active applicable policy blocks issuance and reissue when a criterion is not met.
- If no active policy applies, administrators must provide a manual eligibility review note of at least 20 characters. Actual thresholds and applicability must be approved and entered by the college; the application does not invent institutional policy.

## Verification
- Automated suite: 164 passed, 0 failed.
- Tests cover QR matrix generation, policy authorization, invalid policy values, ineligible blocking, eligible issuance and manual review notes.
- A generated certificate PDF was rasterized locally and its QR code decoded to the exact configured verification URL.
- JavaScript syntax checks pass for source, test and browser scripts.

## Not verified here
- Docker image build (Docker CLI unavailable in this environment).
- Production `LMS_DOMAIN`, Ed25519 signing-key storage/rotation and live certificate issuance.
- College approval and configuration of actual certificate eligibility criteria.
- Student Phase 1 remains open; see PHASE1-STATUS.md and STUDENT-ACCEPTANCE-CHECKLIST.md.
