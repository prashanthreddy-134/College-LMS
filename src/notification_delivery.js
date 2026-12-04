'use strict';

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notification_email_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      notification_id INTEGER NOT NULL UNIQUE REFERENCES notifications(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL DEFAULT (datetime('now')),
      provider_id TEXT NOT NULL DEFAULT '',
      last_error_code TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_email_queue_due ON notification_email_queue(status,next_attempt_at,id);
    CREATE TABLE IF NOT EXISTS notification_push_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      subscription_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_error_code TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      sent_at TEXT,
      UNIQUE(notification_id,subscription_id)
    );
    CREATE INDEX IF NOT EXISTS idx_push_queue_due ON notification_push_queue(status,next_attempt_at,id);
    CREATE TRIGGER IF NOT EXISTS enqueue_notification_push AFTER INSERT ON notifications
    BEGIN
      INSERT OR IGNORE INTO notification_push_queue(notification_id,subscription_id,user_id)
      SELECT NEW.id,s.id,s.student_id FROM student_web_push_subscriptions s
      JOIN student_notification_preferences pref ON pref.student_id=s.student_id
      WHERE s.student_id=NEW.user_id AND pref.web_push=1;
    END;
    CREATE TRIGGER IF NOT EXISTS enqueue_notification_email AFTER INSERT ON notifications
    BEGIN
      INSERT OR IGNORE INTO notification_email_queue(notification_id,user_id,recipient)
      SELECT NEW.id, NEW.user_id, p.email
      FROM profiles p
      LEFT JOIN student_notification_preferences pref ON pref.student_id=NEW.user_id
      WHERE p.user_id=NEW.user_id AND p.email<>'' AND COALESCE(pref.email,0)=1;
    END;
  `);
}

const RETRY_MINUTES = [1, 5, 15, 60, 360];
async function dispatchPendingEmails(db, {
  apiKey = process.env.EMAIL_API_KEY || '',
  from = process.env.EMAIL_FROM || '',
  endpoint = process.env.EMAIL_API_URL || 'https://api.resend.com/emails',
  fetchImpl = fetch,
  limit = 20,
} = {}) {
  if (!apiKey || !from) return { skipped: true, reason: 'email_provider_not_configured', sent: 0, failed: 0 };
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Email provider endpoint must use HTTPS');
  const rows = db.prepare(`SELECT q.id,q.notification_id,q.user_id,q.recipient,q.attempts,n.kind
    FROM notification_email_queue q JOIN notifications n ON n.id=q.notification_id
    LEFT JOIN profiles p ON p.user_id=q.user_id
    LEFT JOIN student_notification_preferences pref ON pref.student_id=q.user_id
    WHERE q.status='pending' AND q.next_attempt_at<=datetime('now')
    ORDER BY q.id LIMIT ?`).all(Math.max(1, Math.min(100, Number(limit) || 20)));
  let sent = 0, failed = 0;
  for (const row of rows) {
    // Re-check consent and current address at send time so an opt-out is immediately effective.
    const current = db.prepare('SELECT p.email,COALESCE(pref.email,0) opted_in FROM profiles p LEFT JOIN student_notification_preferences pref ON pref.student_id=p.user_id WHERE p.user_id=?').get(row.user_id);
    if (!current || current.opted_in !== 1 || current.email !== row.recipient) {
      db.prepare("UPDATE notification_email_queue SET status='failed',last_error_code='consent_revoked' WHERE id=? AND status='pending'").run(row.id);
      failed++;
      continue;
    }
    // Email is deliberately generic: grades, attendance, message text and other private data stay in the LMS.
    const payload = {
      from,
      to: [row.recipient],
      subject: 'New notification in Brindavan College LMS',
      text: 'You have a new notification in Brindavan College LMS. Sign in to your account to view it securely.',
    };
    try {
      const response = await fetchImpl(url.toString(), {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) {
        const code = `http_${response.status}`;
        const attempts = row.attempts + 1;
        const status = attempts >= RETRY_MINUTES.length ? 'failed' : 'pending';
        const delay = RETRY_MINUTES[Math.min(attempts - 1, RETRY_MINUTES.length - 1)];
        db.prepare(`UPDATE notification_email_queue SET status=?,attempts=?,last_error_code=?,
          next_attempt_at=datetime('now',?),sent_at=NULL WHERE id=?`).run(status, attempts, code, `+${delay} minutes`, row.id);
        failed++;
        continue;
      }
      const result = await response.json().catch(() => ({}));
      db.prepare(`UPDATE notification_email_queue SET status='sent',attempts=attempts+1,
        provider_id=?,last_error_code='',sent_at=datetime('now') WHERE id=?`).run(String(result.id || '').slice(0,160), row.id);
      sent++;
    } catch (error) {
      const attempts = row.attempts + 1;
      const status = attempts >= RETRY_MINUTES.length ? 'failed' : 'pending';
      const delay = RETRY_MINUTES[Math.min(attempts - 1, RETRY_MINUTES.length - 1)];
      const code = error && error.name === 'TimeoutError' ? 'timeout' : 'provider_unreachable';
      db.prepare(`UPDATE notification_email_queue SET status=?,attempts=?,last_error_code=?,
        next_attempt_at=datetime('now',?) WHERE id=?`).run(status, attempts, code, `+${delay} minutes`, row.id);
      failed++;
    }
  }
  return { skipped: false, sent, failed, processed: rows.length };
}

const PUSH_RETRY_MINUTES = [1, 5, 15, 60, 360];
async function dispatchPendingPush(db, {
  publicKey = process.env.VAPID_PUBLIC_KEY || '',
  privateKey = process.env.VAPID_PRIVATE_KEY || '',
  subject = process.env.VAPID_SUBJECT || '',
  sendPushImpl = require('./web_push').sendWebPush,
  limit = 50,
} = {}) {
  if (!publicKey || !privateKey || !subject) return { skipped: true, reason: 'vapid_not_configured', sent: 0, failed: 0 };
  db.prepare("DELETE FROM notification_push_queue WHERE status IN ('sent','failed') AND created_at<datetime('now','-90 days')").run();
  const rows = db.prepare(`SELECT q.id,q.subscription_id,q.user_id,q.attempts,s.endpoint,s.p256dh,s.auth_secret,s.expiration_time
    FROM notification_push_queue q JOIN student_web_push_subscriptions s ON s.id=q.subscription_id
    JOIN student_notification_preferences pref ON pref.student_id=q.user_id
    WHERE q.status='pending' AND q.next_attempt_at<=datetime('now') AND pref.web_push=1
    ORDER BY q.id LIMIT ?`).all(Math.max(1,Math.min(200,Number(limit)||50)));
  let sent=0,failed=0;
  for(const row of rows){
    const subscription={endpoint:row.endpoint,expirationTime:row.expiration_time,keys:{p256dh:row.p256dh,auth:row.auth_secret}};
    try{
      // Push payload intentionally contains no student name, grade, attendance, message text or other private data.
      const response=await sendPushImpl(subscription,JSON.stringify({title:'Brindavan College LMS',body:'You have a new notification. Sign in to view it securely.'}),{publicKey,privateKey,subject});
      if(response.ok){db.prepare("UPDATE notification_push_queue SET status='sent',attempts=attempts+1,last_error_code='',sent_at=datetime('now') WHERE id=?").run(row.id);sent++;continue;}
      if(response.status===404||response.status===410){
        db.prepare('DELETE FROM student_web_push_subscriptions WHERE id=?').run(row.subscription_id);
        db.prepare("UPDATE notification_push_queue SET status='failed',attempts=attempts+1,last_error_code='subscription_expired' WHERE id=?").run(row.id);
        const remaining=db.prepare('SELECT COUNT(*) n FROM student_web_push_subscriptions WHERE student_id=?').get(row.user_id).n;
        if(!remaining)db.prepare("UPDATE student_notification_preferences SET web_push=0,updated_at=datetime('now') WHERE student_id=?").run(row.user_id);
        failed++;continue;
      }
      const attempts=row.attempts+1,status=attempts>=PUSH_RETRY_MINUTES.length?'failed':'pending',delay=PUSH_RETRY_MINUTES[Math.min(attempts-1,PUSH_RETRY_MINUTES.length-1)];
      db.prepare(`UPDATE notification_push_queue SET status=?,attempts=?,last_error_code=?,next_attempt_at=datetime('now',?) WHERE id=?`).run(status,attempts,`http_${response.status}`,`+${delay} minutes`,row.id);failed++;
    }catch(error){
      const attempts=row.attempts+1,status=attempts>=PUSH_RETRY_MINUTES.length?'failed':'pending',delay=PUSH_RETRY_MINUTES[Math.min(attempts-1,PUSH_RETRY_MINUTES.length-1)];
      const code=error&&error.name==='TimeoutError'?'timeout':'delivery_error';
      db.prepare(`UPDATE notification_push_queue SET status=?,attempts=?,last_error_code=?,next_attempt_at=datetime('now',?) WHERE id=?`).run(status,attempts,code,`+${delay} minutes`,row.id);failed++;
    }
  }
  return {skipped:false,sent,failed,processed:rows.length};
}

module.exports = { migrate, dispatchPendingEmails, dispatchPendingPush };
