'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
for (const role of ['student', 'teacher', 'admin']) {
  test(`${role} boot does not treat temporary /me failures as logout`, () => {
    const source = fs.readFileSync(path.join(root, 'public', role, 'app.js'), 'utf8');
    assert.match(source, /if \(err && err\.status === 401\) me = null/);
    assert.match(source, /Your saved session has not been cleared/);
    assert.match(source, /Retry session check/);
    assert.match(source, /catch \(err\) \{\s*if \(err && err\.status === 401\) me = null;\s*showBootFailure\(err\);/);
  });
}
