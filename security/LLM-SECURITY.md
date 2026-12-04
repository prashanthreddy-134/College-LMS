# LLM Security

- Treat prompts, uploaded files, retrieved passages, webpages and tool results as untrusted data.
- Do not rely on a system prompt to enforce authorization. Filter documents by user/class/role before retrieval and before adding context to a model request.
- Keep provider keys server-side. Do not include credentials, unrelated student records or hidden administrative data in model context.
- Give tools explicit allowlists and service identities with narrow permissions. No unrestricted shell, SQL, filesystem, email, payment or administrative tools.
- Require user confirmation and server-side re-authorization for sensitive or irreversible actions.
- Validate model outputs against schemas, escape rendered content, validate URLs and never execute model-generated SQL/code/commands.
- Enforce per-user quotas, request/token/output limits, timeouts, maximum tool calls and provider spending limits.
- Provide opt-out and retention controls. Do not use student data for model training by default.
- Test direct/indirect prompt injection, cross-student retrieval, hidden prompt leakage, malicious tool output, unsafe rendering and resource exhaustion.
