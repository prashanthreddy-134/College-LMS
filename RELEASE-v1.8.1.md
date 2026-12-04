# BCE LMS Student Phase 1 — v1.8.1

## Certificate signing hardening

- Added Ed25519 signatures for new certificates and reissues when the signing key pair is configured.
- The signed claims include certificate ID, student ID/name, title, type, verification code and issue timestamp.
- Public verification checks the signature and detects claim changes.
- Production certificate issuance fails closed if the signing keys are missing or invalid.
- Existing certificates without signatures are reported as legacy unsigned. They are not retroactively represented as signed.
- Added additive SQLite columns; no destructive migration or account reset.

## Verification

- Automated tests: 147 passed, 0 failed on Node.js 22.16.0.
- Migration tested against a disposable copy of the preserved database: integrity `ok`; 3 users, 3 sessions and 14 audit records retained.
- Original database SHA-256 unchanged: `65c787e5765b0adb4be4a1c8c74452ac3f2886818aa5849708d1d5ee90f17d90`.

## Required production configuration

Generate an Ed25519 key pair offline and store the PEM values in the hosting secret manager:

```sh
openssl genpkey -algorithm ED25519 -out bce-cert-private.pem
openssl pkey -in bce-cert-private.pem -pubout -out bce-cert-public.pem
```

Set `CERT_SIGNING_PRIVATE_KEY`, `CERT_SIGNING_PUBLIC_KEY`, and `CERT_SIGNING_KEY_ID`. Never commit the private key or paste it into chat.

## Still open

QR rendering, college-approved certificate eligibility rules, versioned private file lifecycle, browser push, private resume upload/parsing/evaluation, real-time messaging, React/Express/PostgreSQL migration, formal security/accessibility audits and production integration/restore verification remain open. This release does not declare Student Phase 1 complete.
