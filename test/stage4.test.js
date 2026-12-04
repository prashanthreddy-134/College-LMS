'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');

const ADMIN = 'learnadmin', ADMIN_PW = 'Learn-Admin-1';
let server, base, db, adminC, T, T2, S, X, classId, m1, m2;

function call(method, path, { body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  return fetch(base + path, {
    method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  }).then(async r => ({
    status: r.status, data: await r.json().catch(() => null),
    cookie: (r.headers.get('set-cookie') || '').split(';')[0],
  }));
}
async function account(role, name) {
  const c = await call('POST', '/api/admin/users', { body: { name, role }, cookie: adminC });
  const login = await call('POST', '/api/login', { body: { username: c.data.user.username, password: c.data.temporaryPassword } });
  const chg = await call('POST', '/api/change-password', {
    body: { currentPassword: c.data.temporaryPassword, newPassword: 'Fresh-Pass-123' }, cookie: login.cookie,
  });
  return { username: c.data.user.username, cookie: chg.cookie };
}

before(async () => {
  db = openDb(':memory:');
  createAdmin(db, { username: ADMIN, name: 'Learn Admin', password: ADMIN_PW });
  server = http.createServer(createApp(db));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  adminC = (await call('POST', '/api/login', { body: { username: ADMIN, password: ADMIN_PW } })).cookie;
  T = await account('teacher', 'Ravi Kumar');
  T2 = await account('teacher', 'Meena Shah');
  S = await account('student', 'Anu Patel');
  X = await account('student', 'Kiran Das');
  const course = await call('POST', '/api/courses', { body: { code: 'CS401', title: 'Operating Systems' }, cookie: adminC });
  const made = await call('POST', '/api/classes', {
    body: { courseId: course.data.course ? (await call('GET', '/api/courses', { cookie: adminC })).data.courses[0].id : 0,
      section: 'A', term: '2026 Odd', day: 'Tue', time: '10:00-11:00', room: 'Room 201' },
    cookie: T.cookie,
  });
  classId = made.data.class.id;
  await call('POST', `/api/classes/${classId}/students`, { body: { username: S.username }, cookie: T.cookie });
});
after(() => { server.closeAllConnections(); server.close(); });

test('teacher adds modules; links must be https; markup in titles is rejected', async () => {
  const a = await call('POST', `/api/classes/${classId}/modules`, {
    body: { title: 'Week 1: Processes', body: 'Intro to processes', link: 'https://example.edu/week1' }, cookie: T.cookie,
  });
  assert.equal(a.status, 201);
  m1 = a.data.module.id;
  const b = await call('POST', `/api/classes/${classId}/modules`, { body: { title: 'Week 2: Threads' }, cookie: T.cookie });
  assert.equal(b.status, 201);
  m2 = b.data.module.id;
  assert.equal((await call('POST', `/api/classes/${classId}/modules`, { body: { title: 'Bad link', link: 'http://x.com/a' }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', `/api/classes/${classId}/modules`, { body: { title: 'Bad link', link: 'javascript:alert(1)' }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', `/api/classes/${classId}/modules`, { body: { title: '<img src=x onerror=alert(1)>' }, cookie: T.cookie })).status, 400);
});

test('enrolled student sees modules with progress; other students and teachers get 404', async () => {
  const r = await call('GET', `/api/classes/${classId}/modules`, { cookie: S.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.modules.length, 2);
  assert.equal(r.data.modules.every(m => m.completed === false), true);
  assert.equal(r.data.canManage, false);
  assert.equal((await call('GET', `/api/classes/${classId}/modules`, { cookie: X.cookie })).status, 404);
  assert.equal((await call('GET', `/api/classes/${classId}/modules`, { cookie: T2.cookie })).status, 404);
  assert.equal((await call('POST', `/api/classes/${classId}/modules`, { body: { title: 'Sneaky module' }, cookie: S.cookie })).status, 403);
});

test('student marks modules complete; dashboard shows progress; undo works', async () => {
  assert.equal((await call('POST', `/api/modules/${m1}/complete`, { body: { done: true }, cookie: S.cookie })).status, 200);
  let dash = (await call('GET', '/api/student/dashboard', { cookie: S.cookie })).data.classes;
  assert.equal(dash.length, 1);
  assert.deepEqual(dash[0].modules, { total: 2, done: 1 });
  assert.equal((await call('POST', `/api/modules/${m1}/complete`, { body: { done: false }, cookie: S.cookie })).status, 200);
  dash = (await call('GET', '/api/student/dashboard', { cookie: S.cookie })).data.classes;
  assert.deepEqual(dash[0].modules, { total: 2, done: 0 });
  assert.equal((await call('POST', `/api/modules/${m1}/complete`, { body: { done: 'yes' }, cookie: S.cookie })).status, 400);
});

test('other teachers and non-enrolled students cannot change modules or progress', async () => {
  assert.equal((await call('POST', `/api/classes/${classId}/modules`, { body: { title: 'Hijack module' }, cookie: T2.cookie })).status, 404);
  assert.equal((await call('DELETE', `/api/modules/${m2}`, { cookie: T2.cookie })).status, 404);
  assert.equal((await call('POST', `/api/modules/${m1}/complete`, { body: { done: true }, cookie: X.cookie })).status, 404);
  assert.equal((await call('DELETE', `/api/modules/${m2}`, { cookie: S.cookie })).status, 403);
});

test('owner deletes a module; dashboards show only enrolled classes; staff cannot use the student dashboard', async () => {
  assert.equal((await call('DELETE', `/api/modules/${m2}`, { cookie: T.cookie })).status, 200);
  assert.equal((await call('GET', `/api/classes/${classId}/modules`, { cookie: T.cookie })).data.modules.length, 1);
  assert.equal((await call('GET', '/api/student/dashboard', { cookie: X.cookie })).data.classes.length, 0);
  assert.equal((await call('GET', '/api/student/dashboard', { cookie: S.cookie })).data.classes.length, 1);
  assert.equal((await call('GET', '/api/student/dashboard', { cookie: T.cookie })).status, 403);
});

test('audit log records module and progress actions', async () => {
  const actions = (await call('GET', '/api/admin/audit', { cookie: adminC })).data.events.map(e => e.action);
  for (const a of ['add_module', 'delete_module', 'complete_module', 'uncomplete_module']) assert.ok(actions.includes(a), a);
});

test('student console is served with strict headers; teacher console has the module form', async () => {
  const r = await fetch(base + '/student/');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.headers.get('content-security-policy'), /unsafe-inline/);
  assert.equal((await fetch(base + '/student/app.js')).status, 200);
  assert.equal((await fetch(base + '/student/%2e%2e/package.json')).status, 404);
  const t = await (await fetch(base + '/teacher/')).text();
  assert.match(t, /id="moduleForm"/);
});
