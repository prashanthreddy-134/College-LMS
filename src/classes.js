'use strict';
// Stage 3: courses, class sections, teacher assignment and student enrolment.
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,14}$/;
const TITLE_RE = /^[\p{L}\p{N} .,&()\-:]{3,120}$/u;
const SECTION_RE = /^[A-Za-z0-9]{1,6}$/;
const TERM_RE = /^[A-Za-z0-9 .\-\/]{3,30}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/;
const ROOM_RE = /^[A-Za-z0-9 .\-]{1,20}$/;
const CLASS_SQL = `SELECT c.id, c.course_id, c.section, c.term, c.day, c.time, c.room, c.teacher_id, c.max_students,
  co.code, co.title, u.name AS teacher_name,
  (SELECT COUNT(*) FROM enrolments e WHERE e.class_id = c.id) AS students
  FROM classes c JOIN courses co ON co.id = c.course_id JOIN users u ON u.id = c.teacher_id`;

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id),
      section TEXT NOT NULL,
      term TEXT NOT NULL,
      teacher_id INTEGER NOT NULL REFERENCES users(id),
      day TEXT NOT NULL CHECK (day IN ('Mon','Tue','Wed','Thu','Fri','Sat')),
      time TEXT NOT NULL,
      room TEXT NOT NULL,
      max_students INTEGER NOT NULL DEFAULT 60 CHECK(max_students BETWEEN 1 AND 500),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (course_id, section, term)
    );
    CREATE TABLE IF NOT EXISTS enrolments (
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id),
      enrolled_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (class_id, student_id)
    );
  `);
  const classCols = db.prepare('PRAGMA table_info(classes)').all();
  if (!classCols.some(c => c.name === 'max_students')) db.exec('ALTER TABLE classes ADD COLUMN max_students INTEGER NOT NULL DEFAULT 60 CHECK(max_students BETWEEN 1 AND 500)');
}

function classModule(db, { auth, readJson, send, httpErr, audit }) {
  const q = {
    courses: db.prepare('SELECT id, code, title FROM courses ORDER BY code'),
    courseById: db.prepare('SELECT id, code, title FROM courses WHERE id = ?'),
    courseByCode: db.prepare('SELECT id FROM courses WHERE code = ?'),
    insCourse: db.prepare('INSERT INTO courses (code, title) VALUES (?, ?)'),
    classes: db.prepare(CLASS_SQL + ' ORDER BY co.code, c.section'),
    classById: db.prepare(CLASS_SQL + ' WHERE c.id = ?'),
    dupe: db.prepare('SELECT id FROM classes WHERE course_id = ? AND section = ? AND term = ?'),
    insClass: db.prepare('INSERT INTO classes (course_id, section, term, teacher_id, day, time, room, max_students) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    roster: db.prepare('SELECT u.username, u.name, u.disabled FROM enrolments e JOIN users u ON u.id = e.student_id WHERE e.class_id = ? ORDER BY u.name'),
    userByName: db.prepare('SELECT id, username, name, role, disabled FROM users WHERE username = ?'),
    isEnrolled: db.prepare('SELECT 1 FROM enrolments WHERE class_id = ? AND student_id = ?'),
    enrol: db.prepare('INSERT INTO enrolments (class_id, student_id) VALUES (?, ?)'),
    unenrol: db.prepare('DELETE FROM enrolments WHERE class_id = ? AND student_id = ?'),
    enrolCount: db.prepare('SELECT COUNT(*) AS n FROM enrolments WHERE class_id = ?'),
    scheduleRows: db.prepare('SELECT teacher_id, room, time FROM classes WHERE day = ?'),
    studentSchedule: db.prepare('SELECT c.id,c.time FROM enrolments e JOIN classes c ON c.id=e.class_id WHERE e.student_id=? AND c.day=?'),
    delClass: db.prepare('DELETE FROM classes WHERE id = ?'),
  };
  const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const staff = u => u.role === 'admin' || u.role === 'teacher';
  const needStaff = req => { const u = auth(req); if (!staff(u)) throw httpErr(403, 'Not allowed'); return u; };
  // Teachers see and change only their own classes. Anything else returns 404, so class IDs can't be probed.
  const visible = (u, r) => u.role === 'admin' || r.teacher_id === u.id;
  const loadVisible = (u, id) => {
    const r = q.classById.get(id);
    if (!r || !visible(u, r)) throw httpErr(404, 'Class not found');
    return r;
  };
  const dto = r => ({
    id: r.id, section: r.section, term: r.term, day: r.day, time: r.time, room: r.room, capacity: r.max_students,
    course: { id: r.course_id, code: r.code, title: r.title }, teacher: { id: r.teacher_id, name: r.teacher_name }, students: r.students,
  });
  const label = r => `${r.code}-${r.section}`;
  const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const overlaps = (a, b) => minutes(a.slice(0, 5)) < minutes(b.slice(6, 11)) && minutes(b.slice(0, 5)) < minutes(a.slice(6, 11));

  async function handle(req, res, p, ip) {
    const m = req.method;

    if (m === 'GET' && p === '/api/courses') {
      needStaff(req);
      send(res, 200, { courses: q.courses.all() });
      return true;
    }

    if (m === 'POST' && p === '/api/courses') {
      const u = auth(req);
      if (u.role !== 'admin') throw httpErr(403, 'Only administrators add courses');
      const b = await readJson(req);
      const code = str(b.code, 15).toUpperCase(), title = str(b.title, 120);
      if (!CODE_RE.test(code)) throw httpErr(400, 'Course code: 2 to 15 capital letters, digits or -');
      if (!TITLE_RE.test(title)) throw httpErr(400, 'Enter a valid course title');
      if (q.courseByCode.get(code)) throw httpErr(409, 'That course code already exists');
      q.insCourse.run(code, title);
      audit(u.username, 'create_course', code, ip);
      send(res, 201, { course: { code, title } });
      return true;
    }

    if (m === 'GET' && p === '/api/classes') {
      const u = needStaff(req);
      send(res, 200, { classes: q.classes.all().filter(r => visible(u, r)).map(dto) });
      return true;
    }

    if (m === 'POST' && p === '/api/classes') {
      const u = needStaff(req);
      const b = await readJson(req);
      const course = q.courseById.get(Number.isInteger(b.courseId) ? b.courseId : 0);
      if (!course) throw httpErr(400, 'Choose a valid course');
      const section = str(b.section, 6), term = str(b.term, 30), room = str(b.room, 20), time = str(b.time, 11), capacity = b.capacity === undefined ? 60 : b.capacity;
      if (!SECTION_RE.test(section)) throw httpErr(400, 'Section: 1 to 6 letters or digits');
      if (!TERM_RE.test(term)) throw httpErr(400, 'Enter a valid term, e.g. 2026 Odd');
      if (!DAYS.includes(b.day)) throw httpErr(400, 'Choose a day, Mon to Sat');
      if (!TIME_RE.test(time) || time.slice(0, 5) >= time.slice(6)) throw httpErr(400, 'Time must look like 09:00-10:00 and end after it starts');
      if (!ROOM_RE.test(room)) throw httpErr(400, 'Enter a valid room');
      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) throw httpErr(400, 'Class capacity must be between 1 and 500 students');
      let teacher = u;
      const tu = str(b.teacherUsername, 30);
      if (tu) {
        if (u.role !== 'admin') throw httpErr(403, 'Only administrators assign another teacher');
        teacher = q.userByName.get(tu);
        if (!teacher || teacher.role !== 'teacher' || teacher.disabled) throw httpErr(400, 'Choose an active teacher account');
      }
      let info;
      db.exec('BEGIN IMMEDIATE');
      try {
        if (q.dupe.get(course.id, section, term)) throw httpErr(409, 'That section already exists for this term');
        for (const slot of q.scheduleRows.all(b.day)) {
          if (!overlaps(time, slot.time)) continue;
          if (slot.teacher_id === teacher.id) throw httpErr(409, 'The assigned teacher already has an overlapping class at this time');
          if (slot.room.toLowerCase() === room.toLowerCase()) throw httpErr(409, 'This room is already booked for an overlapping class');
        }
        info = q.insClass.run(course.id, section, term, teacher.id, b.day, time, room, capacity);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      audit(u.username, 'create_class', `${course.code}-${section}-${term}`, ip);
      send(res, 201, { class: dto(q.classById.get(Number(info.lastInsertRowid))) });
      return true;
    }

    const cm = /^\/api\/classes\/(\d{1,9})$/.exec(p);
    if (cm && m === 'GET') {
      const u = needStaff(req);
      const r = loadVisible(u, Number(cm[1]));
      const roster = q.roster.all(r.id).map(s => ({ username: s.username, name: s.name, disabled: !!s.disabled }));
      send(res, 200, { class: { ...dto(r), roster } });
      return true;
    }
    if (cm && m === 'DELETE') {
      const u = needStaff(req);
      const r = loadVisible(u, Number(cm[1]));
      q.delClass.run(r.id);
      audit(u.username, 'delete_class', label(r), ip);
      send(res, 200, { ok: true });
      return true;
    }

    const timetableEdit = /^\/api\/admin\/classes\/(\d{1,9})\/timetable$/.exec(p);
    if (timetableEdit && m === 'PATCH') {
      const u = auth(req);
      if (u.role !== 'admin') throw httpErr(403, 'Only administrators can edit the institutional timetable');
      const current = q.classById.get(Number(timetableEdit[1]));
      if (!current) throw httpErr(404, 'Class not found');
      const b = await readJson(req);
      const day = b.day === undefined ? current.day : b.day;
      const time = b.time === undefined ? current.time : str(b.time, 11);
      const room = b.room === undefined ? current.room : str(b.room, 20);
      let teacher = { id: current.teacher_id };
      if (b.teacherUsername !== undefined) {
        teacher = q.userByName.get(str(b.teacherUsername, 30));
        if (!teacher || teacher.role !== 'teacher' || teacher.disabled) throw httpErr(400, 'Choose an active teacher account');
      }
      if (!DAYS.includes(day) || !TIME_RE.test(time) || time.slice(0, 5) >= time.slice(6) || !ROOM_RE.test(room)) throw httpErr(400, 'Enter a valid day, time range and room');
      const minutes = v => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
      const overlaps = (a, b) => minutes(a.slice(0, 5)) < minutes(b.slice(6, 11)) && minutes(b.slice(0, 5)) < minutes(a.slice(6, 11));
      db.exec('BEGIN IMMEDIATE');
      try {
        const otherSlots = db.prepare('SELECT id,teacher_id,room,time FROM classes WHERE day=? AND id<>?').all(day, current.id);
        for (const slot of otherSlots) {
          if (!overlaps(time, slot.time)) continue;
          if (slot.teacher_id === teacher.id) throw httpErr(409, 'The assigned teacher has an overlapping class');
          if (slot.room.toLowerCase() === room.toLowerCase()) throw httpErr(409, 'The room is already booked for an overlapping class');
        }
        const enrolledStudents = db.prepare('SELECT student_id FROM enrolments WHERE class_id=?').all(current.id);
        const studentSlots = db.prepare(`SELECT c.id,c.time FROM enrolments e JOIN classes c ON c.id=e.class_id WHERE e.student_id=? AND c.day=? AND c.id<>?`);
        for (const student of enrolledStudents) {
          if (studentSlots.all(student.student_id, day, current.id).some(slot => overlaps(time, slot.time))) throw httpErr(409, 'At least one enrolled student has a timetable conflict');
        }
        db.prepare('UPDATE classes SET day=?,time=?,room=?,teacher_id=? WHERE id=?').run(day,time,room,teacher.id,current.id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      audit(u.username, 'edit_institutional_timetable', String(current.id), ip);
      send(res, 200, { ok: true, class: dto(q.classById.get(current.id)) });
      return true;
    }

    const bulkEnroll = /^\/api\/admin\/classes\/(\d{1,9})\/enrolments\/bulk$/.exec(p);
    if (bulkEnroll && m === 'POST') {
      const u = auth(req);
      if (u.role !== 'admin') throw httpErr(403, 'Only administrators can bulk allocate students');
      const classId = Number(bulkEnroll[1]);
      const b = await readJson(req);
      if (!Array.isArray(b.usernames) || b.usernames.length < 1 || b.usernames.length > 300 || b.usernames.some(v => typeof v !== 'string' || v.length > 30)) throw httpErr(400, 'Provide 1 to 300 student usernames');
      const usernames = b.usernames.map(v => v.trim());
      if (usernames.some(v => !/^[A-Za-z0-9]{3,30}$/.test(v))) throw httpErr(400, 'One or more usernames are invalid');
      const unique = [...new Set(usernames)];
      const cls = q.classById.get(classId);
      if (!cls) throw httpErr(404, 'Class not found');
      const inspect = () => {
        const issues = [];
        if (unique.length !== usernames.length) issues.push({ username: '', reason: 'Duplicate usernames were supplied' });
        const existing = q.enrolCount.get(classId).n;
        let accepted = [];
        for (const username of unique) {
          const student = q.userByName.get(username);
          if (!student || student.role !== 'student' || student.disabled) { issues.push({ username, reason: 'No active student account found' }); continue; }
          if (q.isEnrolled.get(classId, student.id)) { issues.push({ username, reason: 'Already enrolled' }); continue; }
          const conflict = q.studentSchedule.all(student.id, cls.day).some(slot => slot.id !== classId && overlaps(cls.time, slot.time));
          if (conflict) { issues.push({ username, reason: 'Timetable conflict' }); continue; }
          accepted.push({ username, id: student.id });
        }
        if (existing + accepted.length > cls.max_students) issues.push({ username: '', reason: `Capacity exceeded: ${existing} enrolled, ${accepted.length} valid additions, capacity ${cls.max_students}` });
        return { issues, accepted };
      };
      if (b.commit !== true) {
        const result = inspect();
        send(res, 200, { dryRun: true, validCount: result.accepted.length, invalidCount: result.issues.length, canCommit: result.issues.length === 0, issues: result.issues });
        return true;
      }
      db.exec('BEGIN IMMEDIATE');
      let result;
      try {
        result = inspect();
        if (result.issues.length) throw httpErr(409, 'Bulk enrolment validation failed; no students were enrolled');
        const insert = db.prepare('INSERT INTO enrolments(class_id,student_id) VALUES(?,?)');
        for (const student of result.accepted) insert.run(classId, student.id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      audit(u.username, 'bulk_enrol_students', `${label(cls)}:${result.accepted.length}`, ip);
      send(res, 201, { ok: true, enrolledCount: result.accepted.length });
      return true;
    }

    const sm = /^\/api\/classes\/(\d{1,9})\/students(?:\/([A-Za-z0-9]{3,30}))?$/.exec(p);
    if (sm && m === 'POST' && !sm[2]) {
      const u = needStaff(req);
      const r = loadVisible(u, Number(sm[1]));
      const b = await readJson(req);
      const s = q.userByName.get(str(b.username, 30));
      if (!s || s.role !== 'student') throw httpErr(400, 'No student account with that username');
      if (s.disabled) throw httpErr(400, 'That account is disabled');
      db.exec('BEGIN IMMEDIATE');
      try {
        if (q.isEnrolled.get(r.id, s.id)) throw httpErr(409, 'Student is already in this class');
        if (q.enrolCount.get(r.id).n >= r.max_students) throw httpErr(409, 'This class has reached its enrolment capacity');
        for (const slot of q.studentSchedule.all(s.id, r.day)) {
          if (slot.id !== r.id && overlaps(r.time, slot.time)) throw httpErr(409, 'Student already has an overlapping class in this timetable slot');
        }
        q.enrol.run(r.id, s.id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      audit(u.username, 'enrol', `${label(r)}:${s.username}`, ip);
      send(res, 201, { ok: true });
      return true;
    }
    if (sm && m === 'DELETE' && sm[2]) {
      const u = needStaff(req);
      const r = loadVisible(u, Number(sm[1]));
      const s = q.userByName.get(sm[2]);
      if (!s) throw httpErr(404, 'Student not found');
      q.unenrol.run(r.id, s.id);
      audit(u.username, 'unenrol', `${label(r)}:${s.username}`, ip);
      send(res, 200, { ok: true });
      return true;
    }
    return false;
  }

  return { handle };
}

module.exports = { migrate, classModule };
