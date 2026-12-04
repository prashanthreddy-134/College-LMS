'use strict';
const crypto = require('node:crypto');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { signCertificate, verifyCertificate } = require('./certificate_signing');
const { evaluateCertificateEligibility } = require('./certificate_eligibility');

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS course_knowledge_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      source_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT 'text/plain',
      extracted_text TEXT NOT NULL,
      content_sha256 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'quarantined' CHECK(status IN ('quarantined','published','rejected')),
      scan_status TEXT NOT NULL DEFAULT 'not_scanned' CHECK(scan_status IN ('not_scanned','clean','infected','error')),
      review_status TEXT NOT NULL DEFAULT 'pending' CHECK(review_status IN ('pending','approved','rejected')),
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at TEXT,
      uploaded_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(class_id,content_sha256)
    );
    CREATE TABLE IF NOT EXISTS course_knowledge_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document_id INTEGER NOT NULL REFERENCES course_knowledge_documents(id) ON DELETE CASCADE,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      UNIQUE(document_id,chunk_index)
    );
    CREATE INDEX IF NOT EXISTS idx_knowledge_class ON course_knowledge_documents(class_id,status);
    CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_class ON course_knowledge_chunks(class_id);
    CREATE VIRTUAL TABLE IF NOT EXISTS course_knowledge_fts USING fts5(
      content, content='course_knowledge_chunks', content_rowid='id',
      tokenize='unicode61 remove_diacritics 2'
    );
    CREATE TRIGGER IF NOT EXISTS course_knowledge_chunks_ai AFTER INSERT ON course_knowledge_chunks BEGIN
      INSERT INTO course_knowledge_fts(rowid,content) VALUES(new.id,new.content);
    END;
    CREATE TRIGGER IF NOT EXISTS course_knowledge_chunks_ad AFTER DELETE ON course_knowledge_chunks BEGIN
      INSERT INTO course_knowledge_fts(course_knowledge_fts,rowid,content) VALUES('delete',old.id,old.content);
    END;
    CREATE TRIGGER IF NOT EXISTS course_knowledge_chunks_au AFTER UPDATE ON course_knowledge_chunks BEGIN
      INSERT INTO course_knowledge_fts(course_knowledge_fts,rowid,content) VALUES('delete',old.id,old.content);
      INSERT INTO course_knowledge_fts(rowid,content) VALUES(new.id,new.content);
    END;
    CREATE TABLE IF NOT EXISTS exam_review_appeals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attempt_id INTEGER NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      decision_note TEXT NOT NULL DEFAULT '',
      decided_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      decided_at TEXT,
      UNIQUE(attempt_id)
    );
    CREATE TABLE IF NOT EXISTS placement_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      company TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT 'India',
      employment_type TEXT NOT NULL DEFAULT 'full-time',
      description TEXT NOT NULL,
      eligibility TEXT NOT NULL DEFAULT '',
      skills TEXT NOT NULL DEFAULT '',
      application_url TEXT NOT NULL DEFAULT '',
      closes_at TEXT,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','closed')),
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS placement_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES placement_jobs(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resume_url TEXT NOT NULL DEFAULT '',
      cover_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'applied' CHECK(status IN ('applied','shortlisted','interview','selected','rejected','withdrawn')),
      status_note TEXT NOT NULL DEFAULT '',
      applied_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(job_id,student_id)
    );
  `);
  // Rebuild is idempotent and also indexes knowledge chunks created before FTS existed.
  db.exec("INSERT INTO course_knowledge_fts(course_knowledge_fts) VALUES('rebuild')");
  const docCols = db.prepare('PRAGMA table_info(course_knowledge_documents)').all();
  if (!docCols.some(c => c.name === 'review_status')) db.exec("ALTER TABLE course_knowledge_documents ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending'");
  if (!docCols.some(c => c.name === 'reviewed_by')) db.exec('ALTER TABLE course_knowledge_documents ADD COLUMN reviewed_by INTEGER REFERENCES users(id)');
  if (!docCols.some(c => c.name === 'reviewed_at')) db.exec('ALTER TABLE course_knowledge_documents ADD COLUMN reviewed_at TEXT');
  const certCols = db.prepare('PRAGMA table_info(student_certificates)').all();
  if (!certCols.some(c => c.name === 'signature')) db.exec('ALTER TABLE student_certificates ADD COLUMN signature TEXT');
  if (!certCols.some(c => c.name === 'signing_key_id')) db.exec('ALTER TABLE student_certificates ADD COLUMN signing_key_id TEXT');
  if (!certCols.some(c => c.name === 'public_key_pem')) db.exec('ALTER TABLE student_certificates ADD COLUMN public_key_pem TEXT');
  if (!certCols.some(c => c.name === 'signed_payload')) db.exec('ALTER TABLE student_certificates ADD COLUMN signed_payload TEXT');
  if (!certCols.some(c => c.name === 'revoked_by')) db.exec('ALTER TABLE student_certificates ADD COLUMN revoked_by INTEGER REFERENCES users(id)');
  if (!certCols.some(c => c.name === 'revocation_note')) db.exec("ALTER TABLE student_certificates ADD COLUMN revocation_note TEXT NOT NULL DEFAULT ''");
  const cols = db.prepare('PRAGMA table_info(exam_attempts)').all();
  if (!cols.some(c => c.name === 'descriptive_marks_json')) db.exec("ALTER TABLE exam_attempts ADD COLUMN descriptive_marks_json TEXT NOT NULL DEFAULT '{}'");
  if (!cols.some(c => c.name === 'teacher_feedback')) db.exec("ALTER TABLE exam_attempts ADD COLUMN teacher_feedback TEXT NOT NULL DEFAULT ''");
  if (!cols.some(c => c.name === 'reviewed_by')) db.exec('ALTER TABLE exam_attempts ADD COLUMN reviewed_by INTEGER REFERENCES users(id)');
  if (!cols.some(c => c.name === 'reviewed_at')) db.exec('ALTER TABLE exam_attempts ADD COLUMN reviewed_at TEXT');
}

const clean = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const splitChunks = (text, size = 1100, overlap = 140) => {
  const out = []; let start = 0;
  while (start < text.length && out.length < 250) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) { const boundary = text.lastIndexOf(' ', end); if (boundary > start + size * .65) end = boundary; }
    const part = text.slice(start, end).trim(); if (part) out.push(part);
    if (end >= text.length) break; start = Math.max(start + 1, end - overlap);
  }
  return out;
};

function pdfEscape(s) { return String(s).replace(/[^\x20-\x7E]/g, '?').replace(/([\\()])/g, '\\$1'); }
function certificateQrMatrix(verificationUrl) {
  const script=path.join(__dirname,'..','scripts','generate_qr_matrix.py');
  const pythonBin = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3');
const result = spawnSync(pythonBin, [script, verificationUrl], {
  encoding: 'utf8',
  timeout: 5000,
  maxBuffer: 1024 * 1024,
  windowsHide: true
});
  if(result.error||result.status!==0)throw new Error('Certificate QR generation is unavailable');
  const matrix=JSON.parse(result.stdout);
  if(!Array.isArray(matrix)||matrix.length<21||matrix.length>177||matrix.some(row=>!Array.isArray(row)||row.length!==matrix.length||row.some(v=>typeof v!=='boolean')))throw new Error('Certificate QR matrix is invalid');
  return matrix;
}
function certificatePdf({title, student, type, code, issued, verificationUrl}) {
  const verify=verificationUrl||`http://localhost:3000/api/certificates/verify/${code}`;
  const matrix=certificateQrMatrix(verify),moduleSize=2.4,qrSize=matrix.length*moduleSize,qrX=420,qrY=110;
  const lines = [title, 'BRINDAVAN COLLEGE', 'Certificate of ' + type, 'This certifies that', student, 'has been issued this certificate by Brindavan College.', 'Verification code: ' + code, 'Issued: ' + issued, 'Verify: /api/certificates/verify/' + code];
  const commands = ['BT','/F1 22 Tf','72 740 Td'];
  lines.forEach((line,i)=>{ if(i) commands.push('0 -48 Td'); commands.push(`(${pdfEscape(line)}) Tj`); });
  commands.push('ET','q','1 1 1 rg',`${qrX} ${qrY} ${qrSize} ${qrSize} re f`,'0 0 0 rg');
  for(let r=0;r<matrix.length;r++)for(let c=0;c<matrix.length;c++)if(matrix[r][c])commands.push(`${(qrX+c*moduleSize).toFixed(2)} ${(qrY+(matrix.length-1-r)*moduleSize).toFixed(2)} ${moduleSize} ${moduleSize} re`);
  commands.push('f','Q','BT','/F1 10 Tf',`${qrX} ${qrY-16} Td`,'(Scan QR to verify certificate) Tj','ET');
  const stream = commands.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf='%PDF-1.4\n', offsets=[0];
  objects.forEach((o,i)=>{ offsets.push(Buffer.byteLength(pdf)); pdf+=`${i+1} 0 obj\n${o}\nendobj\n`; });
  const xref=Buffer.byteLength(pdf); pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(v=>pdf+=`${String(v).padStart(10,'0')} 00000 n \n`);
  pdf+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf,'ascii');
}

function phase1CompletionModule(db,{auth,readJson,readLargeJson=readJson,scanPdf,scanDocument,send,httpErr,audit,secureCookies=false}) {
  const enrolled=db.prepare('SELECT 1 FROM enrolments WHERE class_id=? AND student_id=?');
  const cls=db.prepare('SELECT id,teacher_id FROM classes WHERE id=?');
  const notify=db.prepare("INSERT INTO notifications(user_id,title,body,kind) VALUES(?,?,?,'workflow')");
  const canManage=(u,c)=>u.role==='admin'||(u.role==='teacher'&&c.teacher_id===u.id);
  async function handle(req,res,p,ip) {
    const m=req.method;
    let match=/^\/api\/classes\/(\d{1,9})\/knowledge-files$/.exec(p);
    if(match&&m==='POST') {
      const u=auth(req), c=cls.get(Number(match[1])); if(!c||!canManage(u,c)) throw httpErr(404,'Class not found');
      if(typeof scanDocument!=='function'&&typeof scanPdf!=='function') throw httpErr(503,'Secure document scanning is unavailable; upload is disabled');
      const b=await readLargeJson(req), title=clean(b.title,160), source=clean(b.fileName,180);
      if(title.length<3) throw httpErr(400,'Provide a document title');
      const type=source.toLowerCase().endsWith('.pdf')?'pdf':source.toLowerCase().endsWith('.docx')?'docx':source.toLowerCase().endsWith('.pptx')?'pptx':'';
      if(!type) throw httpErr(415,'Only PDF, DOCX and PPTX files are accepted');
      if(typeof b.fileBase64!=='string'||b.fileBase64.length>Math.ceil(8*1024*1024*4/3)+8) throw httpErr(413,'Document must be no larger than 8 MB');
      if(!/^[A-Za-z0-9+/]*={0,2}$/.test(b.fileBase64)||b.fileBase64.length%4!==0) throw httpErr(400,'Invalid base64 document payload');
      const buffer=Buffer.from(b.fileBase64,'base64');
      if(buffer.length>8*1024*1024) throw httpErr(413,'Document must be no larger than 8 MB');
      let scanned; try { scanned=scanDocument?scanDocument(buffer,type):scanPdf(buffer); } catch(e) { throw httpErr(503,`Secure document processing failed: ${e.message}`); }
      const chunks=splitChunks(scanned.text); if(!chunks.length) throw httpErr(400,'No usable text was extracted from this document');
      const mime=scanned.mimeType||({pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'})[type];
      try {
        const r=db.prepare(`INSERT INTO course_knowledge_documents(class_id,title,source_name,mime_type,extracted_text,content_sha256,status,scan_status,uploaded_by) VALUES(?,?,?,?,?,?,'quarantined','clean',?)`).run(c.id,title,source,mime,scanned.text,scanned.sha256,u.id);
        const docId=Number(r.lastInsertRowid), insert=db.prepare('INSERT INTO course_knowledge_chunks(document_id,class_id,chunk_index,content) VALUES(?,?,?,?)');
        db.exec('BEGIN IMMEDIATE'); try { chunks.forEach((part,i)=>insert.run(docId,c.id,i,part)); db.exec('COMMIT'); } catch(e) { db.exec('ROLLBACK'); db.prepare('DELETE FROM course_knowledge_documents WHERE id=?').run(docId); throw e; }
        audit(u.username,'upload_scanned_knowledge_document',String(docId),ip);
        send(res,201,{document:{id:docId,title,sourceName:source,mimeType:mime,status:'quarantined',scanStatus:'clean',bytes:scanned.bytes,chunks:chunks.length},message:'Document passed the configured malware scanner and text extraction. It remains quarantined until an authorized staff member reviews and publishes it.'});
      } catch(e) { if(String(e.message).includes('UNIQUE')) throw httpErr(409,'This document content is already registered for the class'); throw e; }
      return true;
    }
    match=/^\/api\/classes\/(\d{1,9})\/knowledge-documents$/.exec(p);
    if(match&&m==='POST') {
      const u=auth(req), c=cls.get(Number(match[1])); if(!c||!canManage(u,c)) throw httpErr(404,'Class not found');
      const b=await readJson(req), title=clean(b.title,160), text=clean(b.extractedText,12000), source=clean(b.sourceName,180), mime=clean(b.mimeType,80)||'text/plain';
      if(title.length<3||text.length<80) throw httpErr(400,'Provide a title and at least 80 characters of extracted document text');
      if(!['text/plain','application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation'].includes(mime)) throw httpErr(400,'Unsupported document type');
      const digest=crypto.createHash('sha256').update(text).digest('hex');
      try {
        const r=db.prepare(`INSERT INTO course_knowledge_documents(class_id,title,source_name,mime_type,extracted_text,content_sha256,uploaded_by) VALUES(?,?,?,?,?,?,?)`).run(c.id,title,source,mime,text,digest,u.id);
        const docId=Number(r.lastInsertRowid), chunks=splitChunks(text);
        const insert=db.prepare('INSERT INTO course_knowledge_chunks(document_id,class_id,chunk_index,content) VALUES(?,?,?,?)');
        db.exec('BEGIN IMMEDIATE'); try { chunks.forEach((part,i)=>insert.run(docId,c.id,i,part)); db.exec('COMMIT'); } catch(e) { db.exec('ROLLBACK'); throw e; }
        audit(u.username,'ingest_course_knowledge',String(docId),ip); send(res,201,{document:{id:docId,title,status:'quarantined',chunks:chunks.length,scanStatus:'not_scanned'},message:'Text extracted from the source is indexed in quarantine. A staff academic review and publication are required before students and AI can access it. This endpoint accepts extracted text; it does not upload or malware-scan the original PDF/PPT/DOCX file.'});
      } catch(e) { if(String(e.message).includes('UNIQUE')) throw httpErr(409,'This document content is already registered for the class'); throw e; }
      return true;
    }
    match=/^\/api\/classes\/(\d{1,9})\/knowledge-documents$/.exec(p);
    if(match&&m==='GET') {
      const u=auth(req),c=cls.get(Number(match[1])); if(!c) throw httpErr(404,'Class not found');
      if(u.role==='student'&&!enrolled.get(c.id,u.id)) throw httpErr(404,'Class not found');
      if(!canManage(u,c)&&u.role!=='student') throw httpErr(403,'Not allowed');
      const rows=u.role==='student'
        ? db.prepare("SELECT id,title,source_name sourceName,mime_type mimeType,created_at createdAt FROM course_knowledge_documents WHERE class_id=? AND status='published' ORDER BY created_at DESC").all(c.id)
        : db.prepare('SELECT id,title,source_name sourceName,mime_type mimeType,status,review_status reviewStatus,scan_status scanStatus,created_at createdAt FROM course_knowledge_documents WHERE class_id=? ORDER BY created_at DESC').all(c.id);
      send(res,200,{documents:rows}); return true;
    }
    match=/^\/api\/knowledge-documents\/(\d{1,9})\/(review|publish|reject)$/.exec(p);
    if(match&&m==='POST') {
      const u=auth(req); if(!['teacher','admin'].includes(u.role)) throw httpErr(403,'Staff only');
      const row=db.prepare('SELECT d.id,d.class_id,d.status,c.teacher_id FROM course_knowledge_documents d JOIN classes c ON c.id=d.class_id WHERE d.id=?').get(Number(match[1]));
      if(!row||!canManage(u,{teacher_id:row.teacher_id})) throw httpErr(404,'Document not found');
      if(match[2]==='review') {
        const b=await readJson(req),decision=b.decision;
        if(!['approved','rejected'].includes(decision)) throw httpErr(400,'Academic review decision must be approved or rejected');
        db.prepare("UPDATE course_knowledge_documents SET review_status=?,reviewed_by=?,reviewed_at=datetime('now'),status=CASE WHEN ?='rejected' THEN 'rejected' ELSE 'quarantined' END,updated_at=datetime('now') WHERE id=?").run(decision,u.id,decision,row.id);
      } else if(match[2]==='publish') {
        if(row.status!=='quarantined') throw httpErr(409,'Only quarantined documents can be published');
        const review=db.prepare('SELECT review_status FROM course_knowledge_documents WHERE id=?').get(row.id).review_status;
        if(review!=='approved') throw httpErr(409,'A staff academic review approval is required before publication');
        db.prepare("UPDATE course_knowledge_documents SET status='published',updated_at=datetime('now') WHERE id=?").run(row.id);
      } else db.prepare("UPDATE course_knowledge_documents SET status='rejected',review_status='rejected',reviewed_by=?,reviewed_at=datetime('now'),updated_at=datetime('now') WHERE id=?").run(u.id,row.id);
      audit(u.username,`${match[2]}_knowledge_document`,String(row.id),ip); send(res,200,{ok:true}); return true;
    }
    if(p==='/api/workflows/exams/pending-review'&&m==='GET') {
      const u=auth(req); if(!['teacher','admin'].includes(u.role)) throw httpErr(403,'Staff only');
      const where=u.role==='admin'?'':' AND c.teacher_id=?';
      const rows=db.prepare("SELECT a.id attemptId,a.exam_id examId,e.title examTitle,a.student_id studentId,s.name studentName,a.submitted_at submittedAt,a.questions_json questionsJson,a.answers_json answersJson FROM exam_attempts a JOIN exams e ON e.id=a.exam_id JOIN classes c ON c.id=e.class_id JOIN users s ON s.id=a.student_id WHERE a.status IN ('submitted','auto_submitted') AND a.reviewed_at IS NULL"+where+" ORDER BY a.submitted_at").all(...(u.role==='admin'?[]:[u.id]));
      send(res,200,{attempts:rows.map(r=>({attemptId:r.attemptId,examId:r.examId,examTitle:r.examTitle,studentId:r.studentId,studentName:r.studentName,submittedAt:r.submittedAt,answers:JSON.parse(r.answersJson||'{}'),questions:JSON.parse(r.questionsJson||'[]').map((q,i)=>({number:i+1,type:q.type,text:q.text,marks:q.marks,answer:q.type==='descriptive'?(JSON.parse(r.answersJson||'{}')[String(i+1)]||''):undefined}))}))}); return true;
    }
    match=/^\/api\/exam-attempts\/(\d{1,9})\/grade$/.exec(p);
    if(match&&m==='POST') {
      const u=auth(req); if(!['teacher','admin'].includes(u.role)) throw httpErr(403,'Staff only');
      const row=db.prepare(`SELECT a.*,e.class_id,c.teacher_id FROM exam_attempts a JOIN exams e ON e.id=a.exam_id JOIN classes c ON c.id=e.class_id WHERE a.id=?`).get(Number(match[1]));
      if(!row||(u.role==='teacher'&&row.teacher_id!==u.id)) throw httpErr(404,'Attempt not found');
      if(!['submitted','auto_submitted'].includes(row.status)) throw httpErr(409,'Only submitted attempts can be graded');
      if(row.reviewed_at) throw httpErr(409,'This attempt has already been reviewed');
      const b=await readJson(req), qs=JSON.parse(row.questions_json), answers=JSON.parse(row.answers_json||'{}'), marks=b.marks;
      if(!marks||typeof marks!=='object'||Array.isArray(marks)) throw httpErr(400,'Provide marks by question number');
      const reviewed={}; let descriptiveTotal=0;
      qs.forEach((q,i)=>{if(q.type==='descriptive'){const v=Number(marks[String(i+1)]);if(!Number.isFinite(v)||v<0||v>q.marks)throw httpErr(400,`Marks for question ${i+1} must be between 0 and ${q.marks}`);reviewed[String(i+1)]=v;descriptiveTotal+=v;}});
      const feedback=clean(b.feedback,2000);
      const result=db.prepare("UPDATE exam_attempts SET descriptive_marks_json=?,teacher_feedback=?,reviewed_by=?,reviewed_at=datetime('now') WHERE id=? AND reviewed_at IS NULL").run(JSON.stringify(reviewed),feedback,u.id,row.id);
      if(!result.changes) throw httpErr(409,'This attempt has already been reviewed');
      notify.run(row.student_id,'Exam feedback published','Your descriptive exam answers have been reviewed. Open your exam results to see marks and feedback.');
      audit(u.username,'grade_descriptive_exam',String(row.id),ip); send(res,200,{graded:true,descriptiveMarks:descriptiveTotal,mcqMarks:row.mcq_score||0,totalMarks:(row.mcq_score||0)+descriptiveTotal}); return true;
    }
    match=/^\/api\/exam-attempts\/(\d{1,9})\/result$/.exec(p);
    if(match&&m==='GET') {
      const u=auth(req); if(u.role!=='student') throw httpErr(403,'Students only');
      const row=db.prepare('SELECT a.*,e.title exam_title FROM exam_attempts a JOIN exams e ON e.id=a.exam_id WHERE a.id=? AND a.student_id=?').get(Number(match[1]),u.id);
      if(!row) throw httpErr(404,'Attempt not found');
      send(res,200,{result:{examTitle:row.exam_title,status:row.status,mcqMarks:row.mcq_score,maxMcqMarks:row.max_mcq_score,descriptiveMarks:JSON.parse(row.descriptive_marks_json||'{}'),feedback:row.teacher_feedback,reviewed:!!row.reviewed_at,submittedAt:row.submitted_at}}); return true;
    }
    match=/^\/api\/exam-attempts\/(\d{1,9})\/review-appeals$/.exec(p);
    if(match&&m==='POST') {
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');
      const attempt=db.prepare('SELECT id,reviewed_at FROM exam_attempts WHERE id=? AND student_id=?').get(Number(match[1]),u.id);
      if(!attempt)throw httpErr(404,'Attempt not found');if(!attempt.reviewed_at)throw httpErr(409,'The exam must be reviewed before requesting re-evaluation');
      const b=await readJson(req),reason=clean(b.reason,1500);if(reason.length<20)throw httpErr(400,'Explain the re-evaluation request in at least 20 characters');
      try{const r=db.prepare('INSERT INTO exam_review_appeals(attempt_id,student_id,reason) VALUES(?,?,?)').run(attempt.id,u.id,reason);audit(u.username,'request_exam_review',String(r.lastInsertRowid),ip);send(res,201,{appealId:Number(r.lastInsertRowid),status:'pending'});}catch(e){if(String(e.message).includes('UNIQUE'))throw httpErr(409,'A re-evaluation request already exists for this attempt');throw e;}return true;
    }
    if(p==='/api/student/exam-review-appeals'&&m==='GET') {
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');
      const rows=db.prepare('SELECT a.id,a.attempt_id attemptId,a.reason,a.status,a.decision_note decisionNote,a.created_at createdAt,a.decided_at decidedAt,e.title examTitle FROM exam_review_appeals a JOIN exam_attempts t ON t.id=a.attempt_id JOIN exams e ON e.id=t.exam_id WHERE a.student_id=? ORDER BY a.created_at DESC').all(u.id);send(res,200,{appeals:rows});return true;
    }
    if(p==='/api/workflows/exam-review-appeals'&&m==='GET') {
      const u=auth(req);if(!['teacher','admin'].includes(u.role))throw httpErr(403,'Staff only');
      const where=u.role==='admin'?'':' AND c.teacher_id=?';
      const rows=db.prepare("SELECT a.id,a.attempt_id attemptId,a.student_id studentId,s.name studentName,a.reason,a.status,a.decision_note decisionNote,a.created_at createdAt,e.title examTitle FROM exam_review_appeals a JOIN exam_attempts t ON t.id=a.attempt_id JOIN exams e ON e.id=t.exam_id JOIN classes c ON c.id=e.class_id JOIN users s ON s.id=a.student_id WHERE 1=1"+where+' ORDER BY a.created_at DESC').all(...(u.role==='admin'?[]:[u.id]));send(res,200,{appeals:rows});return true;
    }
    match=/^\/api\/exam-review-appeals\/(\d{1,9})\/decision$/.exec(p);
    if(match&&m==='POST') {
      const u=auth(req);if(!['teacher','admin'].includes(u.role))throw httpErr(403,'Staff only');
      const row=db.prepare('SELECT a.id,a.attempt_id,a.student_id,a.status,c.teacher_id FROM exam_review_appeals a JOIN exam_attempts t ON t.id=a.attempt_id JOIN exams e ON e.id=t.exam_id JOIN classes c ON c.id=e.class_id WHERE a.id=?').get(Number(match[1]));
      if(!row||(u.role==='teacher'&&row.teacher_id!==u.id))throw httpErr(404,'Re-evaluation request not found');if(row.status!=='pending')throw httpErr(409,'This re-evaluation request has already been decided');
      const b=await readJson(req),status=b.status,note=clean(b.note,1000);if(!['approved','rejected'].includes(status))throw httpErr(400,'Decision must be approved or rejected');
      db.prepare("UPDATE exam_review_appeals SET status=?,decision_note=?,decided_by=?,decided_at=datetime('now') WHERE id=? AND status='pending'").run(status,note,u.id,row.id);
      if(status==='approved')db.prepare("UPDATE exam_attempts SET reviewed_at=NULL,reviewed_by=NULL,descriptive_marks_json='{}',teacher_feedback='' WHERE id=?").run(row.attempt_id);
      notify.run(row.student_id,'Exam re-evaluation request updated',status==='approved'?'Your re-evaluation request was approved. Your teacher can now review the attempt again.':'Your re-evaluation request was not approved.');audit(u.username,'decide_exam_review',`${row.id}:${status}`,ip);send(res,200,{ok:true,status});return true;
    }
    match=/^\/api\/admin\/certificates\/(\d{1,9})\/(revoke|reissue)$/.exec(p);
    if(match&&m==='POST') {
      const u=auth(req);if(u.role!=='admin')throw httpErr(403,'Administrators only');
      const row=db.prepare('SELECT * FROM student_certificates WHERE id=?').get(Number(match[1]));if(!row)throw httpErr(404,'Certificate not found');
      const b=await readJson(req),note=clean(b.note,1000);if(note.length<5)throw httpErr(400,'Provide a reason of at least 5 characters');
      if(match[2]==='reissue'){
        const eligibility=evaluateCertificateEligibility(db,row.student_id,row.certificate_type);
        if(eligibility.configured&&!eligibility.eligible)throw httpErr(409,'Certificate eligibility policy is not met; reissue is blocked.');
        if(!eligibility.configured&&note.length<20)throw httpErr(400,'No college policy applies. Record a manual eligibility review note of at least 20 characters.');
      }
      if(match[2]==='revoke') {
        if(row.revoked_at)throw httpErr(409,'Certificate is already revoked');
        db.prepare("UPDATE student_certificates SET revoked_at=datetime('now'),revoked_by=?,revocation_note=? WHERE id=? AND revoked_at IS NULL").run(u.id,note,row.id);audit(u.username,'revoke_certificate',String(row.id),ip);send(res,200,{ok:true,revoked:true});return true;
      }
      if(!row.revoked_at)throw httpErr(409,'Revoke the previous certificate before reissuing');
      const code=crypto.randomUUID(),r=db.prepare('INSERT INTO student_certificates(student_id,certificate_type,title,verification_code,file_url) VALUES(?,?,?,?,?)').run(row.student_id,row.certificate_type,row.title,code,'pending');
      const id=Number(r.lastInsertRowid);db.prepare('UPDATE student_certificates SET file_url=? WHERE id=?').run('/api/student/certificates/'+id+'/download',id);try{signCertificate(db,id);}catch(e){db.prepare('DELETE FROM student_certificates WHERE id=?').run(id);throw e;}audit(u.username,'reissue_certificate',`${row.id}:${id}`,ip);send(res,201,{certificateId:id,verificationCode:code});return true;
    }
    if(p==='/api/placement/jobs'&&m==='GET') {
      const u=auth(req); if(u.role!=='student') throw httpErr(403,'Students only');
      const jobs=db.prepare("SELECT j.id,j.title,j.company,j.location,j.employment_type employmentType,j.description,j.eligibility,j.skills,j.application_url applicationUrl,j.closes_at closesAt,COALESCE(a.status,'') applicationStatus FROM placement_jobs j LEFT JOIN placement_applications a ON a.job_id=j.id AND a.student_id=? WHERE j.status='published' AND (j.closes_at IS NULL OR j.closes_at>=date('now')) ORDER BY j.created_at DESC").all(u.id);
      send(res,200,{jobs}); return true;
    }
    if(p==='/api/student/placement-applications'&&m==='GET') {
      const u=auth(req); if(u.role!=='student') throw httpErr(403,'Students only');
      const rows=db.prepare('SELECT a.id,a.job_id jobId,j.title,j.company,a.resume_url resumeUrl,a.resume_id resumeId,r.original_filename resumeFilename,a.cover_note coverNote,a.status,a.status_note statusNote,a.applied_at appliedAt,a.updated_at updatedAt FROM placement_applications a JOIN placement_jobs j ON j.id=a.job_id LEFT JOIN student_resumes r ON r.id=a.resume_id WHERE a.student_id=? ORDER BY a.applied_at DESC').all(u.id);
      send(res,200,{applications:rows}); return true;
    }
    match=/^\/api\/placement\/jobs\/(\d{1,9})\/apply$/.exec(p);
    if(match&&m==='POST') {
      const u=auth(req); if(u.role!=='student') throw httpErr(403,'Students only');
      const job=db.prepare("SELECT id,status,closes_at FROM placement_jobs WHERE id=? AND status='published'").get(Number(match[1]));
      if(!job||(job.closes_at&&job.closes_at<new Date().toISOString().slice(0,10))) throw httpErr(404,'Job is not accepting applications');
      if(db.prepare('SELECT 1 FROM placement_applications WHERE job_id=? AND student_id=?').get(job.id,u.id))throw httpErr(409,'You have already applied to this job');
      const b=await readJson(req),resume=clean(b.resumeUrl,500),note=clean(b.coverNote,1500),resumeId=Number.isInteger(b.resumeId)?b.resumeId:null;
      if(resume&&!/^https:\/\/[^\s<>"']{4,490}$/i.test(resume)) throw httpErr(400,'Resume link must use HTTPS');
      if(resumeId&&!db.prepare("SELECT 1 FROM student_resumes WHERE id=? AND student_id=? AND status='ready' AND is_current=1 AND deleted_at IS NULL").get(resumeId,u.id))throw httpErr(400,'Choose your own current scanned resume');
      if(!resumeId&&!resume)throw httpErr(400,'Upload a scanned resume or provide a valid HTTPS resume link');
      try {const r=db.prepare('INSERT INTO placement_applications(job_id,student_id,resume_url,cover_note,resume_id) VALUES(?,?,?,?,?)').run(job.id,u.id,resume,note,resumeId);audit(u.username,'apply_placement_job',String(job.id),ip);send(res,201,{applicationId:Number(r.lastInsertRowid),status:'applied'});}catch(e){if(String(e.message).includes('UNIQUE'))throw httpErr(409,'You have already applied to this job');throw e;}return true;
    }
    if(p==='/api/admin/placement/jobs'&&m==='GET') {
      const u=auth(req);if(u.role!=='admin')throw httpErr(403,'Administrators only');
      const jobs=db.prepare('SELECT j.id,j.title,j.company,j.location,j.employment_type employmentType,j.status,j.closes_at closesAt,j.created_at createdAt,COUNT(a.id) applications FROM placement_jobs j LEFT JOIN placement_applications a ON a.job_id=j.id GROUP BY j.id ORDER BY j.created_at DESC').all();send(res,200,{jobs});return true;
    }
    if(p==='/api/admin/placement/applications'&&m==='GET') {
      const u=auth(req);if(u.role!=='admin')throw httpErr(403,'Administrators only');
      const applications=db.prepare('SELECT a.id,a.job_id jobId,j.title jobTitle,j.company,a.student_id studentId,s.name studentName,s.username,a.resume_url resumeUrl,a.resume_id resumeId,r.original_filename resumeFilename,r.status resumeStatus,a.cover_note coverNote,a.status,a.status_note statusNote,a.applied_at appliedAt FROM placement_applications a JOIN placement_jobs j ON j.id=a.job_id JOIN users s ON s.id=a.student_id LEFT JOIN student_resumes r ON r.id=a.resume_id ORDER BY a.applied_at DESC').all();send(res,200,{applications});return true;
    }
    if(p==='/api/admin/placement/jobs'&&m==='POST') {
      const u=auth(req); if(u.role!=='admin') throw httpErr(403,'Administrators only');
      const b=await readJson(req),title=clean(b.title,140),company=clean(b.company,120),description=clean(b.description,5000),location=clean(b.location,120)||'India',skills=clean(b.skills,1000),eligibility=clean(b.eligibility,1000),url=clean(b.applicationUrl,500),closes=clean(b.closesAt,10),status=b.status==='published'?'published':'draft';
      if(title.length<3||company.length<2||description.length<30) throw httpErr(400,'Job title, company and a useful description are required');
      if(url&&!/^https:\/\/[^\s<>"']{4,490}$/i.test(url)) throw httpErr(400,'Application URL must use HTTPS');
      if(closes&&!/^\d{4}-\d{2}-\d{2}$/.test(closes)) throw httpErr(400,'Closing date must use YYYY-MM-DD');
      const r=db.prepare('INSERT INTO placement_jobs(title,company,location,employment_type,description,eligibility,skills,application_url,closes_at,status,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(title,company,location,clean(b.employmentType,40)||'full-time',description,eligibility,skills,url,closes||null,status,u.id);
      audit(u.username,'create_placement_job',String(r.lastInsertRowid),ip);send(res,201,{jobId:Number(r.lastInsertRowid),status});return true;
    }
    match=/^\/api\/admin\/placement\/applications\/(\d{1,9})\/status$/.exec(p);
    if(match&&m==='POST') {
      const u=auth(req);if(u.role!=='admin')throw httpErr(403,'Administrators only');const b=await readJson(req),status=b.status,note=clean(b.note,500);
      if(!['shortlisted','interview','selected','rejected','withdrawn'].includes(status))throw httpErr(400,'Invalid application status');
      const row=db.prepare('SELECT id,student_id,status FROM placement_applications WHERE id=?').get(Number(match[1]));if(!row)throw httpErr(404,'Application not found');
      db.prepare("UPDATE placement_applications SET status=?,status_note=?,updated_at=datetime('now') WHERE id=?").run(status,note,row.id);notify.run(row.student_id,'Placement application updated',`Your application status is now ${status}.`);audit(u.username,'update_placement_application',`${row.id}:${status}`,ip);send(res,200,{ok:true,status});return true;
    }
    match=/^\/api\/certificates\/verify\/([A-Fa-f0-9-]{24,64})$/.exec(p);
    if(match&&m==='GET') {
      const row=db.prepare(`SELECT c.id,c.student_id,c.title,c.certificate_type certificateType,c.issued_at issuedAt,c.revoked_at revokedAt,c.verification_code verificationCode,c.signature,c.signing_key_id signing_key_id,c.public_key_pem,c.signed_payload,u.name studentName FROM student_certificates c JOIN users u ON u.id=c.student_id WHERE c.verification_code=?`).get(match[1]);
      if(!row) throw httpErr(404,'Certificate not found');const signature=verifyCertificate(row);send(res,200,{valid:!row.revokedAt&&(!signature.signed||signature.verified),signature,certificate:{title:row.title,certificateType:row.certificateType,issuedAt:row.issuedAt,revokedAt:row.revokedAt,studentName:row.studentName}});return true;
    }
    match=/^\/api\/student\/certificates\/(\d{1,9})\/download$/.exec(p);
    if(match&&m==='GET') {
      const u=auth(req);const row=db.prepare('SELECT c.*,u.name student_name FROM student_certificates c JOIN users u ON u.id=c.student_id WHERE c.id=? AND c.revoked_at IS NULL').get(Number(match[1]));
      if(!row||(u.role!=='admin'&&row.student_id!==u.id))throw httpErr(404,'Certificate not found');
      const code=row.verification_code, issued=new Date(row.issued_at).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'});
      if(secureCookies&&!process.env.LMS_DOMAIN)throw httpErr(503,'Certificate verification domain is not configured');
      const origin=secureCookies?`https://${process.env.LMS_DOMAIN}`:`http://${req.headers.host||'localhost:3000'}`;
      const verificationUrl=new URL(`/api/certificates/verify/${code}`,origin).toString();
      const pdf=certificatePdf({title:row.title,student:row.student_name,type:row.certificate_type,code,issued,verificationUrl});
      res.writeHead(200,{'Content-Type':'application/pdf','Content-Length':pdf.length,'Content-Disposition':`attachment; filename="BCE-Certificate-${row.id}.pdf"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});res.end(pdf);return true;
    }
    return false;
  }
  return {handle};
}
module.exports={migrate,phase1CompletionModule,splitChunks,certificatePdf,certificateQrMatrix};
