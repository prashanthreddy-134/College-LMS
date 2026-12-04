# Secret-handling standard

## Local development
1. Copy `.env.example` to `.env`.
2. Run `npm run setup-secrets` to generate missing TOTP, VAPID and Ed25519 certificate keys directly into `.env`.
3. Add provider-issued AI, email and private R2 credentials to `.env` only when needed.
4. Keep `.env` owner-private (0600 on POSIX). Never paste secret values into chat, source files, frontend code, screenshots or issue trackers.

## Production
Keep a protected `.env` file on the server and inject it into the API container only. Caddy must receive `LMS_DOMAIN` only. The real `.env` must never be copied into the Docker build context, container image or release archive. If the host cannot mount a protected file, use its encrypted secret store for the same variables.

## Rules
- No `VITE_*` or other client-exposed variables may contain secrets.
- No API keys, access tokens, DB passwords, private signing keys or VAPID private keys in Git, frontend assets, Docker layers, ZIP releases or logs.
- `.env` and `.env.*` are ignored by Git and Docker; `.env.example` is placeholders only.
- Startup validates credential sets and HTTPS endpoints. VAPID and certificate signing key pairs must match.
- The local secret setup script never prints generated key values and does not rotate existing keys implicitly.
- Rotate a secret if it was ever committed, pasted into a public place, included in an image or exposed to an unauthorized person. Removing it from the latest commit is not sufficient; rotate the credential at its provider.
