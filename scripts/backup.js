'use strict';
// Consistent online backup of the SQLite database (VACUUM INTO produces a clean, restorable copy).
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// Works for Linux and Windows paths. Refuses quotes, semicolons and control characters, which could break the SQL.
const SAFE_PATH = /^[^'"`;\x00-\x1f]+$/;

function backup(src, dir) {
  if (!fs.existsSync(src)) throw new Error('Database not found: ' + src);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = path.join(dir, `lms-${stamp}.db`);
  if (!SAFE_PATH.test(out)) throw new Error('Unsafe backup path');
  const db = new DatabaseSync(src);
  try { db.exec(`VACUUM INTO '${out}'`); } finally { db.close(); }
  fs.chmodSync(out, 0o600);
  return out;
}

module.exports = { backup };

if (require.main === module) {
  const src = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'lms.db');
  const dir = process.argv[2] || path.join(__dirname, '..', 'backups');
  try { console.log('Backup written:', backup(src, dir)); }
  catch (e) { console.error(e.message); process.exit(1); }
}
