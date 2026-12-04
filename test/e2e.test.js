'use strict';
// End-to-end: one college term from provisioning to audit, through the public API only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');

const ADMIN = 'e2eadmin', ADMIN_PW = 'E2E-Admin-Pass-1';
let server, base, db, A, T, S1, S2, classId, quizId, asgId, subId, recId;

function call(method, p, { body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  return fetch(base + p, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
    .then(async r => ({ status: r.status, data: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] }));
}
async function account(role, name) {
  const c = await call('POST', '/api/admin/users', { body: { name, role }, cookie: A });
  const login = await call('POST', '/api/login', { body: { username: c.data.user.username, password: c.data.temporaryPassword } });
  const chg = await call('POST', '/api/change-password', {
    body: { currentPassword: c.data.temporaryPassword, newPassword: 'Fresh-Pass-123' }, cookie: login.cookie,
  });
  return { username: c.data.user.username, cookie: chg.cookie };
}
function mondayAround(days) {
  const d = new Date(Date.now() + days * 864e5);
  d.setUTCHours(0, 0, 0, 0);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + (days < 0 ? -1 : 1));
  return d.toISOString().slice(0, 10);
}
const PAST_MON = mondayAround(-21);

before(async () => {
  db = openDb(':memory:');
  createAdmin(db, { username: ADMIN, name: 'College Admin', password: ADMIN_PW });
  server = http.createServer(createApp(db));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('1. admin provisions the college: course, teacher and two students', async () => {
  A = (await call('POST', '/api/login', { body: { username: ADMIN, password: ADMIN_PW } })).cookie;
  assert.equal((await call('POST', '/api/courses', { body: { code: 'CS701', title: 'Distributed Systems' }, cookie: A })).status, 201);
  T = await account('teacher', 'Ravi Kumar');
  S1 = await account('student', 'Anu Patel');
  S2 = await account('student', 'Bala Iyer');
  assert.equal((await call('GET', '/api/me', { cookie: T.cookie })).data.user.role, 'teacher');
});

test('2. teacher creates the class and enrols the students', async () => {
  const courseId = (await call('GET', '/api/courses', { cookie: T.cookie })).data.courses[0].id;
  const c = await call('POST', '/api/classes', {
    body: { courseId, section: 'A', term: '2026 Odd', day: 'Mon', time: '09:00-10:00', room: 'Hall 3' }, cookie: T.cookie,
  });
  assert.equal(c.status, 201);
  classId = c.data.class.id;
  for (const s of [S1, S2]) {
    assert.equal((await call('POST', `/api/classes/${classId}/students`, { body: { username: s.username }, cookie: T.cookie })).status, 201);
  }
  assert.equal((await call('GET', '/api/student/dashboard', { cookie: S1.cookie })).data.classes.length, 1);
});

test('3. teacher publishes a module; student completes it; progress is visible', async () => {
  const m = await call('POST', `/api/classes/${classId}/modules`, {
    body: { title: 'Week 1: Consensus', body: 'Read chapter 3', link: 'https://example.edu/ch3' }, cookie: T.cookie,
  });
  assert.equal(m.status, 201);
  assert.equal((await call('POST', `/api/modules/${m.data.module.id}/complete`, { body: { done: true }, cookie: S1.cookie })).status, 200);
  assert.deepEqual((await call('GET', '/api/student/dashboard', { cookie: S1.cookie })).data.classes[0].modules, { total: 1, done: 1 });
  assert.deepEqual((await call('GET', '/api/student/dashboard', { cookie: S2.cookie })).data.classes[0].modules, { total: 1, done: 0 });
});

test('4. quiz is graded on the server; students see only their own result', async () => {
  const q = await call('POST', `/api/classes/${classId}/assessments`, {
    body: { kind: 'quiz', title: 'Quiz 1', maxMarks: 100, questions: [
      { text: 'Which trade-off does CAP describe?', options: ['Speed vs cost', 'Consistency vs availability', 'Storage vs memory', 'Latency vs throughput'], correct: 2 },
      { text: 'What does Paxos provide?', options: ['Sorting', 'Consensus', 'Rendering', 'Routing'], correct: 2 },
    ] },
    cookie: T.cookie,
  });
  assert.equal(q.status, 201);
  quizId = q.data.assessment.id;
  const pub = await call('GET', `/api/classes/${classId}/assessments`, { cookie: S1.cookie });
  assert.equal(JSON.stringify(pub.data).includes('"correct"'), false);
  assert.equal((await call('POST', `/api/assessments/${quizId}/submit`, { body: { answers: [2, 2] }, cookie: S1.cookie })).data.score, 100);
  assert.equal((await call('POST', `/api/assessments/${quizId}/submit`, { body: { answers: [1, 2] }, cookie: S2.cookie })).data.score, 50);
  assert.equal((await call('GET', `/api/assessments/${quizId}/submissions`, { cookie: S1.cookie })).status, 403);
  assert.equal((await call('GET', `/api/assessments/${quizId}/submissions`, { cookie: T.cookie })).data.submissions.length, 2);
});

test('5. late assignment is flagged, graded by the teacher, and only the student sees their grade', async () => {
  const a = await call('POST', `/api/classes/${classId}/assessments`, {
    body: { kind: 'assignment', title: 'Lab report', dueDate: '2000-01-01', maxMarks: 50 }, cookie: T.cookie,
  });
  asgId = a.data.assessment.id;
  const s = await call('POST', `/api/assessments/${asgId}/submit`, { body: { answer: 'https://github.com/bala/lab' }, cookie: S2.cookie });
  assert.equal(s.data.late, true);
  subId = (await call('GET', `/api/assessments/${asgId}/submissions`, { cookie: T.cookie })).data.submissions[0].id;
  assert.equal((await call('POST', `/api/submissions/${subId}/grade`, { body: { score: 45, feedback: 'Clear analysis' }, cookie: T.cookie })).status, 200);
  const mine = (await call('GET', `/api/classes/${classId}/assessments`, { cookie: S2.cookie })).data.assessments.find(x => x.id === asgId);
  assert.equal(mine.mine.score, 45);
  assert.equal(mine.mine.late, true);
  assert.equal(mine.mine.feedback, 'Clear analysis');
  const other = (await call('GET', `/api/classes/${classId}/assessments`, { cookie: S1.cookie })).data.assessments.find(x => x.id === asgId);
  assert.equal(other.mine.submitted, false);
});

test('6. timetable shows the slot; attendance is marked, computed and enforced', async () => {
  assert.equal((await call('GET', '/api/timetable', { cookie: S1.cookie })).data.week.Mon.length, 1);
  const att = `/api/classes/${classId}/attendance`;
  assert.equal((await call('POST', att, {
    body: { date: PAST_MON, records: [{ username: S1.username, status: 'present' }, { username: S2.username, status: 'absent' }] }, cookie: T.cookie,
  })).status, 200);
  assert.equal((await call('POST', att, { body: { date: PAST_MON, records: [] }, cookie: S1.cookie })).status, 403);
  const s2 = (await call('GET', '/api/student/attendance', { cookie: S2.cookie })).data.classes[0];
  assert.equal(s2.percent, 0);
  assert.equal(s2.eligible, false);
  assert.equal((await call('GET', '/api/student/attendance', { cookie: S1.cookie })).data.classes[0].percent, 100);
});

test('7. recording is published over https and visible to enrolled students only', async () => {
  assert.equal((await call('POST', `/api/classes/${classId}/recordings`, {
    body: { title: 'Lecture 1 recording', url: 'https://video.example.edu/l1', recordedOn: PAST_MON }, cookie: T.cookie,
  })).status, 201);
  const list = (await call('GET', `/api/classes/${classId}/recordings`, { cookie: S2.cookie })).data.recordings;
  assert.equal(list.length, 1);
  recId = list[0].id;
  const outsider = await account('student', 'Outsider Student');
  assert.equal((await call('GET', `/api/classes/${classId}/recordings`, { cookie: outsider.cookie })).status, 404);
});

test('8. disabling a student or resetting a teacher takes effect immediately', async () => {
  assert.equal((await call('POST', `/api/admin/users/${S2.username}/disable`, { body: { disabled: true }, cookie: A })).status, 200);
  assert.equal((await call('GET', '/api/student/dashboard', { cookie: S2.cookie })).status, 401);
  assert.equal((await call('GET', '/api/student/dashboard', { cookie: S1.cookie })).status, 200);
  const reset = await call('POST', `/api/admin/users/${T.username}/reset`, { body: {}, cookie: A });
  assert.equal((await call('GET', `/api/classes/${classId}`, { cookie: T.cookie })).status, 401);
  const again = await call('POST', '/api/login', { body: { username: T.username, password: reset.data.temporaryPassword } });
  assert.equal(again.data.user.mustChange, true);
});

test('9. logout ends the session', async () => {
  assert.equal((await call('POST', '/api/logout', { body: {}, cookie: S1.cookie })).status, 200);
  assert.equal((await call('GET', '/api/student/dashboard', { cookie: S1.cookie })).status, 401);
});

test('10. the audit trail covers the whole journey', async () => {
  const actions = (await call('GET', '/api/admin/audit', { cookie: A })).data.events.map(e => e.action);
  for (const a of ['create_course', 'create_user', 'create_class', 'enrol', 'add_module', 'complete_module',
    'create_assessment', 'submit_quiz', 'submit_assignment', 'grade_submission', 'mark_attendance',
    'add_recording', 'disable_user', 'reset_password', 'login', 'logout']) {
    assert.ok(actions.includes(a), a);
  }
});
