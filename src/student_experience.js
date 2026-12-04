'use strict';
// Student-facing learning engagement, achievement and notification preferences.
function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS student_notification_preferences (
      student_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      in_app INTEGER NOT NULL DEFAULT 1,
      email INTEGER NOT NULL DEFAULT 0,
      web_push INTEGER NOT NULL DEFAULT 0,
      assignment_reminders INTEGER NOT NULL DEFAULT 1,
      exam_reminders INTEGER NOT NULL DEFAULT 1,
      attendance_alerts INTEGER NOT NULL DEFAULT 1,
      teacher_replies INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS student_web_push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth_secret TEXT NOT NULL,
      expiration_time INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_web_push_student ON student_web_push_subscriptions(student_id);
    CREATE TABLE IF NOT EXISTS student_placement_profiles (
      student_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      target_role TEXT NOT NULL DEFAULT '',
      target_sector TEXT NOT NULL DEFAULT '',
      skills TEXT NOT NULL DEFAULT '',
      resume_url TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}
function studentExperienceModule(db,{auth,readJson,send,httpErr,audit,vapidPublicKey=''}) {
  const onlyStudent=req=>{const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');return u;};
  const prefs=db.prepare('SELECT * FROM student_notification_preferences WHERE student_id=?');
  const ensurePrefs=id=>{db.prepare('INSERT OR IGNORE INTO student_notification_preferences(student_id) VALUES(?)').run(id);return prefs.get(id);};
  async function handle(req,res,p,ip) {
    const m=req.method;
    if(p==='/api/student/experience'&&m==='GET') {
      const u=onlyStudent(req);
      const modules=db.prepare('SELECT COUNT(*) n FROM module_progress WHERE student_id=?').get(u.id).n;
      const quizzes=db.prepare("SELECT COUNT(*) n FROM submissions s JOIN assessments a ON a.id=s.assessment_id WHERE s.student_id=? AND a.kind='quiz' AND s.score IS NOT NULL").get(u.id).n;
      const assignments=db.prepare("SELECT COUNT(*) n FROM submissions s JOIN assessments a ON a.id=s.assessment_id WHERE s.student_id=? AND a.kind='assignment'").get(u.id).n;
      const attendance=db.prepare("SELECT COUNT(*) n FROM attendance WHERE student_id=? AND status IN ('present','late')").get(u.id).n;
      const doubts=db.prepare('SELECT COUNT(*) n FROM doubt_threads WHERE student_id=?').get(u.id).n;
      const xp=modules*10+quizzes*25+assignments*15+attendance*2+doubts*5;
      const badges=[];if(modules>=1)badges.push({id:'first-module',title:'First Steps',description:'Completed your first learning module'});if(modules>=10)badges.push({id:'module-master',title:'Module Master',description:'Completed 10 learning modules'});if(quizzes>=1)badges.push({id:'quiz-starter',title:'Quiz Starter',description:'Submitted your first quiz'});if(quizzes>=5)badges.push({id:'quiz-regular',title:'Quiz Regular',description:'Submitted 5 quizzes'});if(assignments>=5)badges.push({id:'deadline-builder',title:'Consistent Contributor',description:'Submitted 5 assignments'});if(attendance>=20)badges.push({id:'showing-up',title:'Showing Up',description:'Recorded 20 attended sessions'});if(doubts>=3)badges.push({id:'curious-mind',title:'Curious Mind',description:'Asked 3 course questions'});
      const level=Math.floor(xp/100)+1;
      const recent=db.prepare(`SELECT date(completed_at) day FROM module_progress WHERE student_id=? UNION SELECT date(submitted_at) FROM submissions WHERE student_id=? UNION SELECT date(session_date) FROM attendance WHERE student_id=? AND status IN ('present','late') ORDER BY day DESC LIMIT 60`).all(u.id,u.id,u.id).map(x=>x.day);
      let streak=0;const today=new Date().toISOString().slice(0,10);let cursor=new Date(today+'T00:00:00Z');const set=new Set(recent);if(!set.has(today))cursor.setUTCDate(cursor.getUTCDate()-1);while(set.has(cursor.toISOString().slice(0,10))&&streak<60){streak++;cursor.setUTCDate(cursor.getUTCDate()-1);}
      send(res,200,{xp,level,nextLevelXp:level*100,streak,stats:{modules,quizzes,assignments,attendance,doubts},badges});return true;
    }
    if(p==='/api/student/notification-preferences'&&m==='GET') {const u=onlyStudent(req),r=ensurePrefs(u.id);send(res,200,{preferences:{inApp:!!r.in_app,email:!!r.email,webPush:!!r.web_push,assignmentReminders:!!r.assignment_reminders,examReminders:!!r.exam_reminders,attendanceAlerts:!!r.attendance_alerts,teacherReplies:!!r.teacher_replies}});return true;}
    if(p==='/api/student/push/public-key'&&m==='GET') { onlyStudent(req); if(!vapidPublicKey) { send(res,503,{error:'Browser push is not configured by the college'}); return true; } send(res,200,{publicKey:vapidPublicKey}); return true; }
    if(p==='/api/student/push/subscription'&&m==='POST') {
      const u=onlyStudent(req),b=await readJson(req),sub=b.subscription;
      if(!vapidPublicKey) throw httpErr(503,'Browser push is not configured by the college');
      if(!sub||typeof sub!=='object'||typeof sub.endpoint!=='string'||sub.endpoint.length>2048||!/^https:\/\//i.test(sub.endpoint)||!sub.keys||typeof sub.keys.p256dh!=='string'||typeof sub.keys.auth!=='string'||sub.keys.p256dh.length>256||sub.keys.auth.length>128) throw httpErr(400,'Invalid browser push subscription');
      let endpoint; try { endpoint=new URL(sub.endpoint); } catch { throw httpErr(400,'Invalid push endpoint'); }
      const allowedHost = endpoint.hostname==='fcm.googleapis.com' || endpoint.hostname.endsWith('.push.services.mozilla.com') || endpoint.hostname==='push.services.mozilla.com' || endpoint.hostname.endsWith('.push.apple.com');
      if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.port&&endpoint.port!=='443'||!allowedHost) throw httpErr(400,'Unsupported browser push service endpoint');
      const b64url=/^[A-Za-z0-9_-]+$/;
      const decode=v=>Buffer.from(v.replace(/-/g,'+').replace(/_/g,'/'),'base64');
      if(!b64url.test(sub.keys.p256dh)||!b64url.test(sub.keys.auth)||decode(sub.keys.p256dh).length!==65||decode(sub.keys.p256dh)[0]!==4||decode(sub.keys.auth).length!==16) throw httpErr(400,'Invalid browser push encryption keys');
      const exp=Number.isSafeInteger(sub.expirationTime)?sub.expirationTime:null;
      const already=db.prepare('SELECT id FROM student_web_push_subscriptions WHERE endpoint=?').get(endpoint.toString());
      const existingCount=db.prepare('SELECT COUNT(*) n FROM student_web_push_subscriptions WHERE student_id=?').get(u.id).n;
      if(!already&&existingCount>=5) throw httpErr(429,'A maximum of five browser push devices can be registered');
      const saved=db.prepare(`INSERT INTO student_web_push_subscriptions(student_id,endpoint,p256dh,auth_secret,expiration_time) VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth_secret=excluded.auth_secret,expiration_time=excluded.expiration_time,updated_at=datetime('now') WHERE student_web_push_subscriptions.student_id=excluded.student_id`).run(u.id,endpoint.toString(),sub.keys.p256dh,sub.keys.auth,exp);
      if(!saved.changes) throw httpErr(409,'This browser subscription is already linked to another account');
      ensurePrefs(u.id); db.prepare("UPDATE student_notification_preferences SET web_push=1,updated_at=datetime('now') WHERE student_id=?").run(u.id);
      audit(u.username,'register_browser_push',null,ip); send(res,201,{saved:true}); return true;
    }
    if(p==='/api/student/push/subscription'&&m==='DELETE') {
      const u=onlyStudent(req),b=await readJson(req); if(typeof b.endpoint!=='string'||b.endpoint.length>2048) throw httpErr(400,'Invalid push endpoint');
      const existing=db.prepare('SELECT id FROM student_web_push_subscriptions WHERE student_id=? AND endpoint=?').get(u.id,b.endpoint);
      if(existing) db.prepare("UPDATE notification_push_queue SET status='failed',last_error_code='subscription_removed' WHERE subscription_id=? AND status='pending'").run(existing.id);
      const result=db.prepare('DELETE FROM student_web_push_subscriptions WHERE student_id=? AND endpoint=?').run(u.id,b.endpoint);
      const count=db.prepare('SELECT COUNT(*) n FROM student_web_push_subscriptions WHERE student_id=?').get(u.id).n; if(!count) db.prepare("UPDATE student_notification_preferences SET web_push=0,updated_at=datetime('now') WHERE student_id=?").run(u.id);
      audit(u.username,'remove_browser_push',null,ip); send(res,200,{removed:result.changes>0}); return true;
    }
    if(p==='/api/student/notification-preferences'&&m==='PUT') {
      const u=onlyStudent(req),b=await readJson(req);ensurePrefs(u.id);
      const keys={inApp:'in_app',email:'email',webPush:'web_push',assignmentReminders:'assignment_reminders',examReminders:'exam_reminders',attendanceAlerts:'attendance_alerts',teacherReplies:'teacher_replies'};
      const values={};for(const [key,col] of Object.entries(keys)){if(b[key]!==undefined&&typeof b[key]!=='boolean')throw httpErr(400,`${key} must be true or false`);values[col]=b[key]===undefined?null:(b[key]?1:0);}
      const old=prefs.get(u.id);const next={};for(const [col,v] of Object.entries(values))next[col]=v===null?old[col]:v;
      if(next.web_push===1 && db.prepare('SELECT COUNT(*) n FROM student_web_push_subscriptions WHERE student_id=?').get(u.id).n===0) throw httpErr(409,'Register this browser before enabling browser push');
      db.prepare(`UPDATE student_notification_preferences SET in_app=?,email=?,web_push=?,assignment_reminders=?,exam_reminders=?,attendance_alerts=?,teacher_replies=?,updated_at=datetime('now') WHERE student_id=?`).run(next.in_app,next.email,next.web_push,next.assignment_reminders,next.exam_reminders,next.attendance_alerts,next.teacher_replies,u.id);
      if(next.web_push===0) db.prepare("UPDATE notification_push_queue SET status='failed',last_error_code='consent_revoked' WHERE user_id=? AND status='pending'").run(u.id);
      audit(u.username,'update_notification_preferences',null,ip);send(res,200,{saved:true});return true;
    }
    if(p==='/api/student/placement-profile'&&m==='GET') {
      const u=onlyStudent(req);const r=db.prepare('SELECT target_role,target_sector,skills,resume_url FROM student_placement_profiles WHERE student_id=?').get(u.id);send(res,200,{profile:r||{target_role:'',target_sector:'',skills:'',resume_url:''}});return true;
    }
    if(p==='/api/student/placement-profile'&&m==='PUT') {
      const u=onlyStudent(req),b=await readJson(req);const role=typeof b.targetRole==='string'?b.targetRole.trim().slice(0,100):'',sector=typeof b.targetSector==='string'?b.targetSector.trim().slice(0,100):'',skills=typeof b.skills==='string'?b.skills.trim().slice(0,2000):'',resume=typeof b.resumeUrl==='string'?b.resumeUrl.trim().slice(0,500):'';
      if(resume&&!/^https:\/\/[^\s<>"']{4,490}$/i.test(resume))throw httpErr(400,'Resume link must use HTTPS');
      db.prepare(`INSERT INTO student_placement_profiles(student_id,target_role,target_sector,skills,resume_url) VALUES(?,?,?,?,?) ON CONFLICT(student_id) DO UPDATE SET target_role=excluded.target_role,target_sector=excluded.target_sector,skills=excluded.skills,resume_url=excluded.resume_url,updated_at=datetime('now')`).run(u.id,role,sector,skills,resume);
      audit(u.username,'update_placement_profile',null,ip);send(res,200,{saved:true});return true;
    }
    return false;
  }
  return {handle};
}
module.exports={migrate,studentExperienceModule};
