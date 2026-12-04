'use strict';

const clean = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const DIFFICULTIES = new Set(['easy', 'medium', 'hard']);

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS question_bank (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      created_by INTEGER NOT NULL REFERENCES users(id),
      question_type TEXT NOT NULL CHECK(question_type IN ('mcq','descriptive')),
      prompt TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      correct_index INTEGER,
      marks REAL NOT NULL DEFAULT 1 CHECK(marks > 0 AND marks <= 100),
      topic TEXT NOT NULL DEFAULT '',
      difficulty TEXT NOT NULL DEFAULT 'medium' CHECK(difficulty IN ('easy','medium','hard')),
      learning_outcome TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_question_bank_class_active ON question_bank(class_id, archived, topic, difficulty);
  `);
}

function questionBankModule(db, { auth, readJson, send, httpErr, audit }) {
  const classRow = db.prepare('SELECT id,teacher_id FROM classes WHERE id=?');
  const byId = db.prepare('SELECT * FROM question_bank WHERE id=?');
  const enrolled = db.prepare('SELECT 1 FROM enrolments WHERE class_id=? AND student_id=?');

  function manageClass(user, classId) {
    const cls = classRow.get(classId);
    if (!cls || (user.role !== 'admin' && !(user.role === 'teacher' && cls.teacher_id === user.id))) {
      throw httpErr(404, 'Class not found');
    }
    return cls;
  }
  function validate(body) {
    const type = body.questionType === 'descriptive' ? 'descriptive' : body.questionType === 'mcq' ? 'mcq' : '';
    const prompt = clean(body.prompt, 2000);
    const marks = Number(body.marks ?? 1);
    const difficulty = body.difficulty ?? 'medium';
    const topic = clean(body.topic, 120);
    const learningOutcome = clean(body.learningOutcome, 500);
    const tags = Array.isArray(body.tags) ? [...new Set(body.tags.map(x => clean(x, 40).toLowerCase()).filter(Boolean))].slice(0, 12) : [];
    if (!type || prompt.length < 5) throw httpErr(400, 'Choose a question type and enter a question of at least 5 characters');
    if (!Number.isFinite(marks) || marks <= 0 || marks > 100) throw httpErr(400, 'Marks must be greater than 0 and at most 100');
    if (!DIFFICULTIES.has(difficulty)) throw httpErr(400, 'Difficulty must be easy, medium or hard');
    let options = [], correctIndex = null;
    if (type === 'mcq') {
      if (!Array.isArray(body.options) || body.options.length < 2 || body.options.length > 6) throw httpErr(400, 'MCQ questions need 2 to 6 options');
      options = body.options.map(x => clean(x, 500));
      if (options.some(x => !x) || new Set(options.map(x => x.toLowerCase())).size !== options.length) throw httpErr(400, 'Options must be non-empty and unique');
      if (!Number.isInteger(body.correctIndex) || body.correctIndex < 0 || body.correctIndex >= options.length) throw httpErr(400, 'Select a valid correct option');
      correctIndex = body.correctIndex;
    }
    return { type, prompt, marks, difficulty, topic, learningOutcome, tags, options, correctIndex };
  }
  function view(row) {
    return { id: row.id, classId: row.class_id, questionType: row.question_type, prompt: row.prompt,
      options: JSON.parse(row.options_json), correctIndex: row.correct_index, marks: row.marks,
      topic: row.topic, difficulty: row.difficulty, learningOutcome: row.learning_outcome,
      tags: JSON.parse(row.tags_json), archived: !!row.archived, createdAt: row.created_at, updatedAt: row.updated_at };
  }
  async function handle(req, res, path, ip) {
    let match = /^\/api\/classes\/(\d{1,9})\/question-bank$/.exec(path);
    if (match && req.method === 'GET') {
      const user = auth(req); const cls = manageClass(user, Number(match[1]));
      const rows = db.prepare('SELECT * FROM question_bank WHERE class_id=? ORDER BY archived,id DESC').all(cls.id);
      send(res, 200, { questions: rows.map(view) }); return true;
    }
    if (match && req.method === 'POST') {
      const user = auth(req); const cls = manageClass(user, Number(match[1]));
      const q = validate(await readJson(req));
      const result = db.prepare(`INSERT INTO question_bank(class_id,created_by,question_type,prompt,options_json,correct_index,marks,topic,difficulty,learning_outcome,tags_json)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(cls.id,user.id,q.type,q.prompt,JSON.stringify(q.options),q.correctIndex,q.marks,q.topic,q.difficulty,q.learningOutcome,JSON.stringify(q.tags));
      const id = Number(result.lastInsertRowid); audit(user.username,'create_question_bank_item',String(id),ip);
      send(res,201,{ question:view(byId.get(id)) }); return true;
    }
    match = /^\/api\/question-bank\/(\d{1,9})$/.exec(path);
    if (match && ['PATCH','DELETE'].includes(req.method)) {
      const user = auth(req); const row = byId.get(Number(match[1])); if (!row) throw httpErr(404,'Question not found');
      manageClass(user,row.class_id);
      if (req.method === 'DELETE') {
        db.prepare("UPDATE question_bank SET archived=1,updated_at=datetime('now') WHERE id=?").run(row.id);
        audit(user.username,'archive_question_bank_item',String(row.id),ip);
        send(res,200,{ archived:true,id:row.id }); return true;
      }
      if (row.archived) throw httpErr(409,'Archived questions cannot be edited');
      const q = validate(await readJson(req));
      db.prepare(`UPDATE question_bank SET question_type=?,prompt=?,options_json=?,correct_index=?,marks=?,topic=?,difficulty=?,learning_outcome=?,tags_json=?,updated_at=datetime('now') WHERE id=?`)
        .run(q.type,q.prompt,JSON.stringify(q.options),q.correctIndex,q.marks,q.topic,q.difficulty,q.learningOutcome,JSON.stringify(q.tags),row.id);
      audit(user.username,'update_question_bank_item',String(row.id),ip);
      send(res,200,{ question:view(byId.get(row.id)) }); return true;
    }
    return false;
  }
  return { handle };
}

module.exports = { migrate, questionBankModule };
