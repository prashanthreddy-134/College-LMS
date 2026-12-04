'use strict';
const { signCertificate } = require('./certificate_signing');
const { CERTIFICATE_TYPES, evaluateCertificateEligibility } = require('./certificate_eligibility');
// Student-owned workflows: attendance correction requests, certificate requests,
// issued-certificate listing and per-subject learning analytics.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TZ = process.env.COLLEGE_TZ || 'Asia/Kolkata';
const todayInCollege = () => new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const clean = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS attendance_appeals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      session_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      decision_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      decided_at TEXT,
      UNIQUE(student_id, class_id, session_date)
    );
    CREATE TABLE IF NOT EXISTS student_certificate_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      certificate_type TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, certificate_type)
    );
    CREATE TABLE IF NOT EXISTS student_certificates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      certificate_type TEXT NOT NULL,
      title TEXT NOT NULL,
      verification_code TEXT NOT NULL UNIQUE,
      file_url TEXT NOT NULL,
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS certificate_eligibility_policy (
      id INTEGER PRIMARY KEY CHECK(id=1),
      policy_json TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1)),
      version INTEGER NOT NULL DEFAULT 1,
      updated_by INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  // Additive upgrades for staff decisions; never rebuild or reset existing request rows.
  const appealColumns = db.prepare('PRAGMA table_info(attendance_appeals)').all();
  if (!appealColumns.some(c => c.name === 'decided_by')) db.exec('ALTER TABLE attendance_appeals ADD COLUMN decided_by INTEGER REFERENCES users(id)');
  const certCols = db.prepare('PRAGMA table_info(student_certificates)').all();
  if (!certCols.some(c => c.name === 'signature')) db.exec('ALTER TABLE student_certificates ADD COLUMN signature TEXT');
  if (!certCols.some(c => c.name === 'signing_key_id')) db.exec('ALTER TABLE student_certificates ADD COLUMN signing_key_id TEXT');
  if (!certCols.some(c => c.name === 'public_key_pem')) db.exec('ALTER TABLE student_certificates ADD COLUMN public_key_pem TEXT');
  if (!certCols.some(c => c.name === 'signed_payload')) db.exec('ALTER TABLE student_certificates ADD COLUMN signed_payload TEXT');
  const certificateRequestColumns = db.prepare('PRAGMA table_info(student_certificate_requests)').all();
  if (!certificateRequestColumns.some(c => c.name === 'decision_note')) db.exec("ALTER TABLE student_certificate_requests ADD COLUMN decision_note TEXT NOT NULL DEFAULT ''");
  if (!certificateRequestColumns.some(c => c.name === 'decided_by')) db.exec('ALTER TABLE student_certificate_requests ADD COLUMN decided_by INTEGER REFERENCES users(id)');
  if (!certificateRequestColumns.some(c => c.name === 'decided_at')) db.exec('ALTER TABLE student_certificate_requests ADD COLUMN decided_at TEXT');
}
function studentPortalModule(db, { auth, readJson, send, httpErr, audit }) {
  const enrolled = db.prepare('SELECT 1 FROM enrolments WHERE class_id=? AND student_id=?');
  const certificateTypes=CERTIFICATE_TYPES;
  const cls = db.prepare('SELECT id,day FROM classes WHERE id=?');
  const appealInsert = db.prepare('INSERT INTO attendance_appeals(student_id,class_id,session_date,reason) VALUES(?,?,?,?)');
  const appealList = db.prepare(`SELECT aa.id,aa.class_id,aa.session_date,aa.reason,aa.status,aa.decision_note,aa.created_at,co.code,co.title
    FROM attendance_appeals aa JOIN classes c ON c.id=aa.class_id JOIN courses co ON co.id=c.course_id
    WHERE aa.student_id=? ORDER BY aa.created_at DESC`);
  const certReqInsert = db.prepare('INSERT INTO student_certificate_requests(student_id,certificate_type,reason) VALUES(?,?,?)');
  const certReqList = db.prepare('SELECT id,certificate_type,reason,status,decision_note,created_at,decided_at FROM student_certificate_requests WHERE student_id=? ORDER BY created_at DESC');
  const certList = db.prepare(`SELECT id,certificate_type,title,verification_code,file_url,issued_at FROM student_certificates
    WHERE student_id=? AND revoked_at IS NULL ORDER BY issued_at DESC`);
  const notify = db.prepare("INSERT INTO notifications(user_id,title,body,kind) VALUES(?,?,?,'workflow')");
  const analytics = db.prepare(`SELECT c.id AS class_id,co.code,co.title,
    (SELECT COUNT(*) FROM modules m WHERE m.class_id=c.id) AS module_total,
    (SELECT COUNT(*) FROM module_progress mp JOIN modules m ON m.id=mp.module_id WHERE m.class_id=c.id AND mp.student_id=?) AS module_done,
    (SELECT COUNT(*) FROM attendance a WHERE a.class_id=c.id AND a.student_id=?) AS attendance_total,
    (SELECT COUNT(*) FROM attendance a WHERE a.class_id=c.id AND a.student_id=? AND a.status IN ('present','late')) AS attendance_attended,
    (SELECT COUNT(*) FROM submissions s JOIN assessments x ON x.id=s.assessment_id WHERE x.class_id=c.id AND s.student_id=?) AS submissions
    FROM enrolments e JOIN classes c ON c.id=e.class_id JOIN courses co ON co.id=c.course_id WHERE e.student_id=? ORDER BY co.code`);
  function onlyStudent(req) { const u=auth(req); if(u.role!=='student') throw httpErr(403,'Students only'); return u; }
  async function handle(req,res,p,ip) {
    const m=req.method;
    if(p==='/api/student/analytics' && m==='GET') {
      const u=onlyStudent(req);
      const subjects=analytics.all(u.id,u.id,u.id,u.id,u.id).map(r=>({
        classId:r.class_id,code:r.code,title:r.title,modules:{completed:r.module_done,total:r.module_total,percent:r.module_total?Math.round(r.module_done/r.module_total*100):0},
        attendance:{attended:r.attendance_attended,total:r.attendance_total,percent:r.attendance_total?Math.round(r.attendance_attended/r.attendance_total*100):null},submissions:r.submissions
      }));
      send(res,200,{subjects}); return true;
    }
    if(p==='/api/student/attendance-appeals' && m==='GET') { const u=onlyStudent(req); send(res,200,{appeals:appealList.all(u.id)}); return true; }
    if(p==='/api/student/attendance-appeals' && m==='POST') {
      const u=onlyStudent(req), b=await readJson(req), classId=Number(b.classId), date=clean(b.sessionDate,10), reason=clean(b.reason,1000);
      if(!Number.isSafeInteger(classId)||!cls.get(classId)||!enrolled.get(classId,u.id)) throw httpErr(404,'Enrolled class not found');
      if(!DATE_RE.test(date)||Number.isNaN(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date) throw httpErr(400,'Enter a valid attendance date');
      if(date>todayInCollege()) throw httpErr(400,'Attendance correction requests cannot be for a future date');
      const weekday=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(date+'T00:00:00Z').getUTCDay()];if(weekday!==cls.get(classId).day) throw httpErr(400,'Choose a date matching this class schedule');
      if(reason.length<10) throw httpErr(400,'Explain the attendance correction request in at least 10 characters');
      try { appealInsert.run(u.id,classId,date,reason); } catch(e) { if(String(e.message).includes('UNIQUE')) throw httpErr(409,'You already submitted a request for this class and date'); throw e; }
      audit(u.username,'attendance_appeal_requested',`${classId}:${date}`,ip); send(res,201,{submitted:true}); return true;
    }
    if(p==='/api/student/certificate-requests' && m==='GET') { const u=onlyStudent(req); send(res,200,{requests:certReqList.all(u.id)}); return true; }
    if(p==='/api/student/certificate-requests' && m==='POST') {
      const u=onlyStudent(req), b=await readJson(req), type=clean(b.type,60), reason=clean(b.reason,500);
      if(!['bonafide','course-completion','participation','achievement','other'].includes(type)) throw httpErr(400,'Choose a valid certificate type');
      try { certReqInsert.run(u.id,type,reason); } catch(e) { if(String(e.message).includes('UNIQUE')) throw httpErr(409,'A request for this certificate type already exists'); throw e; }
      audit(u.username,'certificate_requested',type,ip); send(res,201,{submitted:true}); return true;
    }
    if(p==='/api/student/certificates' && m==='GET') { const u=onlyStudent(req); send(res,200,{certificates:certList.all(u.id)}); return true; }

    // Staff decision APIs complete the server-side review loop while keeping each
    // teacher restricted to appeals for classes they own. Admins can review all.
    if(p==='/api/workflows/attendance-appeals' && m==='GET') {
      const u=auth(req); if(!['teacher','admin'].includes(u.role)) throw httpErr(403,'Staff only');
      const rows=u.role==='admin'
        ? db.prepare(`SELECT aa.id,aa.student_id studentId,s.name studentName,aa.class_id classId,co.code,co.title,aa.session_date sessionDate,aa.reason,aa.status,aa.decision_note decisionNote,aa.created_at createdAt FROM attendance_appeals aa JOIN users s ON s.id=aa.student_id JOIN classes c ON c.id=aa.class_id JOIN courses co ON co.id=c.course_id ORDER BY aa.created_at DESC LIMIT 500`).all()
        : db.prepare(`SELECT aa.id,aa.student_id studentId,s.name studentName,aa.class_id classId,co.code,co.title,aa.session_date sessionDate,aa.reason,aa.status,aa.decision_note decisionNote,aa.created_at createdAt FROM attendance_appeals aa JOIN users s ON s.id=aa.student_id JOIN classes c ON c.id=aa.class_id JOIN courses co ON co.id=c.course_id WHERE c.teacher_id=? ORDER BY aa.created_at DESC`).all(u.id);
      send(res,200,{appeals:rows}); return true;
    }
    const appealDecision=/^\/api\/attendance-appeals\/(\d{1,9})\/decision$/.exec(p);
    if(appealDecision && m==='POST') {
      const u=auth(req); if(!['teacher','admin'].includes(u.role)) throw httpErr(403,'Staff only');
      const row=db.prepare(`SELECT aa.id,aa.student_id,aa.class_id,aa.status,c.teacher_id FROM attendance_appeals aa JOIN classes c ON c.id=aa.class_id WHERE aa.id=?`).get(Number(appealDecision[1]));
      if(!row || (u.role==='teacher' && row.teacher_id!==u.id)) throw httpErr(404,'Attendance request not found');
      if(row.status!=='pending') throw httpErr(409,'This attendance request has already been decided');
      const b=await readJson(req), status=b.status, note=clean(b.note,500);
      if(!['approved','rejected'].includes(status)) throw httpErr(400,'Decision must be approved or rejected');
      const result=db.prepare(`UPDATE attendance_appeals SET status=?,decision_note=?,decided_by=?,decided_at=datetime('now') WHERE id=? AND status='pending'`).run(status,note,u.id,row.id);
      if(!result.changes) throw httpErr(409,'This attendance request has already been decided');
      if(status==='approved') db.prepare(`UPDATE attendance SET status='present' WHERE student_id=? AND class_id=? AND session_date=?`).run(row.student_id,row.class_id,db.prepare('SELECT session_date FROM attendance_appeals WHERE id=?').get(row.id).session_date);
      notify.run(row.student_id,'Attendance correction request updated',`Your attendance correction request was ${status}.`);
      audit(u.username,'decide_attendance_appeal',`${row.id}:${status}`,ip); send(res,200,{ok:true,status}); return true;
    }
    if(p==='/api/admin/certificate-eligibility-policy'&&m==='GET'){
      const u=auth(req);if(u.role!=='admin')throw httpErr(403,'Administrators only');const row=db.prepare('SELECT policy_json policyJson,active,version,updated_at updatedAt FROM certificate_eligibility_policy WHERE id=1').get();send(res,200,{policy:row?{...row,active:row.active===1,settings:JSON.parse(row.policyJson)}:null,certificateTypes});return true;
    }
    if(p==='/api/admin/certificate-eligibility-policy'&&m==='PUT'){
      const u=auth(req);if(u.role!=='admin')throw httpErr(403,'Administrators only');const b=await readJson(req),appliesTo=b.appliesTo;
      if(!Array.isArray(appliesTo)||!appliesTo.length||appliesTo.some(t=>!certificateTypes.includes(t))||new Set(appliesTo).size!==appliesTo.length)throw httpErr(400,'Choose one or more valid certificate types');
      const attendance=b.minimumAttendancePercent===null||b.minimumAttendancePercent===''?null:Number(b.minimumAttendancePercent),grades=b.minimumPublishedGradePercent===null||b.minimumPublishedGradePercent===''?null:Number(b.minimumPublishedGradePercent);
      if(attendance!==null&&(!Number.isFinite(attendance)||attendance<0||attendance>100))throw httpErr(400,'Minimum attendance must be between 0 and 100');
      if(grades!==null&&(!Number.isFinite(grades)||grades<0||grades>100))throw httpErr(400,'Minimum published grade percentage must be between 0 and 100');
      if(typeof b.requireAllModulesComplete!=='boolean'||typeof b.active!=='boolean')throw httpErr(400,'Choose module completion and policy active settings');
      if(b.active&&attendance===null&&grades===null&&!b.requireAllModulesComplete)throw httpErr(400,'An active policy must contain at least one eligibility criterion');
      const settings={appliesTo,minimumAttendancePercent:attendance,minimumPublishedGradePercent:grades,requireAllModulesComplete:b.requireAllModulesComplete};
      db.prepare(`INSERT INTO certificate_eligibility_policy(id,policy_json,active,version,updated_by,updated_at) VALUES(1,?,?,1,?,datetime('now')) ON CONFLICT(id) DO UPDATE SET policy_json=excluded.policy_json,active=excluded.active,version=certificate_eligibility_policy.version+1,updated_by=excluded.updated_by,updated_at=datetime('now')`).run(JSON.stringify(settings),b.active?1:0,u.id);
      audit(u.username,'update_certificate_eligibility_policy',String(settings.appliesTo.join(',')),ip);send(res,200,{ok:true,policy:settings,active:b.active});return true;
    }
    if(p==='/api/workflows/certificate-requests' && m==='GET') {
      const u=auth(req); if(u.role!=='admin') throw httpErr(403,'Administrators only');
      const rows=db.prepare(`SELECT r.id,r.student_id studentId,s.name studentName,s.username,r.certificate_type certificateType,r.reason,r.status,r.decision_note decisionNote,r.created_at createdAt FROM student_certificate_requests r JOIN users s ON s.id=r.student_id ORDER BY r.created_at DESC LIMIT 500`).all();
      send(res,200,{requests:rows.map(r=>({...r,eligibility:evaluateCertificateEligibility(db,r.studentId,r.certificateType)}))}); return true;
    }
    const certDecision=/^\/api\/certificate-requests\/(\d{1,9})\/decision$/.exec(p);
    if(certDecision && m==='POST') {
      const u=auth(req); if(u.role!=='admin') throw httpErr(403,'Administrators only');
      const row=db.prepare('SELECT id,student_id,status FROM student_certificate_requests WHERE id=?').get(Number(certDecision[1]));
      if(!row) throw httpErr(404,'Certificate request not found');
      if(row.status!=='pending') throw httpErr(409,'This certificate request has already been decided');
      const b=await readJson(req), status=b.status, note=clean(b.note,500);
      if(!['approved','rejected'].includes(status)) throw httpErr(400,'Decision must be approved or rejected');
      const requestType=db.prepare('SELECT certificate_type FROM student_certificate_requests WHERE id=?').get(row.id).certificate_type;
      let decisionNote=note;
      if(status==='approved'){
        const eligibility=evaluateCertificateEligibility(db,row.student_id,requestType);
        if(eligibility.configured&&!eligibility.eligible)throw httpErr(409,'Certificate eligibility policy is not met. Review the failed criteria before issuing.');
        if(!eligibility.configured){if(note.length<20)throw httpErr(400,'No college policy applies. Record a manual eligibility review note of at least 20 characters.');decisionNote=note;}
      }
      const result=db.prepare(`UPDATE student_certificate_requests SET status=?,decision_note=?,decided_by=?,decided_at=datetime('now') WHERE id=? AND status='pending'`).run(status,decisionNote,u.id,row.id);
      if(!result.changes) throw httpErr(409,'This certificate request has already been decided');
      if(status==='approved') {
        const exists=db.prepare('SELECT id FROM student_certificates WHERE student_id=? AND certificate_type=? AND revoked_at IS NULL').get(row.student_id,db.prepare('SELECT certificate_type FROM student_certificate_requests WHERE id=?').get(row.id).certificate_type);
        if(!exists) {
          const request=db.prepare('SELECT certificate_type FROM student_certificate_requests WHERE id=?').get(row.id);
          const code=require('node:crypto').randomUUID();
          const title=`${request.certificate_type.replace(/-/g,' ').replace(/\b\w/g,c=>c.toUpperCase())} Certificate`;
          const issued=db.prepare('INSERT INTO student_certificates(student_id,certificate_type,title,verification_code,file_url) VALUES(?,?,?,?,?)').run(row.student_id,request.certificate_type,title,code,'pending');
          db.prepare('UPDATE student_certificates SET file_url=? WHERE id=?').run('/api/student/certificates/'+Number(issued.lastInsertRowid)+'/download',Number(issued.lastInsertRowid));
          try { signCertificate(db, Number(issued.lastInsertRowid)); } catch (e) { db.prepare('DELETE FROM student_certificates WHERE id=?').run(Number(issued.lastInsertRowid)); db.prepare("UPDATE student_certificate_requests SET status='pending',decision_note='Certificate issuance blocked: signing configuration unavailable',decided_by=NULL,decided_at=NULL WHERE id=?").run(row.id); throw e; }
        }
      }
      notify.run(row.student_id,'Certificate request updated',`Your certificate request was ${status}.`);
      audit(u.username,'decide_certificate_request',`${row.id}:${status}`,ip); send(res,200,{ok:true,status}); return true;
    }
    return false;
  }
  return {handle};
}
module.exports={migrate,studentPortalModule};
