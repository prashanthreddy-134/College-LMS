'use strict';
// Transparent academic-support indicators. This is not an automated disciplinary,
// admissions, scholarship, or grading decision system.
function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS student_risk_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      reviewed_by INTEGER NOT NULL REFERENCES users(id),
      outcome TEXT NOT NULL CHECK(outcome IN ('contacted','support_planned','monitoring','resolved','unable_to_reach')),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_student_risk_reviews ON student_risk_reviews(student_id,class_id,created_at DESC);
  `);
}

const clean = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
function indicators(db, studentId, classId) {
  const base = db.prepare(`SELECT c.id classId,co.code courseCode,co.title courseTitle,
    (SELECT COUNT(*) FROM attendance a WHERE a.class_id=c.id AND a.student_id=?) attendanceTotal,
    (SELECT COUNT(*) FROM attendance a WHERE a.class_id=c.id AND a.student_id=? AND a.status IN ('present','late')) attendanceAttended,
    (SELECT COUNT(*) FROM modules m WHERE m.class_id=c.id) moduleTotal,
    (SELECT COUNT(*) FROM module_progress mp JOIN modules m ON m.id=mp.module_id WHERE m.class_id=c.id AND mp.student_id=?) moduleDone,
    (SELECT COUNT(*) FROM assessments x WHERE x.class_id=c.id AND x.kind='assignment' AND x.due_date IS NOT NULL AND x.due_date<date('now') AND NOT EXISTS(SELECT 1 FROM submissions s WHERE s.assessment_id=x.id AND s.student_id=?)) overdueAssignments,
    (SELECT COUNT(*) FROM grade_records g WHERE g.class_id=c.id AND g.student_id=? AND g.published=1) gradeCount,
    (SELECT AVG(100.0*g.marks/g.max_marks) FROM grade_records g WHERE g.class_id=c.id AND g.student_id=? AND g.published=1) gradeAverage
    FROM enrolments e JOIN classes c ON c.id=e.class_id JOIN courses co ON co.id=c.course_id
    WHERE e.student_id=? AND c.id=?`).get(studentId,studentId,studentId,studentId,studentId,studentId,studentId,classId);
  if (!base) return null;
  const flags=[]; let score=0;
  const attendancePercent=base.attendanceTotal ? Math.round(base.attendanceAttended/base.attendanceTotal*100) : null;
  const modulePercent=base.moduleTotal ? Math.round(base.moduleDone/base.moduleTotal*100) : null;
  if (base.attendanceTotal>=3 && attendancePercent<75) { score+=35; flags.push({code:'attendance_below_threshold',severity:attendancePercent<60?'high':'medium',value:attendancePercent,threshold:75}); }
  if (base.overdueAssignments>0) { score+=Math.min(25,base.overdueAssignments*10); flags.push({code:'overdue_assignments',severity:base.overdueAssignments>=3?'high':'medium',value:base.overdueAssignments}); }
  if (base.gradeCount>=2 && Number(base.gradeAverage)<50) { score+=25; flags.push({code:'low_published_grade_average',severity:Number(base.gradeAverage)<35?'high':'medium',value:Math.round(base.gradeAverage),threshold:50}); }
  if (base.moduleTotal>=4 && modulePercent<30) { score+=15; flags.push({code:'low_module_completion',severity:'medium',value:modulePercent,threshold:30}); }
  const attendanceWindows=db.prepare(`SELECT
    SUM(CASE WHEN session_date>=date('now','-30 days') THEN 1 ELSE 0 END) recentTotal,
    SUM(CASE WHEN session_date>=date('now','-30 days') AND status IN ('present','late') THEN 1 ELSE 0 END) recentAttended,
    SUM(CASE WHEN session_date<date('now','-30 days') AND session_date>=date('now','-60 days') THEN 1 ELSE 0 END) priorTotal,
    SUM(CASE WHEN session_date<date('now','-30 days') AND session_date>=date('now','-60 days') AND status IN ('present','late') THEN 1 ELSE 0 END) priorAttended
    FROM attendance WHERE class_id=? AND student_id=?`).get(classId,studentId);
  const recentAttendancePercent=attendanceWindows.recentTotal?Math.round(attendanceWindows.recentAttended/attendanceWindows.recentTotal*100):null;
  const priorAttendancePercent=attendanceWindows.priorTotal?Math.round(attendanceWindows.priorAttended/attendanceWindows.priorTotal*100):null;
  if(attendanceWindows.recentTotal>=2&&attendanceWindows.priorTotal>=2&&priorAttendancePercent-recentAttendancePercent>=15){score+=10;flags.push({code:'attendance_declining_trend',severity:'medium',value:recentAttendancePercent,previous:priorAttendancePercent,delta:recentAttendancePercent-priorAttendancePercent});}
  const gradeHistory=db.prepare('SELECT 100.0*marks/max_marks score FROM grade_records WHERE class_id=? AND student_id=? AND published=1 ORDER BY created_at DESC,id DESC LIMIT 6').all(classId,studentId);
  const recentGrades=gradeHistory.slice(0,3),priorGrades=gradeHistory.slice(3,6);
  const recentGradeAverage=recentGrades.length?Math.round(recentGrades.reduce((n,g)=>n+g.score,0)/recentGrades.length*10)/10:null;
  const priorGradeAverage=priorGrades.length?Math.round(priorGrades.reduce((n,g)=>n+g.score,0)/priorGrades.length*10)/10:null;
  if(recentGrades.length>=2&&priorGrades.length>=2&&priorGradeAverage-recentGradeAverage>=10){score+=10;flags.push({code:'published_grades_declining_trend',severity:'medium',value:recentGradeAverage,previous:priorGradeAverage,delta:recentGradeAverage-priorGradeAverage});}
  score=Math.min(100,score);
  const band=score>=50?'high':score>=25?'medium':'low';
  return {classId:base.classId,courseCode:base.courseCode,courseTitle:base.courseTitle,score,band,scoreType:'transparent_support_priority_heuristic',notProbability:true,flags,metrics:{attendance:{attended:base.attendanceAttended,total:base.attendanceTotal,percent:attendancePercent,recent30DayPercent:recentAttendancePercent,previous30DayPercent:priorAttendancePercent},modules:{completed:base.moduleDone,total:base.moduleTotal,percent:modulePercent},overdueAssignments:base.overdueAssignments,publishedGradeAverage:base.gradeCount?Math.round(base.gradeAverage*10)/10: null,publishedGradeCount:base.gradeCount,gradeTrend:{recentThreeAverage:recentGradeAverage,previousThreeAverage:priorGradeAverage}}};
}
function studentRiskModule(db,{auth,readJson,send,httpErr,audit}) {
  function handleAuth(req,roles){const u=auth(req);if(!roles.includes(u.role))throw httpErr(403,'Not allowed');return u;}
  async function handle(req,res,p,ip){
    if(p==='/api/student/risk-summary'&&req.method==='GET'){
      const u=handleAuth(req,['student']);
      const classes=db.prepare('SELECT class_id FROM enrolments WHERE student_id=? ORDER BY class_id').all(u.id);
      const items=classes.map(x=>indicators(db,u.id,x.class_id)).filter(Boolean);
      const highest=items.reduce((a,b)=>({low:0,medium:1,high:2}[b.band]>{low:0,medium:1,high:2}[a.band]?b:a),{band:'low',score:0,flags:[]});
      send(res,200,{indicators:items,overallBand:highest.band,notice:'These transparent trend and rule-based indicators are supportive prompts, not validated predictions, probabilities, diagnoses or automated academic decisions.'});return true;
    }
    if(p==='/api/staff/student-risk'&&req.method==='GET'){
      const u=handleAuth(req,['teacher','admin']);const url=new URL(req.url,'http://localhost');const raw=url.searchParams.get('classId');
      let rows;
      if(raw){const id=Number(raw);if(!Number.isSafeInteger(id)||id<1)throw httpErr(400,'Invalid classId');const c=db.prepare('SELECT id,teacher_id FROM classes WHERE id=?').get(id);if(!c||(u.role==='teacher'&&c.teacher_id!==u.id))throw httpErr(404,'Class not found');rows=db.prepare('SELECT student_id FROM enrolments WHERE class_id=? ORDER BY student_id').all(id).map(x=>({student_id:x.student_id,class_id:id}));}
      else if(u.role==='admin') rows=db.prepare('SELECT student_id,class_id FROM enrolments ORDER BY class_id,student_id').all();
      else rows=db.prepare('SELECT e.student_id,e.class_id FROM enrolments e JOIN classes c ON c.id=e.class_id WHERE c.teacher_id=? ORDER BY e.class_id,e.student_id').all(u.id);
      const results=rows.map(x=>{const user=db.prepare("SELECT id,username,name FROM users WHERE id=? AND role='student' AND disabled=0").get(x.student_id);if(!user)return null;return{student:user,...indicators(db,x.student_id,x.class_id)};}).filter(Boolean);
      send(res,200,{students:results,notice:'Support indicators only. The score is a transparent heuristic, not a validated prediction or probability. Review underlying evidence with the student; never use it as the sole basis for any decision.'});return true;
    }
    const match=/^\/api\/staff\/student-risk\/(\d{1,9})\/(\d{1,9})\/review$/.exec(p);
    if(match&&req.method==='POST'){
      const u=handleAuth(req,['teacher','admin']);const studentId=Number(match[1]),classId=Number(match[2]);const c=db.prepare('SELECT id,teacher_id FROM classes WHERE id=?').get(classId);
      if(!c||(u.role==='teacher'&&c.teacher_id!==u.id)||!db.prepare('SELECT 1 FROM enrolments WHERE class_id=? AND student_id=?').get(classId,studentId))throw httpErr(404,'Enrolled student not found');
      const b=await readJson(req),outcome=b.outcome,note=clean(b.note,1000);
      if(!['contacted','support_planned','monitoring','resolved','unable_to_reach'].includes(outcome)||note.length<5)throw httpErr(400,'Provide a valid support outcome and a note of at least 5 characters');
      const r=db.prepare('INSERT INTO student_risk_reviews(student_id,class_id,reviewed_by,outcome,note) VALUES(?,?,?,?,?)').run(studentId,classId,u.id,outcome,note);
      audit(u.username,'record_student_support_review',`${studentId}:${classId}:${outcome}`,ip);send(res,201,{reviewId:Number(r.lastInsertRowid),saved:true});return true;
    }
    if(p==='/api/staff/student-risk/reviews'&&req.method==='GET'){
      const u=handleAuth(req,['teacher','admin']);const rows=u.role==='admin'
        ?db.prepare(`SELECT r.id,r.student_id studentId,s.name studentName,r.class_id classId,r.outcome,r.note,r.created_at createdAt,rv.name reviewedBy FROM student_risk_reviews r JOIN users s ON s.id=r.student_id JOIN users rv ON rv.id=r.reviewed_by ORDER BY r.created_at DESC LIMIT 200`).all()
        :db.prepare(`SELECT r.id,r.student_id studentId,s.name studentName,r.class_id classId,r.outcome,r.note,r.created_at createdAt,rv.name reviewedBy FROM student_risk_reviews r JOIN users s ON s.id=r.student_id JOIN users rv ON rv.id=r.reviewed_by JOIN classes c ON c.id=r.class_id WHERE c.teacher_id=? ORDER BY r.created_at DESC LIMIT 200`).all(u.id);
      send(res,200,{reviews:rows});return true;
    }
    return false;
  }
  return {handle};
}
module.exports={migrate,studentRiskModule,indicators};
