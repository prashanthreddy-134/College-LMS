'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');
const { totpCode, verifyTotp, base32Encode, base32Decode, encryptSecret, decryptSecret } = require('../src/totp');
const { checkConfig } = require('../src/config');

const KEY = 'test-totp-key-that-is-long-enough-123';
const PW = 'Mfa-Admin-Pass-1';
let server, base, db, secret, adminC, enrolCode;

function call(method, p, { body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  return fetch(base + p, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
    .then(async r => ({ status: r.status, data: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] }));
}

test('TOTP matches the RFC 6238 test vectors (SHA-1, 8 digits)', () => {
  const key = Buffer.from('12345678901234567890');
  assert.equal(totpCode(key, 59000, 8), '94287082');
  assert.equal(totpCode(key, 1111111109000, 8), '07081804');
});

test('verification accepts a current code once and never replays it', () => {
  const s = base32Encode(crypto.randomBytes(20));
  const now = Date.now();
  const code = totpCode(base32Decode(s), now, 6);
  const step = verifyTotp(s, code, 0, now);
  assert.ok(step > 0);
  assert.equal(verifyTotp(s, code, step, now), null, 'replay must fail');
  const wrong = code === '000000' ? '111111' : '000000';
  assert.equal(verifyTotp(s, wrong, 0, now), null, 'a wrong code must be refused');
});

test('secrets round-trip through base32 and are encrypted at rest with the key', () => {
  const raw = crypto.randomBytes(20);
  assert.deepEqual(base32Decode(base32Encode(raw)), raw);
  const enc = encryptSecret('JBSWY3DPEHPK3PXP', KEY);
  assert.notEqual(enc, 'JBSWY3DPEHPK3PXP');
  assert.equal(decryptSecret(enc, KEY), 'JBSWY3DPEHPK3PXP');
  assert.throws(() => decryptSecret(enc, 'another-key-that-is-long-enough-456'));
});

test('configuration refuses production without a strong TOTP key', () => {
  assert.ok(checkConfig({ NODE_ENV: 'production' }).some(e => /TOTP_KEY/.test(e)));
  assert.ok(checkConfig({ NODE_ENV: 'production', TOTP_KEY: 'short' }).some(e => /TOTP_KEY/.test(e)));
  assert.deepEqual(checkConfig({ NODE_ENV: 'production', TOTP_KEY: KEY, LMS_DOMAIN: 'lms.example.edu', STORAGE_ENDPOINT: 'https://account.r2.cloudflarestorage.com', STORAGE_BUCKET: 'bce-private', STORAGE_ACCESS_KEY_ID: 'test-id', STORAGE_SECRET_ACCESS_KEY: 'test-secret' }), []);
  assert.ok(checkConfig({ API_RATE_MAX: '-1' }).length > 0);
});

before(async () => {
  db = openDb(':memory:');
  createAdmin(db, { username: 'mfaadmin', name: 'MFA Admin', password: PW });
  server = http.createServer(createApp(db, { requireMfa: true, totpKey: KEY }));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('a password alone never opens a session; enrolment completes the first sign-in', async () => {
  const l = await call('POST', '/api/login', { body: { username: 'mfaadmin', password: PW } });
  assert.equal(l.status, 200);
  assert.equal(l.data.mfa, 'enroll');
  assert.equal(l.cookie, '');
  const setup = await call('POST', '/api/login/mfa/setup', { body: { mfaToken: l.data.mfaToken } });
  assert.equal(setup.status, 200);
  assert.match(setup.data.uri, /^otpauth:\/\/totp\/BCE%20LMS:mfaadmin\?secret=/);
  secret = setup.data.secret;
  enrolCode = totpCode(base32Decode(secret), Date.now(), 6);
  const done = await call('POST', '/api/login/mfa', { body: { mfaToken: l.data.mfaToken, code: enrolCode } });
  assert.equal(done.status, 200);
  assert.ok(done.cookie.startsWith('bce_sid='));
  adminC = done.cookie;
  assert.equal((await call('GET', '/api/me', { cookie: adminC })).status, 200);
  const stored = db.prepare('SELECT totp_secret FROM users WHERE username = ?').get('mfaadmin').totp_secret;
  assert.notEqual(stored, secret, 'secret must not be stored in plain text');
  assert.equal(stored.includes(secret), false);
});

test('after enrolment, the enrolment code cannot be replayed and the token is single-use', async () => {
  const l = await call('POST', '/api/login', { body: { username: 'mfaadmin', password: PW } });
  assert.equal(l.data.mfa, 'verify');
  assert.equal((await call('POST', '/api/login/mfa', { body: { mfaToken: l.data.mfaToken, code: enrolCode } })).status, 401);
  // Make the current step usable again by rewinding the stored step, then sign in with the fresh code.
  db.prepare('UPDATE users SET totp_last_step = 0 WHERE username = ?').run('mfaadmin');
  const fresh = totpCode(base32Decode(secret), Date.now(), 6);
  const ok = await call('POST', '/api/login/mfa', { body: { mfaToken: l.data.mfaToken, code: fresh } });
  assert.equal(ok.status, 200);
  assert.equal((await call('POST', '/api/login/mfa', { body: { mfaToken: l.data.mfaToken, code: fresh } })).status, 401);
});

test('five wrong codes end the sign-in step; unknown tokens are refused', async () => {
  const l = await call('POST', '/api/login', { body: { username: 'mfaadmin', password: PW } });
  for (let i = 1; i <= 4; i++) {
    const r = await call('POST', '/api/login/mfa', { body: { mfaToken: l.data.mfaToken, code: '000000' } });
    assert.equal(r.status, 401);
  }
  const fifth = await call('POST', '/api/login/mfa', { body: { mfaToken: l.data.mfaToken, code: '000000' } });
  assert.match(fifth.data.error, /Too many wrong codes|wrong/);
  const after = await call('POST', '/api/login/mfa', { body: { mfaToken: l.data.mfaToken, code: '000000' } });
  assert.equal(after.status, 401);
  assert.equal((await call('POST', '/api/login/mfa', { body: { mfaToken: 'not-a-real-token', code: '123456' } })).status, 401);
});

test('students sign in with a password only; admins can reset a staff member\'s two-step sign-in', async () => {
  const t = await call('POST', '/api/admin/users', { body: { name: 'Ravi Kumar', role: 'teacher' }, cookie: adminC });
  assert.equal(t.status, 201);
  const tl = await call('POST', '/api/login', { body: { username: t.data.user.username, password: t.data.temporaryPassword } });
  assert.equal(tl.data.mfa, 'enroll', 'teachers must also set up two-step sign-in');
  const st = await call('POST', '/api/admin/users', { body: { name: 'Anu Patel', role: 'student' }, cookie: adminC });
  const sl = await call('POST', '/api/login', { body: { username: st.data.user.username, password: st.data.temporaryPassword } });
  assert.equal(sl.status, 200);
  assert.ok(sl.cookie.startsWith('bce_sid='));
  assert.equal((await call('POST', `/api/admin/users/${t.data.user.username}/reset-mfa`, { body: {}, cookie: adminC })).status, 200);
  assert.equal((await call('POST', `/api/admin/users/${t.data.user.username}/reset-mfa`, { body: {}, cookie: sl.cookie })).status, 403);
  const actions = (await call('GET', '/api/admin/audit', { cookie: adminC })).data.events.map(e => e.action);
  for (const a of ['mfa_enrolled', 'mfa_failed', 'mfa_locked', 'reset_mfa']) assert.ok(actions.includes(a), a);
});

test('VAPID configuration requires a valid matching keypair and subject',()=>{
  const {generateVapidKeys}=require('../src/web_push');const keys=generateVapidKeys();
  assert.deepEqual(checkConfig({VAPID_PUBLIC_KEY:keys.publicKey,VAPID_PRIVATE_KEY:keys.privateKey,VAPID_SUBJECT:'mailto:it@example.edu'}),[]);
  assert.ok(checkConfig({VAPID_PUBLIC_KEY:keys.publicKey}).some(e=>/must be configured together/.test(e)));
  assert.ok(checkConfig({VAPID_PUBLIC_KEY:keys.publicKey,VAPID_PRIVATE_KEY:generateVapidKeys().privateKey,VAPID_SUBJECT:'mailto:it@example.edu'}).some(e=>/do not match/.test(e)));
});
