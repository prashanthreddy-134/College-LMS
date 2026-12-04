# Incident Response

1. Triage and classify severity; record time, affected service, suspected data and evidence.
2. Contain: disable compromised accounts/tokens, revoke sessions, restrict affected routes/storage keys, isolate workloads where necessary.
3. Preserve logs and forensic evidence; do not overwrite the only copy.
4. Rotate affected credentials through the secret manager; do not paste secrets into tickets or chat.
5. Determine exposure scope, affected users, data categories and provider involvement.
6. Recover from a known-good build and verified backup; validate integrity and authorization before reopening traffic.
7. Notify institutional leadership, affected people and authorities where legally required, following legal/privacy advice and applicable timelines.
8. Document root cause, remediation, retest evidence and lessons learned.

Maintain named on-call contacts, provider escalation paths, credential rotation instructions and an incident communication template outside the application repository.
