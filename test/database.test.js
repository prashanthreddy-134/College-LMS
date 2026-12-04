'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../src/db');

test('database and containing directory are private on POSIX systems', t => {
  if (process.platform === 'win32') return t.skip('POSIX permission bits are not enforced on Windows');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bce-lms-private-'));
  const file = path.join(dir, 'private.db');
  const db = openDb(file);
  try {
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
