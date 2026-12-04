'use strict';
const crypto = require('node:crypto');

function certificateClaims(row) {
  return JSON.stringify({
    version: 1,
    certificateId: Number(row.id),
    studentId: Number(row.student_id),
    studentName: String(row.student_name || row.studentName || ''),
    title: String(row.title || ''),
    certificateType: String(row.certificate_type || row.certificateType || ''),
    verificationCode: String(row.verification_code || row.verificationCode || ''),
    issuedAt: String(row.issued_at || row.issuedAt || ''),
  });
}

function loadSigningKeys(env = process.env) {
  const privatePem = String(env.CERT_SIGNING_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  const publicPem = String(env.CERT_SIGNING_PUBLIC_KEY || '').replace(/\\n/g, '\n').trim();
  const keyId = String(env.CERT_SIGNING_KEY_ID || '').trim();
  if (!privatePem && !publicPem && !keyId) return null;
  if (!privatePem || !publicPem || !keyId || keyId.length > 80) throw new Error('Certificate signing requires CERT_SIGNING_PRIVATE_KEY, CERT_SIGNING_PUBLIC_KEY and CERT_SIGNING_KEY_ID');
  const privateKey = crypto.createPrivateKey(privatePem);
  const publicKey = crypto.createPublicKey(publicPem);
  if (privateKey.asymmetricKeyType !== 'ed25519' || publicKey.asymmetricKeyType !== 'ed25519') throw new Error('Certificate signing keys must be Ed25519');
  const probe = Buffer.from('BCE-LMS-CERTIFICATE-KEY-CHECK');
  const sig = crypto.sign(null, probe, privateKey);
  if (!crypto.verify(null, probe, publicKey, sig)) throw new Error('Certificate signing public/private keys do not match');
  return { privateKey, publicKey, publicPem, keyId };
}

function signCertificate(db, id, env = process.env) {
  const keys = loadSigningKeys(env);
  if (!keys) {
    if (env.NODE_ENV === 'production') throw new Error('Certificate issuance is disabled: Ed25519 signing keys are not configured');
    return { signed: false, reason: 'signing_keys_not_configured' };
  }
  const row = db.prepare('SELECT c.id,c.student_id,c.title,c.certificate_type,c.verification_code,c.issued_at,u.name student_name FROM student_certificates c JOIN users u ON u.id=c.student_id WHERE c.id=?').get(id);
  if (!row) throw new Error('Certificate not found for signing');
  const payload = certificateClaims(row);
  const signature = crypto.sign(null, Buffer.from(payload), keys.privateKey).toString('base64url');
  db.prepare('UPDATE student_certificates SET signature=?,signing_key_id=?,public_key_pem=?,signed_payload=? WHERE id=?').run(signature, keys.keyId, keys.publicPem, payload, id);
  return { signed: true, keyId: keys.keyId };
}

function verifyCertificate(row) {
  if (!row || !row.signature || !row.public_key_pem || !row.signed_payload || !row.signing_key_id) return { signed: false, verified: false, reason: 'legacy_unsigned' };
  try {
    const current = certificateClaims(row);
    if (current !== row.signed_payload) return { signed: true, verified: false, reason: 'claims_changed', keyId: row.signing_key_id };
    const key = crypto.createPublicKey(row.public_key_pem);
    if (key.asymmetricKeyType !== 'ed25519') return { signed: true, verified: false, reason: 'invalid_public_key', keyId: row.signing_key_id };
    const verified = crypto.verify(null, Buffer.from(row.signed_payload), key, Buffer.from(row.signature, 'base64url'));
    return { signed: true, verified, reason: verified ? 'valid' : 'invalid_signature', keyId: row.signing_key_id };
  } catch {
    return { signed: true, verified: false, reason: 'verification_error', keyId: row.signing_key_id || null };
  }
}

module.exports = { certificateClaims, loadSigningKeys, signCertificate, verifyCertificate };
