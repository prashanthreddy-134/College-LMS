'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');

const ADMIN = 'classadmin', ADMIN_PW = 'Class-Admin-1';
let server, base, db, adminC, T, T2, S, D, courseId, classId;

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

// Creates an account through the admin API, signs in, and completes the first password change.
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
  createAdmin(db, { username: ADMIN, name: 'Class Admin', password: ADMIN_PW });
  server = http.createServer(createApp(db));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  adminC = (await call('POST', '/api/login', { body: { username: ADMIN, password: ADMIN_PW } })).cookie;
});
after(() => { server.closeAllConnections(); server.close(); });

test('admin adds a course; code is validated and unique; teachers cannot add courses', async () => {
  const ok = await call('POST', '/api/courses', { body: { code: 'cs301', title: 'Data Structures' }, cookie: adminC });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.course.code, 'CS301');
  assert.equal((await call('POST', '/api/courses', { body: { code: 'CS301', title: 'Again here' }, cookie: adminC })).status, 409);
  assert.equal((await call('POST', '/api/courses', { body: { code: "X'; DROP TABLE users;--", title: 'Evil course' }, cookie: adminC })).status, 400);
  T = await account('teacher', 'Ravi Kumar');
  assert.equal((await call('POST', '/api/courses', { body: { code: 'CS302', title: 'Algorithms' }, cookie: T.cookie })).status, 403);
});

test('teacher creates a class; slot, section and term are validated; students cannot create classes', async () => {
  courseId = (await call('GET', '/api/courses', { cookie: T.cookie })).data.courses[0].id;
  const made = await call('POST', '/api/classes', {
    body: { courseId, section: 'A', term: '2026 Odd', day: 'Mon', time: '09:00-10:00', room: 'Lab 2' }, cookie: T.cookie,
  });
  assert.equal(made.status, 201);
  assert.equal(made.data.class.teacher.name, 'Ravi Kumar');
  classId = made.data.class.id;

  const base = { courseId, section: 'B', term: '2026 Odd', day: 'Mon', time: '09:00-10:00', room: 'Lab 2' };
  assert.equal((await call('POST', '/api/classes', { body: { ...base, time: '10:00-09:00' }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', '/api/classes', { body: { ...base, day: 'Sun' }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', '/api/classes', { body: { ...base, section: 'A' }, cookie: T.cookie })).status, 409);

  S = await account('student', 'Anu Patel');
  assert.equal((await call('POST', '/api/classes', { body: base, cookie: S.cookie })).status, 403);
  assert.equal((await call('GET', '/api/courses', { cookie: S.cookie })).status, 403);
});

test('only the owning teacher or an admin can see or change a class; others get 404', async () => {
  T2 = await account('teacher', 'Meena Shah');
  assert.equal((await call('GET', `/api/classes/${classId}`, { cookie: T2.cookie })).status, 404);
  assert.equal((await call('POST', `/api/classes/${classId}/students`, { body: { username: S.username }, cookie: T2.cookie })).status, 404);
  assert.equal((await call('GET', '/api/classes', { cookie: T2.cookie })).data.classes.length, 0);
  assert.equal((await call('GET', `/api/classes/${classId}`, { cookie: T.cookie })).status, 200);
  assert.equal((await call('GET', `/api/classes/${classId}`, { cookie: adminC })).status, 200);
});

test('teacher enrols students: only active student accounts, no duplicates', async () => {
  const url = `/api/classes/${classId}/students`;
  assert.equal((await call('POST', url, { body: { username: T2.username }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', url, { body: { username: S.username }, cookie: T.cookie })).status, 201);
  assert.equal((await call('POST', url, { body: { username: S.username }, cookie: T.cookie })).status, 409);
  D = await account('student', 'Dev Rao');
  assert.equal((await call('POST', `/api/admin/users/${D.username}/disable`, { body: { disabled: true }, cookie: adminC })).status, 200);
  assert.equal((await call('POST', url, { body: { username: D.username }, cookie: T.cookie })).status, 400);
  const detail = (await call('GET', `/api/classes/${classId}`, { cookie: T.cookie })).data.class;
  assert.equal(detail.roster.length, 1);
  assert.equal(detail.roster[0].username, S.username);
});

test('removing a student works; admin can assign a teacher; teachers cannot reassign; delete works', async () => {
  assert.equal((await call('DELETE', `/api/classes/${classId}/students/${S.username}`, { cookie: T.cookie })).status, 200);
  assert.equal((await call('GET', `/api/classes/${classId}`, { cookie: T.cookie })).data.class.roster.length, 0);

  const made = await call('POST', '/api/classes', {
    body: { courseId, section: 'C', term: '2026 Odd', day: 'Wed', time: '11:00-12:00', room: 'Hall 1', teacherUsername: T2.username },
    cookie: adminC,
  });
  assert.equal(made.status, 201);
  assert.equal(made.data.class.teacher.name, 'Meena Shah');
  assert.equal((await call('POST', '/api/classes', {
    body: { courseId, section: 'D', term: '2026 Odd', day: 'Wed', time: '11:00-12:00', room: 'Hall 1', teacherUsername: T2.username },
    cookie: T.cookie,
  })).status, 403);

  const delId = made.data.class.id;
  assert.equal((await call('DELETE', `/api/classes/${delId}`, { cookie: adminC })).status, 200);
  assert.equal((await call('GET', `/api/classes/${delId}`, { cookie: adminC })).status, 404);
});

test('audit log records course and class management', async () => {
  const actions = (await call('GET', '/api/admin/audit', { cookie: adminC })).data.events.map(e => e.action);
  for (const a of ['create_course', 'create_class', 'enrol', 'unenrol', 'delete_class']) {
    assert.ok(actions.includes(a), a);
  }
});

test('teacher console is served with the same strict headers', async () => {
  const r = await fetch(base + '/teacher/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.doesNotMatch(r.headers.get('content-security-policy'), /unsafe-inline/);
  assert.equal((await fetch(base + '/teacher/app.js')).status, 200);
  const html = await (await fetch(base + '/teacher/')).text();
  assert.match(html, /name="capacity"/);
  assert.equal((await fetch(base + '/teacher/%2e%2e/package.json')).status, 404);
});

test('class scheduling rejects teacher and room overlaps, enrolment enforces timetable conflicts and capacity', async () => {
  assert.equal((await call('POST', `/api/classes/${classId}/students`, { cookie: T.cookie, body: { username: S.username } })).status, 201);
  const teacherOverlap = await call('POST', '/api/classes', { cookie: T.cookie, body: {
    courseId, section: 'E', term: '2026 Odd', day: 'Mon', time: '09:30-10:30', room: 'Lab 8'
  } });
  assert.equal(teacherOverlap.status, 409);
  const roomOverlap = await call('POST', '/api/classes', { cookie: adminC, body: {
    courseId, section: 'F', term: '2026 Odd', day: 'Mon', time: '09:30-10:30', room: 'Lab 2', teacherUsername: T2.username
  } });
  assert.equal(roomOverlap.status, 409);
  const studentConflictClass = await call('POST', '/api/classes', { cookie: adminC, body: {
    courseId, section: 'G', term: '2026 Odd', day: 'Mon', time: '09:30-10:30', room: 'Lab 3', teacherUsername: T2.username, capacity: 10
  } });
  assert.equal(studentConflictClass.status, 201);
  assert.equal(studentConflictClass.data.class.capacity, 10);
  assert.equal((await call('POST', `/api/classes/${studentConflictClass.data.class.id}/students`, { cookie: adminC, body: { username: S.username } })).status, 409);
  const capacityClass = await call('POST', '/api/classes', { cookie: adminC, body: {
    courseId, section: 'H', term: '2026 Odd', day: 'Tue', time: '12:00-13:00', room: 'Lab 9', teacherUsername: T2.username, capacity: 1
  } });
  assert.equal(capacityClass.status, 201);
  assert.equal((await call('POST', `/api/classes/${capacityClass.data.class.id}/students`, { cookie: adminC, body: { username: S.username } })).status, 201);
  const secondStudent = await account('student', 'Capacity Student');
  assert.equal((await call('POST', `/api/classes/${capacityClass.data.class.id}/students`, { cookie: adminC, body: { username: secondStudent.username } })).status, 409);
});
