'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');
let db, server, base, adminCookie, teacherCookie;
const csv = [
  'name,role,email,rollNo,departmentCode,program,semester,section',
  'Asha Kumar,student,asha@example.edu,ISE2026001,ISE,BE ISE,7,A',
  'Ravi Rao,teacher,ravi@example.edu,,ISE,BE ISE,,'
].join('\n');
async function call(method, path, { body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(base + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  return { status: response.status, data: await response.json().catch(() => null), cookie: (response.headers.get('set-cookie') || '').split(';')[0] };
}
async function createRole(role, name) {
  const created = await call('POST', '/api/admin/users', { cookie: adminCookie, body: { role, name } });
  const login = await call('POST', '/api/login', { body: { username: created.data.user.username, password: created.data.temporaryPassword } });
  await call('POST', '/api/change-password', { cookie: login.cookie, body: { currentPassword: created.data.temporaryPassword, newPassword: 'Strong-Test-Password-2026' } });
  return (await call('POST', '/api/login', { body: { username: created.data.user.username, password: 'Strong-Test-Password-2026' } })).cookie;
}
before(async () => {
  db = openDb(':memory:');
  createAdmin(db, { username: 'importadmin', name: 'Import Admin', password: 'Strong-Admin-Password' });
  server = http.createServer(createApp(db));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  adminCookie = (await call('POST', '/api/login', { body: { username: 'importadmin', password: 'Strong-Admin-Password' } })).cookie;
  teacherCookie = await createRole('teacher', 'Import Teacher');
  await call('POST', '/api/admin/departments', { cookie: adminCookie, body: { code: 'ISE', name: 'Information Science and Engineering' } });
});
after(() => { server.closeAllConnections(); server.close(); });

test('bulk import preview is admin-only, side-effect free, and validates all fields', async () => {
  assert.equal((await call('POST', '/api/admin/import/preview', { body: { csv } })).status, 401);
  assert.equal((await call('POST', '/api/admin/import/preview', { cookie: teacherCookie, body: { csv } })).status, 403);
  const preview = await call('POST', '/api/admin/import/preview', { cookie: adminCookie, body: { csv } });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.total, 2);
  assert.equal(preview.data.validCount, 2);
  assert.equal(preview.data.invalidCount, 0);
  assert.equal(preview.data.canCommit, true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 2);
});

test('bulk import commit provisions accounts and profiles with one-time credentials', async () => {
  const result = await call('POST', '/api/admin/import/commit', { cookie: adminCookie, body: { csv } });
  assert.equal(result.status, 201);
  assert.equal(result.data.createdCount, 2);
  assert.equal(result.data.credentialsShownOnce, true);
  assert.equal(result.data.accounts.length, 2);
  const student = result.data.accounts.find(x => x.role === 'student');
  assert.ok(student.username.startsWith('S'));
  const login = await call('POST', '/api/login', { body: { username: student.username, password: student.temporaryPassword } });
  assert.equal(login.status, 200);
  assert.equal((await call('GET', '/api/me', { cookie: login.cookie })).data.user.mustChange, true);
  const profile = db.prepare('SELECT email,roll_no,semester,section FROM profiles WHERE user_id=(SELECT id FROM users WHERE username=?)').get(student.username);
  assert.equal(profile.email, 'asha@example.edu');
  assert.equal(profile.roll_no, 'ISE2026001');
  assert.equal(profile.semester, 7);
  assert.equal(profile.section, 'A');
});

test('invalid imports cannot partially create accounts and duplicate existing data is rejected', async () => {
  const before = db.prepare('SELECT COUNT(*) n FROM users').get().n;
  const invalid = csv.replace('asha@example.edu', 'not-an-email');
  const preview = await call('POST', '/api/admin/import/preview', { cookie: adminCookie, body: { csv: invalid } });
  assert.equal(preview.data.canCommit, false);
  assert.ok(preview.data.invalidCount > 0);
  assert.equal((await call('POST', '/api/admin/import/commit', { cookie: adminCookie, body: { csv: invalid } })).status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, before);
  const duplicate = await call('POST', '/api/admin/import/preview', { cookie: adminCookie, body: { csv } });
  assert.equal(duplicate.data.canCommit, false);
  assert.ok(duplicate.data.issues.some(x => x.field === 'email'));
});

test('CSV parser rejects malformed headers, unclosed quotes, and oversized row sets', async () => {
  assert.equal((await call('POST', '/api/admin/import/preview', { cookie: adminCookie, body: { csv: 'name,role\nAsha,student' } })).status, 400);
  assert.equal((await call('POST', '/api/admin/import/preview', { cookie: adminCookie, body: { csv: 'name,role,email,rollNo,departmentCode,program,semester,section\n"Asha,student,,,,,,' } })).status, 400);
  assert.equal((await call('POST', '/api/admin/import/preview', { cookie: adminCookie, body: { csv: 'x'.repeat(260000) } })).status, 400);
});
