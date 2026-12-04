'use strict';
// Additive college-management layer. Existing users, sessions and academic records are never rewritten.
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;
const CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,11}$/;
const LABEL_RE = /^[\p{L}\p{N} .,&()'\-/]{2,100}$/u;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const clean = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const dateOK = v => DATE_RE.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS academic_terms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL UNIQUE,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','active','completed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK(start_date <= end_date)
    );
    CREATE TABLE IF NOT EXISTS profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      roll_no TEXT UNIQUE,
      department_id INTEGER REFERENCES departments(id),
      program TEXT NOT NULL DEFAULT '',
      semester INTEGER,
      section TEXT NOT NULL DEFAULT '',
      designation TEXT NOT NULL DEFAULT '',
      guardian_name TEXT NOT NULL DEFAULT '',
      guardian_phone TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS grade_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL CHECK(category IN ('internal','lab','exam','project','other')),
      title TEXT NOT NULL,
      marks REAL NOT NULL CHECK(marks >= 0),
      max_marks REAL NOT NULL CHECK(max_marks > 0 AND marks <= max_marks),
      published INTEGER NOT NULL DEFAULT 0,
      recorded_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      audience TEXT NOT NULL CHECK(audience IN ('all','students','teachers','class')),
      class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK((audience = 'class' AND class_id IS NOT NULL) OR (audience <> 'class' AND class_id IS NULL))
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'announcement',
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS calendar_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      audience TEXT NOT NULL DEFAULT 'all' CHECK(audience IN ('all','students','teachers')),
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK(start_date <= end_date)
    );
    CREATE TABLE IF NOT EXISTS grade_review_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      grade_id INTEGER NOT NULL REFERENCES grade_records(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      decision_note TEXT NOT NULL DEFAULT '',
      decided_by INTEGER REFERENCES users(id),
      decided_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_grade_review_one_pending ON grade_review_requests(grade_id) WHERE status='pending';
    CREATE INDEX IF NOT EXISTS idx_grade_review_status ON grade_review_requests(status,created_at);
    CREATE TABLE IF NOT EXISTS grade_change_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      grade_id INTEGER NOT NULL REFERENCES grade_records(id) ON DELETE CASCADE,
      old_marks REAL NOT NULL,
      new_marks REAL NOT NULL,
      reason TEXT NOT NULL,
      changed_by INTEGER NOT NULL REFERENCES users(id),
      review_request_id INTEGER REFERENCES grade_review_requests(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_grades_student ON grade_records(student_id, published);
    CREATE INDEX IF NOT EXISTS idx_announcements_created ON announcements(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_calendar_dates ON calendar_events(start_date, end_date);
  `);
}

function collegeModule(db, { auth, readJson, send, httpErr, audit }) {
  const isAdmin = u => u.role === 'admin';
  const ownedClass = (u, id) => {
    const c = db.prepare('SELECT id, teacher_id FROM classes WHERE id = ?').get(id);
    if (!c || (u.role !== 'admin' && c.teacher_id !== u.id)) throw httpErr(404, 'Class not found');
    return c;
  };
  const studentInClass = (classId, studentId) => !!db.prepare('SELECT 1 FROM enrolments WHERE class_id = ? AND student_id = ?').get(classId, studentId);

  async function handle(req, res, p, ip) {
    const method = req.method;
    if (method === 'GET' && p === '/api/profile') {
      const u = auth(req);
      const profile = db.prepare(`SELECT p.email,p.phone,p.roll_no,p.program,p.semester,p.section,p.designation,p.guardian_name,p.guardian_phone,d.id department_id,d.code department_code,d.name department_name
        FROM profiles p LEFT JOIN departments d ON d.id=p.department_id WHERE p.user_id=?`).get(u.id) || {};
      send(res, 200, { profile: { ...profile, user: { username: u.username, name: u.name, role: u.role } } }); return true;
    }
    if (method === 'PATCH' && p === '/api/profile') {
      const u = auth(req), b = await readJson(req);
      const email = clean(b.email, 254), phone = clean(b.phone, 20);
      if (email && !EMAIL_RE.test(email)) throw httpErr(400, 'Enter a valid email address');
      if (phone && !PHONE_RE.test(phone)) throw httpErr(400, 'Enter a valid phone number');
      db.prepare(`INSERT INTO profiles(user_id,email,phone) VALUES(?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,phone=excluded.phone,updated_at=datetime('now')`).run(u.id, email, phone);
      audit(u.username, 'update_contact_profile', u.username, ip);
      send(res, 200, { ok: true }); return true;
    }
    if (method === 'GET' && p === '/api/admin/departments') {
      const u = auth(req); if (!isAdmin(u)) throw httpErr(403, 'Not allowed');
      send(res, 200, { departments: db.prepare('SELECT id,code,name FROM departments ORDER BY name').all() }); return true;
    }
    if (method === 'POST' && p === '/api/admin/departments') {
      const u = auth(req); if (!isAdmin(u)) throw httpErr(403, 'Not allowed');
      const b = await readJson(req), code = clean(b.code, 12).toUpperCase(), name = clean(b.name, 100);
      if (!CODE_RE.test(code) || !LABEL_RE.test(name)) throw httpErr(400, 'Enter a valid department code and name');
      try { const result = db.prepare('INSERT INTO departments(code,name) VALUES(?,?)').run(code, name); audit(u.username, 'create_department', code, ip); send(res, 201, { department: { id: Number(result.lastInsertRowid), code, name } }); }
      catch (e) { if (String(e.message).includes('UNIQUE')) throw httpErr(409, 'Department code or name already exists'); throw e; }
      return true;
    }
    if (method === 'GET' && p === '/api/admin/academic-terms') {
      const u = auth(req); if (!isAdmin(u)) throw httpErr(403, 'Not allowed');
      send(res, 200, { terms: db.prepare('SELECT id,label,start_date startDate,end_date endDate,status FROM academic_terms ORDER BY start_date DESC').all() }); return true;
    }
    if (method === 'POST' && p === '/api/admin/academic-terms') {
      const u = auth(req); if (!isAdmin(u)) throw httpErr(403, 'Not allowed');
      const b = await readJson(req), label = clean(b.label, 80), start = clean(b.startDate, 10), end = clean(b.endDate, 10), status = b.status || 'planned';
      if (!LABEL_RE.test(label) || !dateOK(start) || !dateOK(end) || start > end || !['planned','active','completed'].includes(status)) throw httpErr(400, 'Enter a valid academic term and date range');
      try { const r = db.prepare('INSERT INTO academic_terms(label,start_date,end_date,status) VALUES(?,?,?,?)').run(label,start,end,status); audit(u.username,'create_academic_term',label,ip); send(res,201,{term:{id:Number(r.lastInsertRowid),label,startDate:start,endDate:end,status}}); }
      catch(e) { if(String(e.message).includes('UNIQUE')) throw httpErr(409,'Academic term already exists'); throw e; }
      return true;
    }
    if (method === 'GET' && p === '/api/admin/profiles') {
      const u = auth(req); if (!isAdmin(u)) throw httpErr(403, 'Not allowed');
      const profiles = db.prepare(`SELECT u.username,u.name,u.role,p.email,p.phone,p.roll_no rollNo,p.program,p.semester,p.section,p.designation,p.guardian_name guardianName,p.guardian_phone guardianPhone,d.id departmentId,d.name department
        FROM users u LEFT JOIN profiles p ON p.user_id=u.id LEFT JOIN departments d ON d.id=p.department_id WHERE u.role IN ('student','teacher') ORDER BY u.name`).all();
      send(res,200,{profiles}); return true;
    }
    const profileMatch = /^\/api\/admin\/profiles\/([A-Za-z0-9]{3,30})$/.exec(p);
    if (method === 'PUT' && profileMatch) {
      const u = auth(req); if (!isAdmin(u)) throw httpErr(403, 'Not allowed');
      const target = db.prepare('SELECT id,role,username FROM users WHERE username=? AND role IN (\'student\',\'teacher\')').get(profileMatch[1]);
      if (!target) throw httpErr(404,'Account not found');
      const b = await readJson(req), roll = clean(b.rollNo,30), program=clean(b.program,100), section=clean(b.section,10), designation=clean(b.designation,80), guardianName=clean(b.guardianName,100), guardianPhone=clean(b.guardianPhone,20);
      const semester = b.semester == null || b.semester === '' ? null : Number(b.semester), departmentId = b.departmentId == null || b.departmentId === '' ? null : Number(b.departmentId);
      if (semester !== null && (!Number.isInteger(semester) || semester < 1 || semester > 12)) throw httpErr(400,'Semester must be between 1 and 12');
      if (departmentId !== null && !db.prepare('SELECT 1 FROM departments WHERE id=?').get(departmentId)) throw httpErr(400,'Choose a valid department');
      if (roll && !/^[A-Za-z0-9/-]{2,30}$/.test(roll)) throw httpErr(400,'Enter a valid roll number');
      if (guardianPhone && !PHONE_RE.test(guardianPhone)) throw httpErr(400,'Enter a valid guardian phone number');
      try { db.prepare(`INSERT INTO profiles(user_id,roll_no,department_id,program,semester,section,designation,guardian_name,guardian_phone)
        VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET roll_no=excluded.roll_no,department_id=excluded.department_id,program=excluded.program,semester=excluded.semester,section=excluded.section,designation=excluded.designation,guardian_name=excluded.guardian_name,guardian_phone=excluded.guardian_phone,updated_at=datetime('now')`)
        .run(target.id,roll||null,departmentId,program,semester,section,designation,guardianName,guardianPhone); }
      catch(e) { if(String(e.message).includes('UNIQUE')) throw httpErr(409,'Roll number is already assigned'); throw e; }
      audit(u.username,'update_academic_profile',target.username,ip); send(res,200,{ok:true}); return true;
    }
    if (method === 'GET' && p === '/api/grades') {
      const u = auth(req);
      let rows;
      if (u.role === 'student') rows = db.prepare(`SELECT g.id,g.category,g.title,g.marks,g.max_marks maxMarks,g.created_at createdAt,co.code courseCode,co.title courseTitle,c.section,c.term
        FROM grade_records g JOIN classes c ON c.id=g.class_id JOIN courses co ON co.id=c.course_id WHERE g.student_id=? AND g.published=1 ORDER BY g.created_at DESC`).all(u.id);
      else if (u.role === 'admin') rows = db.prepare(`SELECT g.id,g.student_id studentId,s.username,s.name studentName,g.category,g.title,g.marks,g.max_marks maxMarks,g.published,g.created_at createdAt,co.code courseCode,c.id classId
        FROM grade_records g JOIN users s ON s.id=g.student_id JOIN classes c ON c.id=g.class_id JOIN courses co ON co.id=c.course_id ORDER BY g.created_at DESC LIMIT 500`).all();
      else rows = db.prepare(`SELECT g.id,g.student_id studentId,s.username,s.name studentName,g.category,g.title,g.marks,g.max_marks maxMarks,g.published,g.created_at createdAt,co.code courseCode,c.id classId
        FROM grade_records g JOIN users s ON s.id=g.student_id JOIN classes c ON c.id=g.class_id JOIN courses co ON co.id=c.course_id WHERE c.teacher_id=? ORDER BY g.created_at DESC LIMIT 500`).all(u.id);
      send(res,200,{grades:rows}); return true;
    }
    const classGrades = /^\/api\/classes\/(\d{1,9})\/grades$/.exec(p);
    if (method === 'POST' && classGrades) {
      const u = auth(req); if (!['admin','teacher'].includes(u.role)) throw httpErr(403,'Not allowed');
      const classId=Number(classGrades[1]); ownedClass(u,classId);
      const b=await readJson(req), username=clean(b.username,30), category=b.category, title=clean(b.title,120), marks=Number(b.marks), maxMarks=Number(b.maxMarks);
      const student=db.prepare("SELECT id FROM users WHERE username=? AND role='student' AND disabled=0").get(username);
      if(!student || !studentInClass(classId,student.id)) throw httpErr(404,'Enrolled student not found');
      if(!['internal','lab','exam','project','other'].includes(category) || !LABEL_RE.test(title) || !Number.isFinite(marks) || !Number.isFinite(maxMarks) || maxMarks<=0 || marks<0 || marks>maxMarks || maxMarks>10000) throw httpErr(400,'Enter valid grade details');
      const result=db.prepare('INSERT INTO grade_records(class_id,student_id,category,title,marks,max_marks,recorded_by) VALUES(?,?,?,?,?,?,?)').run(classId,student.id,category,title,marks,maxMarks,u.id);
      audit(u.username,'record_grade',`${classId}:${username}`,ip); send(res,201,{grade:{id:Number(result.lastInsertRowid),username,category,title,marks,maxMarks,published:false}}); return true;
    }
    const gradeReviewRequest = /^\/api\/grades\/(\d{1,9})\/review-requests$/.exec(p);
    if (method === 'POST' && gradeReviewRequest) {
      const u = auth(req); if (u.role !== 'student') throw httpErr(403, 'Only students can request a result review');
      const gradeId = Number(gradeReviewRequest[1]);
      const grade = db.prepare('SELECT id,student_id,published FROM grade_records WHERE id=?').get(gradeId);
      if (!grade || grade.student_id !== u.id || grade.published !== 1) throw httpErr(404, 'Published result not found');
      const b = await readJson(req), reason = clean(b.reason, 1000);
      if (reason.length < 15) throw httpErr(400, 'Explain the reason in at least 15 characters');
      try {
        const result = db.prepare('INSERT INTO grade_review_requests(grade_id,student_id,reason) VALUES(?,?,?)').run(gradeId,u.id,reason);
        audit(u.username,'request_grade_review',String(gradeId),ip);
        send(res,201,{request:{id:Number(result.lastInsertRowid),status:'pending'}});
      } catch (error) {
        if (String(error.message).includes('UNIQUE')) throw httpErr(409,'A review request is already pending for this result');
        throw error;
      }
      return true;
    }
    if (method === 'GET' && p === '/api/admin/grade-review-requests') {
      const u = auth(req); if (u.role !== 'admin') throw httpErr(403,'Administrator access required');
      const rows = db.prepare(`SELECT r.id,r.grade_id gradeId,r.reason,r.status,r.decision_note decisionNote,r.created_at createdAt,
        s.username,s.name studentName,g.title gradeTitle,g.marks,g.max_marks maxMarks,co.code courseCode,c.section
        FROM grade_review_requests r JOIN users s ON s.id=r.student_id JOIN grade_records g ON g.id=r.grade_id
        JOIN classes c ON c.id=g.class_id JOIN courses co ON co.id=c.course_id
        WHERE r.status='pending' ORDER BY r.created_at,r.id LIMIT 300`).all();
      send(res,200,{requests:rows}); return true;
    }
    const decideGradeReview = /^\/api\/admin\/grade-review-requests\/(\d{1,9})\/decision$/.exec(p);
    if (method === 'POST' && decideGradeReview) {
      const u = auth(req); if (u.role !== 'admin') throw httpErr(403,'Administrator access required');
      const id = Number(decideGradeReview[1]), b = await readJson(req);
      const decision = b.decision, note = clean(b.note,500);
      if (!['approved','rejected'].includes(decision) || note.length < 10) throw httpErr(400,'Choose approve/reject and provide a decision note of at least 10 characters');
      const request = db.prepare(`SELECT r.id,r.grade_id,r.student_id,g.marks,g.max_marks,g.published
        FROM grade_review_requests r JOIN grade_records g ON g.id=r.grade_id WHERE r.id=? AND r.status='pending'`).get(id);
      if (!request) throw httpErr(404,'Pending review request not found');
      let newMarks = request.marks;
      if (decision === 'approved') {
        newMarks = Number(b.newMarks);
        if (!Number.isFinite(newMarks) || newMarks < 0 || newMarks > request.max_marks) throw httpErr(400,`New marks must be between 0 and ${request.max_marks}`);
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = db.prepare("SELECT id FROM grade_review_requests WHERE id=? AND status='pending'").get(id);
        if (!current) throw httpErr(409,'Review request was already decided');
        if (decision === 'approved') {
          db.prepare('INSERT INTO grade_change_history(grade_id,old_marks,new_marks,reason,changed_by,review_request_id) VALUES(?,?,?,?,?,?)').run(request.grade_id,request.marks,newMarks,note,u.id,id);
          db.prepare("UPDATE grade_records SET marks=?,updated_at=datetime('now') WHERE id=?").run(newMarks,request.grade_id);
        }
        db.prepare("UPDATE grade_review_requests SET status=?,decision_note=?,decided_by=?,decided_at=datetime('now') WHERE id=? AND status='pending'").run(decision,note,u.id,id);
        db.prepare("INSERT INTO notifications(user_id,title,body,kind) VALUES(?,?,?,'grade')").run(request.student_id,'Result review completed',decision==='approved'?'Your result review was approved. Sign in to view the updated result.':'Your result review was not approved. Sign in to view the decision note.');
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
      audit(u.username,`decide_grade_review_${decision}`,String(id),ip);
      send(res,200,{ok:true,status:decision,newMarks:decision==='approved'?newMarks:undefined}); return true;
    }
    if (method === 'GET' && p === '/api/my/grade-review-requests') {
      const u = auth(req); if (u.role !== 'student') throw httpErr(403,'Students only');
      const rows = db.prepare(`SELECT r.id,r.grade_id gradeId,r.reason,r.status,r.decision_note decisionNote,r.created_at createdAt,
        g.title gradeTitle,g.marks,g.max_marks maxMarks FROM grade_review_requests r JOIN grade_records g ON g.id=r.grade_id
        WHERE r.student_id=? ORDER BY r.created_at DESC LIMIT 100`).all(u.id);
      send(res,200,{requests:rows}); return true;
    }
    if (method === 'GET' && p === '/api/admin/grade-change-history') {
      const u = auth(req); if (u.role !== 'admin') throw httpErr(403,'Administrator access required');
      const rows = db.prepare(`SELECT h.id,h.grade_id gradeId,h.old_marks oldMarks,h.new_marks newMarks,h.reason,
        h.created_at createdAt,g.title gradeTitle,s.username studentUsername FROM grade_change_history h
        JOIN grade_records g ON g.id=h.grade_id JOIN users s ON s.id=g.student_id ORDER BY h.created_at DESC LIMIT 300`).all();
      send(res,200,{history:rows}); return true;
    }
    const publishGrade = /^\/api\/grades\/(\d{1,9})\/publish$/.exec(p);
    if (method === 'POST' && publishGrade) {
      const u=auth(req); if(!['admin','teacher'].includes(u.role)) throw httpErr(403,'Not allowed');
      const grade=db.prepare('SELECT g.id,g.student_id,g.class_id,c.teacher_id FROM grade_records g JOIN classes c ON c.id=g.class_id WHERE g.id=?').get(Number(publishGrade[1]));
      if(!grade || (u.role!=='admin' && grade.teacher_id!==u.id)) throw httpErr(404,'Grade not found');
      db.prepare('UPDATE grade_records SET published=1,updated_at=datetime(\'now\') WHERE id=?').run(grade.id);
      db.prepare("INSERT INTO notifications(user_id,title,body,kind) VALUES(?,?,?,'grade')").run(grade.student_id,'New result published','A new academic result is available in your Results section.');
      audit(u.username,'publish_grade',String(grade.id),ip); send(res,200,{ok:true}); return true;
    }
    if (method === 'GET' && p === '/api/announcements') {
      const u=auth(req);
      const rows=db.prepare(`SELECT a.id,a.audience,a.class_id classId,a.title,a.body,a.created_at createdAt,u.name createdBy
        FROM announcements a JOIN users u ON u.id=a.created_by WHERE a.audience='all' OR (a.audience='students' AND ?='student') OR (a.audience='teachers' AND ?='teacher') OR (a.audience='class' AND (?='admin' OR (?='teacher' AND EXISTS(SELECT 1 FROM classes c WHERE c.id=a.class_id AND c.teacher_id=?)) OR (?='student' AND EXISTS(SELECT 1 FROM enrolments e WHERE e.class_id=a.class_id AND e.student_id=?)))) ORDER BY a.created_at DESC LIMIT 100`).all(u.role,u.role,u.role,u.role,u.id,u.role,u.id);
      send(res,200,{announcements:rows}); return true;
    }
    if (method === 'POST' && p === '/api/announcements') {
      const u=auth(req); if(!['admin','teacher'].includes(u.role)) throw httpErr(403,'Not allowed');
      const b=await readJson(req), audience=b.audience, classId=b.classId==null?null:Number(b.classId), title=clean(b.title,120), body=clean(b.body,2000);
      if(!['all','students','teachers','class'].includes(audience) || !LABEL_RE.test(title) || body.length<1) throw httpErr(400,'Enter valid announcement details');
      if(u.role==='teacher' && audience!=='class') throw httpErr(403,'Teachers can announce only to their own classes');
      if(audience==='class') ownedClass(u,classId); else if(classId!==null) throw httpErr(400,'Class is only valid for class announcements');
      const result=db.prepare('INSERT INTO announcements(audience,class_id,title,body,created_by) VALUES(?,?,?,?,?)').run(audience,classId,title,body,u.id);
      let recipients;
      if(audience==='all') recipients=db.prepare('SELECT id FROM users WHERE disabled=0').all();
      else if(audience==='students') recipients=db.prepare("SELECT id FROM users WHERE role='student' AND disabled=0").all();
      else if(audience==='teachers') recipients=db.prepare("SELECT id FROM users WHERE role='teacher' AND disabled=0").all();
      else recipients=db.prepare("SELECT e.student_id id FROM enrolments e JOIN users u ON u.id=e.student_id WHERE e.class_id=? AND u.disabled=0 UNION SELECT c.teacher_id id FROM classes c JOIN users u ON u.id=c.teacher_id WHERE c.id=? AND u.disabled=0").all(classId,classId);
      const ins=db.prepare("INSERT INTO notifications(user_id,title,body,kind) VALUES(?,?,?,'announcement')");
      db.exec('BEGIN IMMEDIATE');
      try { for (const recipient of recipients) ins.run(recipient.id,title,body); db.exec('COMMIT'); }
      catch (error) { db.exec('ROLLBACK'); throw error; }
      audit(u.username,'publish_announcement',String(result.lastInsertRowid),ip); send(res,201,{announcement:{id:Number(result.lastInsertRowid),audience,title,body}}); return true;
    }
    if (method === 'GET' && p === '/api/notifications') {
      const u=auth(req); const notifications=db.prepare('SELECT id,title,body,kind,read_at readAt,created_at createdAt FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(u.id);
      send(res,200,{notifications,unread:notifications.filter(n=>!n.readAt).length}); return true;
    }
    const readNotification=/^\/api\/notifications\/(\d{1,9})\/read$/.exec(p);
    if(method==='POST' && readNotification){
      const u=auth(req); const result=db.prepare("UPDATE notifications SET read_at=datetime('now') WHERE id=? AND user_id=?").run(Number(readNotification[1]),u.id);
      if(!result.changes) throw httpErr(404,'Notification not found'); send(res,200,{ok:true}); return true;
    }
    if(method==='GET' && p==='/api/calendar'){
      const u=auth(req);
      const events = u.role==='admin'
        ? db.prepare('SELECT id,title,description,start_date startDate,end_date endDate,audience FROM calendar_events ORDER BY start_date LIMIT 200').all()
        : db.prepare(`SELECT id,title,description,start_date startDate,end_date endDate,audience FROM calendar_events WHERE audience='all' OR audience=? ORDER BY start_date LIMIT 200`).all(u.role==='student'?'students':'teachers');
      send(res,200,{events}); return true;
    }
    if(method==='POST' && p==='/api/calendar'){
      const u=auth(req); if(!isAdmin(u)) throw httpErr(403,'Not allowed'); const b=await readJson(req);
      const title=clean(b.title,120),description=clean(b.description,1000),start=clean(b.startDate,10),end=clean(b.endDate,10),audience=b.audience||'all';
      if(!LABEL_RE.test(title)||!dateOK(start)||!dateOK(end)||start>end||!['all','students','teachers'].includes(audience)) throw httpErr(400,'Enter valid calendar event details');
      const r=db.prepare('INSERT INTO calendar_events(title,description,start_date,end_date,audience,created_by) VALUES(?,?,?,?,?,?)').run(title,description,start,end,audience,u.id);
      audit(u.username,'create_calendar_event',title,ip); send(res,201,{event:{id:Number(r.lastInsertRowid),title,description,startDate:start,endDate:end,audience}}); return true;
    }
    return false;
  }
  return { handle };
}
module.exports={migrate,collegeModule};
