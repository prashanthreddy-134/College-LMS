'use strict';
// RFC 6238 time-based one-time passwords (SHA-1, 30-second steps, 6 digits) and at-rest encryption of secrets.
const crypto = require('node:crypto');
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_MS = 30000;

function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const b of buf) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) { out += ALPHA[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHA[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(s) {
  let bits = 0, value = 0;
  const out = [];
  for (const c of String(s).toUpperCase().replace(/=+$/, '')) {
    const i = ALPHA.indexOf(c);
    if (i < 0) throw new Error('Invalid base32 character');
    value = ((value << 5) | i) & 0xffff;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

function totpCode(key, ms, digits = 6) {
  const counter = Math.floor(ms / STEP_MS);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(buf).digest();
  const o = h[h.length - 1] & 0x0f;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

// Accepts the previous, current and next step, but never a step at or before the last one used (no replay).
function verifyTotp(secret, code, lastStep, now = Date.now()) {
  const key = base32Decode(secret);
  const cur = Math.floor(now / STEP_MS);
  for (const step of [cur - 1, cur, cur + 1]) {
    if (step <= lastStep) continue;
    const expected = totpCode(key, step * STEP_MS, 6);
    if (expected.length === code.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code))) return step;
  }
  return null;
}

const aesKey = k => crypto.createHash('sha256').update(String(k)).digest();
function encryptSecret(secret, k) {
  if (!k) throw new Error('TOTP_KEY is not set');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', aesKey(k), iv);
  const ct = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function decryptSecret(stored, k) {
  const raw = Buffer.from(stored, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', aesKey(k), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

module.exports = { base32Encode, base32Decode, totpCode, verifyTotp, encryptSecret, decryptSecret };
