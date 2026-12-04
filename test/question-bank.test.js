'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');
let db, server, base, admin, teacher, student, outsider, classId;
async function call(method, path, { body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' }; if (cookie) headers.cookie = cookie;
  const r = await fetch(base + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  return { status: r.status, data: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function account(role, name) {
  const made = await call('POST', '/api/admin/users', { cookie: admin, body: { role, name } });
  const login = await call('POST', '/api/login', { body: { username: made.data.user.username, password: made.data.temporaryPassword } });
  const changed = await call('POST', '/api/change-password', { cookie: login.cookie, body: { currentPassword: made.data.temporaryPassword, newPassword: 'Fresh-Pass-123' } });
  return { username: made.data.user.username, cookie: changed.cookie };
}
before(async () => {
  db = openDb(':memory:'); createAdmin(db, { username: 'qbankadmin', name: 'Question Bank Admin', password: 'Admin-Password-1' });
  server = http.createServer(createApp(db)); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/login', { body: { username: 'qbankadmin', password: 'Admin-Password-1' } })).cookie;
  teacher = await account('teacher', 'Assigned Teacher'); student = await account('student', 'Student'); outsider = await account('teacher', 'Other Teacher');
  const course = await call('POST', '/api/courses', { cookie: admin, body: { code: 'QB101', title: 'Question Bank' } });
  const courseId = (await call('GET', '/api/courses', { cookie: teacher.cookie })).data.courses.find(c => c.code === 'QB101').id;
  classId = (await call('POST', '/api/classes', { cookie: teacher.cookie, body: { courseId, section: 'A', term: '2026', day: 'Mon', time: '10:00-11:00', room: 'Q1' } })).data.class.id;
  await call('POST', `/api/classes/${classId}/students`, { cookie: teacher.cookie, body: { username: student.username } });
});
after(() => { server.closeAllConnections(); server.close(); });

test('question bank enforces assigned teacher scope, validates metadata and supports archive instead of destructive delete', async () => {
  const payload = { questionType: 'mcq', prompt: 'Which protocol provides reliable ordered delivery?', options: ['UDP', 'TCP', 'IP'], correctIndex: 1, marks: 2, topic: 'Networking', difficulty: 'medium', learningOutcome: 'Compare transport protocols', tags: ['Networks', 'Transport'] };
  assert.equal((await call('POST', `/api/classes/${classId}/question-bank`, { cookie: student.cookie, body: payload })).status, 404);
  assert.equal((await call('POST', `/api/classes/${classId}/question-bank`, { cookie: outsider.cookie, body: payload })).status, 404);
  assert.equal((await call('POST', `/api/classes/${classId}/question-bank`, { cookie: teacher.cookie, body: { ...payload, correctIndex: 9 } })).status, 400);
  const created = await call('POST', `/api/classes/${classId}/question-bank`, { cookie: teacher.cookie, body: payload });
  assert.equal(created.status, 201); assert.equal(created.data.question.correctIndex, 1); assert.deepEqual(created.data.question.tags, ['networks', 'transport']);
  const id = created.data.question.id;
  assert.equal((await call('GET', `/api/classes/${classId}/question-bank`, { cookie: student.cookie })).status, 404);
  const updated = await call('PATCH', `/api/question-bank/${id}`, { cookie: teacher.cookie, body: { ...payload, prompt: 'Which transport protocol provides reliable ordered delivery?', difficulty: 'hard' } });
  assert.equal(updated.status, 200); assert.equal(updated.data.question.difficulty, 'hard');
  assert.equal((await call('DELETE', `/api/question-bank/${id}`, { cookie: teacher.cookie })).status, 200);
  assert.equal((await call('PATCH', `/api/question-bank/${id}`, { cookie: teacher.cookie, body: payload })).status, 409);
  const listed = await call('GET', `/api/classes/${classId}/question-bank`, { cookie: teacher.cookie });
  assert.equal(listed.status, 200); assert.equal(listed.data.questions.find(q => q.id === id).archived, true);
});

test('question bank accepts descriptive questions without exposing a fictitious answer key', async () => {
  const created = await call('POST', `/api/classes/${classId}/question-bank`, { cookie: teacher.cookie, body: { questionType: 'descriptive', prompt: 'Explain normalization and its purpose.', marks: 10, topic: 'Database design', difficulty: 'easy' } });
  assert.equal(created.status, 201); assert.equal(created.data.question.options.length, 0); assert.equal(created.data.question.correctIndex, null);
});

test('teacher portal exposes accessible question-bank authoring and archive controls', () => {
  const fs = require('node:fs'); const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../public/teacher/index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../public/teacher/app.js'), 'utf8');
  assert.match(html, /id="questionBankForm"/); assert.match(html, /name="learningOutcome"/);
  assert.match(html, /id="questionBankList"/); assert.match(html, /id="examForm"/); assert.match(html, /id="examList"/); assert.match(js, /loadQuestionBank/); assert.match(js, /loadExams/);
  assert.match(js, /Archive question/); assert.match(js, /textContent/);
});

test('exam builder creates exams from active class question-bank items and keeps answer keys private', async () => {
  const mcq = await call('POST', `/api/classes/${classId}/question-bank`, { cookie: teacher.cookie, body: {
    questionType: 'mcq', prompt: 'Which layer routes IP packets?', options: ['Application', 'Network', 'Transport'], correctIndex: 1,
    marks: 2, topic: 'Networking', difficulty: 'medium', learningOutcome: 'Explain packet routing'
  } });
  const descriptive = await call('POST', `/api/classes/${classId}/question-bank`, { cookie: teacher.cookie, body: {
    questionType: 'descriptive', prompt: 'Explain how TCP establishes a connection.', marks: 5, topic: 'Networking', difficulty: 'hard'
  } });
  assert.equal(mcq.status, 201); assert.equal(descriptive.status, 201);
  const schedule = { title: 'Question-bank exam', instructions: 'Answer carefully',
    opensAt: new Date(Date.now() - 60_000).toISOString(), closesAt: new Date(Date.now() + 3_600_000).toISOString(),
    durationMinutes: 30, maxAttempts: 1, published: true,
    questionBankIds: [mcq.data.question.id, descriptive.data.question.id] };
  const created = await call('POST', `/api/classes/${classId}/exams`, { cookie: teacher.cookie, body: schedule });
  assert.equal(created.status, 201);
  const studentExams = await call('GET', `/api/classes/${classId}/exams`, { cookie: student.cookie });
  assert.equal(studentExams.status, 200);
  const exam = studentExams.data.exams.find(x => x.title === 'Question-bank exam');
  assert.ok(exam); assert.equal(exam.questionCount, 2);
  const started = await call('POST', `/api/exams/${exam.id}/start`, { cookie: student.cookie });
  assert.equal(started.status, 201);
  assert.equal(JSON.stringify(started.data).includes('correct'), false);
  assert.equal(started.data.questions.length, 2);
  const archived = await call('DELETE', `/api/question-bank/${descriptive.data.question.id}`, { cookie: teacher.cookie });
  assert.equal(archived.status, 200);
  const rejected = await call('POST', `/api/classes/${classId}/exams`, { cookie: teacher.cookie, body: {
    ...schedule, title: 'Should reject archived question', questionBankIds: [descriptive.data.question.id]
  } });
  assert.equal(rejected.status, 400);
});

test('exam management listing includes teacher drafts while students cannot see unpublished exams', async () => {
  const question = await call('POST', `/api/classes/${classId}/question-bank`, { cookie: teacher.cookie, body: {
    questionType: 'descriptive', prompt: 'Describe a transaction isolation level.', marks: 4
  } });
  const created = await call('POST', `/api/classes/${classId}/exams`, { cookie: teacher.cookie, body: {
    title: 'Draft exam', opensAt: new Date(Date.now() - 60_000).toISOString(),
    closesAt: new Date(Date.now() + 3_600_000).toISOString(), durationMinutes: 20,
    questionBankIds: [question.data.question.id], published: false
  } });
  assert.equal(created.status, 201);
  const staffList = await call('GET', `/api/classes/${classId}/exams`, { cookie: teacher.cookie });
  assert.ok(staffList.data.exams.some(x => x.title === 'Draft exam' && x.status === 'draft'));
  const studentList = await call('GET', `/api/classes/${classId}/exams`, { cookie: student.cookie });
  assert.equal(studentList.data.exams.some(x => x.title === 'Draft exam'), false);
  assert.equal((await call('PATCH', `/api/exams/${created.data.exam.id}`, { cookie: outsider.cookie, body: { published: true } })).status, 404);
  assert.equal((await call('PATCH', `/api/exams/${created.data.exam.id}`, { cookie: teacher.cookie, body: { published: true } })).status, 200);
  const publishedList = await call('GET', `/api/classes/${classId}/exams`, { cookie: student.cookie });
  const publishedExam = publishedList.data.exams.find(x => x.title === 'Draft exam');
  assert.ok(publishedExam);
  const started = await call('POST', `/api/exams/${publishedExam.id}/start`, { cookie: student.cookie });
  assert.equal(started.status, 201);
  assert.equal((await call('PATCH', `/api/exams/${publishedExam.id}`, { cookie: teacher.cookie, body: { published: false } })).status, 409);
});
