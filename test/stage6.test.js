'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');

const ADMIN = 'schedadmin', ADMIN_PW = 'Sched-Admin-1';
let server, base, db, adminC, T, T2, S, S2, X, classId, RECID;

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
// Dates for attendance: Mondays in the past and future, computed at run time.
function mondayAround(days) {
  const d = new Date(Date.now() + days * 864e5);
  d.setUTCHours(0, 0, 0, 0);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + (days < 0 ? -1 : 1));
  return d.toISOString().slice(0, 10);
}
const PAST_MON = mondayAround(-21), PAST_MON2 = mondayAround(-28);
const FUTURE_MON = mondayAround(14);
const nextDay = iso => new Date(new Date(iso + 'T00:00:00Z').getTime() + 864e5).toISOString().slice(0, 10);

before(async () => {
  db = openDb(':memory:');
  createAdmin(db, { username: ADMIN, name: 'Sched Admin', password: ADMIN_PW });
  server = http.createServer(createApp(db));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  adminC = (await call('POST', '/api/login', { body: { username: ADMIN, password: ADMIN_PW } })).cookie;
  T = await account('teacher', 'Ravi Kumar');
  T2 = await account('teacher', 'Meena Shah');
  S = await account('student', 'Anu Patel');
  S2 = await account('student', 'Bala Iyer');
  X = await account('student', 'Kiran Das');
  await call('POST', '/api/courses', { body: { code: 'CS601', title: 'Machine Learning' }, cookie: adminC });
  const courseId = (await call('GET', '/api/courses', { cookie: T.cookie })).data.courses[0].id;
  classId = (await call('POST', '/api/classes', {
    body: { courseId, section: 'A', term: '2026 Odd', day: 'Mon', time: '09:00-10:00', room: 'Hall 2' }, cookie: T.cookie,
  })).data.class.id;
  await call('POST', `/api/classes/${classId}/students`, { body: { username: S.username }, cookie: T.cookie });
  await call('POST', `/api/classes/${classId}/students`, { body: { username: S2.username }, cookie: T.cookie });
});
after(() => { server.closeAllConnections(); server.close(); });

test('timetable shows each role only its own classes', async () => {
  const week = c => call('GET', '/api/timetable', { cookie: c }).then(r => r.data.week);
  assert.equal((await week(T.cookie)).Mon.length, 1);
  assert.equal((await week(S.cookie)).Mon.length, 1);
  assert.equal((await week(T2.cookie)).Mon.length, 0);
  assert.equal((await week(X.cookie)).Mon.length, 0);
  assert.equal((await week(adminC)).Mon.length, 1);
});

test('attendance: only on the scheduled weekday, never in the future, only enrolled students, valid statuses', async () => {
  const path = `/api/classes/${classId}/attendance`;
  const ok = [{ username: S.username, status: 'present' }, { username: S2.username, status: 'late' }];
  assert.equal((await call('POST', path, { body: { date: FUTURE_MON, records: ok }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { date: nextDay(PAST_MON), records: ok }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { date: '2026-02-30', records: ok }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { date: PAST_MON, records: [{ username: X.username, status: 'present' }] }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { date: PAST_MON, records: [{ username: S.username, status: 'excused' }] }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { date: PAST_MON, records: ok }, cookie: T2.cookie })).status, 404);
  assert.equal((await call('POST', path, { body: { date: PAST_MON, records: ok }, cookie: S.cookie })).status, 403);
  assert.equal((await call('POST', path, { body: { date: PAST_MON, records: ok }, cookie: T.cookie })).status, 200);
});

test('attendance percentages and the minimum flag are computed; students see only their own', async () => {
  const path = `/api/classes/${classId}/attendance`;
  assert.equal((await call('POST', path, { body: { date: PAST_MON2, records: [{ username: S.username, status: 'absent' }, { username: S2.username, status: 'present' }] }, cookie: T.cookie })).status, 200);
  const reg = (await call('GET', path, { cookie: T.cookie })).data;
  assert.equal(reg.sessions.length, 2);
  const anu = reg.students.find(s => s.username === S.username);
  assert.equal(anu.percent, 50);
  assert.equal(anu.eligible, false);
  const bala = reg.students.find(s => s.username === S2.username);
  assert.equal(bala.percent, 100);
  assert.equal(bala.eligible, true);
  const mine = (await call('GET', '/api/student/attendance', { cookie: S.cookie })).data.classes[0];
  assert.equal(mine.total, 2);
  assert.equal(mine.percent, 50);
  assert.equal(mine.eligible, false);
  assert.equal((await call('GET', path, { cookie: S.cookie })).status, 403);
  assert.equal((await call('GET', path, { cookie: X.cookie })).status, 404);
});

test('recordings: https only; enrolled students watch; others get 404; owner deletes', async () => {
  const path = `/api/classes/${classId}/recordings`;
  assert.equal((await call('POST', path, { body: { title: 'Lecture 1', url: 'http://video.example/x' }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { title: 'Lecture 1', url: 'https://video.example/l1', recordedOn: '2026-02-30' }, cookie: T.cookie })).status, 400);
  assert.equal((await call('POST', path, { body: { title: 'Lecture 1', url: 'https://video.example/l1', recordedOn: PAST_MON }, cookie: S.cookie })).status, 403);
  assert.equal((await call('POST', path, { body: { title: 'Lecture 1', url: 'https://video.example/l1', recordedOn: PAST_MON }, cookie: T.cookie })).status, 201);
  const list = await call('GET', path, { cookie: S.cookie });
  assert.equal(list.status, 200);
  assert.equal(list.data.recordings.length, 1);
  RECID = list.data.recordings[0].id;
  assert.equal((await call('GET', path, { cookie: X.cookie })).status, 404);
  assert.equal((await call('GET', path, { cookie: T2.cookie })).status, 404);
  assert.equal((await call('DELETE', `/api/recordings/${RECID}`, { cookie: T2.cookie })).status, 404);
  assert.equal((await call('DELETE', `/api/recordings/${RECID}`, { cookie: T.cookie })).status, 200);
  assert.equal((await call('GET', path, { cookie: S.cookie })).data.recordings.length, 0);
});

test('audit log records attendance and recording actions; consoles include the new sections', async () => {
  const actions = (await call('GET', '/api/admin/audit', { cookie: adminC })).data.events.map(e => e.action);
  for (const a of ['mark_attendance', 'add_recording', 'delete_recording']) assert.ok(actions.includes(a), a);
  assert.match(await (await fetch(base + '/student/')).text(), /id="attendance"/);
  assert.match(await (await fetch(base + '/student/')).text(), /id="timetable"/);
  const t = await (await fetch(base + '/teacher/')).text();
  assert.match(t, /id="attendanceForm"/);
  assert.match(t, /id="recordingForm"/);
});
