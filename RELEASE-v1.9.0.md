# BCE LMS Student Phase 1 — v1.9.0

## Browser push subscription lifecycle

- Added `/student/sw.js` for same-origin service-worker push display and click-through.
- Added authenticated student endpoints to expose the configured public VAPID key, register a browser subscription, and remove a subscription.
- Push subscriptions are stored per student; an endpoint already linked to another student cannot be claimed.
- Subscription endpoints must use HTTPS and one of the supported browser push service host families (Google FCM, Mozilla Push Service, or Apple Push).
- `p256dh` and `auth` values are shape-checked before storage.
- Browser-push preference cannot be enabled until a subscription exists; removing the last subscription disables the preference.

## Outbound Web Push sender

- Implemented VAPID ES256 JWT signing and RFC 8291 `aes128gcm` payload encryption with native Node.js crypto; no extra runtime package is required.
- Added notification-triggered push queueing, generic privacy-safe message content, 30-second worker dispatch, retry/backoff, and 404/410 endpoint cleanup.
- Added `scripts/generate-vapid-keys.js`; `src/config.js` validates that the public/private key pair matches and validates the VAPID subject.
- Tests independently decrypt a generated payload using the subscriber-side ECDH secret, verify the VAPID signature, and exercise queue success/expiry/error paths with a mock push service.

## Production verification limitation

The implementation is complete in code, but no live push-service delivery was possible in this environment. The college must configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` in the hosting secret manager, then verify a real notification on supported browsers/devices over the deployed HTTPS domain.

## Validation

Run `npm test`. This release also retains all existing student workflow and security tests.


## Automated verification

- 181/181 automated tests pass.
- Web Push tests validate VAPID ES256 signatures, independently decrypt RFC 8291 payload records, and exercise queue success, retry/expiry cleanup and privacy-safe payload behavior.


## Real-time discussion presence and unread sync

- Added class-scoped presence events when authenticated SSE clients connect/disconnect, plus an authorized presence endpoint. Students see only their assigned teacher; teachers see only enrolled students for their own class; administrators can review class presence.
- Added per-participant last-read message markers and class-level unread counts. Opening a discussion marks incoming messages as read; sending a message marks the sender's own message read.
- Student dashboard and teacher class list display unread message counts; class discussion views display the currently connected participants.
- Live-class provider integration remains outside this feature.


## Placement resume-to-job skill matching

- Added an administrator-only endpoint and UI action to compare each application’s scanned resume skills against the job’s required skills.
- Matching is exact normalized skill overlap with matched/missing skill explanations. The response explicitly sets `automatedSelection: false`; it does not shortlist, reject or make hiring decisions.
- Human review and college-approved placement criteria remain mandatory.
