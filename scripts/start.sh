#!/bin/sh
set -eu
# Refresh ClamAV definitions when network access is available. The upload endpoint
# still fails closed if definitions are absent or the scanner cannot run.
if command -v freshclam >/dev/null 2>&1; then
  freshclam --stdout --quiet || echo 'WARNING: ClamAV definitions were not refreshed; document uploads will fail closed.' >&2
fi
exec node --env-file-if-exists=.env src/index.js
