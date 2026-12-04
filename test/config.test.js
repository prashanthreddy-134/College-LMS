'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const { checkConfig } = require('../src/config');
const { generateVapidKeys } = require('../src/web_push');

const productionBase = () => ({ NODE_ENV: 'production', LMS_DOMAIN: 'lms.example.edu', TOTP_KEY: 'x'.repeat(44), TRUST_PROXY: '1', STORAGE_ENDPOINT: 'https://account.r2.cloudflarestorage.com', STORAGE_BUCKET: 'bce-private', STORAGE_ACCESS_KEY_ID: 'test-id', STORAGE_SECRET_ACCESS_KEY: 'test-secret' });

test('production config requires domain and strong TOTP key', () => {
  assert.deepEqual(checkConfig(productionBase()), []);
  const missing = checkConfig({ NODE_ENV: 'production' });
  assert.ok(missing.some(x => x.startsWith('LMS_DOMAIN')));
  assert.ok(missing.some(x => x.includes('Private object storage is required')));
  assert.ok(checkConfig({ NODE_ENV: 'production', LMS_DOMAIN: 'lms.example.edu' }).some(x => x.startsWith('TOTP_KEY')));
});

test('private storage rejects partial credentials, HTTP endpoints and malformed bucket names', () => {
  const partial = checkConfig({ ...productionBase(), STORAGE_ENDPOINT: '', STORAGE_BUCKET: '', STORAGE_ACCESS_KEY_ID: 'test-id', STORAGE_SECRET_ACCESS_KEY: '' });
  assert.ok(partial.some(x => x.includes('STORAGE_ENDPOINT')));
  const http = checkConfig({ ...productionBase(), STORAGE_ENDPOINT: 'http://storage.example', STORAGE_BUCKET: 'bce-private', STORAGE_ACCESS_KEY_ID: 'id', STORAGE_SECRET_ACCESS_KEY: 'secret' });
  assert.ok(http.some(x => x.includes('HTTPS')));
  const bucket = checkConfig({ ...productionBase(), STORAGE_ENDPOINT: 'https://storage.example', STORAGE_BUCKET: 'bad bucket', STORAGE_ACCESS_KEY_ID: 'id', STORAGE_SECRET_ACCESS_KEY: 'secret' });
  assert.ok(bucket.some(x => x.toLowerCase().includes('bucket')));
});

test('valid private storage and email integrations require HTTPS endpoints', () => {
  const valid = checkConfig({ ...productionBase(), STORAGE_ENDPOINT: 'https://account.r2.cloudflarestorage.com', STORAGE_BUCKET: 'bce-private', STORAGE_ACCESS_KEY_ID: 'test-id', STORAGE_SECRET_ACCESS_KEY: 'test-secret', EMAIL_API_KEY: 'test-email-key', EMAIL_FROM: 'LMS <noreply@example.edu>', EMAIL_API_URL: 'https://api.example.edu/send' });
  assert.deepEqual(valid, []);
  const badEmail = checkConfig({ ...productionBase(), EMAIL_API_KEY: 'test-email-key', EMAIL_FROM: 'noreply@example.edu', EMAIL_API_URL: 'http://api.example.edu/send' });
  assert.ok(badEmail.some(x => x.includes('EMAIL_API_URL')));
});

test('VAPID keys and Ed25519 certificate keys must be complete and match', () => {
  const vapid = generateVapidKeys();
  assert.deepEqual(checkConfig({ ...productionBase(), VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:it@example.edu' }), []);
  assert.ok(checkConfig({ ...productionBase(), VAPID_PUBLIC_KEY: vapid.publicKey }).some(x => x.includes('configured together')));
  const pair = crypto.generateKeyPairSync('ed25519');
  const cert = { CERT_SIGNING_PRIVATE_KEY: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), CERT_SIGNING_PUBLIC_KEY: pair.publicKey.export({ type: 'spki', format: 'pem' }), CERT_SIGNING_KEY_ID: 'test-key' };
  assert.deepEqual(checkConfig({ ...productionBase(), ...cert }), []);
  const mismatch = crypto.generateKeyPairSync('ed25519');
  assert.ok(checkConfig({ ...productionBase(), ...cert, CERT_SIGNING_PUBLIC_KEY: mismatch.publicKey.export({ type: 'spki', format: 'pem' }) }).some(x => x.includes('do not match')));
});

test('AI provider URL must use HTTPS in production', () => {
  assert.ok(checkConfig({ ...productionBase(), AI_API_KEY: 'test-key', AI_BASE_URL: 'http://provider.example/api' }).some(x => x.includes('AI_BASE_URL')));
  assert.deepEqual(checkConfig({ ...productionBase(), AI_API_KEY: 'test-key', AI_BASE_URL: 'https://provider.example/api' }), []);
});

test('local .env is loaded by npm start command and ignored by Git and Docker', () => {
  const root = path.join(__dirname, '..');
  const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  const dockerignore = fs.readFileSync(path.join(root, '.dockerignore'), 'utf8');
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const startScript = fs.readFileSync(path.join(root, 'scripts/start.sh'), 'utf8');
  assert.match(gitignore, /^\.env\.\*$/m);
  assert.match(gitignore, /^!\.env\.example$/m);
  assert.match(dockerignore, /^\.env\.\*$/m);
  assert.match(packageJson.scripts.start, /--env-file-if-exists=\.env/);
  assert.match(startScript, /--env-file-if-exists=\.env/);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bce-env-'));
  try {
    fs.writeFileSync(path.join(tmp, '.env'), 'BCE_ENV_TEST_VALUE=loaded-from-file\n', { mode: 0o600 });
    const result = spawnSync(process.execPath, ['--env-file-if-exists=.env', '-e', 'process.stdout.write(process.env.BCE_ENV_TEST_VALUE||"")'], { cwd: tmp, encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, 'loaded-from-file');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('frontend and public assets contain no embedded provider credentials or private key blocks', () => {
  const root = path.join(__dirname, '..', 'public');
  const files = [];
  const walk = dir => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else files.push(full); } };
  walk(root);
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(content, /-----BEGIN [A-Z ]*PRIVATE KEY-----/);
    assert.doesNotMatch(content, /\bsk-[A-Za-z0-9]{20,}\b/);
    assert.doesNotMatch(content, /AKIA[0-9A-Z]{16}/);
  }
});

test('local secret setup writes generated credentials only to owner-private .env and never prints values', () => {
  const root = path.join(__dirname, '..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bce-secret-'));
  try {
    fs.copyFileSync(path.join(root, '.env.example'), path.join(tmp, '.env'));
    const run = () => spawnSync(process.execPath, [path.join(root, 'scripts/setup-local-secrets.js')], { cwd: tmp, encoding: 'utf8' });
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    const envText = fs.readFileSync(path.join(tmp, '.env'), 'utf8');
    for (const key of ['TOTP_KEY', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'CERT_SIGNING_PRIVATE_KEY', 'CERT_SIGNING_PUBLIC_KEY', 'CERT_SIGNING_KEY_ID']) {
      const match = envText.match(new RegExp(`^${key}=(.+)$`, 'm'));
      assert.ok(match && match[1].length > 8, `${key} should be generated in .env`);
      assert.ok(!first.stdout.includes(match[1]), `${key} must not be printed`);
    }
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(tmp, '.env')).mode & 0o777, 0o600);
    const loaded = spawnSync(process.execPath, ['--env-file-if-exists=.env', '-e', `const {checkConfig}=require(${JSON.stringify(path.join(root, 'src/config.js'))});const errors=checkConfig(process.env);process.stdout.write(JSON.stringify(errors));`], { cwd: tmp, encoding: 'utf8' });
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.deepEqual(JSON.parse(loaded.stdout), [], 'generated key pairs must validate when loaded from .env');
    const before = fs.readFileSync(path.join(tmp, '.env'), 'utf8');
    const second = run();
    assert.equal(second.status, 0, second.stderr);
    assert.equal(fs.readFileSync(path.join(tmp, '.env'), 'utf8'), before, 'existing keys must not be rotated implicitly');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
