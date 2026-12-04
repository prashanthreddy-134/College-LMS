'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');

const ADMIN = 'adminuser', ADMIN_PW = 'Correct-Horse-1';
let server, base, db, adminCookie;

function req(method, path, { body, cookie, raw, type = 'application/json' } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  let payload;
  if (raw !== undefined) { payload = raw; headers['content-type'] = type; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  return fetch(base + path, { method, headers, body: payload }).then(async r => ({
    status: r.status, headers: r.headers, data: await r.json().catch(() => null),
  }));
}
const ckOf = r => r.headers.get('set-cookie').split(';')[0];

before(async () => {
  db = openDb(':memory:');
  createAdmin(db, { username: ADMIN, name: 'Site Admin', password: ADMIN_PW });
  server = http.createServer(createApp(db));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('login: generic error for wrong or unknown user; correct login sets HttpOnly SameSite=Strict cookie', async () => {
  const bad = await req('POST', '/api/login', { body: { username: ADMIN, password: 'nope-nope-nope' } });
  assert.equal(bad.status, 401);
  const unknown = await req('POST', '/api/login', { body: { username: 'ghostuser', password: 'nope-nope-nope' } });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.data.error, bad.data.error);
  const ok = await req('POST', '/api/login', { body: { username: ADMIN, password: ADMIN_PW } });
  assert.equal(ok.status, 200);
  const sc = ok.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /SameSite=Strict/);
  adminCookie = sc.split(';')[0];
});

test('CSRF: cross-site style form posts without JSON content type are rejected', async () => {
  const r = await req('POST', '/api/login', { raw: 'username=x&password=y', type: 'application/x-www-form-urlencoded' });
  assert.equal(r.status, 415);
});

test('security headers and unauthenticated access', async () => {
  const r = await req('GET', '/api/me');
  assert.equal(r.status, 401);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('admin creates a teacher; teacher is gated until the temporary password is changed', async () => {
  const c = await req('POST', '/api/admin/users', { body: { name: 'Asha Rao', role: 'teacher' }, cookie: adminCookie });
  assert.equal(c.status, 201);
  assert.match(c.data.user.username, /^T\d{8}$/);
  const teacher = c.data.user.username, tmp = c.data.temporaryPassword;

  const login = await req('POST', '/api/login', { body: { username: teacher, password: tmp } });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.mustChange, true);
  const tc = ckOf(login);
  assert.equal((await req('GET', '/api/admin/users', { cookie: tc })).status, 403);

  const weak = await req('POST', '/api/change-password', { body: { currentPassword: tmp, newPassword: 'short' }, cookie: tc });
  assert.equal(weak.status, 400);

  const changed = await req('POST', '/api/change-password', { body: { currentPassword: tmp, newPassword: 'My-New-Pass-9' }, cookie: tc });
  assert.equal(changed.status, 200);
  assert.equal((await req('GET', '/api/me', { cookie: tc })).status, 401); // old session revoked

  const nc = ckOf(changed);
  const me = await req('GET', '/api/me', { cookie: nc });
  assert.equal(me.data.user.mustChange, false);
  assert.equal((await req('GET', '/api/admin/users', { cookie: nc })).status, 403); // role check
  assert.equal((await req('POST', '/api/admin/users', { body: { name: 'Sneaky Person', role: 'student' }, cookie: nc })).status, 403);
});

test('admin accounts cannot be created through the API', async () => {
  const c = await req('POST', '/api/admin/users', { body: { name: 'Role Tryer', role: 'admin' }, cookie: adminCookie });
  assert.equal(c.status, 400);
});

test('five wrong passwords lock the account, even with the right password', async () => {
  const c = await req('POST', '/api/admin/users', { body: { name: 'Locky Test', role: 'student' }, cookie: adminCookie });
  const u = c.data.user.username;
  for (let i = 0; i < 5; i++) await req('POST', '/api/login', { body: { username: u, password: 'wrong-wrong-1' } });
  const r = await req('POST', '/api/login', { body: { username: u, password: c.data.temporaryPassword } });
  assert.equal(r.status, 429);
});

test('disabled accounts cannot sign in and lose active sessions', async () => {
  const c = await req('POST', '/api/admin/users', { body: { name: 'Disable Me', role: 'student' }, cookie: adminCookie });
  const u = c.data.user.username, tmp = c.data.temporaryPassword;
  const l = await req('POST', '/api/login', { body: { username: u, password: tmp } });
  const sc = ckOf(l);
  assert.equal((await req('POST', `/api/admin/users/${u}/disable`, { body: { disabled: true }, cookie: adminCookie })).status, 200);
  assert.equal((await req('GET', '/api/me', { cookie: sc })).status, 401);
  assert.equal((await req('POST', '/api/login', { body: { username: u, password: tmp } })).status, 401);
});

test('admin reset issues a new temporary password, revokes old sessions, and blocks self-reset', async () => {
  const c = await req('POST', '/api/admin/users', { body: { name: 'Reset Me', role: 'teacher' }, cookie: adminCookie });
  const u = c.data.user.username;
  const l = await req('POST', '/api/login', { body: { username: u, password: c.data.temporaryPassword } });
  const sc = ckOf(l);
  const r = await req('POST', `/api/admin/users/${u}/reset`, { body: {}, cookie: adminCookie });
  assert.equal(r.status, 200);
  assert.notEqual(r.data.temporaryPassword, c.data.temporaryPassword);
  assert.equal((await req('GET', '/api/me', { cookie: sc })).status, 401);
  assert.equal((await req('POST', '/api/login', { body: { username: u, password: c.data.temporaryPassword } })).status, 401);
  assert.equal((await req('POST', `/api/admin/users/${ADMIN}/reset`, { body: {}, cookie: adminCookie })).status, 400);
});

test('audit log records privileged actions and never stores passwords', async () => {
  const a = await req('GET', '/api/admin/audit', { cookie: adminCookie });
  const actions = a.data.events.map(e => e.action);
  for (const x of ['create_user', 'reset_password', 'disable_user', 'login_failed', 'login']) assert.ok(actions.includes(x), x);
  assert.equal(JSON.stringify(a.data).includes('temporaryPassword'), false);
  assert.equal(JSON.stringify(a.data).includes('pw_hash'), false);
});

test('bad JSON gives a clean 400; forged session cookie is rejected', async () => {
  const bad = await req('POST', '/api/login', { raw: '{not json', type: 'application/json' });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, 'Invalid JSON');
  const forged = await req('GET', '/api/admin/audit', { cookie: 'bce_sid=' + 'A'.repeat(43) });
  assert.equal(forged.status, 401);
});
