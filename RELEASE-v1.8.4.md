# BCE LMS Student Phase 1 — v1.8.4

## Included
- Authenticated per-class Server-Sent Events (SSE) for live doubt-thread messages and replies.
- Students can subscribe only to classes in which they are enrolled; teachers can subscribe only to their own classes.
- Thread events are delivered only to the thread owner and assigned teacher. Other students in the class do not receive another student's private discussion content.
- Student and teacher consoles refresh their current discussion list when a live event arrives.
- Connection caps: three per account and 500 total; each stream ends at session expiry or 30 minutes, whichever comes first.
- Streams close immediately on logout, password reset, MFA reset and account disable.
- Caddy reverse proxy flushes streamed responses without waiting for a large response buffer.

## Important transport limitation
This release uses SSE for server-to-browser live updates with normal authenticated HTTP POSTs for sending messages. It is not Socket.IO/WebSocket. Online presence and unread-message synchronization are not yet implemented. The in-memory event hub is single-process; multiple replicas require a shared pub/sub broker.

## Verification
- Automated suite: 161 passed, 0 failed.
- Tests cover class authorization, participant-only event delivery, logout closure and connection caps.
- JavaScript syntax checks pass for all source, test and browser scripts.

## Student Phase 1 remains open
See PHASE1-STATUS.md and STUDENT-ACCEPTANCE-CHECKLIST.md for outstanding push, certificate QR/eligibility, WebSocket/presence, architecture migration, audits and production gates.
