'use strict';
const http = require('node:http');
const path = require('node:path');
const { openDb } = require('./db');
const { createApp } = require('./app');
const { checkConfig } = require('./config');
const { expireExpiredAttempts } = require('./exams');
const { dispatchPendingEmails, dispatchPendingPush } = require('./notification_delivery');
const { purgeExpiredMaterials } = require('./student_materials');
const { purgeExpiredResumes } = require('./placement_resumes');

const problems = checkConfig(process.env);
if (problems.length) {
  for (const p of problems) console.error('Configuration error:', p);
  process.exit(1);
}
const production = process.env.NODE_ENV === 'production';
const file = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'lms.db');
const db = openDb(file);
// Expire exam attempts even when students do not make another API request.
expireExpiredAttempts(db);
const examExpiryWorker = setInterval(() => { try { expireExpiredAttempts(db); } catch (err) { console.error('[exam expiry worker]', err.message); } }, 15_000);
examExpiryWorker.unref();
const emailDeliveryWorker = setInterval(() => { dispatchPendingEmails(db).catch(err => console.error('[email delivery worker]', err.message)); }, 30_000);
emailDeliveryWorker.unref();
const pushDeliveryWorker = setInterval(() => { dispatchPendingPush(db).catch(err => console.error('[push delivery worker]', err.message)); }, 30_000);
pushDeliveryWorker.unref();
const materialRetentionWorker = setInterval(() => { purgeExpiredMaterials(db).catch(err => console.error('[material retention worker]', err.message)); }, 60 * 60 * 1000);
materialRetentionWorker.unref();
const resumeRetentionWorker = setInterval(() => { purgeExpiredResumes(db).catch(err => console.error('[resume retention worker]', err.message)); }, 60 * 60 * 1000);
resumeRetentionWorker.unref();
setImmediate(() => purgeExpiredResumes(db).catch(err => console.error('[resume retention worker]', err.message))); 
setImmediate(() => purgeExpiredMaterials(db).catch(err => console.error('[material retention worker]', err.message))); 
// Drain the initial queue shortly after startup without delaying the HTTP listener.
setImmediate(() => dispatchPendingEmails(db).catch(err => console.error('[email delivery worker]', err.message)));
setImmediate(() => dispatchPendingPush(db).catch(err => console.error('[push delivery worker]', err.message)));  
const port = Number(process.env.PORT) || 3000;
// Bound to localhost by default. In the container HOST=0.0.0.0 and only the proxy can reach it.
http.createServer(createApp(db, {
  secureCookies: production,
  trustProxy: process.env.TRUST_PROXY === '1',
  apiRateMax: Number(process.env.API_RATE_MAX) || 1000,
  requireMfa: production || process.env.REQUIRE_MFA === '1',
  totpKey: process.env.TOTP_KEY || '',
})).listen(port, process.env.HOST || '127.0.0.1', () => console.log(`BCE LMS API listening on port ${port}`));
