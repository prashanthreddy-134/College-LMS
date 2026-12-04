'use strict';
// Server-authoritative exam sessions for students. The server owns the clock,
// randomized question snapshot, autosaved answers, attempt limits and submission.
const crypto = require('node:crypto');
const clean = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const shuffle = values => { const a = [...values]; for (let i=a.length-1;i>0;i--) { const j=crypto.randomInt(i+1); [a[i],a[j]]=[a[j],a[i]]; } return a; };
const validDateTime = v => typeof v === 'string' && !Number.isNaN(Date.parse(v)) && v.length >= 16;
function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      instructions TEXT NOT NULL DEFAULT '',
      opens_at INTEGER NOT NULL,
      closes_at INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL CHECK(duration_minutes BETWEEN 1 AND 360),
      max_attempts INTEGER NOT NULL DEFAULT 1 CHECK(max_attempts BETWEEN 1 AND 5),
      questions_json TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS exam_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      questions_json TEXT NOT NULL,
      answers_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress','submitted','auto_submitted')),
      mcq_score REAL,
      max_mcq_score REAL NOT NULL DEFAULT 0,
      submitted_at INTEGER,
      UNIQUE(id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_exams_class_window ON exams(class_id,published,opens_at,closes_at);
    CREATE INDEX IF NOT EXISTS idx_exam_attempts_student ON exam_attempts(student_id,exam_id,status);
  `);
}

function expireExpiredAttempts(db, now = Date.now()) {
  const rows=db.prepare("SELECT id,questions_json,answers_json FROM exam_attempts WHERE status='in_progress' AND expires_at<=?").all(now);
  const update=db.prepare("UPDATE exam_attempts SET status='auto_submitted',mcq_score=?,max_mcq_score=?,submitted_at=? WHERE id=? AND status='in_progress' AND expires_at<=?");
  let count=0;
  for(const row of rows){
    const questions=JSON.parse(row.questions_json),answers=JSON.parse(row.answers_json||'{}');let score=0,max=0;
    for(let i=0;i<questions.length;i++){const q=questions[i];if(q.type==='mcq'){max+=Number(q.marks)||0;if(Number(answers[String(i+1)])===q.correct)score+=Number(q.marks)||0;}}
    count+=update.run(score,max,now,row.id,now).changes;
  }
  return count;
}

function examModule(db, {auth,readJson,send,httpErr,audit}) {
  const classRow=db.prepare('SELECT id,teacher_id FROM classes WHERE id=?');
  const enrolled=db.prepare('SELECT 1 FROM enrolments WHERE class_id=? AND student_id=?');
  const examRow=db.prepare('SELECT * FROM exams WHERE id=?');
  const attemptRow=db.prepare('SELECT * FROM exam_attempts WHERE id=? AND student_id=?');
  const attemptCount=db.prepare('SELECT COUNT(*) n FROM exam_attempts WHERE exam_id=? AND student_id=?');
  const latestActive=db.prepare("SELECT * FROM exam_attempts WHERE exam_id=? AND student_id=? AND status='in_progress' ORDER BY id DESC LIMIT 1");
  const strArr = q => Array.isArray(q) && q.length>=1 && q.length<=60 ? q : null;
  function access(u,c) { if(u.role==='admin'||c.teacher_id===u.id)return 'manage'; if(u.role==='student'&&enrolled.get(c.id,u.id))return 'student'; return null; }
  function validateQuestions(raw) {
    if(!Array.isArray(raw)||raw.length<1||raw.length>60) throw httpErr(400,'An exam needs 1 to 60 questions');
    const questions=raw.map((q,i)=>{
      if(!q||typeof q!=='object') throw httpErr(400,`Question ${i+1} is invalid`);
      const type=q.type==='descriptive'?'descriptive':'mcq', text=clean(q.text,1200), marks=Number(q.marks??1);
      if(text.length<3||!Number.isFinite(marks)||marks<=0||marks>100) throw httpErr(400,`Question ${i+1} needs text and valid marks`);
      if(type==='mcq') {
        const options=strArr(q.options)?.map(x=>clean(x,300));
        if(!options||options.length<2||options.length>6||options.some(x=>!x)||!Number.isInteger(q.correct)||q.correct<0||q.correct>=options.length) throw httpErr(400,`MCQ ${i+1} needs 2–6 options and a valid correct option index`);
        return {type,text,marks,options,correct:q.correct,...(Number.isInteger(q.sourceQuestionId)?{sourceQuestionId:q.sourceQuestionId}:{}),...(typeof q.topic==='string'?{topic:clean(q.topic,120)}:{}),...(typeof q.difficulty==='string'?{difficulty:clean(q.difficulty,20)}:{}),...(typeof q.learningOutcome==='string'?{learningOutcome:clean(q.learningOutcome,500)}:{})};
      }
      return {type,text,marks,...(Number.isInteger(q.sourceQuestionId)?{sourceQuestionId:q.sourceQuestionId}:{}),...(typeof q.topic==='string'?{topic:clean(q.topic,120)}:{}),...(typeof q.difficulty==='string'?{difficulty:clean(q.difficulty,20)}:{}),...(typeof q.learningOutcome==='string'?{learningOutcome:clean(q.learningOutcome,500)}:{})};
    });
    return questions;
  }
  function publicQuestions(raw, answers={}) { return raw.map((q,i)=>({id:i+1,type:q.type,text:q.text,marks:q.marks,...(q.type==='mcq'?{options:q.options}:{answer:answers[String(i+1)]||''})})); }
  function finish(attempt, status='submitted') {
    if(attempt.status!=='in_progress') return attempt;
    const questions=JSON.parse(attempt.questions_json), answers=JSON.parse(attempt.answers_json||'{}');
    let score=0,max=0;
    questions.forEach((q,i)=>{ if(q.type==='mcq'){max+=q.marks;if(Number(answers[String(i+1)])===q.correct)score+=q.marks;} });
    db.prepare('UPDATE exam_attempts SET status=?,mcq_score=?,max_mcq_score=?,submitted_at=? WHERE id=? AND status=\'in_progress\'').run(status,score,max,Date.now(),attempt.id);
    return {...attempt,status,mcq_score:score,max_mcq_score:max,submitted_at:Date.now()};
  }
  function activeOrExpire(a) { if(a.status==='in_progress'&&Date.now()>=a.expires_at)return finish(a,'auto_submitted'); return a; }
  async function handle(req,res,p,ip) {
    const m=req.method;
    let x=/^\/api\/classes\/(\d{1,9})\/exams$/.exec(p);
    if(x&&m==='POST') {
      const u=auth(req), c=classRow.get(Number(x[1])); if(!c||!['teacher','admin'].includes(u.role)||(u.role==='teacher'&&c.teacher_id!==u.id)) throw httpErr(404,'Class not found');
      const b=await readJson(req),title=clean(b.title,120),instructions=clean(b.instructions,3000);
      if(title.length<3) throw httpErr(400,'Enter an exam title');
      if(!validDateTime(b.opensAt)||!validDateTime(b.closesAt)||Date.parse(b.closesAt)<=Date.parse(b.opensAt)) throw httpErr(400,'Enter valid exam opening and closing times');
      if(!Number.isInteger(b.durationMinutes)||b.durationMinutes<1||b.durationMinutes>360) throw httpErr(400,'Duration must be 1 to 360 minutes');
      const maxAttempts=b.maxAttempts??1;if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>5) throw httpErr(400,'Maximum attempts must be 1 to 5');
      let questions;
      if (b.questionBankIds !== undefined) {
        if (!Array.isArray(b.questionBankIds) || b.questionBankIds.length < 1 || b.questionBankIds.length > 60 || b.questionBankIds.some(id => !Number.isInteger(id) || id < 1) || new Set(b.questionBankIds).size !== b.questionBankIds.length) throw httpErr(400, 'Select 1 to 60 unique question-bank items');
        const placeholders = b.questionBankIds.map(() => '?').join(',');
        const rows = db.prepare('SELECT * FROM question_bank WHERE class_id=? AND archived=0 AND id IN (' + placeholders + ')').all(c.id, ...b.questionBankIds);
        if (rows.length !== b.questionBankIds.length) throw httpErr(400, 'One or more selected questions are unavailable in this class');
        const byId = new Map(rows.map(row => [row.id, row]));
        questions = validateQuestions(b.questionBankIds.map(id => {
          const row = byId.get(id);
          return { type: row.question_type, text: row.prompt, marks: row.marks, options: JSON.parse(row.options_json), correct: row.correct_index,
            sourceQuestionId: row.id, topic: row.topic, difficulty: row.difficulty, learningOutcome: row.learning_outcome };
        }));
      } else {
        questions = validateQuestions(b.questions);
      }
      const r=db.prepare('INSERT INTO exams(class_id,title,instructions,opens_at,closes_at,duration_minutes,max_attempts,questions_json,published,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)').run(c.id,title,instructions,Date.parse(b.opensAt),Date.parse(b.closesAt),b.durationMinutes,maxAttempts,JSON.stringify(questions),b.published===true?1:0,u.id);
      audit(u.username,'create_exam',String(r.lastInsertRowid),ip);send(res,201,{exam:{id:Number(r.lastInsertRowid),title,published:b.published===true}});return true;
    }
    if(x&&m==='GET') {
      const u=auth(req),c=classRow.get(Number(x[1]));if(!c||!access(u,c))throw httpErr(404,'Class not found');
      const managing = access(u,c)==='manage';
      const rows=managing ? db.prepare('SELECT id,title,instructions,opens_at,closes_at,duration_minutes,max_attempts,published,questions_json FROM exams WHERE class_id=? ORDER BY opens_at').all(c.id) : db.prepare('SELECT id,title,instructions,opens_at,closes_at,duration_minutes,max_attempts,published,questions_json FROM exams WHERE class_id=? AND published=1 ORDER BY opens_at').all(c.id);
      send(res,200,{exams:rows.map(e=>{const count=u.role==='student'?attemptCount.get(e.id,u.id).n:0,active=u.role==='student'?latestActive.get(e.id,u.id):null;return {id:e.id,title:e.title,instructions:e.instructions,opensAt:new Date(e.opens_at).toISOString(),closesAt:new Date(e.closes_at).toISOString(),durationMinutes:e.duration_minutes,attemptsUsed:count,maxAttempts:e.max_attempts,activeAttemptId:active?.id||null,questionCount:JSON.parse(e.questions_json).length,...(managing?{published:!!e.published}:{}),status:managing?(e.published?'published':'draft'):Date.now()<e.opens_at?'upcoming':Date.now()>e.closes_at?'closed':count>=e.max_attempts&&!active?'attempts-exhausted':'available'};})});return true;
    }
    x=/^\/api\/exams\/(\d{1,9})$/.exec(p);
    if(x&&m==='PATCH') {
      const u=auth(req),e=examRow.get(Number(x[1]));if(!e)throw httpErr(404,'Exam not found');
      const c=classRow.get(e.class_id);if(!c||access(u,c)!=='manage')throw httpErr(404,'Exam not found');
      if(db.prepare('SELECT 1 FROM exam_attempts WHERE exam_id=? LIMIT 1').get(e.id))throw httpErr(409,'An exam with student attempts cannot be changed');
      const b=await readJson(req),title=b.title===undefined?e.title:clean(b.title,120),instructions=b.instructions===undefined?e.instructions:clean(b.instructions,3000);
      const opensAt=b.opensAt===undefined?e.opens_at:Date.parse(b.opensAt),closesAt=b.closesAt===undefined?e.closes_at:Date.parse(b.closesAt);
      const duration=b.durationMinutes===undefined?e.duration_minutes:b.durationMinutes,maxAttempts=b.maxAttempts===undefined?e.max_attempts:b.maxAttempts;
      const published=b.published===undefined?e.published:(b.published===true?1:b.published===false?0:null);
      if(title.length<3||!Number.isFinite(opensAt)||!Number.isFinite(closesAt)||closesAt<=opensAt)throw httpErr(400,'Enter a valid title and exam availability window');
      if(!Number.isInteger(duration)||duration<1||duration>360||!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>5||published===null)throw httpErr(400,'Invalid exam duration, attempt limit or publication state');
      db.prepare('UPDATE exams SET title=?,instructions=?,opens_at=?,closes_at=?,duration_minutes=?,max_attempts=?,published=? WHERE id=?').run(title,instructions,opensAt,closesAt,duration,maxAttempts,published,e.id);
      audit(u.username,published?'publish_exam':'update_exam',String(e.id),ip);send(res,200,{ok:true,published:!!published});return true;
    }
    x=/^\/api\/exams\/(\d{1,9})\/start$/.exec(p);
    if(x&&m==='POST') {
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');const e=examRow.get(Number(x[1]));if(!e||!enrolled.get(e.class_id,u.id)||!e.published)throw httpErr(404,'Exam not found');
      const now=Date.now();if(now<e.opens_at||now>e.closes_at)throw httpErr(409,'Exam is not currently available');
      let active=latestActive.get(e.id,u.id);if(active){active=activeOrExpire(active);if(active.status==='in_progress'){send(res,200,{attemptId:active.id,expiresAt:new Date(active.expires_at).toISOString(),resumed:true,questions:publicQuestions(JSON.parse(active.questions_json),JSON.parse(active.answers_json||'{}'))});return true;}}
      if(attemptCount.get(e.id,u.id).n>=e.max_attempts)throw httpErr(409,'Maximum attempts reached');
      const source=JSON.parse(e.questions_json);
      // Store a private correct index after option shuffling; never send it to the browser.
      const snapshot=shuffle(source).map(q=>{if(q.type!=='mcq')return q;const opts=shuffle(q.options.map((v,i)=>({v,correct:i===q.correct})));return {...q,options:opts.map(o=>o.v),correct:opts.findIndex(o=>o.correct)};});
      const expiresAt=Math.min(now+e.duration_minutes*60000,e.closes_at),r=db.prepare('INSERT INTO exam_attempts(exam_id,student_id,started_at,expires_at,questions_json,answers_json,max_mcq_score) VALUES(?,?,?,?,?,?,?)').run(e.id,u.id,now,expiresAt,JSON.stringify(snapshot),'{}',snapshot.filter(q=>q.type==='mcq').reduce((s,q)=>s+q.marks,0));
      audit(u.username,'start_exam',String(e.id),ip);send(res,201,{attemptId:Number(r.lastInsertRowid),expiresAt:new Date(expiresAt).toISOString(),resumed:false,questions:publicQuestions(snapshot)});return true;
    }
    x=/^\/api\/exam-attempts\/(\d{1,9})$/.exec(p);
    if(x&&m==='GET') {
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');let a=attemptRow.get(Number(x[1]),u.id);if(!a)throw httpErr(404,'Attempt not found');a=activeOrExpire(a);const qs=JSON.parse(a.questions_json),ans=JSON.parse(a.answers_json||'{}');
      send(res,200,{attempt:{id:a.id,status:a.status,expiresAt:new Date(a.expires_at).toISOString(),remainingSeconds:Math.max(0,Math.ceil((a.expires_at-Date.now())/1000)),questions:publicQuestions(qs,ans),...(a.status!=='in_progress'?{mcqScore:a.mcq_score,maxMcqScore:a.max_mcq_score}: {})}});return true;
    }
    x=/^\/api\/exam-attempts\/(\d{1,9})\/answers$/.exec(p);
    if(x&&m==='PUT') {
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');let a=attemptRow.get(Number(x[1]),u.id);if(!a)throw httpErr(404,'Attempt not found');a=activeOrExpire(a);if(a.status!=='in_progress')throw httpErr(409,'Attempt is already submitted or time has expired');
      const b=await readJson(req),questionId=Number(b.questionId),qs=JSON.parse(a.questions_json),q=qs[questionId-1];if(!q)throw httpErr(400,'Invalid question');let value;
      if(q.type==='mcq'){value=Number(b.answer);if(!Number.isInteger(value)||value<0||value>=q.options.length)throw httpErr(400,'Select a valid option');}
      else {value=clean(b.answer,8000);}
      const answers=JSON.parse(a.answers_json||'{}');answers[String(questionId)]=value;db.prepare("UPDATE exam_attempts SET answers_json=? WHERE id=? AND status='in_progress'").run(JSON.stringify(answers),a.id);send(res,200,{saved:true,questionId});return true;
    }
    x=/^\/api\/exam-attempts\/(\d{1,9})\/submit$/.exec(p);
    if(x&&m==='POST') {
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');let a=attemptRow.get(Number(x[1]),u.id);if(!a)throw httpErr(404,'Attempt not found');a=activeOrExpire(a);if(a.status==='in_progress')a=finish(a,'submitted');const qs=JSON.parse(a.questions_json);const descriptive=qs.filter(q=>q.type==='descriptive').length;a=attemptRow.get(a.id,u.id);audit(u.username,'submit_exam',String(a.exam_id),ip);send(res,200,{submitted:true,status:a.status,mcqScore:a.mcq_score,maxMcqScore:a.max_mcq_score,descriptivePendingReview:descriptive});return true;
    }
    return false;
  }
  return {handle};
}
module.exports={migrate,examModule,expireExpiredAttempts};
