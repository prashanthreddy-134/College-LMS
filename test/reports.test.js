'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');
let db, server, base, admin, teacher, student, classId;
async function call(method, path, { body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' }; if (cookie) headers.cookie = cookie;
  const response = await fetch(base + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  return { status: response.status, data: await response.text(), headers: response.headers, json() { return JSON.parse(this.data); } };
}
async function account(role, name) {
  const created = await call('POST', '/api/admin/users', { cookie: admin, body: { role, name } });
  const login = await call('POST', '/api/login', { body: { username: JSON.parse(created.data).user.username, password: JSON.parse(created.data).temporaryPassword } });
  const temp = JSON.parse(created.data).temporaryPassword;
  await call('POST', '/api/change-password', { cookie: login.headers.get('set-cookie').split(';')[0], body: { currentPassword: temp, newPassword: 'Report-Test-Password-123' } });
  const again = await call('POST', '/api/login', { body: { username: JSON.parse(created.data).user.username, password: 'Report-Test-Password-123' } });
  return { username: JSON.parse(created.data).user.username, cookie: again.headers.get('set-cookie').split(';')[0] };
}
before(async () => {
  db = openDb(':memory:'); createAdmin(db, { username: 'reportadmin', name: 'Report Admin', password: 'Report-Admin-Password-123' });
  server = http.createServer(createApp(db)); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/login', { body: { username: 'reportadmin', password: 'Report-Admin-Password-123' } })).headers.get('set-cookie').split(';')[0];
  teacher = await account('teacher', 'Report Teacher'); student = await account('student', 'Report Student');
  await call('POST', '/api/courses', { cookie: admin, body: { code: 'RPT101', title: 'Reporting Systems' } });
  const course = JSON.parse((await call('GET', '/api/courses', { cookie: teacher.cookie })).data).courses[0];
  classId = JSON.parse((await call('POST', '/api/classes', { cookie: teacher.cookie, body: { courseId: course.id, section: 'A', term: '2026 Odd', day: 'Mon', time: '09:00-10:00', room: 'Lab 1', capacity: 10 } })).data).class.id;
  await call('POST', `/api/classes/${classId}/students`, { cookie: teacher.cookie, body: { username: student.username } });
  await call('POST', `/api/classes/${classId}/grades`, { cookie: teacher.cookie, body: { username: student.username, category: 'internal', title: 'Internal Test', marks: 18, maxMarks: 20 } });
  db.prepare("INSERT INTO attendance(class_id,student_id,session_date,status,marked_by) VALUES(?,?,?,'present',?)").run(classId, db.prepare('SELECT id FROM users WHERE username=?').get(student.username).id, '2026-12-01', db.prepare('SELECT id FROM users WHERE username=?').get(teacher.username).id);
});
after(() => { server.closeAllConnections(); server.close(); });

test('admin academic summary returns aggregate metrics and validates date filters', async () => {
  const res = await call('GET', '/api/reports/academic-summary?from=2026-12-01&to=2026-12-31', { cookie: admin });
  assert.equal(res.status, 200); const body = res.json(); assert.equal(body.summary.students, 1); assert.equal(body.summary.attendanceRecords, 1); assert.equal(body.summary.attendancePercent, 100);
  assert.equal((await call('GET', '/api/reports/academic-summary?from=bad', { cookie: admin })).status, 400);
  assert.equal((await call('GET', '/api/reports/academic-summary', { cookie: teacher.cookie })).status, 403);
});

test('grade and attendance CSV exports are scoped to teacher-owned classes and safe for spreadsheets', async () => {
  const grades = await call('GET', '/api/reports/grades.csv', { cookie: teacher.cookie });
  assert.equal(grades.status, 200); assert.match(grades.headers.get('content-type'), /text\/csv/); assert.match(grades.data, /Internal Test/); assert.match(grades.data, /Report Student/);
  const attendance = await call('GET', '/api/reports/attendance.csv?from=2026-12-01', { cookie: teacher.cookie });
  assert.equal(attendance.status, 200); assert.match(attendance.data, /2026-12-01/); assert.match(attendance.data, /present/);
  assert.equal((await call('GET', '/api/reports/grades.csv', { cookie: student.cookie })).status, 403);
  const { csvCell } = require('../src/reports'); assert.equal(csvCell('=1+1'), "\"'=1+1\"");
});

test('Admin portal exposes date-filtered academic reporting and both CSV exports', () => {
  const fs = require('node:fs'); const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../public/admin/index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../public/admin/app.js'), 'utf8');
  assert.match(html, /id="adminReportForm"/);
  assert.match(html, /href="\/api\/reports\/grades\.csv"/);
  assert.match(html, /href="\/api\/reports\/attendance\.csv"/);
  assert.match(js, /renderAcademicReport/);
});
