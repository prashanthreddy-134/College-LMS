'use strict';
// Two-step sign-in for administrators and teachers. A password never opens a session by itself.
const crypto = require('node:crypto');
const { sha256 } = require('./security');
const { base32Encode, verifyTotp, encryptSecret, decryptSecret } = require('./totp');

const PENDING_MS = 5 * 60 * 1000;
const MAX_TRIES = 5;
const STAFF = ['admin', 'teacher'];

function migrate(db) {
  const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!cols.includes('totp_secret')) {
    db.exec(`
      ALTER TABLE users ADD COLUMN totp_secret TEXT;
      ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0;
    `);
  }
}

function mfaModule(db, { send, httpErr, audit, newSession, cookie, pub, readJson, totpKey, requireMfa, sessionMs }) {
  const pending = new Map(); // sha256(token) -> { userId, kind, secret, tries, exp }
  const q = {
    byId: db.prepare('SELECT * FROM users WHERE id = ?'),
    saveSecret: db.prepare('UPDATE users SET totp_secret = ?, totp_enabled = 1, totp_last_step = ? WHERE id = ?'),
    setStep: db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?'),
  };
  const sweep = () => { const now = Date.now(); for (const [k, v] of pending) if (v.exp < now) pending.delete(k); };
  const expired = () => httpErr(401, 'Sign-in step expired. Sign in again.');

  function issue(userId, kind) {
    sweep();
    const token = crypto.randomBytes(32).toString('base64url');
    pending.set(sha256(token), { userId, kind, secret: null, tries: 0, exp: Date.now() + PENDING_MS });
    return { mfa: kind, mfaToken: token };
  }

  // Called after a correct password. Returns a step for staff, or null when the account signs in directly.
  function begin(user) {
    if (!STAFF.includes(user.role)) return null;
    if (user.totp_enabled) return issue(user.id, 'verify');
    if (requireMfa) return issue(user.id, 'enroll');
    return null;
  }

  function take(token) {
    sweep();
    const key = typeof token === 'string' ? sha256(token) : '';
    const p = pending.get(key);
    if (!p) throw expired();
    return { key, p };
  }

  async function handle(req, res, path, ip) {
    if (req.method !== 'POST') return false;

    if (path === '/api/login/mfa/setup') {
      const b = await readJson(req);
      const { p } = take(b.mfaToken);
      if (p.kind !== 'enroll') throw httpErr(400, 'Nothing to set up for this sign-in');
      if (!p.secret) p.secret = base32Encode(crypto.randomBytes(20));
      const user = q.byId.get(p.userId);
      const uri = `otpauth://totp/BCE%20LMS:${encodeURIComponent(user.username)}?secret=${p.secret}&issuer=BCE%20LMS&digits=6&period=30`;
      send(res, 200, { secret: p.secret, uri });
      return true;
    }

    if (path === '/api/login/mfa') {
      const b = await readJson(req);
      const { key, p } = take(b.mfaToken);
      const code = typeof b.code === 'string' ? b.code.trim() : '';
      if (!/^\d{6}$/.test(code)) throw httpErr(400, 'Enter the 6-digit code');
      const user = q.byId.get(p.userId);
      if (!user || user.disabled) { pending.delete(key); throw expired(); }
      let step, secret;
      if (p.kind === 'enroll') {
        if (!p.secret) throw httpErr(400, 'Start the set-up first');
        secret = p.secret;
        step = verifyTotp(secret, code, 0);
      } else {
        secret = decryptSecret(user.totp_secret, totpKey);
        step = verifyTotp(secret, code, user.totp_last_step);
      }
      if (step === null) {
        p.tries++;
        if (p.tries >= MAX_TRIES) {
          pending.delete(key);
          audit(user.username, 'mfa_locked', null, ip);
          throw httpErr(401, 'Too many wrong codes. Sign in again.');
        }
        audit(user.username, 'mfa_failed', null, ip);
        throw httpErr(401, 'That code is wrong or has expired');
      }
      if (p.kind === 'enroll') q.saveSecret.run(encryptSecret(secret, totpKey), step, user.id);
      else q.setStep.run(step, user.id);
      pending.delete(key);
      audit(user.username, p.kind === 'enroll' ? 'mfa_enrolled' : 'mfa_login', null, ip);
      send(res, 200, { user: pub(user) }, { 'Set-Cookie': cookie(newSession(user.id), sessionMs / 1000) });
      return true;
    }
    return false;
  }

  return { begin, handle };
}

module.exports = { migrate, mfaModule };
