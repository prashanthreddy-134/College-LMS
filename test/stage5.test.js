'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');

const ADMIN = 'assessadmin', ADMIN_PW = 'Assess-Admin-1';
let server, base, db, adminC, T, T2, S, X, classId, quizId, asgId;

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
  createAdmin(db, { username: ADMIN, name: 'Assess Admin', password: ADMIN_PW });
  server = http.createServer(createApp(db));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  adminC = (await call('POST', '/api/login', { body: { username: ADMIN, password: ADMIN_PW } })).cookie;
  T = await account('teacher', 'Ravi Kumar');
  T2 = await account('teacher', 'Meena Shah');
  S = await account('student', 'Anu Patel');
  X = await account('student', 'Kiran Das');
  await call('POST', '/api/courses', { body: { code: 'CS501', title: 'Compilers' }, cookie: adminC });
  const courseId = (await call('GET', '/api/courses', { cookie: T.cookie })).data.courses[0].id;
  classId = (await call('POST', '/api/classes', {
    body: { courseId, section: 'A', term: '2026 Odd', day: 'Thu', time: '14:00-15:00', room: 'Lab 4' }, cookie: T.cookie,
  })).data.class.id;
  await call('POST', `/api/classes/${classId}/students`, { body: { username: S.username }, cookie: T.cookie });
});
after(() => { server.closeAllConnections(); server.close(); });

const QUIZ_QS = [
  { text: '2 + 2 = ?', options: ['1', '2', '3', '4'], correct: 4 },
  { text: 'Capital of India?', options: ['Delhi', 'Mumbai', 'Chennai', 'Kolkata'], correct: 1 },
  { text: 'Default HTTP port?', options: ['21', '22', '80', '443'], correct: 3 },
];

test('teacher creates quizzes and assignments; invalid questions and dates are rejected', async () => {
  const path = `/api/classes/${classId}/assessments`;
  assert.equal((await call('POST', path, { body: { kind: 'quiz', title: 'Empty quiz', questions: [] }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { kind: 'quiz', title: 'Bad key', questions: [{ ...QUIZ_QS[0], correct: 5 }] }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { kind: 'quiz', title: 'Few opts', questions: [{ text: 'x?', options: ['a', 'b', 'c'], correct: 1 }] }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { kind: 'assignment', title: 'Bad date', dueDate: '2026-13-45' }, cookie: T.cookie })).status, 400);
  const q = await call('POST', path, { body: { kind: 'quiz', title: 'Week 1 quiz', questions: QUIZ_QS, maxMarks: 100 }, cookie: T.cookie });
  assert.equal(q.status, 201);
  quizId = q.data.assessment.id;
  const a = await call('POST', path, { body: { kind: 'assignment', title: 'Lab report', dueDate: '2000-01-01', maxMarks: 50 }, cookie: T.cookie });
  assert.equal(a.status, 201);
  asgId = a.data.assessment.id;
  assert.equal((await call('POST', path, { body: { kind: 'quiz', title: 'Hijack', questions: QUIZ_QS }, cookie: T2.cookie })).status, 404);
});

test('students see questions but never the answer key; outsiders get 404', async () => {
  const r = await call('GET', `/api/classes/${classId}/assessments`, { cookie: S.cookie });
  assert.equal(r.status, 200);
  assert.equal(JSON.stringify(r.data).includes('"correct"'), false);
  const quiz = r.data.assessments.find(a => a.id === quizId);
  assert.equal(quiz.questions.length, 3);
  assert.equal(quiz.mine.submitted, false);
  assert.equal((await call('GET', `/api/classes/${classId}/assessments`, { cookie: X.cookie })).status, 404);
});

test('quiz is graded on the server; validation and one-attempt rule hold', async () => {
  const path = `/api/assessments/${quizId}/submit`;
  assert.equal((await call('POST', path, { body: { answers: [1, 2] }, cookie: S.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { answers: [5, 1, 3] }, cookie: S.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { answers: [4, 1, 1] }, cookie: X.cookie })).status, 404);
  const ok = await call('POST', path, { body: { answers: [4, 1, 1] }, cookie: S.cookie });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.correct, 2);
  assert.equal(ok.data.score, 67);
  assert.equal((await call('POST', path, { body: { answers: [4, 1, 3] }, cookie: S.cookie })).status, 409);
  const mine = (await call('GET', `/api/classes/${classId}/assessments`, { cookie: S.cookie })).data.assessments.find(a => a.id === quizId);
  assert.equal(mine.mine.score, 67);
  assert.equal(mine.mine.graded, true);
});

test('teacher sees answer keys and submissions; others cannot', async () => {
  const all = (await call('GET', `/api/classes/${classId}/assessments`, { cookie: T.cookie })).data.assessments;
  assert.ok(JSON.stringify(all).includes('"correct"'));
  const subs = await call('GET', `/api/assessments/${quizId}/submissions`, { cookie: T.cookie });
  assert.equal(subs.status, 200);
  assert.equal(subs.data.submissions[0].score, 67);
  assert.equal((await call('GET', `/api/assessments/${quizId}/submissions`, { cookie: T2.cookie })).status, 404);
  assert.equal((await call('GET', `/api/assessments/${quizId}/submissions`, { cookie: S.cookie })).status, 403);
});

test('assignment: links must be https; late submissions are flagged; teacher grades; resubmission closes after grading', async () => {
  const path = `/api/assessments/${asgId}/submit`;
  assert.equal((await call('POST', path, { body: { answer: 'http://insecure.example/x' }, cookie: S.cookie })).status, 400);
  const first = await call('POST', path, { body: { answer: 'My lab report text' }, cookie: S.cookie });
  assert.equal(first.status, 200);
  assert.equal(first.data.late, true);
  assert.equal((await call('POST', path, { body: { answer: 'https://github.com/anu/lab' }, cookie: S.cookie })).status, 200);

  const sid = (await call('GET', `/api/assessments/${asgId}/submissions`, { cookie: T.cookie })).data.submissions[0].id;
  assert.equal((await call('POST', `/api/submissions/${sid}/grade`, { body: { score: 40 }, cookie: S.cookie })).status, 403);
  assert.equal((await call('POST', `/api/submissions/${sid}/grade`, { body: { score: 51 }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', `/api/submissions/${sid}/grade`, { body: { score: 40, feedback: 'Good structure' }, cookie: T.cookie })).status, 200);

  const mine = (await call('GET', `/api/classes/${classId}/assessments`, { cookie: S.cookie })).data.assessments.find(a => a.id === asgId);
  assert.equal(mine.mine.graded, true);
  assert.equal(mine.mine.score, 40);
  assert.equal(mine.mine.feedback, 'Good structure');
  assert.equal(mine.mine.late, true);
  assert.equal((await call('POST', path, { body: { answer: 'late retry' }, cookie: S.cookie })).status, 409);
  assert.equal((await call('POST', `/api/submissions/${sid}/grade`, { body: { score: 10 }, cookie: T.cookie })).status, 200);
});

test('quizzes cannot be graded by hand; owners delete assessments with their submissions', async () => {
  const qsid = (await call('GET', `/api/assessments/${quizId}/submissions`, { cookie: T.cookie })).data.submissions[0].id;
  assert.equal((await call('POST', `/api/submissions/${qsid}/grade`, { body: { score: 90 }, cookie: T.cookie })).status, 400);
  assert.equal((await call('DELETE', `/api/assessments/${quizId}`, { cookie: T2.cookie })).status, 404);
  assert.equal((await call('DELETE', `/api/assessments/${quizId}`, { cookie: T.cookie })).status, 200);
  const left = (await call('GET', `/api/classes/${classId}/assessments`, { cookie: T.cookie })).data.assessments;
  assert.equal(left.some(a => a.id === quizId), false);
});

test('audit log records assessment actions; consoles are served with strict headers', async () => {
  const actions = (await call('GET', '/api/admin/audit', { cookie: adminC })).data.events.map(e => e.action);
  for (const a of ['create_assessment', 'submit_quiz', 'submit_assignment', 'grade_submission', 'delete_assessment']) {
    assert.ok(actions.includes(a), a);
  }
  const s = await fetch(base + '/student/');
  assert.doesNotMatch(s.headers.get('content-security-policy'), /unsafe-inline/);
  assert.match(await s.text(), /id="assessList"/);
  assert.match(await (await fetch(base + '/teacher/')).text(), /id="assessForm"/);
});
