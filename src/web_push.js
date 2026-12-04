'use strict';
const crypto = require('node:crypto');

const b64u = value => Buffer.from(value).toString('base64url');
const fromB64u = value => Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
function hkdfExpand(prk, info, length) {
  let previous = Buffer.alloc(0), output = Buffer.alloc(0), counter = 1;
  while (output.length < length) {
    previous = hmac(prk, Buffer.concat([previous, info, Buffer.from([counter++])]));
    output = Buffer.concat([output, previous]);
  }
  return output.subarray(0, length);
}
function generateVapidKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const privateKey = ecdh.getPrivateKey();
  // OpenSSL may omit leading zero bytes. JWK/SEC1 private scalars must be fixed-width 32-byte P-256 values.
  const fixedWidthPrivateKey = Buffer.concat([Buffer.alloc(Math.max(0, 32 - privateKey.length)), privateKey]);
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(fixedWidthPrivateKey) };
}
function validateVapidKeys(publicKey, privateKey) {
  try {
    const pub=fromB64u(publicKey),priv=fromB64u(privateKey);
    if(pub.length!==65||pub[0]!==4||priv.length!==32)return false;
    const ecdh=crypto.createECDH('prime256v1');ecdh.setPrivateKey(priv);
    return crypto.timingSafeEqual(pub,ecdh.getPublicKey());
  } catch { return false; }
}
function validVapidSubject(subject) {
  if(typeof subject!=='string')return false;
  if(/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(subject))return true;
  try{const u=new URL(subject);return u.protocol==='https:'&&!!u.hostname&&!u.username&&!u.password;}catch{return false;}
}
function endpointAllowed(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  const host = url.hostname.toLowerCase();
  return url.protocol === 'https:' && !url.username && !url.password && (!url.port || url.port === '443') &&
    (host === 'fcm.googleapis.com' || host === 'push.services.mozilla.com' || host.endsWith('.push.services.mozilla.com') || host.endsWith('.push.apple.com'));
}
function vapidToken(endpoint, publicKey, privateKey, subject, now = Math.floor(Date.now() / 1000)) {
  if (!endpointAllowed(endpoint)) throw new Error('Unsupported push service endpoint');
  if (!validVapidSubject(subject)) throw new Error('VAPID subject must be a valid mailto: address or HTTPS URL');
  const d = fromB64u(privateKey);
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  const publicBytes = ecdh.getPublicKey();
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64u(d), x: b64u(publicBytes.subarray(1, 33)), y: b64u(publicBytes.subarray(33, 65)) }, format: 'jwk' });
  const origin = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: origin, exp: now + 12 * 60 * 60, sub: subject }));
  const unsigned = `${head}.${body}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `${unsigned}.${b64u(signature)}`;
}
function encryptPayload(subscription, payload, { randomBytes = crypto.randomBytes } = {}) {
  const clientPublic = fromB64u(subscription.keys.p256dh);
  const authSecret = fromB64u(subscription.keys.auth);
  if (clientPublic.length !== 65 || clientPublic[0] !== 4 || authSecret.length !== 16) throw new Error('Invalid push subscription encryption keys');
  const server = crypto.createECDH('prime256v1');
  server.generateKeys();
  const serverPublic = server.getPublicKey();
  const sharedSecret = server.computeSecret(clientPublic);
  const keyPrk = hmac(authSecret, sharedSecret);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), clientPublic, serverPublic]);
  const ikm = hkdfExpand(keyPrk, keyInfo, 32);
  const salt = randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdfExpand(prk, Buffer.from('Content-Encoding: nonce\0'), 12);
  const plaintext = Buffer.concat([Buffer.from(payload), Buffer.from([2])]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = serverPublic.length;
  return Buffer.concat([header, serverPublic, encrypted]);
}
async function sendWebPush(subscription, payload, {
  publicKey = process.env.VAPID_PUBLIC_KEY || '',
  privateKey = process.env.VAPID_PRIVATE_KEY || '',
  subject = process.env.VAPID_SUBJECT || '',
  fetchImpl = fetch,
  now = Math.floor(Date.now() / 1000),
} = {}) {
  if (!publicKey || !privateKey || !subject) throw new Error('VAPID sender is not configured');
  if (!endpointAllowed(subscription.endpoint)) throw new Error('Unsupported push service endpoint');
  const encrypted = encryptPayload(subscription, Buffer.from(payload));
  const token = vapidToken(subscription.endpoint, publicKey, privateKey, subject, now);
  return fetchImpl(subscription.endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: `vapid t=${token}, k=${publicKey}`,
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: '60',
      Urgency: 'normal',
    },
    body: encrypted,
    signal: AbortSignal.timeout(10_000),
  });
}
module.exports = { generateVapidKeys, validateVapidKeys, validVapidSubject, endpointAllowed, vapidToken, encryptPayload, sendWebPush };
