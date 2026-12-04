'use strict';
const crypto = require('node:crypto');

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, KEYLEN, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), h.toString('base64')].join('$');
}

function verifyPassword(pw, stored) {
  const [alg, n, r, p, s, h] = String(stored).split('$');
  if (alg !== 'scrypt' || !h) return false;
  const expected = Buffer.from(h, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(s, 'base64'), expected.length, { N: +n, r: +r, p: +p });
  return crypto.timingSafeEqual(expected, got);
}

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

function randomPassword(len = 14) {
  const alpha = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += alpha[crypto.randomInt(alpha.length)];
  return out;
}

module.exports = { hashPassword, verifyPassword, sha256, randomPassword };
