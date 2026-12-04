# Backup and Recovery

- Back up the database consistently; encrypt backup files and restrict access to designated operators.
- Keep backup credentials separate from runtime credentials. Protect backups against deletion or ransomware where the provider supports immutable retention.
- Define institutional RPO/RTO before production approval.
- Test restore into an isolated environment on a scheduled basis and after schema changes.
- Validate database integrity, user/session/audit preservation, file-object references and application compatibility after restore.
- Record backup age, checksum, encryption status, restore duration, row counts and operator approval.
- A successful backup command is not proof of recoverability. Production approval requires a documented restore drill.
