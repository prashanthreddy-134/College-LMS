'use strict';
// Additive student-support workflows: extension requests, class-scoped doubts, and private feedback.
// Every query is scoped by the authenticated user's relationship to the class/assessment.
function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS extension_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assessment_id INTEGER NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      requested_until TEXT NOT NULL DEFAULT '',
      approved_until TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      decision_note TEXT NOT NULL DEFAULT '',
      decided_by INTEGER REFERENCES users(id),
      decided_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(assessment_id, student_id)
    );
    CREATE TABLE IF NOT EXISTS doubt_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','answered','closed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS doubt_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER NOT NULL REFERENCES doubt_threads(id) ON DELETE CASCADE,
      author_id INTEGER NOT NULL REFERENCES users(id),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS doubt_thread_reads (
      thread_id INTEGER NOT NULL REFERENCES doubt_threads(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_read_message_id INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY(thread_id,user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_doubt_reads_user ON doubt_thread_reads(user_id,updated_at);
    CREATE TABLE IF NOT EXISTS course_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comments TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(class_id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_extension_status ON extension_requests(status, assessment_id);
    CREATE INDEX IF NOT EXISTS idx_doubt_class_updated ON doubt_threads(class_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_doubt_messages_thread ON doubt_messages(thread_id, id);
  `);
}

const clean = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s + 'T00:00:00Z').toISOString().slice(0,10) === s;
function workflowModule(db, { auth, readJson, send, httpErr, audit, realtime }) {
  const classFor = db.prepare('SELECT id, teacher_id FROM classes WHERE id=?');
  const enrolled = db.prepare('SELECT 1 FROM enrolments WHERE class_id=? AND student_id=?');
  const assessmentFor = db.prepare('SELECT a.id,a.class_id,a.kind,a.due_date,c.teacher_id FROM assessments a JOIN classes c ON c.id=a.class_id WHERE a.id=?');
  const canManage = (u, cls) => u.role === 'admin' || (u.role === 'teacher' && cls.teacher_id === u.id);
  const canViewClass = (u, cls) => canManage(u, cls) || (u.role === 'student' && !!enrolled.get(cls.id, u.id));
  const threadFor = db.prepare('SELECT t.*,c.teacher_id FROM doubt_threads t JOIN classes c ON c.id=t.class_id WHERE t.id=?');
  const messageList = db.prepare(`SELECT m.id,m.body,m.created_at createdAt,u.name authorName,u.role authorRole
    FROM doubt_messages m JOIN users u ON u.id=m.author_id WHERE m.thread_id=? ORDER BY m.id`);
  const unreadForThread = db.prepare('SELECT COUNT(*) n FROM doubt_messages WHERE thread_id=? AND id>? AND author_id<>?');
  const markRead = (threadId,userId,messageId) => db.prepare(`INSERT INTO doubt_thread_reads(thread_id,user_id,last_read_message_id) VALUES(?,?,?) ON CONFLICT(thread_id,user_id) DO UPDATE SET last_read_message_id=MAX(doubt_thread_reads.last_read_message_id,excluded.last_read_message_id),updated_at=datetime('now')`).run(threadId,userId,messageId);
  const notify = db.prepare("INSERT INTO notifications(user_id,title,body,kind) VALUES(?,?,?,'workflow')");

  async function handle(req,res,p,ip) {
    const method=req.method;
    if (method==='POST' && /^\/api\/assessments\/\d{1,9}\/extension-requests$/.test(p)) {
      const u=auth(req); if(u.role!=='student') throw httpErr(403,'Only students can request an extension');
      const id=Number(p.split('/')[3]); const a=assessmentFor.get(id);
      if(!a || !enrolled.get(a.class_id,u.id) || a.kind!=='assignment') throw httpErr(404,'Assignment not found');
      const b=await readJson(req), reason=clean(b.reason,1000), until=clean(b.requestedUntil,10);
      if(reason.length<10 || (until && (!validDate(until) || (a.due_date && until<a.due_date)))) throw httpErr(400,'Provide a clear reason and a valid requested date');
      try {
        const r=db.prepare('INSERT INTO extension_requests(assessment_id,student_id,reason,requested_until) VALUES(?,?,?,?)').run(id,u.id,reason,until);
        audit(u.username,'request_assignment_extension',String(r.lastInsertRowid),ip);
        notify.run(a.teacher_id,'Assignment extension request','A student has requested an assignment deadline extension.');
        if (realtime) realtime.publish({
          classId: a.class_id,
          recipientIds: [u.id, a.teacher_id],
          event: 'extension.request',
          data: { requestId: Number(r.lastInsertRowid), assessmentId: id, status: 'pending' },
        });
        send(res,201,{request:{id:Number(r.lastInsertRowid),status:'pending'}});
      } catch(e) { if(String(e.message).includes('UNIQUE')) throw httpErr(409,'You already submitted a request for this assignment'); throw e; }
      return true;
    }
    if(method==='GET' && p==='/api/workflows/extension-requests') {
      const u=auth(req); let rows;
      if(u.role==='student') rows=db.prepare(`SELECT r.id,r.assessment_id assessmentId,a.class_id classId,a.title,r.reason,r.requested_until requestedUntil,r.approved_until approvedUntil,r.status,r.decision_note decisionNote,r.created_at createdAt FROM extension_requests r JOIN assessments a ON a.id=r.assessment_id WHERE r.student_id=? ORDER BY r.id DESC`).all(u.id);
      else if(u.role==='teacher') rows=db.prepare(`SELECT r.id,r.assessment_id assessmentId,a.title,r.student_id studentId,s.name studentName,c.id classId,r.reason,r.requested_until requestedUntil,r.approved_until approvedUntil,r.status,r.created_at createdAt FROM extension_requests r JOIN assessments a ON a.id=r.assessment_id JOIN classes c ON c.id=a.class_id JOIN users s ON s.id=r.student_id WHERE c.teacher_id=? ORDER BY r.id DESC`).all(u.id);
      else rows=db.prepare(`SELECT r.id,r.assessment_id assessmentId,a.title,r.student_id studentId,s.name studentName,c.id classId,r.reason,r.requested_until requestedUntil,r.approved_until approvedUntil,r.status,r.created_at createdAt FROM extension_requests r JOIN assessments a ON a.id=r.assessment_id JOIN classes c ON c.id=a.class_id JOIN users s ON s.id=r.student_id ORDER BY r.id DESC LIMIT 500`).all();
      send(res,200,{requests:rows}); return true;
    }
    const decision=/^\/api\/extension-requests\/(\d{1,9})\/decision$/.exec(p);
    if(method==='POST' && decision) {
      const u=auth(req); if(!['teacher','admin'].includes(u.role)) throw httpErr(403,'Not allowed');
      const b=await readJson(req), status=b.status, note=clean(b.note,500);
      if(!['approved','rejected'].includes(status)) throw httpErr(400,'Decision must be approved or rejected');
      const row=db.prepare(`SELECT r.id,r.student_id,r.status,a.id assessment_id,a.class_id,c.teacher_id FROM extension_requests r JOIN assessments a ON a.id=r.assessment_id JOIN classes c ON c.id=a.class_id WHERE r.id=?`).get(Number(decision[1]));
      if(!row || (u.role==='teacher' && row.teacher_id!==u.id)) throw httpErr(404,'Request not found');
      if(row.status!=='pending') throw httpErr(409,'This request has already been decided');
      let approvedUntil='';
      if(status==='approved') {
        approvedUntil=clean(b.newDueDate,10) || clean(db.prepare('SELECT requested_until FROM extension_requests WHERE id=?').get(row.id).requested_until,10);
        if(approvedUntil && !validDate(approvedUntil)) throw httpErr(400,'Enter a valid new due date');
        const originalDue=db.prepare('SELECT due_date FROM assessments WHERE id=?').get(row.assessment_id).due_date || '';
        if(approvedUntil && originalDue && approvedUntil < originalDue) throw httpErr(400,'The approved date cannot be earlier than the original deadline');
      }
      db.prepare("UPDATE extension_requests SET status=?,decision_note=?,approved_until=?,decided_by=?,decided_at=datetime('now') WHERE id=? AND status='pending'").run(status,note,approvedUntil,u.id,row.id);
      notify.run(row.student_id,'Assignment extension request updated',`Your extension request was ${status}.`);
      if (realtime) realtime.publish({
        classId: row.class_id,
        recipientIds: [row.student_id, row.teacher_id],
        event: 'extension.decision',
        data: { requestId: row.id, status },
      });
      audit(u.username,'decide_extension_request',`${row.id}:${status}`,ip); send(res,200,{ok:true,status}); return true;
    }
    if(method==='GET' && p==='/api/doubts/unread') {
      const u=auth(req);let rows=[];
      if(u.role==='student'){
        rows=db.prepare(`SELECT t.class_id classId,COUNT(DISTINCT t.id) unreadThreads,COUNT(m.id) unreadMessages
          FROM doubt_threads t JOIN classes c ON c.id=t.class_id
          JOIN doubt_messages m ON m.thread_id=t.id AND m.author_id<>?
          LEFT JOIN doubt_thread_reads r ON r.thread_id=t.id AND r.user_id=?
          WHERE m.id>COALESCE(r.last_read_message_id,0) AND t.student_id=?
          GROUP BY t.class_id ORDER BY t.class_id`).all(u.id,u.id,u.id);
      }else if(u.role==='teacher'){
        rows=db.prepare(`SELECT t.class_id classId,COUNT(DISTINCT t.id) unreadThreads,COUNT(m.id) unreadMessages
          FROM doubt_threads t JOIN classes c ON c.id=t.class_id
          JOIN doubt_messages m ON m.thread_id=t.id AND m.author_id<>?
          LEFT JOIN doubt_thread_reads r ON r.thread_id=t.id AND r.user_id=?
          WHERE m.id>COALESCE(r.last_read_message_id,0) AND c.teacher_id=?
          GROUP BY t.class_id ORDER BY t.class_id`).all(u.id,u.id,u.id);
      }
      send(res,200,{unreadByClass:rows,totalThreads:rows.reduce((n,r)=>n+r.unreadThreads,0),totalMessages:rows.reduce((n,r)=>n+r.unreadMessages,0)});return true;
    }
    const classDoubts=/^\/api\/classes\/(\d{1,9})\/doubts$/.exec(p);
    if(classDoubts && method==='GET') {
      const u=auth(req), cls=classFor.get(Number(classDoubts[1])); if(!cls || !canViewClass(u,cls)) throw httpErr(404,'Class not found');
      const rows=u.role==='student'
        ? db.prepare(`SELECT t.id,t.subject,t.status,t.created_at createdAt,t.updated_at updatedAt FROM doubt_threads t WHERE t.class_id=? AND t.student_id=? ORDER BY t.updated_at DESC`).all(cls.id,u.id)
        : db.prepare(`SELECT t.id,t.subject,t.status,t.created_at createdAt,t.updated_at updatedAt,s.name studentName FROM doubt_threads t JOIN users s ON s.id=t.student_id WHERE t.class_id=? ORDER BY t.updated_at DESC`).all(cls.id);
      const threads=rows.map(t=>{const messages=messageList.all(t.id),lastRead=db.prepare('SELECT last_read_message_id FROM doubt_thread_reads WHERE thread_id=? AND user_id=?').get(t.id,u.id)?.last_read_message_id||0;const unreadCount=unreadForThread.get(t.id,lastRead,u.id).n;const latest=messages.length?messages[messages.length-1].id:lastRead;if(latest>lastRead)markRead(t.id,u.id,latest);return{...t,messages,unreadCount};});
      send(res,200,{threads,unreadTotal:threads.reduce((n,t)=>n+t.unreadCount,0)}); return true;
    }
    if(classDoubts && method==='POST') {
      const u=auth(req); if(u.role!=='student') throw httpErr(403,'Only enrolled students can open a doubt thread');
      const cls=classFor.get(Number(classDoubts[1])); if(!cls || !enrolled.get(cls.id,u.id)) throw httpErr(404,'Class not found');
      const b=await readJson(req), subject=clean(b.subject,120), body=clean(b.body,2000);
      if(subject.length<3 || body.length<5) throw httpErr(400,'Enter a subject and a useful question');
      const r=db.prepare('INSERT INTO doubt_threads(class_id,student_id,subject) VALUES(?,?,?)').run(cls.id,u.id,subject);
      const threadId=Number(r.lastInsertRowid);const messageResult=db.prepare('INSERT INTO doubt_messages(thread_id,author_id,body) VALUES(?,?,?)').run(threadId,u.id,body);markRead(threadId,u.id,Number(messageResult.lastInsertRowid));
      notify.run(cls.teacher_id,'New student question',`A new question was posted in one of your classes.`);
      const message=db.prepare('SELECT m.id,m.body,m.created_at createdAt,u.name authorName,u.role authorRole FROM doubt_messages m JOIN users u ON u.id=m.author_id WHERE m.id=?').get(Number(messageResult.lastInsertRowid));
      if(realtime)realtime.publish({classId:cls.id,recipientIds:[u.id,cls.teacher_id],event:'doubt.message',data:{threadId,subject,status:'open',message}});
      audit(u.username,'create_doubt_thread',String(threadId),ip); send(res,201,{thread:{id:threadId,subject,status:'open'}}); return true;
    }
    const reply=/^\/api\/doubts\/(\d{1,9})\/replies$/.exec(p);
    if(reply && method==='POST') {
      const u=auth(req), thread=threadFor.get(Number(reply[1])); if(!thread || !canViewClass(u,{id:thread.class_id,teacher_id:thread.teacher_id}) || (u.role==='student' && thread.student_id!==u.id)) throw httpErr(404,'Discussion not found');
      const b=await readJson(req), body=clean(b.body,2000); if(body.length<2) throw httpErr(400,'Reply cannot be empty');
      const messageResult=db.prepare('INSERT INTO doubt_messages(thread_id,author_id,body) VALUES(?,?,?)').run(thread.id,u.id,body);markRead(thread.id,u.id,Number(messageResult.lastInsertRowid));
      const status=u.role==='student'?'open':'answered'; db.prepare("UPDATE doubt_threads SET status=?,updated_at=datetime('now') WHERE id=?").run(status,thread.id);
      const recipient=u.role==='student'?thread.teacher_id:thread.student_id; notify.run(recipient,'New reply to your question','There is a new reply in your class discussion.');
      const message=db.prepare('SELECT m.id,m.body,m.created_at createdAt,u.name authorName,u.role authorRole FROM doubt_messages m JOIN users u ON u.id=m.author_id WHERE m.id=?').get(Number(messageResult.lastInsertRowid));
      if(realtime)realtime.publish({classId:thread.class_id,recipientIds:[thread.student_id,thread.teacher_id],event:'doubt.message',data:{threadId:thread.id,subject:thread.subject,status,message}});
      audit(u.username,'reply_doubt_thread',String(thread.id),ip); send(res,201,{ok:true}); return true;
    }
    if(method==='POST' && /^\/api\/classes\/\d{1,9}\/feedback$/.test(p)) {
      const u=auth(req); if(u.role!=='student') throw httpErr(403,'Only students can submit course feedback');
      const classId=Number(p.split('/')[3]); if(!enrolled.get(classId,u.id)) throw httpErr(404,'Class not found');
      const b=await readJson(req), rating=Number(b.rating), comments=clean(b.comments,1500);
      if(!Number.isInteger(rating)||rating<1||rating>5) throw httpErr(400,'Rating must be between 1 and 5');
      try { db.prepare('INSERT INTO course_feedback(class_id,student_id,rating,comments) VALUES(?,?,?,?)').run(classId,u.id,rating,comments); }
      catch(e) { if(String(e.message).includes('UNIQUE')) throw httpErr(409,'Feedback already submitted for this class'); throw e; }
      audit(u.username,'submit_course_feedback',String(classId),ip); send(res,201,{ok:true}); return true;
    }
    if(method==='GET' && p==='/api/my/feedback') {
      const u=auth(req); if(u.role!=='student') throw httpErr(403,'Not allowed');
      const rows=db.prepare(`SELECT f.id,f.class_id classId,f.rating,f.comments,f.created_at createdAt,co.code courseCode,co.title courseTitle,c.section FROM course_feedback f JOIN classes c ON c.id=f.class_id JOIN courses co ON co.id=c.course_id WHERE f.student_id=? ORDER BY f.created_at DESC`).all(u.id);
      send(res,200,{feedback:rows}); return true;
    }
    if(method==='GET' && p==='/api/admin/feedback-summary') {
      const u=auth(req); if(u.role!=='admin') throw httpErr(403,'Not allowed');
      const rows=db.prepare(`SELECT co.code courseCode,co.title courseTitle,c.section,COUNT(*) responses,ROUND(AVG(f.rating),2) averageRating FROM course_feedback f JOIN classes c ON c.id=f.class_id JOIN courses co ON co.id=c.course_id GROUP BY f.class_id ORDER BY co.code,c.section`).all();
      send(res,200,{summary:rows}); return true;
    }
    return false;
  }
  return {handle};
}
module.exports={migrate,workflowModule};
