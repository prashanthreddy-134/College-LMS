'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');
const { backup } = require('../scripts/backup');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let server, base, tmp, dbFile, db;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-deploy-'));
  dbFile = path.join(tmp, 'lms.db');
  db = openDb(dbFile);
  createAdmin(db, { username: 'deployadmin', name: 'Deploy Admin', password: 'Deploy-Admin-1' });
  server = http.createServer(createApp(db));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
  db.close(); // Windows keeps the file locked until the database is closed
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('health probe is public and reveals only liveness, name and version', async () => {
  const r = await fetch(base + '/api/health');
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.deepEqual(Object.keys(body).sort(), ['ok', 'service', 'version']);
  assert.equal(body.version, require('../package.json').version);
});

test('container image runs as a non-root user and keeps secrets out of build files', () => {
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /^USER node$/m);
  assert.doesNotMatch(dockerfile, /USER root/);
  for (const f of ['Dockerfile', 'docker-compose.yml', 'Caddyfile', '.env.example']) {
    const settings = read(f).split("\n").filter(l => !l.trim().startsWith("#")).join("\n"); // comments may show placeholders
    assert.doesNotMatch(settings, /ADMIN_PASSWORD\s*=|PASSWORD\s*[:=]\s*\S+|SECRET\s*[:=]/i, f);
  }
  assert.match(dockerfile, /HEALTHCHECK/);
  assert.match(dockerfile, /python3/);
  assert.match(dockerfile, /COPY vendor \.\/vendor/);
});

test('compose: API is never published to the host, reads a read-only filesystem and drops capabilities', () => {
  const compose = read('docker-compose.yml');
  const apiBlock = compose.split('  caddy:')[0];
  assert.doesNotMatch(apiBlock, /ports:/);
  assert.match(apiBlock, /read_only: true/);
  assert.match(apiBlock, /cap_drop:/);
  assert.match(apiBlock, /no-new-privileges/);
  assert.match(apiBlock, /TRUST_PROXY: "1"/);
  const caddyBlock = compose.split('  caddy:')[1];
  assert.doesNotMatch(caddyBlock, /env_file:\s*\.env/);
  assert.match(caddyBlock, /LMS_DOMAIN:\s*\$\{LMS_DOMAIN/);
  assert.match(apiBlock, /env_file:\s*\.env/); // application secrets go to API only
  assert.doesNotMatch(read('.env.example'), /^DB_FILE=/m); // Docker keeps DB_FILE=/data/lms.db
});

test('Caddy terminates TLS for the domain, proxies to the API and sends HSTS', () => {
  const caddy = read('Caddyfile');
  assert.match(caddy, /reverse_proxy api:3000/);
  assert.match(caddy, /Strict-Transport-Security/);
  assert.match(caddy, /\{\$LMS_DOMAIN\}/);
  assert.match(caddy, /flush_interval -1/);
});

test('secrets and data never enter version control or the image', () => {
  assert.match(read('.gitignore'), /^\.env$/m);
  assert.match(read('.gitignore'), /^data\/$/m);
  assert.match(read('.dockerignore'), /^\.env$/m);
  assert.match(read('.dockerignore'), /^data$/m);
  assert.match(read('.dockerignore'), /^__pycache__$/m);
  assert.match(read('.gitignore'), /^__pycache__\/$/m);
});

test('backup writes a consistent, restorable copy with owner-only permissions', () => {
  const out = backup(dbFile, path.join(tmp, 'backups'));
  assert.ok(fs.existsSync(out));
  // Windows has no Linux-style file modes, so the owner-only check applies on Linux and macOS only.
  if (process.platform !== 'win32') assert.equal(fs.statSync(out).mode & 0o777, 0o600);
  const copy = new DatabaseSync(out);
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  copy.close();
});

test('backup refuses unsafe output paths and missing databases', () => {
  assert.throws(() => backup(dbFile, path.join(tmp, "x'; DROP TABLE users; --")), /Unsafe backup path/);
  assert.throws(() => backup(path.join(tmp, 'missing.db'), tmp), /Database not found/);
});
