'use strict';
// Stage 5: quizzes (server-side auto-grading, answer key never sent to students),
// assignments (teacher-graded, late submissions flagged), and submissions.
const TITLE_RE = /^[\p{L}\p{N} .,&()\-:'?!]{3,120}$/u;
const HTTPS_RE = /^https:\/\/[^\s<>"'`]{4,300}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TZ = process.env.COLLEGE_TZ || 'Asia/Kolkata';
const todayIn = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS assessments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('quiz','assignment')),
      title TEXT NOT NULL,
      instructions TEXT NOT NULL DEFAULT '',
      due_date TEXT NOT NULL DEFAULT '',
      max_marks INTEGER NOT NULL DEFAULT 100,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assessment_id INTEGER NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      text TEXT NOT NULL,
      options TEXT NOT NULL,
      correct INTEGER NOT NULL CHECK (correct BETWEEN 0 AND 3)
    );
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assessment_id INTEGER NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id),
      submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      late INTEGER NOT NULL DEFAULT 0,
      answer TEXT NOT NULL DEFAULT '',
      answers TEXT NOT NULL DEFAULT '',
      score INTEGER,
      feedback TEXT NOT NULL DEFAULT '',
      graded_at TEXT,
      UNIQUE (assessment_id, student_id)
    );
  `);
}

const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const parseQuestion = qq => {
  if (!qq || typeof qq !== 'object') return null;
  const text = str(qq.text, 300);
  const options = Array.isArray(qq.options) ? qq.options.map(o => str(o, 200)) : [];
  if (!text || options.length !== 4 || options.some(o => !o)) return null;
  if (!Number.isInteger(qq.correct) || qq.correct < 1 || qq.correct > 4) return null;
  return { text, options, correct: qq.correct - 1 };
};

function assessmentModule(db, { auth, readJson, send, httpErr, audit }) {
  const q = {
    cls: db.prepare('SELECT id, teacher_id FROM classes WHERE id = ?'),
    enrolled: db.prepare('SELECT 1 FROM enrolments WHERE class_id = ? AND student_id = ?'),
    listA: db.prepare('SELECT * FROM assessments WHERE class_id = ? ORDER BY id DESC'),
    aById: db.prepare('SELECT * FROM assessments WHERE id = ?'),
    insA: db.prepare('INSERT INTO assessments (class_id, kind, title, instructions, due_date, max_marks) VALUES (?, ?, ?, ?, ?, ?)'),
    insQ: db.prepare('INSERT INTO questions (assessment_id, position, text, options, correct) VALUES (?, ?, ?, ?, ?)'),
    questions: db.prepare('SELECT text, options, correct FROM questions WHERE assessment_id = ? ORDER BY position'),
    delA: db.prepare('DELETE FROM assessments WHERE id = ?'),
    mySub: db.prepare('SELECT * FROM submissions WHERE assessment_id = ? AND student_id = ?'),
    insQuizSub: db.prepare("INSERT INTO submissions (assessment_id, student_id, late, answers, score, graded_at) VALUES (?, ?, ?, ?, ?, datetime('now'))"),
    insAsgSub: db.prepare('INSERT INTO submissions (assessment_id, student_id, late, answer) VALUES (?, ?, ?, ?)'),
    updAsgSub: db.prepare("UPDATE submissions SET submitted_at = datetime('now'), late = ?, answer = ? WHERE id = ?"),
    subById: db.prepare('SELECT s.*, a.class_id, a.kind, a.max_marks FROM submissions s JOIN assessments a ON a.id = s.assessment_id WHERE s.id = ?'),
    subsFor: db.prepare('SELECT s.id, s.submitted_at, s.late, s.answer, s.score, s.feedback, s.graded_at, u.username, u.name FROM submissions s JOIN users u ON u.id = s.student_id WHERE s.assessment_id = ? ORDER BY u.name'),
    gradeSub: db.prepare('UPDATE submissions SET score = ?, feedback = ?, graded_at = datetime(\'now\') WHERE id = ?'),
    counts: db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE assessment_id = ?'),
  };

  const access = (u, cls) => {
    if (u.role === 'admin' || cls.teacher_id === u.id) return 'manage';
    if (u.role === 'student' && q.enrolled.get(cls.id, u.id)) return 'view';
    return null;
  };
  const loadAccess = (u, classId) => {
    const cls = q.cls.get(classId);
    const level = cls && access(u, cls);
    if (!level) throw httpErr(404, 'Not found');
    return { cls, level };
  };

  async function handle(req, res, p, ip) {
    const m = req.method;
    let x = /^\/api\/classes\/(\d{1,9})\/assessments$/.exec(p);

    if (x && m === 'GET') {
      const u = auth(req);
      const { cls, level } = loadAccess(u, Number(x[1]));
      const assessments = q.listA.all(cls.id).map(a => {
        const questions = q.questions.all(a.id).map(qq => ({
          text: qq.text, options: JSON.parse(qq.options),
          ...(level === 'manage' ? { correct: qq.correct + 1 } : {}), // answer key: staff only
        }));
        const base = { id: a.id, kind: a.kind, title: a.title, instructions: a.instructions, dueDate: a.due_date, maxMarks: a.max_marks, questions };
        if (level === 'manage') return { ...base, submissions: q.counts.get(a.id).n };
        const s = q.mySub.get(a.id, u.id);
        return {
          ...base,
          mine: s ? {
            submitted: true, late: !!s.late, graded: !!s.graded_at, submittedAt: s.submitted_at,
            score: s.graded_at ? s.score : null, feedback: s.graded_at ? s.feedback : '',
          } : { submitted: false },
        };
      });
      send(res, 200, { assessments });
      return true;
    }

    if (x && m === 'POST') {
      const u = auth(req);
      const { cls, level } = loadAccess(u, Number(x[1]));
      if (level !== 'manage') throw httpErr(403, 'Only the class teacher creates assessments');
      const b = await readJson(req);
      if (b.kind !== 'quiz' && b.kind !== 'assignment') throw httpErr(400, 'Type must be quiz or assignment');
      const title = str(b.title, 120);
      if (!TITLE_RE.test(title)) throw httpErr(400, 'Enter a valid title (no < > " characters)');
      const instructions = str(b.instructions, 2000);
      const dueDate = b.dueDate === undefined || b.dueDate === null ? '' : b.dueDate;
      if (dueDate !== '' && (typeof dueDate !== 'string' || !DATE_RE.test(dueDate) || Number.isNaN(Date.parse(dueDate))))
        throw httpErr(400, 'Due date must be a real date (YYYY-MM-DD)');
      const maxMarks = b.maxMarks === undefined ? 100 : b.maxMarks;
      if (!Number.isInteger(maxMarks) || maxMarks < 1 || maxMarks > 100) throw httpErr(400, 'Max marks must be 1 to 100');
      let qs = [];
      if (b.kind === 'quiz') {
        if (!Array.isArray(b.questions) || b.questions.length < 1 || b.questions.length > 50)
          throw httpErr(400, 'Add between 1 and 50 questions');
        qs = b.questions.map(parseQuestion);
        if (qs.includes(null)) throw httpErr(400, 'Each question needs text, four options and the correct option number 1 to 4');
      }
      db.exec('BEGIN');
      try {
        const r = q.insA.run(cls.id, b.kind, title, instructions, dueDate, maxMarks);
        const aid = Number(r.lastInsertRowid);
        qs.forEach((qq, i) => q.insQ.run(aid, i + 1, qq.text, JSON.stringify(qq.options), qq.correct));
        db.exec('COMMIT');
        audit(u.username, 'create_assessment', `${b.kind}:${title}`, ip);
        send(res, 201, { assessment: { id: aid, kind: b.kind, title, dueDate, maxMarks } });
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return true;
    }

    x = /^\/api\/assessments\/(\d{1,9})$/.exec(p);
    if (x && m === 'DELETE') {
      const u = auth(req);
      const a = q.aById.get(Number(x[1]));
      if (!a) throw httpErr(404, 'Not found');
      const { level } = loadAccess(u, a.class_id);
      if (level !== 'manage') throw httpErr(403, 'Not allowed');
      q.delA.run(a.id);
      audit(u.username, 'delete_assessment', a.title, ip);
      send(res, 200, { ok: true });
      return true;
    }

    x = /^\/api\/assessments\/(\d{1,9})\/submissions$/.exec(p);
    if (x && m === 'GET') {
      const u = auth(req);
      const a = q.aById.get(Number(x[1]));
      if (!a) throw httpErr(404, 'Not found');
      const { level } = loadAccess(u, a.class_id);
      if (level !== 'manage') throw httpErr(403, 'Only the class teacher sees submissions');
      const submissions = q.subsFor.all(a.id).map(s => ({
        id: s.id, name: s.name, username: s.username, submittedAt: s.submitted_at, late: !!s.late,
        answer: s.answer, score: s.score, feedback: s.feedback, graded: !!s.graded_at,
      }));
      send(res, 200, { submissions });
      return true;
    }

    x = /^\/api\/assessments\/(\d{1,9})\/submit$/.exec(p);
    if (x && m === 'POST') {
      const u = auth(req);
      const a = q.aById.get(Number(x[1]));
      if (!a) throw httpErr(404, 'Not found');
      const { level } = loadAccess(u, a.class_id);
      if (level !== 'view') throw httpErr(403, 'Only enrolled students submit');
      const existing = q.mySub.get(a.id, u.id);
      const extension = a.kind === 'assignment' ? db.prepare("SELECT approved_until FROM extension_requests WHERE assessment_id=? AND student_id=? AND status='approved'").get(a.id,u.id) : null;
      const effectiveDueDate = extension && extension.approved_until ? extension.approved_until : a.due_date;
      const late = effectiveDueDate !== '' && todayIn() > effectiveDueDate;
      const b = await readJson(req);

      if (a.kind === 'quiz') {
        if (existing) throw httpErr(409, 'You already submitted this quiz');
        const qs = q.questions.all(a.id);
        if (!Array.isArray(b.answers) || b.answers.length !== qs.length || b.answers.some(v => !Number.isInteger(v) || v < 1 || v > 4))
          throw httpErr(400, 'Answer every question with an option number 1 to 4');
        const correct = qs.filter((qq, i) => b.answers[i] - 1 === qq.correct).length;
        const score = Math.round(correct / qs.length * a.max_marks);
        q.insQuizSub.run(a.id, u.id, late ? 1 : 0, JSON.stringify(b.answers.map(v => v - 1)), score);
        audit(u.username, 'submit_quiz', a.title, ip);
        send(res, 201, { score, maxMarks: a.max_marks, correct, total: qs.length });
        return true;
      }

      if (existing && existing.graded_at) throw httpErr(409, 'Already graded. Ask your teacher to change the grade.');
      const answer = str(b.answer, 2000);
      if (!answer) throw httpErr(400, 'Write your answer or paste a link');
      if (/^https?:\/\//i.test(answer) && !HTTPS_RE.test(answer)) throw httpErr(400, 'Links must start with https://');
      if (existing) q.updAsgSub.run(late ? 1 : 0, answer, existing.id);
      else q.insAsgSub.run(a.id, u.id, late ? 1 : 0, answer);
      audit(u.username, 'submit_assignment', a.title, ip);
      send(res, 200, { submitted: true, late });
      return true;
    }

    x = /^\/api\/submissions\/(\d{1,9})\/grade$/.exec(p);
    if (x && m === 'POST') {
      const u = auth(req);
      const s = q.subById.get(Number(x[1]));
      if (!s) throw httpErr(404, 'Not found');
      const { level } = loadAccess(u, s.class_id);
      if (level !== 'manage') throw httpErr(403, 'Only the class teacher grades');
      if (s.kind !== 'assignment') throw httpErr(400, 'Quizzes are graded automatically');
      const b = await readJson(req);
      if (!Number.isInteger(b.score) || b.score < 0 || b.score > s.max_marks) throw httpErr(400, `Score must be 0 to ${s.max_marks}`);
      q.gradeSub.run(b.score, str(b.feedback, 500), s.id);
      audit(u.username, 'grade_submission', String(s.id), ip);
      send(res, 200, { ok: true });
      return true;
    }
    return false;
  }

  return { handle };
}

module.exports = { migrate, assessmentModule };
