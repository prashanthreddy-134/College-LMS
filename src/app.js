'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { classModule } = require('./classes');
const { learningModule } = require('./learning');
const { assessmentModule } = require('./assessments');
const { scheduleModule } = require('./schedule');
const { mfaModule } = require('./mfa');
const { collegeModule } = require('./college');
const { workflowModule } = require('./workflows');
const { reportsModule } = require('./reports');
const { aiModule } = require('./ai');
const { studentPortalModule } = require('./student_portal');
const { examModule } = require('./exams');
const { studentExperienceModule } = require('./student_experience');
const { studentMaterialsModule } = require('./student_materials');
const { scanAndExtractDocument } = require('./document_ingestion');
const { phase1CompletionModule } = require('./phase1_completion');
const { studentRiskModule } = require('./student_risk');
const { contentAuthoringModule } = require('./content_authoring');
const { questionBankModule } = require('./question_bank');
const { placementResumeModule } = require('./placement_resumes');
const { createRealtimeHub, realtimeModule } = require('./realtime');
const { hashPassword, verifyPassword, sha256, randomPassword } = require('./security');
const limiter = require('./limiter');
const { adminImportModule } = require('./admin_import');

const SESSION_MS = 8 * 60 * 60 * 1000;
const BODY_LIMIT = 16 * 1024;
const SEC_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
const DUMMY_HASH = hashPassword(randomPassword()); // equalises timing for unknown usernames

// Admin console (Stage 2): whitelisted files only, so no path traversal is possible.
const UI_DIR = path.join(__dirname, '..', 'public');
const UI_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/admin': ['admin/index.html', 'text/html; charset=utf-8'],
  '/admin/': ['admin/index.html', 'text/html; charset=utf-8'],
  '/admin/app.js': ['admin/app.js', 'text/javascript; charset=utf-8'],
  '/admin/workspace-nav.js': ['admin/workspace-nav.js', 'text/javascript; charset=utf-8'],
  '/admin/styles.css': ['admin/styles.css', 'text/css; charset=utf-8'],
  '/teacher': ['teacher/index.html', 'text/html; charset=utf-8'],
  '/teacher/': ['teacher/index.html', 'text/html; charset=utf-8'],
  '/teacher/app.js': ['teacher/app.js', 'text/javascript; charset=utf-8'],
  '/teacher/workspace-nav.js': ['teacher/workspace-nav.js', 'text/javascript; charset=utf-8'],
  '/student': ['student/index.html', 'text/html; charset=utf-8'],
  '/student/': ['student/index.html', 'text/html; charset=utf-8'],
  '/student/app.js': ['student/app.js', 'text/javascript; charset=utf-8'],
  '/student/workspace-nav.js': ['student/workspace-nav.js', 'text/javascript; charset=utf-8'],
  '/student/sw.js': ['student/sw.js', 'text/javascript; charset=utf-8'],
};
const UI_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; upgrade-insecure-requests",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
function serveUi(res, [file, type]) {
  fs.readFile(path.join(UI_DIR, file), (err, buf) => {
    if (err) { res.writeHead(500, SEC_HEADERS); return res.end(); }
    const storageOrigin = (() => { try { const u = new URL(process.env.STORAGE_ENDPOINT || ''); return u.protocol === 'https:' ? u.origin : ''; } catch { return ''; } })();
    const headers = storageOrigin ? { ...UI_HEADERS, 'Content-Security-Policy': UI_HEADERS['Content-Security-Policy'].replace("connect-src 'self'", `connect-src 'self' ${storageOrigin}`).replace("frame-src 'self'", `frame-src 'self' ${storageOrigin}`) } : UI_HEADERS;
    res.writeHead(200, { ...headers, 'Content-Type': type, 'Content-Length': buf.length });
    res.end(buf);
  });
}

const httpErr = (status, message) => Object.assign(new Error(message), { status, expose: true });
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pw = v => (typeof v === 'string' ? v.slice(0, 128) : '');
const NAME_RE = /^[\p{L}\p{M} .'-]{2,60}$/u;
const pub = u => ({ id: u.id, username: u.username, name: u.name, role: u.role, mustChange: !!u.must_change });

function send(res, status, body, headers = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    ...SEC_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    ...headers,
  });
  res.end(data);
}

function readJson(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, failed = false;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { if (!failed) { failed = true; reject(httpErr(413, 'Request too large')); } return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (failed) return;
      if (!chunks.length) return resolve({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {});
      } catch { reject(httpErr(400, 'Invalid JSON')); }
    });
    req.on('error', () => reject(httpErr(400, 'Bad request')));
  });
}

function createApp(db, { secureCookies = false, trustProxy = false, apiRateMax = 1000, requireMfa = false, totpKey = '', vapidPublicKey = process.env.VAPID_PUBLIC_KEY || '', scanDocumentImpl = scanAndExtractDocument, storageFetch = fetch } = {}) {
  const apiHits = new Map();
  let apiHitSweep = 0;
  const apiLimited = ip => { // per-IP request budget per minute, independent of the login throttle
    const now = Date.now();
    let h = apiHits.get(ip);
    if (!h && apiHits.size >= 20000) return true; // fail closed rather than evicting active budgets
    if (!h || now - h.first > 60e3) { h = { count: 0, first: now }; apiHits.set(ip, h); }
    h.count++;
    if (++apiHitSweep % 256 === 0 || apiHits.size > 10000) {
      for (const [k, v] of apiHits) if (now - v.first > 60e3) apiHits.delete(k);
      // New addresses are rejected while the map is full; active budgets are never reset.
    }
    return h.count > apiRateMax;
  };
  const q = {
    user: db.prepare('SELECT * FROM users WHERE username = ?'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    listUsers: db.prepare('SELECT id, username, name, role, must_change, disabled, created_at FROM users ORDER BY id'),
    insUser: db.prepare('INSERT INTO users (username, name, role, pw_hash, must_change) VALUES (?, ?, ?, ?, 1)'),
    setPw: db.prepare('UPDATE users SET pw_hash = ?, must_change = ? WHERE id = ?'),
    setDisabled: db.prepare('UPDATE users SET disabled = ? WHERE id = ?'),
    insSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
    getSession: db.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?'),
    delSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    delUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    audit: db.prepare('INSERT INTO audit_log (actor, action, target, ip) VALUES (?, ?, ?, ?)'),
    auditList: db.prepare('SELECT at, actor, action, target, ip FROM audit_log ORDER BY id DESC LIMIT 200'),
  };
  const audit = (actor, action, target, ip) => q.audit.run(actor || null, action, target || null, ip || null);
  const cookie = (value, maxAge) =>
    `bce_sid=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`;
  const tokenFrom = req => {
    const m = /(?:^|;\s*)bce_sid=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie || '');
    return m ? m[1] : null;
  };
  const prune = db.prepare('DELETE FROM sessions WHERE expires_at < ?');
  const newSession = userId => {
    prune.run(Date.now()); // expired sessions are removed whenever a new one is issued
    const token = crypto.randomBytes(32).toString('base64url');
    q.insSession.run(sha256(token), userId, Date.now() + SESSION_MS);
    return token;
  };
  const currentUser = req => {
    const t = tokenFrom(req);
    if (!t) return null;
    const s = q.getSession.get(sha256(t));
    if (!s || s.expires_at < Date.now()) return null;
    const u = q.userById.get(s.user_id);
    return u && !u.disabled ? u : null;
  };
  const auth = (req, { allowMustChange = false } = {}) => {
    const u = currentUser(req);
    if (!u) throw httpErr(401, 'Sign in required');
    if (u.must_change && !allowMustChange) throw httpErr(403, 'Change your temporary password first');
    return u;
  };
  const requireAdmin = req => {
    const u = auth(req);
    if (u.role !== 'admin') throw httpErr(403, 'Not allowed');
    return u;
  };
  const newUsername = role => {
    let name;
    do {
      name = (role === 'teacher' ? 'T' : 'S') + new Date().getFullYear() + String(crypto.randomInt(1000, 10000));
    } while (q.user.get(name));
    return name;
  };

  const realtimeHub = createRealtimeHub();
  const realtime = realtimeModule(db, { auth, hub: realtimeHub, httpErr, send });
  const mfa = mfaModule(db, { send, httpErr, audit, newSession, cookie, pub, readJson, totpKey, requireMfa, sessionMs: SESSION_MS });
  const classes = classModule(db, { auth, readJson, send, httpErr, audit });
  const learning = learningModule(db, { auth, readJson, send, httpErr, audit });
  const assessments = assessmentModule(db, { auth, readJson, send, httpErr, audit });
  const schedule = scheduleModule(db, { auth, readJson, send, httpErr, audit });
  const college = collegeModule(db, { auth, readJson, send, httpErr, audit });
  const workflows = workflowModule(db, { auth, readJson, send, httpErr, audit, realtime: realtimeHub });
  const reports = reportsModule(db, { auth, send, httpErr, audit });
  const studentAi = aiModule(db, { auth, readJson, send, httpErr, audit });
  const studentPortal = studentPortalModule(db, { auth, readJson, send, httpErr, audit });
  const exams = examModule(db, { auth, readJson, send, httpErr, audit });
  const studentExperience = studentExperienceModule(db, { auth, readJson, send, httpErr, audit, vapidPublicKey });
  const studentMaterials = studentMaterialsModule(db, { auth, readJson, send, httpErr, audit, scanDocument: scanDocumentImpl, fetchImpl: storageFetch });
  const studentRisk = studentRiskModule(db, { auth, readJson, send, httpErr, audit });
  const contentAuthoring = contentAuthoringModule(db, { auth, readJson, send, httpErr, audit });
  const questionBank = questionBankModule(db, { auth, readJson, send, httpErr, audit });
  const placementResumes = placementResumeModule(db, { auth, readJson, send, httpErr, audit, scanDocument: scanDocumentImpl, fetchImpl: storageFetch });
  const completion = phase1CompletionModule(db, { auth, readJson, readLargeJson: req => readJson(req, 12 * 1024 * 1024), scanDocument: scanAndExtractDocument, send, httpErr, audit, secureCookies });
  const adminImport = adminImportModule(db, { auth, readJson, send, httpErr, audit, hashPassword, randomPassword });

  async function route(req, res, p, ip) {
    const m = req.method;

    if (await mfa.handle(req, res, p, ip)) return;
    if (await adminImport.handle(req, res, p, ip)) return;
    if (await realtime.handle(req, res, p, ip)) return;

    // Public health probe: reveals nothing beyond liveness, name and version.
    if (m === 'GET' && p === '/api/health') return send(res, 200, { ok: true, service: 'bce-lms', version: require('../package.json').version });

    if (m === 'POST' && p === '/api/login') {
      const b = await readJson(req);
      const username = str(b.username, 20), password = pw(b.password);
      if (!username || !password) throw httpErr(400, 'Enter username and password');
      if (limiter.blocked('u:' + username) || limiter.blocked('ip:' + ip))
        throw httpErr(429, 'Too many attempts. Try again in 15 minutes.');
      const u = q.user.get(username);
      const ok = verifyPassword(password, u ? u.pw_hash : DUMMY_HASH) && !!u && !u.disabled;
      if (!ok) {
        limiter.fail('u:' + username);
        limiter.fail('ip:' + ip);
        audit(username, 'login_failed', null, ip);
        throw httpErr(401, 'Invalid username or password');
      }
      const step = mfa.begin(u);
      if (step) { limiter.clear('u:' + username); return send(res, 200, step); }
      limiter.clear('u:' + username);
      audit(u.username, 'login', null, ip);
      return send(res, 200, { user: pub(u) }, { 'Set-Cookie': cookie(newSession(u.id), SESSION_MS / 1000) });
    }

    if (m === 'POST' && p === '/api/logout') {
      const t = tokenFrom(req), u = currentUser(req);
      if (t) q.delSession.run(sha256(t));
      if (u) { realtimeHub.closeUser(u.id); audit(u.username, 'logout', null, ip); }
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    }

    if (m === 'GET' && p === '/api/me') {
      return send(res, 200, { user: pub(auth(req, { allowMustChange: true })) });
    }

    if (m === 'POST' && p === '/api/change-password') {
      const u = auth(req, { allowMustChange: true });
      const b = await readJson(req);
      const current = pw(b.currentPassword), next = pw(b.newPassword);
      if (!verifyPassword(current, u.pw_hash)) {
        audit(u.username, 'change_password_failed', null, ip);
        throw httpErr(401, 'Current password is wrong');
      }
      if (next.length < 10 || next === current || next.toLowerCase().includes(u.username.toLowerCase()))
        throw httpErr(400, 'New password: 10+ characters, different from the current one and not containing your username');
      q.setPw.run(hashPassword(next), 0, u.id);
      q.delUserSessions.run(u.id);
      realtimeHub.closeUser(u.id);
      audit(u.username, 'change_password', null, ip);
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(newSession(u.id), SESSION_MS / 1000) });
    }

    if (m === 'GET' && p === '/api/admin/users') {
      requireAdmin(req);
      return send(res, 200, {
        users: q.listUsers.all().map(r => ({
          id: r.id, username: r.username, name: r.name, role: r.role,
          mustChange: !!r.must_change, disabled: !!r.disabled, createdAt: r.created_at,
        })),
      });
    }

    if (m === 'POST' && p === '/api/admin/users') {
      const admin = requireAdmin(req);
      const b = await readJson(req);
      const name = str(b.name, 60);
      if (!NAME_RE.test(name)) throw httpErr(400, "Enter a valid full name (letters, spaces, . ' -)");
      if (b.role !== 'teacher' && b.role !== 'student') throw httpErr(400, 'Role must be teacher or student');
      const username = newUsername(b.role);
      const temp = randomPassword();
      q.insUser.run(username, name, b.role, hashPassword(temp));
      audit(admin.username, 'create_user', username, ip);
      return send(res, 201, {
        user: { username, name, role: b.role, mustChange: true },
        temporaryPassword: temp,
      });
    }

    const act = /^\/api\/admin\/users\/([A-Za-z0-9]{3,30})\/(reset|disable|reset-mfa)$/.exec(p);
    if (m === 'POST' && act) {
      const admin = requireAdmin(req);
      const target = q.user.get(act[1]);
      if (!target) throw httpErr(404, 'Account not found');
      if (target.id === admin.id) throw httpErr(400, 'You cannot change your own account here');
      if (act[2] === 'reset-mfa') {
        db.prepare('UPDATE users SET totp_secret = NULL, totp_enabled = 0, totp_last_step = 0 WHERE id = ?').run(target.id);
        q.delUserSessions.run(target.id);
        realtimeHub.closeUser(target.id);
        audit(admin.username, 'reset_mfa', target.username, ip);
        return send(res, 200, { ok: true });
      }
      if (act[2] === 'reset') {
        const temp = randomPassword();
        q.setPw.run(hashPassword(temp), 1, target.id);
        q.delUserSessions.run(target.id);
        realtimeHub.closeUser(target.id);
        audit(admin.username, 'reset_password', target.username, ip);
        return send(res, 200, { username: target.username, temporaryPassword: temp });
      }
      const b = await readJson(req);
      const disabled = b.disabled === true;
      q.setDisabled.run(disabled ? 1 : 0, target.id);
      if (disabled) { q.delUserSessions.run(target.id); realtimeHub.closeUser(target.id); }
      audit(admin.username, disabled ? 'disable_user' : 'enable_user', target.username, ip);
      return send(res, 200, { ok: true });
    }

    if (m === 'GET' && p === '/api/admin/audit') {
      requireAdmin(req);
      return send(res, 200, { events: q.auditList.all() });
    }

    if (await classes.handle(req, res, p, ip)) return;
    if (await learning.handle(req, res, p, ip)) return;
    if (await assessments.handle(req, res, p, ip)) return;
    if (await schedule.handle(req, res, p, ip)) return;
    if (await college.handle(req, res, p, ip)) return;
    if (await workflows.handle(req, res, p, ip)) return;
    if (await reports.handle(req, res, p, ip)) return;
    if (await studentAi.handle(req, res, p, ip)) return;
    if (await studentPortal.handle(req, res, p, ip)) return;
    if (await exams.handle(req, res, p, ip)) return;
    if (await studentExperience.handle(req, res, p, ip)) return;
    if (await studentMaterials.handle(req, res, p, ip)) return;
    if (await placementResumes.handle(req, res, p, ip)) return;
    if (await completion.handle(req, res, p, ip)) return;
    if (await studentRisk.handle(req, res, p, ip)) return;
    if (await contentAuthoring.handle(req, res, p, ip)) return;
    if (await questionBank.handle(req, res, p, ip)) return;
    throw httpErr(404, 'Not found');
  }

  return async function handler(req, res) {
    const remote = req.socket.remoteAddress || 'unknown';
    // X-Forwarded-For is trusted only when TRUST_PROXY=1, i.e. a proxy in front overwrites that header.
    const ip = trustProxy ? ((req.headers['x-forwarded-for'] || '').split(',')[0].trim() || remote) : remote;
    if (apiLimited(ip)) return send(res, 429, { error: 'Too many requests. Slow down.' });
    try {
      const p = new URL(req.url, 'http://localhost').pathname;
      if (req.method === 'GET' && UI_FILES[p]) return serveUi(res, UI_FILES[p]);
      if (!p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
      // CSRF defence: a cross-site HTML form cannot send application/json without a CORS preflight.
      if (req.method !== 'GET' && !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))
        throw httpErr(415, 'Send JSON with Content-Type: application/json');
      await route(req, res, p, ip);
    } catch (e) {
      if (e.expose) return send(res, e.status, { error: e.message });
      console.error('[server error]', e && e.message);
      return send(res, 500, { error: 'Something went wrong' });
    }
  };
}

function createAdmin(db, { username, name, password }) {
  if (!/^[A-Za-z0-9_]{4,20}$/.test(username)) throw new Error('Username: 4-20 letters, digits or _');
  if (!NAME_RE.test(name)) throw new Error('Enter a valid full name');
  if (password.length < 10) throw new Error('Password must be at least 10 characters');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new Error('Username already taken');
  db.prepare("INSERT INTO users (username, name, role, pw_hash, must_change) VALUES (?, ?, 'admin', ?, 0)")
    .run(username, name, hashPassword(password));
  return username;
}

module.exports = { createApp, createAdmin };
