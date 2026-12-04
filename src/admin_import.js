'use strict';
// Admin-only bulk account provisioning. Preview is side-effect free; commit revalidates every row.
const crypto = require('node:crypto');
const HEADER = ['name','role','email','rollno','departmentcode','program','semester','section'];
const NAME_RE = /^[\p{L}\p{M} .'-]{2,60}$/u;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,11}$/;
const clean = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const err = (status, message) => Object.assign(new Error(message), { status, expose: true });

function parseCsv(input) {
  if (typeof input !== 'string' || Buffer.byteLength(input, 'utf8') > 256 * 1024) throw err(400, 'CSV must be text under 256 KB');
  const rows = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') {
      if (field.length) throw err(400, 'Malformed CSV quoting');
      quoted = true;
    } else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (quoted) throw err(400, 'Unclosed quoted CSV field');
  row.push(field); if (row.some(v => v.trim() !== '')) rows.push(row);
  if (rows.length < 2) throw err(400, 'CSV needs a header and at least one data row');
  const headers = rows.shift().map((v, i) => (i === 0 ? v.replace(/^\uFEFF/, '') : v).trim().toLowerCase().replace(/[^a-z]/g, ''));
  if (headers.length !== HEADER.length || headers.some((v, i) => v !== HEADER[i])) throw err(400, 'Use exactly these columns, in order: name,role,email,rollNo,departmentCode,program,semester,section');
  if (rows.length > 500) throw err(400, 'A maximum of 500 accounts can be imported at once');
  return rows.map((cells, i) => ({ line: i + 2, cells }));
}

function adminImportModule(db, { auth, readJson, send, httpErr, audit, hashPassword, randomPassword }) {
  function validate(csv) {
    const parsed = parseCsv(csv), issues = [], valid = [];
    const seenEmails = new Set(), seenRolls = new Set();
    for (const { line, cells } of parsed) {
      if (cells.length !== HEADER.length) { issues.push({ line, field: 'row', message: 'Expected 8 columns' }); continue; }
      const [rawName, rawRole, rawEmail, rawRoll, rawDept, rawProgram, rawSemester, rawSection] = cells;
      const name = clean(rawName, 60), role = clean(rawRole, 10).toLowerCase(), email = clean(rawEmail, 254), rollNo = clean(rawRoll, 30);
      const departmentCode = clean(rawDept, 12).toUpperCase(), program = clean(rawProgram, 100), section = clean(rawSection, 10);
      const semesterText = clean(rawSemester, 2), semester = semesterText ? Number(semesterText) : null;
      const rowIssues = [];
      if (!NAME_RE.test(name)) rowIssues.push(['name', 'Enter a valid full name']);
      if (!['student','teacher'].includes(role)) rowIssues.push(['role', 'Role must be student or teacher']);
      if (email && !EMAIL_RE.test(email)) rowIssues.push(['email', 'Enter a valid email address']);
      if (rollNo && !/^[A-Za-z0-9/-]{2,30}$/.test(rollNo)) rowIssues.push(['rollNo', 'Enter a valid roll number']);
      if (departmentCode && !CODE_RE.test(departmentCode)) rowIssues.push(['departmentCode', 'Enter a valid department code']);
      if (semester !== null && (!Number.isInteger(semester) || semester < 1 || semester > 12)) rowIssues.push(['semester', 'Semester must be between 1 and 12']);
      if (role === 'teacher' && semester !== null) rowIssues.push(['semester', 'Teacher rows cannot have a semester']);
      if (email && seenEmails.has(email.toLowerCase())) rowIssues.push(['email', 'Duplicate email in this file']);
      if (rollNo && seenRolls.has(rollNo.toLowerCase())) rowIssues.push(['rollNo', 'Duplicate roll number in this file']);
      if (email) seenEmails.add(email.toLowerCase());
      if (rollNo) seenRolls.add(rollNo.toLowerCase());
      if (departmentCode && !db.prepare('SELECT 1 FROM departments WHERE code=?').get(departmentCode)) rowIssues.push(['departmentCode', 'Department code does not exist']);
      if (email && db.prepare('SELECT 1 FROM profiles WHERE lower(email)=lower(?)').get(email)) rowIssues.push(['email', 'Email is already assigned']);
      if (rollNo && db.prepare('SELECT 1 FROM profiles WHERE lower(roll_no)=lower(?)').get(rollNo)) rowIssues.push(['rollNo', 'Roll number is already assigned']);
      for (const [field, message] of rowIssues) issues.push({ line, field, message });
      if (!rowIssues.length) valid.push({ line, name, role, email, rollNo, departmentCode, program, semester, section });
    }
    return { total: parsed.length, valid, issues };
  }
  async function handle(req, res, path, ip) {
    if (!['/api/admin/import/preview','/api/admin/import/commit'].includes(path) || req.method !== 'POST') return false;
    const actor = auth(req);
    if (actor.role !== 'admin') throw httpErr(403, 'Not allowed');
    const body = await readJson(req, 256 * 1024), result = validate(body.csv);
    if (path.endsWith('/preview')) {
      send(res, 200, { total: result.total, validCount: result.valid.length, invalidCount: result.issues.length, issues: result.issues.slice(0, 200), canCommit: result.issues.length === 0 && result.valid.length > 0 });
      return true;
    }
    if (result.issues.length) throw httpErr(409, 'Import has validation errors. Preview and correct the CSV before committing.');
    const created = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      // Revalidate after acquiring the write lock to prevent concurrent duplicate imports.
      const commitCheck = validate(body.csv);
      if (commitCheck.issues.length) throw httpErr(409, 'Import has validation errors. Preview and correct the CSV before committing.');
      const insUser = db.prepare("INSERT INTO users(username,name,role,pw_hash,must_change) VALUES(?,?,?,?,1)");
      const insProfile = db.prepare(`INSERT INTO profiles(user_id,email,roll_no,department_id,program,semester,section) VALUES(?,?,?,?,?,?,?)`);
      for (const row of commitCheck.valid) {
        const prefix = row.role === 'teacher' ? 'T' : 'S'; let username;
        do { username = prefix + new Date().getFullYear() + String(crypto.randomInt(1000, 10000)); }
        while (db.prepare('SELECT 1 FROM users WHERE username=?').get(username) || created.some(x => x.username === username));
        const temporaryPassword = randomPassword(), inserted = insUser.run(username, row.name, row.role, hashPassword(temporaryPassword));
        const dept = row.departmentCode ? db.prepare('SELECT id FROM departments WHERE code=?').get(row.departmentCode) : null;
        insProfile.run(Number(inserted.lastInsertRowid), row.email, row.rollNo || null, dept?.id ?? null, row.program, row.semester, row.section);
        created.push({ username, name: row.name, role: row.role, temporaryPassword });
      }
      audit(actor.username, 'bulk_import_accounts', `${created.length} accounts`, ip);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    send(res, 201, { createdCount: created.length, credentialsShownOnce: true, accounts: created });
    return true;
  }
  return { handle };
}
module.exports = { adminImportModule, parseCsv };
