'use strict';
// Creates missing local-only cryptographic secrets directly in .env. Values are never printed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { generateVapidKeys } = require('../src/web_push');

const file = path.resolve(process.cwd(), '.env');
if (!fs.existsSync(file)) {
  console.error('Missing .env. First copy .env.example to .env, then run npm run setup-secrets.');
  process.exit(1);
}
let source = fs.readFileSync(file, 'utf8');
const values = {};
const setIfBlank = (key, value) => {
  const re = new RegExp(`^${key}=(.*)$`, 'm');
  const match = source.match(re);
  if (match && match[1].trim() !== '') return false;
  values[key] = value;
  if (match) source = source.replace(re, `${key}=${value}`);
  else source += `${source.endsWith('\n') || !source ? '' : '\n'}${key}=${value}\n`;
  return true;
};

setIfBlank('TOTP_KEY', crypto.randomBytes(32).toString('base64'));
const vapid = generateVapidKeys();
setIfBlank('VAPID_PUBLIC_KEY', vapid.publicKey);
setIfBlank('VAPID_PRIVATE_KEY', vapid.privateKey);
setIfBlank('VAPID_SUBJECT', 'mailto:it-support@example.edu');
const pair = crypto.generateKeyPairSync('ed25519');
const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\n');
const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).replace(/\n/g, '\\n');
setIfBlank('CERT_SIGNING_PRIVATE_KEY', privatePem);
setIfBlank('CERT_SIGNING_PUBLIC_KEY', publicPem);
setIfBlank('CERT_SIGNING_KEY_ID', `bce-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`);

const temp = `${file}.tmp-${process.pid}`;
try {
  fs.writeFileSync(temp, source, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temp, file);
  if (process.platform !== 'win32') fs.chmodSync(file, 0o600);
} catch (error) {
  try { fs.rmSync(temp, { force: true }); } catch {}
  throw error;
}
const generated = Object.keys(values);
process.stdout.write(generated.length ? `Added ${generated.join(', ')} to .env. Secret values were not printed.\n` : 'All local cryptographic secrets already exist in .env; nothing changed.\n');
process.stderr.write('Keep .env private and out of Git, Docker images, frontend bundles, release archives and chat. Use your host secret manager for production.\n');
