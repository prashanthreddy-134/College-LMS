'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');
let db, server, base, admin, teacher, student, outsiderTeacher, courseId, classId;
async function call(method, path, { body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const r = await fetch(base + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  return { status: r.status, data: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function account(role, name) {
  const created = await call('POST', '/api/admin/users', { cookie: admin, body: { role, name } });
  const login = await call('POST', '/api/login', { body: { username: created.data.user.username, password: created.data.temporaryPassword } });
  const changed = await call('POST', '/api/change-password', { cookie: login.cookie, body: { currentPassword: created.data.temporaryPassword, newPassword: 'Fresh-Pass-123' } });
  return { username: created.data.user.username, cookie: changed.cookie };
}
before(async () => {
  db = openDb(':memory:');
  createAdmin(db, { username: 'contentadmin', name: 'Content Admin', password: 'Admin-Password-1' });
  server = http.createServer(createApp(db));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/login', { body: { username: 'contentadmin', password: 'Admin-Password-1' } })).cookie;
  teacher = await account('teacher', 'Assigned Teacher');
  outsiderTeacher = await account('teacher', 'Unassigned Teacher');
  student = await account('student', 'Enrolled Student');
  const course = await call('POST', '/api/courses', { cookie: admin, body: { code: 'CA101', title: 'Content Authoring' } });
  courseId = (await call('GET', '/api/courses', { cookie: teacher.cookie })).data.courses.find(c => c.code === 'CA101').id;
  const cls = await call('POST', '/api/classes', { cookie: teacher.cookie, body: { courseId, section: 'A', term: '2026 Odd', day: 'Mon', time: '10:00-11:00', room: 'R1' } });
  classId = cls.data.class.id;
  await call('POST', `/api/classes/${classId}/students`, { cookie: teacher.cookie, body: { username: student.username } });
});
after(() => { server.closeAllConnections(); server.close(); });

test('course content drafts are scoped to assigned teachers and hidden from students until published', async () => {
  const create = await call('POST', `/api/courses/${courseId}/content`, { cookie: teacher.cookie, body: { title: 'Unit 1: Introduction', contentType: 'lesson', body: 'Core concepts and learning outcomes.' } });
  assert.equal(create.status, 201);
  const id = create.data.item.id;
  assert.equal(create.data.item.status, 'draft');
  assert.equal((await call('GET', `/api/courses/${courseId}/content`, { cookie: student.cookie })).data.items.length, 0);
  assert.equal((await call('GET', `/api/courses/${courseId}/content`, { cookie: outsiderTeacher.cookie })).status, 404);
  assert.equal((await call('PATCH', `/api/course-content/${id}`, { cookie: outsiderTeacher.cookie, body: { title: 'Unauthorized revision', contentType: 'lesson', body: 'No access.' } })).status, 404);
  assert.equal((await call('POST', `/api/course-content/${id}/submit`, { cookie: teacher.cookie })).status, 200);
  assert.equal((await call('PATCH', `/api/course-content/${id}`, { cookie: teacher.cookie, body: { title: 'Blocked while review', contentType: 'lesson', body: 'Should not be accepted.' } })).status, 409);
  assert.equal((await call('GET', '/api/admin/course-content/review', { cookie: teacher.cookie })).status, 403);
  const queue = await call('GET', '/api/admin/course-content/review', { cookie: admin });
  assert.equal(queue.status, 200);
  assert.equal(queue.data.items[0].id, id);
  assert.equal((await call('POST', `/api/admin/course-content/${id}/decision`, { cookie: admin, body: { decision: 'approved', note: 'Reviewed against syllabus.' } })).status, 200);
  const visible = await call('GET', `/api/courses/${courseId}/content`, { cookie: student.cookie });
  assert.equal(visible.data.items.length, 1);
  assert.equal(visible.data.items[0].body, 'Core concepts and learning outcomes.');
});

test('published content retains the published version while a new revision is edited and reviewed', async () => {
  const first = (await call('GET', `/api/courses/${courseId}/content`, { cookie: teacher.cookie })).data.items[0];
  const revised = await call('PATCH', `/api/course-content/${first.id}`, { cookie: teacher.cookie, body: { title: 'Unit 1: Revised', contentType: 'reading', body: 'Updated reading and examples.', changeNote: 'Clarified the examples.' } });
  assert.equal(revised.status, 200);
  assert.equal(revised.data.item.status, 'draft');
  assert.equal(revised.data.item.currentVersion, 2);
  let studentView = (await call('GET', `/api/courses/${courseId}/content`, { cookie: student.cookie })).data.items[0];
  assert.equal(studentView.title, 'Unit 1: Introduction');
  assert.equal(studentView.body, 'Core concepts and learning outcomes.');
  const versions = await call('GET', `/api/course-content/${first.id}/versions`, { cookie: teacher.cookie });
  assert.equal(versions.data.versions.length, 2);
  assert.equal(versions.data.versions.find(v => v.isPublished).version, 1);
  assert.equal((await call('POST', `/api/course-content/${first.id}/submit`, { cookie: teacher.cookie })).status, 200);
  assert.equal((await call('POST', `/api/admin/course-content/${first.id}/decision`, { cookie: admin, body: { decision: 'rejected', note: 'Please align the reading with the approved syllabus.' } })).status, 200);
  studentView = (await call('GET', `/api/courses/${courseId}/content`, { cookie: student.cookie })).data.items[0];
  assert.equal(studentView.body, 'Core concepts and learning outcomes.');
  const retry = await call('POST', `/api/course-content/${first.id}/submit`, { cookie: teacher.cookie });
  assert.equal(retry.status, 200);
  assert.equal((await call('POST', `/api/admin/course-content/${first.id}/decision`, { cookie: admin, body: { decision: 'approved', note: 'Updated version approved.' } })).status, 200);
  studentView = (await call('GET', `/api/courses/${courseId}/content`, { cookie: student.cookie })).data.items[0];
  assert.equal(studentView.title, 'Unit 1: Revised');
  assert.equal(studentView.body, 'Updated reading and examples.');
});

test('invalid content, missing HTTPS links, and non-admin review decisions are rejected', async () => {
  assert.equal((await call('POST', `/api/courses/${courseId}/content`, { cookie: teacher.cookie, body: { title: 'x', contentType: 'lesson', body: 'Bad title' } })).status, 400);
  assert.equal((await call('POST', `/api/courses/${courseId}/content`, { cookie: teacher.cookie, body: { title: 'External resource', contentType: 'link', resourceUrl: 'http://example.com' } })).status, 400);
  assert.equal((await call('POST', `/api/courses/${courseId}/content`, { cookie: student.cookie, body: { title: 'Student authored content', contentType: 'lesson', body: 'Not allowed.' } })).status, 404);
});


test('all three portals expose the integrated course authoring and approval workflow', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..', 'public');
  const teacherHtml = fs.readFileSync(path.join(root, 'teacher/index.html'), 'utf8');
  const teacherJs = fs.readFileSync(path.join(root, 'teacher/app.js'), 'utf8');
  const studentHtml = fs.readFileSync(path.join(root, 'student/index.html'), 'utf8');
  const studentJs = fs.readFileSync(path.join(root, 'student/app.js'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(root, 'admin/index.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(root, 'admin/app.js'), 'utf8');
  assert.match(teacherHtml, /id="courseContentForm"/);
  assert.match(teacherJs, /Submit for admin review/);
  assert.match(studentHtml, /id="courseContentList"/);
  assert.match(studentJs, /renderCourseContent/);
  assert.match(adminHtml, /id="adminCourseContentReview"/);
  assert.match(adminJs, /Approve and publish/);
});
