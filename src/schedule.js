'use strict';
// Stage 6: weekly timetable, daily attendance (with a minimum-percentage flag), and class recordings.
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HTTPS_RE = /^https:\/\/[^\s<>"'`]{4,300}$/i;
const TITLE_RE = /^[\p{L}\p{N} .,&()\-:'?!]{3,120}$/u;
const TZ = process.env.COLLEGE_TZ || 'Asia/Kolkata';
const MIN_ATTENDANCE = Number(process.env.MIN_ATTENDANCE) || 75;
const STATUSES = ['present', 'late', 'absent'];
const todayIn = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const validDate = d => {
  if (typeof d !== 'string' || !DATE_RE.test(d)) return false;
  return new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).toISOString().slice(0, 10) === d;
};
const weekdayOf = d => {
  const w = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).getUTCDay();
  return w >= 1 && w <= 6 ? DAYS[w - 1] : null;
};
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS attendance (
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id),
      session_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('present','late','absent')),
      marked_by INTEGER NOT NULL REFERENCES users(id),
      marked_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (class_id, student_id, session_date)
    );
    CREATE TABLE IF NOT EXISTS recordings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      recorded_on TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

const CLASS_SELECT = `SELECT c.id, c.teacher_id, c.day, c.time, c.room, c.section, co.code, co.title, u.name AS teacher_name
  FROM classes c JOIN courses co ON co.id = c.course_id JOIN users u ON u.id = c.teacher_id`;

function summarise(statuses) {
  let present = 0, late = 0, absent = 0;
  for (const s of statuses) { if (s === 'present') present++; else if (s === 'late') late++; else absent++; }
  const total = present + late + absent;
  const percent = total ? Math.round((present + late) / total * 1000) / 10 : null; // late counts as attended
  return { present, late, absent, total, percent, eligible: percent === null || percent >= MIN_ATTENDANCE };
}

function scheduleModule(db, { auth, readJson, send, httpErr, audit }) {
  const q = {
    cls: db.prepare('SELECT id, teacher_id, day, section FROM classes WHERE id = ?'),
    clsCourse: db.prepare('SELECT c.id, c.day, c.section, co.code FROM classes c JOIN courses co ON co.id = c.course_id WHERE c.id = ?'),
    enrolled: db.prepare('SELECT 1 FROM enrolments WHERE class_id = ? AND student_id = ?'),
    allClasses: db.prepare(CLASS_SELECT + ' ORDER BY c.time'),
    staffClasses: db.prepare(CLASS_SELECT + ' WHERE c.teacher_id = ? ORDER BY c.time'),
    studentClasses: db.prepare(CLASS_SELECT + ' JOIN enrolments e ON e.class_id = c.id WHERE e.student_id = ? ORDER BY c.time'),
    roster: db.prepare('SELECT u.id, u.username, u.name FROM enrolments e JOIN users u ON u.id = e.student_id WHERE e.class_id = ? ORDER BY u.name'),
    userByName: db.prepare('SELECT id, username FROM users WHERE username = ?'),
    upsertAtt: db.prepare(`INSERT INTO attendance (class_id, student_id, session_date, status, marked_by) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (class_id, student_id, session_date) DO UPDATE SET status = excluded.status, marked_by = excluded.marked_by, marked_at = datetime('now')`),
    attForClass: db.prepare('SELECT student_id, session_date, status FROM attendance WHERE class_id = ?'),
    attForStudent: db.prepare('SELECT class_id, status FROM attendance WHERE student_id = ?'),
    insRec: db.prepare('INSERT INTO recordings (class_id, title, url, recorded_on) VALUES (?, ?, ?, ?)'),
    recs: db.prepare('SELECT id, title, url, recorded_on FROM recordings WHERE class_id = ? ORDER BY recorded_on DESC, id DESC'),
    recById: db.prepare('SELECT id, class_id, title FROM recordings WHERE id = ?'),
    delRec: db.prepare('DELETE FROM recordings WHERE id = ?'),
  };

  // Admin or the class teacher manages; an enrolled student views. Everyone else gets 404.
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

    if (m === 'GET' && p === '/api/timetable') {
      const u = auth(req);
      const rows = u.role === 'admin' ? q.allClasses.all()
        : u.role === 'teacher' ? q.staffClasses.all(u.id) : q.studentClasses.all(u.id);
      const week = Object.fromEntries(DAYS.map(d => [d, []]));
      for (const r of rows) week[r.day].push({
        classId: r.id, time: r.time, code: r.code, title: r.title, section: r.section, room: r.room, teacher: r.teacher_name,
      });
      send(res, 200, { week });
      return true;
    }

    if (m === 'GET' && p === '/api/student/attendance') {
      const u = auth(req);
      if (u.role !== 'student') throw httpErr(403, 'Students only');
      const rows = q.attForStudent.all(u.id);
      const classes = q.studentClasses.all(u.id).map(c => ({
        classId: c.id, code: c.code, title: c.title, section: c.section,
        ...summarise(rows.filter(r => r.class_id === c.id).map(r => r.status)),
      }));
      send(res, 200, { classes, minAttendance: MIN_ATTENDANCE });
      return true;
    }

    let x = /^\/api\/classes\/(\d{1,9})\/attendance$/.exec(p);
    if (x && m === 'GET') {
      const u = auth(req);
      const { cls, level } = loadAccess(u, Number(x[1]));
      if (level !== 'manage') throw httpErr(403, 'Only the class teacher sees the attendance register');
      const att = q.attForClass.all(cls.id);
      const sessions = [...new Set(att.map(a => a.session_date))].sort();
      const students = q.roster.all(cls.id).map(s => ({
        username: s.username, name: s.name,
        ...summarise(att.filter(a => a.student_id === s.id).map(a => a.status)),
      }));
      send(res, 200, { sessions, students, minAttendance: MIN_ATTENDANCE });
      return true;
    }
    if (x && m === 'POST') {
      const u = auth(req);
      const { cls, level } = loadAccess(u, Number(x[1]));
      if (level !== 'manage') throw httpErr(403, 'Only the class teacher marks attendance');
      const b = await readJson(req);
      const date = b.date;
      if (!validDate(date)) throw httpErr(400, 'Date must be a real date (YYYY-MM-DD)');
      if (date > todayIn()) throw httpErr(400, 'You cannot mark attendance for a future date');
      if (weekdayOf(date) !== cls.day) throw httpErr(400, `This class meets on ${cls.day}, not on that date`);
      if (!Array.isArray(b.records) || b.records.length < 1 || b.records.length > 300) throw httpErr(400, 'Send 1 to 300 records');
      const roster = new Map(q.roster.all(cls.id).map(s => [s.username, s]));
      const rows = b.records.map(r => {
        const s = r && typeof r === 'object' && typeof r.username === 'string' ? roster.get(r.username) : null;
        return s && STATUSES.includes(r.status) ? { s, status: r.status } : null;
      });
      if (rows.includes(null)) throw httpErr(400, 'Each record needs an enrolled student username and a status: present, late or absent');
      db.exec('BEGIN');
      try {
        for (const r of rows) q.upsertAtt.run(cls.id, r.s.id, date, r.status, u.id);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      audit(u.username, 'mark_attendance', `${cls.section}:${date}:${rows.length}`, ip);
      send(res, 200, { saved: rows.length });
      return true;
    }

    x = /^\/api\/classes\/(\d{1,9})\/recordings$/.exec(p);
    if (x && m === 'GET') {
      const u = auth(req);
      const { cls, level } = loadAccess(u, Number(x[1]));
      const recordings = q.recs.all(cls.id).map(r => ({ id: r.id, title: r.title, url: r.url, recordedOn: r.recorded_on }));
      send(res, 200, { recordings, canManage: level === 'manage' });
      return true;
    }
    if (x && m === 'POST') {
      const u = auth(req);
      const { cls, level } = loadAccess(u, Number(x[1]));
      if (level !== 'manage') throw httpErr(403, 'Only the class teacher adds recordings');
      const b = await readJson(req);
      const title = str(b.title, 120), url = str(b.url, 300), recordedOn = b.recordedOn ? b.recordedOn : '';
      if (!TITLE_RE.test(title)) throw httpErr(400, 'Enter a valid recording title');
      if (!HTTPS_RE.test(url)) throw httpErr(400, 'Recording links must start with https://');
      if (recordedOn && !validDate(recordedOn)) throw httpErr(400, 'Recorded date must be a real date (YYYY-MM-DD)');
      q.insRec.run(cls.id, title, url, recordedOn);
      audit(u.username, 'add_recording', title, ip);
      send(res, 201, { ok: true });
      return true;
    }

    x = /^\/api\/recordings\/(\d{1,9})$/.exec(p);
    if (x && m === 'DELETE') {
      const u = auth(req);
      const rec = q.recById.get(Number(x[1]));
      if (!rec) throw httpErr(404, 'Not found');
      const { level } = loadAccess(u, rec.class_id);
      if (level !== 'manage') throw httpErr(403, 'Not allowed');
      q.delRec.run(rec.id);
      audit(u.username, 'delete_recording', rec.title, ip);
      send(res, 200, { ok: true });
      return true;
    }
    return false;
  }

  return { handle };
}

module.exports = { migrate, scheduleModule, validDate, weekdayOf };
