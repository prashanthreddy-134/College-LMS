'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');

let server, base;
before(async () => {
  const db = openDb(':memory:');
  createAdmin(db, { username: 'consoleadmin', name: 'Console Admin', password: 'Console-Pass-1' });
  server = http.createServer(createApp(db));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('admin console is served with a strict CSP and no inline script', async () => {
  const r = await fetch(base + '/admin/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  const html = await r.text();
  assert.match(html, /<script src="app\.js" defer>/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /\son[a-z]+=/i); // no inline event handlers
});

test('only whitelisted UI files are served; traversal and unknown paths are refused', async () => {
  assert.equal((await fetch(base + '/admin/app.js')).status, 200);
  assert.equal((await fetch(base + '/admin/styles.css')).status, 200);
  assert.equal((await fetch(base + '/admin/%2e%2e/package.json')).status, 404);
  assert.equal((await fetch(base + '/admin/../package.json')).status, 404);
  assert.equal((await fetch(base + '/admin/secret.txt')).status, 404);
});

test('the console API works end to end for an admin session', async () => {
  const login = await fetch(base + '/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'consoleadmin', password: 'Console-Pass-1' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = path => fetch(base + path, { headers: { cookie } }).then(r => r.json());
  const created = await fetch(base + '/api/admin/users', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'Console Student', role: 'student' }),
  }).then(r => r.json());
  assert.match(created.user.username, /^S\d{8}$/);
  const users = await get('/api/admin/users');
  assert.ok(users.users.some(u => u.username === created.user.username && u.mustChange));
  const audit = await get('/api/admin/audit');
  assert.ok(audit.events.some(e => e.action === 'create_user'));
});
