'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');

const ADMIN = 'secadmin', ADMIN_PW = 'Sec-Admin-Pass-1';
const ROOT = path.join(__dirname, '..');
let server, base, db, adminC, T, S, classId, courseId;

function call(method, p, { body, cookie, raw, type = 'application/json', h = {}, b = base } = {}) {
  const headers = { ...h };
  if (cookie) headers.cookie = cookie;
  let payload;
  if (raw !== undefined) { payload = raw; headers['content-type'] = type; }
  else if (method !== 'GET') { payload = JSON.stringify(body ?? {}); headers['content-type'] = 'application/json'; }
  return fetch(b + p, { method, headers, body: payload }).then(async r => {
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, headers: r.headers, text, data, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  });
}
async function account(role, name) {
  const c = await call('POST', '/api/admin/users', { body: { name, role }, cookie: adminC });
  const login = await call('POST', '/api/login', { body: { username: c.data.user.username, password: c.data.temporaryPassword } });
  const chg = await call('POST', '/api/change-password', {
    body: { currentPassword: c.data.temporaryPassword, newPassword: 'Fresh-Pass-123' }, cookie: login.cookie,
  });
  return { username: c.data.user.username, cookie: chg.cookie };
}
const listen = srv => new Promise(r => srv.listen(0, '127.0.0.1', r));
const urlOf = srv => `http://127.0.0.1:${srv.address().port}`;

// Every API route the server exposes. Anonymous callers must be refused on all of them.
const ROUTES = [
  ['GET', '/api/me'], ['POST', '/api/change-password'], ['GET', '/api/admin/users'], ['POST', '/api/admin/users'],
  ['POST', '/api/admin/users/abcdef/reset'], ['POST', '/api/admin/users/abcdef/disable'], ['GET', '/api/admin/audit'],
  ['GET', '/api/courses'], ['POST', '/api/courses'], ['GET', '/api/classes'], ['POST', '/api/classes'],
  ['GET', '/api/classes/1'], ['DELETE', '/api/classes/1'], ['POST', '/api/classes/1/students'],
  ['DELETE', '/api/classes/1/students/abcdef'], ['GET', '/api/student/dashboard'],
  ['POST', '/api/student/ai/chat'],
  ['GET', '/api/classes/1/modules'], ['POST', '/api/classes/1/modules'], ['DELETE', '/api/modules/1'],
  ['POST', '/api/modules/1/complete'], ['GET', '/api/classes/1/assessments'], ['POST', '/api/classes/1/assessments'],
  ['DELETE', '/api/assessments/1'], ['GET', '/api/assessments/1/submissions'], ['POST', '/api/assessments/1/submit'],
  ['POST', '/api/submissions/1/grade'], ['GET', '/api/timetable'], ['GET', '/api/student/attendance'],
  ['GET', '/api/classes/1/attendance'], ['POST', '/api/classes/1/attendance'], ['GET', '/api/classes/1/recordings'],
  ['POST', '/api/classes/1/recordings'], ['DELETE', '/api/recordings/1'],
];

before(async () => {
  db = openDb(':memory:');
  createAdmin(db, { username: ADMIN, name: 'Sec Admin', password: ADMIN_PW });
  server = http.createServer(createApp(db));
  await listen(server);
  base = urlOf(server);
  adminC = (await call('POST', '/api/login', { body: { username: ADMIN, password: ADMIN_PW } })).cookie;
  await call('POST', '/api/courses', { body: { code: 'SEC101', title: 'Secure Systems' }, cookie: adminC });
  courseId = (await call('GET', '/api/courses', { cookie: adminC })).data.courses[0].id;
  T = await account('teacher', 'Ravi Kumar');
  S = await account('student', 'Anu Patel');
  classId = (await call('POST', '/api/classes', {
    body: { courseId, section: 'A', term: '2026 Odd', day: 'Mon', time: '09:00-10:00', room: 'Lab 1' }, cookie: T.cookie,
  })).data.class.id;
  await call('POST', `/api/classes/${classId}/students`, { body: { username: S.username }, cookie: T.cookie });
});
after(() => { server.closeAllConnections(); server.close(); });

test('every API route refuses anonymous callers and forged session cookies', async () => {
  for (const [method, p] of ROUTES) {
    const opt = method === 'GET' ? {} : { body: {} };
    assert.equal((await call(method, p, opt)).status, 401, `${method} ${p} anonymous`);
    assert.equal((await call(method, p, { ...opt, cookie: 'bce_sid=' + 'A'.repeat(43) })).status, 401, `${method} ${p} forged`);
  }
});

test('form posts without a JSON content type are refused before authentication', async () => {
  for (const [method, p] of ROUTES.filter(([m]) => m !== 'GET')) {
    const r = await call(method, p, { raw: 'a=b', type: 'application/x-www-form-urlencoded' });
    assert.equal(r.status, 415, `${method} ${p}`);
  }
});

test('students are refused admin and staff routes', async () => {
  const c = S.cookie;
  assert.equal((await call('GET', '/api/admin/users', { cookie: c })).status, 403);
  assert.equal((await call('POST', '/api/admin/users', { body: { name: 'Hacker Name', role: 'student' }, cookie: c })).status, 403);
  assert.equal((await call('GET', '/api/admin/audit', { cookie: c })).status, 403);
  assert.equal((await call('POST', '/api/courses', { body: { code: 'HAX1', title: 'Hacked course' }, cookie: c })).status, 403);
  assert.equal((await call('GET', '/api/classes', { cookie: c })).status, 403);
  assert.equal((await call('GET', `/api/classes/${classId}/attendance`, { cookie: c })).status, 403);
  assert.equal((await call('POST', `/api/classes/${classId}/attendance`, { body: { date: '2000-01-03', records: [] }, cookie: c })).status, 403);
});

test('mass assignment and privilege escalation are blocked', async () => {
  assert.equal((await call('POST', '/api/admin/users', { body: { name: 'Role Hacker', role: 'admin' }, cookie: adminC })).status, 400);
  const c = await call('POST', '/api/admin/users', {
    body: { name: 'Mass Assign', role: 'student', pw_hash: 'x', must_change: 0, disabled: 0, id: 1, username: 'admin' }, cookie: adminC,
  });
  assert.equal(c.status, 201);
  assert.notEqual(c.data.user.username, 'admin');
  assert.equal(c.data.user.mustChange, true);
  assert.equal((await call('POST', '/api/login', { body: { username: c.data.user.username, password: 'x' } })).status, 401);
  const r = await call('POST', '/api/login', { body: { username: c.data.user.username, password: c.data.temporaryPassword } });
  assert.equal(r.data.user.role, 'student');
  assert.equal(r.data.user.mustChange, true);
});

test('SQL injection payloads never bypass login, change data, or cause a server error', async () => {
  const before = (await call('GET', '/api/admin/users', { cookie: adminC })).data.users.length;
  for (const u of ["' OR '1'='1", "admin' --", "x'); DROP TABLE users; --"]) {
    const r = await call('POST', '/api/login', { body: { username: u, password: 'anything-here' } });
    assert.ok([400, 401].includes(r.status), `login ${u} -> ${r.status}`);
    assert.equal(r.cookie, '');
  }
  assert.equal((await call('POST', '/api/courses', { body: { code: "CS1';DROP TABLE users;--", title: 'Injected' }, cookie: adminC })).status, 400);
  assert.equal((await call('POST', '/api/classes', {
    body: { courseId, section: "A' OR '1'='1", term: '2026 Odd', day: 'Mon', time: '09:00-10:00', room: 'L1' }, cookie: T.cookie,
  })).status, 400);
  const m = await call('POST', `/api/classes/${classId}/modules`, { body: { title: "Week 1' OR '1'='1" }, cookie: T.cookie });
  assert.ok(m.status === 201 || m.status === 400, `module ${m.status}`);
  const after = (await call('GET', '/api/admin/users', { cookie: adminC })).data.users.length;
  assert.ok(after >= before, 'users table must survive');
});

test('stored markup is returned as inert JSON and the consoles never use HTML sinks or browser storage', async () => {
  const body = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  assert.equal((await call('POST', `/api/classes/${classId}/modules`, { body: { title: 'Safe Title', body }, cookie: T.cookie })).status, 201);
  const r = await call('GET', `/api/classes/${classId}/modules`, { cookie: S.cookie });
  assert.match(r.headers.get('content-type'), /application\/json/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(r.data.modules.some(m => m.body === body));
  for (const f of ['admin', 'teacher', 'student']) {
    const js = fs.readFileSync(path.join(ROOT, 'public', f, 'app.js'), 'utf8');
    assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/, f);
    assert.doesNotMatch(js, /localStorage|sessionStorage/, f);
  }
});

test('oversized, malformed and wrong-type bodies get clean 4xx errors with no internals', async () => {
  const big = await call('POST', '/api/login', { raw: JSON.stringify({ username: 'a'.repeat(20000) }), type: 'application/json' });
  assert.equal(big.status, 413);
  const junk = await call('POST', '/api/login', { raw: '{not json', type: 'application/json' });
  assert.equal(junk.status, 400);
  for (const r of [big, junk]) assert.doesNotMatch(r.text, /node:|\n\s+at |Error:|\/home\//);
});

test('fuzzing: no input makes the server fail or leak internals', async () => {
  const endpoints = [
    ['POST', '/api/admin/users'], ['POST', '/api/courses'], ['POST', '/api/classes'],
    ['POST', `/api/classes/${classId}/modules`], ['POST', `/api/classes/${classId}/assessments`],
    ['POST', `/api/classes/${classId}/attendance`], ['POST', `/api/classes/${classId}/recordings`],
    ['POST', '/api/change-password'], ['POST', '/api/assessments/1/submit'], ['POST', '/api/submissions/1/grade'],
    ['POST', `/api/classes/${classId}/students`],
  ];
  const payloads = [null, 42, 'text', [], [1, 2], { a: { b: { c: [] } } }, { x: 'A'.repeat(4000) },
    { title: ['x'], courseId: '1', date: {}, records: 'bad', answers: [[]], score: '9', username: null }];
  for (const [method, p] of endpoints) {
    for (const body of payloads) {
      const r = await call(method, p, { raw: JSON.stringify(body), cookie: adminC });
      assert.ok(r.status < 500, `${p} ${JSON.stringify(body).slice(0, 40)} -> ${r.status}`);
      assert.doesNotMatch(r.text, /node:|\n\s+at /);
    }
  }
});

test('session cookies are HttpOnly, SameSite=Strict, server-side and revocable', async () => {
  const l = await call('POST', '/api/login', { body: { username: ADMIN, password: ADMIN_PW } });
  const sc = l.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /SameSite=Strict/);
  assert.match(sc, /Path=\//);
  assert.doesNotMatch(sc, /Secure/);
  assert.equal((await call('POST', '/api/logout', { body: {}, cookie: l.cookie })).status, 200);
  assert.equal((await call('GET', '/api/me', { cookie: l.cookie })).status, 401);
});

test('production mode adds the Secure flag to session cookies', async () => {
  const srv = http.createServer(createApp(db, { secureCookies: true }));
  await listen(srv);
  const r = await call('POST', '/api/login', { body: { username: ADMIN, password: ADMIN_PW }, b: urlOf(srv) });
  srv.closeAllConnections();
  srv.close();
  assert.match(r.headers.get('set-cookie'), /Secure/);
});

test('expired sessions are rejected and pruned on the next sign-in', async () => {
  const u = await account('student', 'Expiry Test');
  db.prepare('UPDATE sessions SET expires_at = 0 WHERE user_id = (SELECT id FROM users WHERE username = ?)').run(u.username);
  assert.equal((await call('GET', '/api/me', { cookie: u.cookie })).status, 401);
  await call('POST', '/api/login', { body: { username: ADMIN, password: ADMIN_PW } });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE expires_at < ?').get(Date.now()).n, 0);
});

test('accounts that must change their password can reach only me, change-password and logout', async () => {
  const c = await call('POST', '/api/admin/users', { body: { name: 'Gate Test', role: 'teacher' }, cookie: adminC });
  const l = await call('POST', '/api/login', { body: { username: c.data.user.username, password: c.data.temporaryPassword } });
  for (const p of ['/api/classes', '/api/timetable', '/api/admin/users', '/api/student/dashboard', '/api/courses']) {
    const r = await call('GET', p, { cookie: l.cookie });
    assert.equal(r.status, 403, p);
    assert.equal(r.data.error, 'Change your temporary password first', p);
  }
  assert.equal((await call('GET', '/api/me', { cookie: l.cookie })).status, 200);
});

test('every response carries the security headers; consoles keep a strict CSP', async () => {
  for (const p of ['/api/me', '/admin/', '/teacher/', '/student/']) {
    const r = await call('GET', p);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', p);
    assert.equal(r.headers.get('x-frame-options'), 'DENY', p);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer', p);
    assert.match(r.headers.get('strict-transport-security') || '', /max-age=\d+/, p);
    const csp = r.headers.get('content-security-policy');
    assert.ok(csp && !/unsafe-inline|unsafe-eval/.test(csp), p);
  }
});

test('static checks: SQL is parameterised and no secrets are written into the code', () => {
  const src = fs.readdirSync(path.join(ROOT, 'src')).map(f => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8'));
  for (const s of src) {
    assert.doesNotMatch(s, /prepare\(\s*`[^`]*\$\{/);
    assert.doesNotMatch(s, /exec\(\s*`[^`]*\$\{/);
  }
  const files = [...src, ...fs.readdirSync(path.join(ROOT, 'public'), { recursive: true })
    .filter(f => /\.(js|html)$/.test(f)).map(f => fs.readFileSync(path.join(ROOT, 'public', f), 'utf8'))];
  for (const s of files) {
    assert.doesNotMatch(s, /(api[_-]?key|secret|passw(or)?d|token)\s*[:=]\s*['"][^'"\s]{6,}['"]/i);
  }
});

test('a per-IP request budget stops bursts', async () => {
  const srv = http.createServer(createApp(db, { apiRateMax: 25 }));
  await listen(srv);
  let blocked = 0;
  for (let i = 0; i < 40; i++) if ((await call('GET', '/api/me', { b: urlOf(srv) })).status === 429) blocked++;
  srv.closeAllConnections();
  srv.close();
  assert.equal(blocked, 15);
});

test('spoofed X-Forwarded-For cannot dodge the login limit without a trusted proxy', async () => {
  // Runs last: it deliberately exhausts the per-IP login budget for this test process.
  let locked = false;
  for (let i = 0; i < 40 && !locked; i++) {
    const r = await call('POST', '/api/login', {
      body: { username: 'nobody' + i, password: 'wrong-pass-1' }, h: { 'x-forwarded-for': '10.0.0.' + i },
    });
    if (r.status === 429) locked = true;
  }
  assert.equal(locked, true);
});
