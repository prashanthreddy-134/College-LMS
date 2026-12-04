'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');
let db, server, base, admin, teacher, studentA, studentB, classId;
async function call(method, path, { body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' }; if (cookie) headers.cookie = cookie;
  const response = await fetch(base + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  return { status: response.status, data: await response.json().catch(() => null), cookie: (response.headers.get('set-cookie') || '').split(';')[0] };
}
async function makeAccount(role, name) {
  const created = await call('POST', '/api/admin/users', { cookie: admin, body: { role, name } });
  const login = await call('POST', '/api/login', { body: { username: created.data.user.username, password: created.data.temporaryPassword } });
  await call('POST', '/api/change-password', { cookie: login.cookie, body: { currentPassword: created.data.temporaryPassword, newPassword: 'Academic-Operations-Test-Password' } });
  return { username: created.data.user.username, cookie: (await call('POST', '/api/login', { body: { username: created.data.user.username, password: 'Academic-Operations-Test-Password' } })).cookie };
}
before(async () => {
  db = openDb(':memory:'); createAdmin(db, { username: 'opsadmin', name: 'Operations Admin', password: 'Operations-Admin-Password' });
  server = http.createServer(createApp(db)); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/login', { body: { username: 'opsadmin', password: 'Operations-Admin-Password' } })).cookie;
  teacher = await makeAccount('teacher', 'Operations Teacher');
  studentA = await makeAccount('student', 'Operations Student A');
  studentB = await makeAccount('student', 'Operations Student B');
  await call('POST', '/api/courses', { cookie: admin, body: { code: 'OPS101', title: 'Academic Operations' } });
  const course = (await call('GET', '/api/courses', { cookie: teacher.cookie })).data.courses[0];
  classId = (await call('POST', '/api/classes', { cookie: teacher.cookie, body: { courseId: course.id, section: 'A', term: '2026 Odd', day: 'Mon', time: '09:00-10:00', room: 'Room 101', capacity: 10 } })).data.class.id;
});
after(() => { server.closeAllConnections(); server.close(); });

test('institutional timetable edits are admin-only and reject room/teacher conflicts', async () => {
  assert.equal((await call('PATCH', `/api/admin/classes/${classId}/timetable`, { cookie: teacher.cookie, body: { day: 'Tue', time: '10:00-11:00', room: 'Room 202' } })).status, 403);
  const ok = await call('PATCH', `/api/admin/classes/${classId}/timetable`, { cookie: admin, body: { day: 'Tue', time: '10:00-11:00', room: 'Room 202' } });
  assert.equal(ok.status, 200); assert.equal(ok.data.class.day, 'Tue'); assert.equal(ok.data.class.room, 'Room 202');
  await call('POST', '/api/courses', { cookie: admin, body: { code: 'OPS102', title: 'Conflict Course' } });
  const c2 = (await call('GET', '/api/courses', { cookie: teacher.cookie })).data.courses.find(x => x.code === 'OPS102');
  const other = await call('POST', '/api/classes', { cookie: teacher.cookie, body: { courseId: c2.id, section: 'B', term: '2026 Odd', day: 'Tue', time: '11:00-12:00', room: 'Room 303' } });
  assert.equal(other.status, 201);
  const conflict = await call('PATCH', `/api/admin/classes/${classId}/timetable`, { cookie: admin, body: { day: 'Tue', time: '10:30-11:30', room: 'Room 303' } });
  assert.equal(conflict.status, 409);
});

test('bulk enrolment supports dry-run, commits atomically, and rejects invalid rows', async () => {
  const path = `/api/admin/classes/${classId}/enrolments/bulk`;
  assert.equal((await call('POST', path, { cookie: teacher.cookie, body: { usernames: [studentA.username] } })).status, 403);
  const preview = await call('POST', path, { cookie: admin, body: { usernames: [studentA.username, studentB.username] } });
  assert.equal(preview.status, 200); assert.equal(preview.data.canCommit, true); assert.equal(preview.data.validCount, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM enrolments WHERE class_id=?').get(classId).n, 0);
  const committed = await call('POST', path, { cookie: admin, body: { usernames: [studentA.username, studentB.username], commit: true } });
  assert.equal(committed.status, 201); assert.equal(committed.data.enrolledCount, 2);
  const invalid = await call('POST', path, { cookie: admin, body: { usernames: [studentA.username, 'unknownuser'], commit: true } });
  assert.equal(invalid.status, 409); assert.equal(db.prepare('SELECT COUNT(*) n FROM enrolments WHERE class_id=?').get(classId).n, 2);
});

test('admin portal exposes timetable editor and preview-before-commit allocation controls', () => {
  const fs = require('node:fs'); const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../public/admin/app.js'), 'utf8');
  assert.match(html, /id="adminTimetableForm"/);
  assert.match(html, /id="adminBulkEnrolForm"/);
  assert.match(html, /id="bulkEnrolPreview"/);
  assert.match(js, /\/admin\/classes\/.*\/timetable/);
  assert.match(js, /\/enrolments\/bulk/);
  assert.match(js, /bulkEnrolPreviewState\?\.canCommit/);
});
