'use strict';

const TITLE_RE = /^[\p{L}\p{N} .,&()\-:'?!]{3,160}$/u;
const TYPES = new Set(['lesson', 'reading', 'video', 'link']);
const URL_RE = /^https:\/\/[^\s<>"'`]{4,500}$/i;

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS course_content_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      created_by INTEGER NOT NULL REFERENCES users(id),
      updated_by INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_review','published','rejected')),
      current_version INTEGER NOT NULL DEFAULT 1,
      published_version INTEGER,
      review_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_at TEXT
    );
    CREATE TABLE IF NOT EXISTS course_content_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL REFERENCES course_content_items(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      title TEXT NOT NULL,
      content_type TEXT NOT NULL CHECK (content_type IN ('lesson','reading','video','link')),
      body TEXT NOT NULL DEFAULT '',
      resource_url TEXT NOT NULL DEFAULT '',
      change_note TEXT NOT NULL DEFAULT '',
      changed_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(item_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_course_content_course_status ON course_content_items(course_id,status);
    CREATE INDEX IF NOT EXISTS idx_course_content_review ON course_content_items(status,updated_at);
  `);
}

function contentAuthoringModule(db, { auth, readJson, send, httpErr, audit }) {
  const q = {
    course: db.prepare('SELECT id,code,title FROM courses WHERE id=?'),
    item: db.prepare(`SELECT i.*, c.code AS course_code, c.title AS course_title
      FROM course_content_items i JOIN courses c ON c.id=i.course_id WHERE i.id=?`),
    assigned: db.prepare('SELECT 1 FROM classes WHERE course_id=? AND teacher_id=? LIMIT 1'),
    enrolled: db.prepare('SELECT 1 FROM enrolments e JOIN classes c ON c.id=e.class_id WHERE c.course_id=? AND e.student_id=? LIMIT 1'),
    versions: db.prepare('SELECT * FROM course_content_versions WHERE item_id=? ORDER BY version DESC'),
    version: db.prepare('SELECT * FROM course_content_versions WHERE item_id=? AND version=?'),
    insertItem: db.prepare(`INSERT INTO course_content_items(course_id,created_by,updated_by) VALUES(?,?,?)`),
    insertVersion: db.prepare(`INSERT INTO course_content_versions(item_id,version,title,content_type,body,resource_url,change_note,changed_by) VALUES(?,?,?,?,?,?,?,?)`),
    updateItem: db.prepare(`UPDATE course_content_items SET updated_by=?,status='draft',current_version=?,review_note='',updated_at=datetime('now') WHERE id=?`),
    submit: db.prepare(`UPDATE course_content_items SET status='pending_review',review_note='',updated_at=datetime('now') WHERE id=?`),
    decide: db.prepare(`UPDATE course_content_items SET status=?,published_version=CASE WHEN ?='published' THEN current_version ELSE published_version END, published_at=CASE WHEN ?='published' THEN datetime('now') ELSE published_at END,review_note=?,updated_at=datetime('now') WHERE id=?`),
    deleteItem: db.prepare(`DELETE FROM course_content_items WHERE id=?`),
    listCourse: db.prepare(`SELECT i.*,v.title,v.content_type,v.body,v.resource_url,v.change_note
      FROM course_content_items i LEFT JOIN course_content_versions v
      ON v.item_id=i.id AND v.version=CASE WHEN ?='student' THEN i.published_version ELSE i.current_version END
      WHERE i.course_id=? ORDER BY i.updated_at DESC,i.id DESC`),
    reviewQueue: db.prepare(`SELECT i.id,i.course_id,i.status,i.current_version,i.created_at,i.updated_at,c.code AS course_code,c.title AS course_title,
      v.title,v.content_type,v.body,v.resource_url,v.change_note,u.name AS author_name
      FROM course_content_items i JOIN courses c ON c.id=i.course_id
      JOIN course_content_versions v ON v.item_id=i.id AND v.version=i.current_version
      JOIN users u ON u.id=i.created_by WHERE i.status='pending_review' ORDER BY i.updated_at ASC`),
  };
  const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
  const access = (u, courseId) => {
    if (u.role === 'admin') return 'manage';
    if (u.role === 'teacher' && q.assigned.get(courseId, u.id)) return 'manage';
    if (u.role === 'student' && q.enrolled.get(courseId, u.id)) return 'view';
    return null;
  };
  const loadItem = id => {
    const item = q.item.get(id);
    if (!item) throw httpErr(404, 'Course content not found');
    return item;
  };
  const canManage = (u, item) => u.role === 'admin' || (u.role === 'teacher' && !!q.assigned.get(item.course_id, u.id));
  const validate = b => {
    const title = str(b.title, 160), contentType = str(b.contentType, 20);
    const body = str(b.body, 20000), resourceUrl = str(b.resourceUrl, 500), changeNote = str(b.changeNote, 500);
    if (!TITLE_RE.test(title)) throw httpErr(400, 'Enter a valid content title (3–160 characters)');
    if (!TYPES.has(contentType)) throw httpErr(400, 'Choose lesson, reading, video or link content');
    if (resourceUrl && !URL_RE.test(resourceUrl)) throw httpErr(400, 'Resource URLs must use HTTPS');
    if (contentType === 'link' && !resourceUrl) throw httpErr(400, 'Link content requires an HTTPS resource URL');
    if (!body && !resourceUrl) throw httpErr(400, 'Add content text or an HTTPS resource URL');
    return { title, contentType, body, resourceUrl, changeNote };
  };
  const dto = (r, version) => ({
    id: r.id, courseId: r.course_id, course: { code: r.course_code, title: r.course_title },
    status: r.status, currentVersion: r.current_version, publishedVersion: r.published_version,
    title: version?.title || '', contentType: version?.content_type || '', body: version?.body || '',
    resourceUrl: version?.resource_url || '', changeNote: version?.change_note || '',
    reviewNote: r.review_note, createdAt: r.created_at, updatedAt: r.updated_at, publishedAt: r.published_at,
  });

  async function handle(req, res, p, ip) {
    const method = req.method;
    let m = /^\/api\/courses\/(\d{1,9})\/content$/.exec(p);
    if (m && method === 'GET') {
      const u = auth(req), courseId = Number(m[1]), course = q.course.get(courseId);
      if (!course) throw httpErr(404, 'Course not found');
      const level = access(u, courseId);
      if (!level) throw httpErr(404, 'Course not found');
      const rows = q.listCourse.all(level === 'view' ? 'student' : 'staff', courseId);
      const items = rows.filter(r => level !== 'view' || r.published_version !== null).map(r => dto(r, r.title ? r : null));
      send(res, 200, { items, canManage: level === 'manage' });
      return true;
    }
    if (m && method === 'POST') {
      const u = auth(req), courseId = Number(m[1]), course = q.course.get(courseId);
      if (!course) throw httpErr(404, 'Course not found');
      if (!access(u, courseId) || u.role === 'student') throw httpErr(404, 'Course not found');
      const b = validate(await readJson(req));
      const result = q.insertItem.run(courseId, u.id, u.id), id = Number(result.lastInsertRowid);
      q.insertVersion.run(id, 1, b.title, b.contentType, b.body, b.resourceUrl, b.changeNote, u.id);
      audit(u.username, 'create_course_content_draft', `${course.code}:${id}`, ip);
      send(res, 201, { item: dto(q.item.get(id), b) });
      return true;
    }

    m = /^\/api\/course-content\/(\d{1,9})$/.exec(p);
    if (m && method === 'PATCH') {
      const u = auth(req), item = loadItem(Number(m[1]));
      if (!canManage(u, item)) throw httpErr(404, 'Course content not found');
      if (item.status === 'pending_review') throw httpErr(409, 'This content is awaiting review');
      const b = validate(await readJson(req)), next = item.current_version + 1;
      q.insertVersion.run(item.id, next, b.title, b.contentType, b.body, b.resourceUrl, b.changeNote, u.id);
      q.updateItem.run(u.id, next, item.id);
      audit(u.username, 'revise_course_content', String(item.id), ip);
      const fresh = loadItem(item.id), v = q.version.get(item.id, next);
      send(res, 200, { item: dto(fresh, v) });
      return true;
    }
    if (m && method === 'DELETE') {
      const u = auth(req), item = loadItem(Number(m[1]));
      if (!canManage(u, item)) throw httpErr(404, 'Course content not found');
      if (item.status === 'published' || item.published_version !== null) throw httpErr(409, 'Published content cannot be deleted; submit a replacement revision or contact an administrator');
      if (u.role !== 'admin' && item.created_by !== u.id) throw httpErr(403, 'Only the author or an administrator can delete this draft');
      q.deleteItem.run(item.id);
      audit(u.username, 'delete_course_content_draft', String(item.id), ip);
      send(res, 200, { ok: true });
      return true;
    }

    m = /^\/api\/course-content\/(\d{1,9})\/submit$/.exec(p);
    if (m && method === 'POST') {
      const u = auth(req), item = loadItem(Number(m[1]));
      if (!canManage(u, item)) throw httpErr(404, 'Course content not found');
      if (item.status === 'pending_review') throw httpErr(409, 'This content is already awaiting review');
      if (item.status === 'published') throw httpErr(409, 'Create a new revision before submitting published content again');
      q.submit.run(item.id);
      audit(u.username, 'submit_course_content_for_review', String(item.id), ip);
      send(res, 200, { ok: true, status: 'pending_review' });
      return true;
    }

    m = /^\/api\/course-content\/(\d{1,9})\/versions$/.exec(p);
    if (m && method === 'GET') {
      const u = auth(req), item = loadItem(Number(m[1]));
      if (!canManage(u, item)) throw httpErr(404, 'Course content not found');
      const versions = q.versions.all(item.id).map(v => ({ version: v.version, title: v.title, contentType: v.content_type, body: v.body, resourceUrl: v.resource_url, changeNote: v.change_note, changedBy: v.changed_by, createdAt: v.created_at, isPublished: v.version === item.published_version }));
      send(res, 200, { versions });
      return true;
    }

    if (p === '/api/admin/course-content/review' && method === 'GET') {
      const u = auth(req);
      if (u.role !== 'admin') throw httpErr(403, 'Administrators only');
      const items = q.reviewQueue.all().map(r => ({ id: r.id, courseId: r.course_id, course: { code: r.course_code, title: r.course_title }, status: r.status, currentVersion: r.current_version, title: r.title, contentType: r.content_type, body: r.body, resourceUrl: r.resource_url, changeNote: r.change_note, authorName: r.author_name, updatedAt: r.updated_at }));
      send(res, 200, { items });
      return true;
    }

    m = /^\/api\/admin\/course-content\/(\d{1,9})\/decision$/.exec(p);
    if (m && method === 'POST') {
      const u = auth(req);
      if (u.role !== 'admin') throw httpErr(403, 'Administrators only');
      const item = loadItem(Number(m[1]));
      if (item.status !== 'pending_review') throw httpErr(409, 'Only submitted content can be reviewed');
      const b = await readJson(req), decision = b.decision;
      if (!['approved', 'rejected'].includes(decision)) throw httpErr(400, 'Decision must be approved or rejected');
      const note = str(b.note, 500);
      if (decision === 'rejected' && note.length < 10) throw httpErr(400, 'Provide a review reason of at least 10 characters');
      const status = decision === 'approved' ? 'published' : 'rejected';
      q.decide.run(status, status, status, note, item.id);
      audit(u.username, decision === 'approved' ? 'publish_course_content' : 'reject_course_content', `${item.id}:v${item.current_version}`, ip);
      send(res, 200, { ok: true, status, publishedVersion: decision === 'approved' ? item.current_version : item.published_version });
      return true;
    }
    return false;
  }
  return { handle };
}

module.exports = { migrate, contentAuthoringModule };
