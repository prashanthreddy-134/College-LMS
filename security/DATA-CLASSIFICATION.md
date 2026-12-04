# Data Classification

| Classification | LMS examples | Minimum handling |
|---|---|---|
| Public | Published public college notices, public course catalogue | Approved publication only; integrity controls |
| Internal | Internal operational announcements, draft course content | Authenticated access; no public indexing |
| Confidential | Student/faculty email and phone, attendance, marks, submissions, messages, resumes | Role + relationship authorization; encryption in transit/at rest; no sensitive logs; controlled exports |
| Restricted | Password hashes, session tokens, MFA seeds, signing keys, API credentials, recovery secrets | Secret manager or protected server storage; strict operator access; rotation; never return to clients or logs |

Default classification is the most restrictive plausible classification until the data owner approves otherwise. Do not place student data in public analytics, URLs, push previews or AI prompts unless the specific purpose and access are approved.
