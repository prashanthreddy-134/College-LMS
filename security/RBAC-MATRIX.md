# RBAC and Relationship Matrix

| Resource/action | Student | Teacher | Admin |
|---|---|---|---|
| Own profile/contact | Read/update permitted contact fields | Read/update permitted contact fields | Manage institutional profile fields with audit |
| Academic records | Own published records | Assigned-class records only | Authorized institutional oversight |
| Attendance | Own attendance and correction request | Assigned-class mark/correct workflow | Institutional oversight and audited correction |
| Course content | Published content for enrolled classes | Assigned-class authoring; draft/review workflow | Approve/reject and oversee |
| Assignments/submissions | Own submissions | Assigned-class evaluate | Oversight; no silent grade changes |
| Exams | Published exams and own attempts/results | Assigned-class authoring/grading | Schedule/approve/publish according to policy |
| Messages/discussions | Own participant threads | Assigned class threads | Moderation only with explicit policy/permission |
| Private files/resumes | Own files and enrolled-class materials | Authorized assigned-class materials | Explicitly authorized review; every download audited |
| Roles/users/settings | No role administration | No role administration | Explicit admin-only operation; privileged changes audited and re-authenticated |

This is the target policy matrix, not proof that every row is fully implemented. Each endpoint must enforce the relationship check in backend code; hiding UI controls is not authorization.
