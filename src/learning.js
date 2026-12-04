'use strict';
// Stage 4: learning modules inside each class, student progress, and the student dashboard.
const TITLE_RE = /^[\p{L}\p{N} .,&()\-:'?!]{3,120}$/u;
const HTTPS_RE = /^https:\/\/[^\s<>"'`]{4,300}$/i;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS modules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS module_progress (
      module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id),
      completed_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (module_id, student_id)
    );
  `);
}

function learningModule(db, { auth, readJson, send, httpErr, audit }) {
  const q = {
    cls: db.prepare('SELECT id, teacher_id FROM classes WHERE id = ?'),
    enrolled: db.prepare('SELECT 1 FROM enrolments WHERE class_id = ? AND student_id = ?'),
    modules: db.prepare('SELECT id, title, body, link, position FROM modules WHERE class_id = ? ORDER BY position, id'),
    maxPos: db.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM modules WHERE class_id = ?'),
    insModule: db.prepare('INSERT INTO modules (class_id, title, body, link, position) VALUES (?, ?, ?, ?, ?)'),
    moduleById: db.prepare('SELECT id, class_id, title FROM modules WHERE id = ?'),
    delModule: db.prepare('DELETE FROM modules WHERE id = ?'),
    doneIds: db.prepare('SELECT mp.module_id FROM module_progress mp JOIN modules m ON m.id = mp.module_id WHERE mp.student_id = ? AND m.class_id = ?'),
    markDone: db.prepare('INSERT OR IGNORE INTO module_progress (module_id, student_id) VALUES (?, ?)'),
    unmark: db.prepare('DELETE FROM module_progress WHERE module_id = ? AND student_id = ?'),
    myClasses: db.prepare(`SELECT c.id, c.course_id, c.section, c.term, c.day, c.time, c.room, co.code, co.title, u.name AS teacher_name
      FROM enrolments e JOIN classes c ON c.id = e.class_id JOIN courses co ON co.id = c.course_id
      JOIN users u ON u.id = c.teacher_id WHERE e.student_id = ? ORDER BY co.code, c.section`),
    moduleCount: db.prepare('SELECT COUNT(*) AS n FROM modules WHERE class_id = ?'),
    doneCount: db.prepare('SELECT COUNT(*) AS n FROM module_progress mp JOIN modules m ON m.id = mp.module_id WHERE m.class_id = ? AND mp.student_id = ?'),
  };
  const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

  // Access: admin or the class's teacher can manage; an enrolled student can view and mark progress.
  // Everyone else gets 404, so class and module IDs can't be probed.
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

    if (m === 'GET' && p === '/api/student/dashboard') {
      const u = auth(req);
      if (u.role !== 'student') throw httpErr(403, 'Students only');
      const classes = q.myClasses.all(u.id).map(r => ({
        id: r.id, section: r.section, term: r.term, day: r.day, time: r.time, room: r.room,
        course: { id: r.course_id, code: r.code, title: r.title }, teacher: r.teacher_name,
        modules: { total: q.moduleCount.get(r.id).n, done: q.doneCount.get(r.id, u.id).n },
      }));
      send(res, 200, { classes });
      return true;
    }

    let x = /^\/api\/classes\/(\d{1,9})\/modules$/.exec(p);
    if (x && m === 'GET') {
      const u = auth(req);
      const { cls, level } = loadAccess(u, Number(x[1]));
      const done = new Set(u.role === 'student' ? q.doneIds.all(u.id, cls.id).map(r => r.module_id) : []);
      const modules = q.modules.all(cls.id).map(r => ({
        id: r.id, title: r.title, body: r.body, link: r.link, position: r.position, completed: done.has(r.id),
      }));
      send(res, 200, { modules, canManage: level === 'manage' });
      return true;
    }
    if (x && m === 'POST') {
      const u = auth(req);
      const { cls, level } = loadAccess(u, Number(x[1]));
      if (level !== 'manage') throw httpErr(403, 'Only the class teacher adds modules');
      const b = await readJson(req);
      const title = str(b.title, 120), body = str(b.body, 1000), link = str(b.link, 300);
      if (!TITLE_RE.test(title)) throw httpErr(400, 'Enter a valid module title (no < > " characters)');
      if (link && !HTTPS_RE.test(link)) throw httpErr(400, 'Links must start with https://');
      const position = q.maxPos.get(cls.id).p + 1;
      const info = q.insModule.run(cls.id, title, body, link, position);
      audit(u.username, 'add_module', title, ip);
      send(res, 201, { module: { id: Number(info.lastInsertRowid), title, body, link, position } });
      return true;
    }

    x = /^\/api\/modules\/(\d{1,9})$/.exec(p);
    if (x && m === 'DELETE') {
      const u = auth(req);
      const mod = q.moduleById.get(Number(x[1]));
      if (!mod) throw httpErr(404, 'Not found');
      const { level } = loadAccess(u, mod.class_id);
      if (level !== 'manage') throw httpErr(403, 'Not allowed');
      q.delModule.run(mod.id);
      audit(u.username, 'delete_module', mod.title, ip);
      send(res, 200, { ok: true });
      return true;
    }

    x = /^\/api\/modules\/(\d{1,9})\/complete$/.exec(p);
    if (x && m === 'POST') {
      const u = auth(req);
      const mod = q.moduleById.get(Number(x[1]));
      if (!mod) throw httpErr(404, 'Not found');
      const { level } = loadAccess(u, mod.class_id);
      if (level !== 'view') throw httpErr(403, 'Only enrolled students mark progress');
      const b = await readJson(req);
      if (typeof b.done !== 'boolean') throw httpErr(400, 'Send {"done": true} or {"done": false}');
      if (b.done) q.markDone.run(mod.id, u.id); else q.unmark.run(mod.id, u.id);
      audit(u.username, b.done ? 'complete_module' : 'uncomplete_module', mod.title, ip);
      send(res, 200, { done: b.done });
      return true;
    }
    return false;
  }

  return { handle };
}

module.exports = { migrate, learningModule };
