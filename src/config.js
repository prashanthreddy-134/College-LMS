'use strict';
// Validate runtime configuration before opening the database or accepting requests.
// Secrets are read from process.env only; never embed credentials in source or frontend assets.
const { validateVapidKeys, validVapidSubject } = require('./web_push');
const { loadSigningKeys } = require('./certificate_signing');

function isHttpsEndpoint(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password && !u.search && !u.hash;
  } catch { return false; }
}

function checkConfig(env) {
  const errors = [];
  const production = env.NODE_ENV === 'production';
  const requireMfa = production || env.REQUIRE_MFA === '1';
  if (requireMfa && !/^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(env.LMS_DOMAIN || ''))
    errors.push('LMS_DOMAIN must be a valid hostname such as lms.example.edu');
  if (requireMfa && (env.TOTP_KEY || '').length < 32)
    errors.push('TOTP_KEY must be set to at least 32 characters (generate one with: openssl rand -base64 32)');
  if (env.API_RATE_MAX && !(Number(env.API_RATE_MAX) > 0)) errors.push('API_RATE_MAX must be a positive number');
  if (env.MIN_ATTENDANCE && !(Number(env.MIN_ATTENDANCE) > 0 && Number(env.MIN_ATTENDANCE) <= 100))
    errors.push('MIN_ATTENDANCE must be between 1 and 100');

  // Storage credentials are an indivisible server-side set. Partial configuration is unsafe.
  const storageFields = ['STORAGE_ENDPOINT', 'STORAGE_BUCKET', 'STORAGE_ACCESS_KEY_ID', 'STORAGE_SECRET_ACCESS_KEY'];
  const storageConfigured = storageFields.some(k => String(env[k] || '').trim());
  if (production && !storageConfigured) errors.push('Private object storage is required in production; configure STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY');
  if (storageConfigured) {
    for (const key of storageFields) if (!String(env[key] || '').trim()) errors.push(`${key} is required when private object storage is configured`);
    if (env.STORAGE_ENDPOINT && !isHttpsEndpoint(env.STORAGE_ENDPOINT)) errors.push('STORAGE_ENDPOINT must be a clean HTTPS endpoint without embedded credentials, query or fragment');
    if (env.STORAGE_BUCKET && !/^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/i.test(env.STORAGE_BUCKET)) errors.push('STORAGE_BUCKET has an invalid name');
  }
  if (production && storageConfigured && !env.STORAGE_ENDPOINT) errors.push('Private object storage endpoint is required in production when storage credentials are set');

  const emailConfigured = !!String(env.EMAIL_API_KEY || '').trim();
  if (emailConfigured) {
    if (!String(env.EMAIL_FROM || '').trim()) errors.push('EMAIL_FROM is required when EMAIL_API_KEY is configured');
    if (!isHttpsEndpoint(env.EMAIL_API_URL || 'https://api.resend.com/emails')) errors.push('EMAIL_API_URL must use HTTPS and must not contain embedded credentials');
  }
  if (production && env.AI_API_KEY && !isHttpsEndpoint(env.AI_BASE_URL || 'https://api.openai.com/v1/chat/completions'))
    errors.push('AI_BASE_URL must use HTTPS in production');

  const pushConfigured = !!(env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY || env.VAPID_SUBJECT);
  if (pushConfigured) {
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) errors.push('VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT must be configured together');
    else if (!validateVapidKeys(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY)) errors.push('VAPID public/private keys are invalid or do not match');
    else if (!validVapidSubject(env.VAPID_SUBJECT)) errors.push('VAPID_SUBJECT must be a valid mailto: address or HTTPS URL');
  }

  const certConfigured = !!(env.CERT_SIGNING_PRIVATE_KEY || env.CERT_SIGNING_PUBLIC_KEY || env.CERT_SIGNING_KEY_ID);
  if (certConfigured) {
    try { loadSigningKeys(env); } catch (error) { errors.push(error.message); }
  }
  if (production && env.TRUST_PROXY === '1' && !env.LMS_DOMAIN) errors.push('LMS_DOMAIN is required when running behind the production reverse proxy');
  return [...new Set(errors)];
}

module.exports = { checkConfig, isHttpsEndpoint };
