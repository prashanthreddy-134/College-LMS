'use strict';
const crypto=require('node:crypto');
const {presignPut,presignGet,presignHead,presignDelete}=require('./storage');
const MAX_BYTES=8*1024*1024;
const MIME_TYPES=new Map([
 ['application/pdf','pdf'],
 ['application/vnd.openxmlformats-officedocument.wordprocessingml.document','docx'],
]);
function migrate(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS student_resumes(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      object_key TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK(size_bytes>0),
      original_filename TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ready','rejected')),
      extracted_text TEXT NOT NULL DEFAULT '',
      parsed_profile_json TEXT NOT NULL DEFAULT '{}',
      sha256 TEXT NOT NULL DEFAULT '',
      version_number INTEGER NOT NULL DEFAULT 1,
      is_current INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      scanned_at TEXT,
      deleted_at TEXT,
      retention_until TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_student_resumes_owner ON student_resumes(student_id,is_current,status);
    CREATE TABLE IF NOT EXISTS placement_interview_evaluations(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      application_id INTEGER NOT NULL UNIQUE REFERENCES placement_applications(id) ON DELETE CASCADE,
      evaluator_id INTEGER NOT NULL REFERENCES users(id),
      rubric_json TEXT NOT NULL,
      overall_score REAL NOT NULL CHECK(overall_score>=0 AND overall_score<=100),
      recommendation TEXT NOT NULL CHECK(recommendation IN ('strong_yes','yes','hold','no')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  const resumeCols=db.prepare('PRAGMA table_info(student_resumes)').all().map(c=>c.name);
  if(!resumeCols.includes('parsed_profile_json'))db.exec("ALTER TABLE student_resumes ADD COLUMN parsed_profile_json TEXT NOT NULL DEFAULT '{}'");
  if(!resumeCols.includes('retention_until'))db.exec('ALTER TABLE student_resumes ADD COLUMN retention_until TEXT');
  const cols=db.prepare('PRAGMA table_info(placement_applications)').all().map(c=>c.name);
  if(!cols.includes('resume_id'))db.exec('ALTER TABLE placement_applications ADD COLUMN resume_id INTEGER REFERENCES student_resumes(id)');
}
function placementResumeModule(db,{auth,readJson,send,httpErr,audit,scanDocument,fetchImpl=fetch}){
  const str=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
  const parseResumeText=text=>{
    const lines=String(text||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const section=(names)=>{const start=lines.findIndex(x=>names.some(n=>new RegExp('^'+n+'\\s*[:\\-]?$','i').test(x)));if(start<0)return '';const out=[];for(let i=start+1;i<lines.length&&out.length<24;i++){if(/^(education|experience|work experience|projects|skills|technical skills|certifications|summary|objective|achievements)\s*[:\-]?$/i.test(lines[i]))break;out.push(lines[i]);}return out.join('\n').slice(0,3000);};
    const email=(String(text).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)||[])[0]||'';
    const phone=(String(text).match(/(?:\+?91[\s-]?)?[6-9]\d{9}\b/)||[])[0]||'';
    const skillText=section(['technical skills','skills','technologies']);
    const skills=[...new Set(skillText.split(/[,;|\n•]+/).map(x=>x.trim()).filter(x=>x.length>1&&x.length<50))].slice(0,40);
    return {email,phone,skills,education:section(['education','academic background']),experience:section(['experience','work experience','employment']),projects:section(['projects','academic projects']),summary:lines.slice(0,6).join(' ').slice(0,600)};
  };
  async function head(key){const url=presignHead(key);if(!url)throw httpErr(503,'Private resume storage is not configured');const r=await fetchImpl(url,{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(10000)});if(!r.ok)throw httpErr(503,'Uploaded resume could not be verified');const size=Number(r.headers.get('content-length')),mime=(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();if(!Number.isSafeInteger(size)||size<16||size>MAX_BYTES)throw httpErr(400,'Resume size is invalid');return{size,mime};}
  async function bytes(key,size){const url=presignGet(key,{expires:60});if(!url)throw httpErr(503,'Private resume storage is not configured');const r=await fetchImpl(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(20000)});if(!r.ok)throw httpErr(503,'Resume could not be retrieved for scanning');const b=Buffer.from(await r.arrayBuffer());if(b.length!==size||b.length>MAX_BYTES)throw httpErr(400,'Resume size mismatch');return b;}
  async function handle(req,res,p,ip){const m=req.method;let x;
    if(p==='/api/student/resumes/current'&&m==='GET'){
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');const row=db.prepare("SELECT id,original_filename,mime_type,size_bytes,status,version_number,created_at,scanned_at FROM student_resumes WHERE student_id=? AND is_current=1 AND deleted_at IS NULL").get(u.id);send(res,200,{resume:row||null});return true;
    }
    if(p==='/api/student/resumes/uploads'&&m==='POST'){
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');const b=await readJson(req),filename=str(b.filename,120),mime=str(b.mimeType,120).toLowerCase(),size=Number(b.sizeBytes);
      if(!filename||/[\\/\0\r\n]/.test(filename)||filename==='.'||filename==='..')throw httpErr(400,'Provide a safe resume filename');
      if(!MIME_TYPES.has(mime)||!filename.toLowerCase().endsWith('.'+MIME_TYPES.get(mime)))throw httpErr(400,'Resume must be a matching PDF or DOCX file');
      if(!Number.isSafeInteger(size)||size<16||size>MAX_BYTES)throw httpErr(400,'Resume must be between 16 bytes and 8 MB');
      const version=db.prepare('SELECT COALESCE(MAX(version_number),0)+1 n FROM student_resumes WHERE student_id=?').get(u.id).n;
      const key=`private-resumes/${u.id}/${crypto.randomUUID()}.${MIME_TYPES.get(mime)}`;const url=presignPut(key,{expires:300});if(!url)throw httpErr(503,'Private resume storage is not configured');
      const r=db.prepare("INSERT INTO student_resumes(student_id,object_key,mime_type,size_bytes,original_filename,version_number) VALUES(?,?,?,?,?,?)").run(u.id,key,mime,size,filename,version);
      audit(u.username,'initiate_private_resume_upload',String(r.lastInsertRowid),ip);send(res,201,{upload:{id:Number(r.lastInsertRowid),method:'PUT',url,expiresInSeconds:300,requiredHeaders:{'Content-Type':mime},maxBytes:MAX_BYTES}});return true;
    }
    x=/^\/api\/student\/resumes\/(\d{1,9})\/complete$/.exec(p);
    if(x&&m==='POST'){
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');const row=db.prepare("SELECT * FROM student_resumes WHERE id=? AND student_id=? AND status='pending'").get(Number(x[1]),u.id);if(!row)throw httpErr(404,'Pending resume not found');
      try{const meta=await head(row.object_key);if(meta.size!==row.size_bytes||meta.mime!==row.mime_type)throw new Error('Resume object metadata mismatch');const file=await bytes(row.object_key,meta.size);if(typeof scanDocument!=='function')throw new Error('Scanner unavailable');const scanned=scanDocument(file,MIME_TYPES.get(row.mime_type));if(!scanned||scanned.scanStatus!=='clean'||typeof scanned.text!=='string')throw new Error('Resume scan or extraction failed');
        db.exec('BEGIN IMMEDIATE');try{db.prepare('UPDATE student_resumes SET is_current=0 WHERE student_id=?').run(u.id);db.prepare("UPDATE student_resumes SET status='ready',is_current=1,extracted_text=?,parsed_profile_json=?,sha256=?,scanned_at=datetime('now') WHERE id=?").run(scanned.text.slice(0,300000),JSON.stringify(parseResumeText(scanned.text)),scanned.sha256,row.id);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
      }catch(error){db.prepare("UPDATE student_resumes SET status='rejected',is_current=0 WHERE id=?").run(row.id);audit(u.username,'reject_private_resume_upload',String(row.id),ip);throw httpErr(422,'Resume rejected: malware scan, file validation or text extraction failed');}
      audit(u.username,'complete_private_resume_upload',String(row.id),ip);send(res,200,{resume:{id:row.id,status:'ready',version:row.version_number,filename:row.original_filename,parsedTextAvailable:true}});return true;
    }
    x=/^\/api\/student\/resumes\/(\d{1,9})\/delete$/.exec(p);
    if(x&&m==='POST'){
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');const row=db.prepare('SELECT id FROM student_resumes WHERE id=? AND student_id=? AND deleted_at IS NULL').get(Number(x[1]),u.id);if(!row)throw httpErr(404,'Resume not found');db.prepare("UPDATE student_resumes SET is_current=0,deleted_at=datetime('now'),retention_until=datetime('now','+30 days') WHERE id=?").run(row.id);audit(u.username,'delete_private_resume',String(row.id),ip);send(res,200,{ok:true});return true;
    }
    x=/^\/api\/admin\/placement\/jobs\/(\d{1,9})\/resume-matches$/.exec(p);
    if(x&&m==='GET'){
      const u=auth(req);if(u.role!=='admin')throw httpErr(403,'Administrators only');
      const job=db.prepare('SELECT id,title,company,skills FROM placement_jobs WHERE id=?').get(Number(x[1]));if(!job)throw httpErr(404,'Placement job not found');
      const required=[...new Set(String(job.skills||'').split(/[,;|\n/]+/).map(v=>v.trim()).filter(v=>v.length>1&&v.length<=60))];
      const normalize=v=>String(v||'').toLowerCase().replace(/[^a-z0-9+#.]/g,'');
      const keyFor=v=>{const k=normalize(v);const aliases={js:'javascript',nodejs:'node.js',reactjs:'react',postgresql:'postgres',ml:'machinelearning'};return aliases[k]||k;};
      const apps=db.prepare(`SELECT a.id applicationId,a.status,a.applied_at appliedAt,a.student_id studentId,s.name studentName,s.username,r.id resumeId,r.status resumeStatus,r.original_filename resumeFilename,r.parsed_profile_json parsedProfileJson
        FROM placement_applications a JOIN users s ON s.id=a.student_id LEFT JOIN student_resumes r ON r.id=a.resume_id AND r.deleted_at IS NULL WHERE a.job_id=? ORDER BY a.applied_at`).all(job.id);
      const matches=apps.map(a=>{
        const profile=a.resumeStatus==='ready'?JSON.parse(a.parsedProfileJson||'{}'):{};
        const candidate=[...new Set((Array.isArray(profile.skills)?profile.skills:[]).map(String))];
        const candidateKeys=new Set(candidate.map(keyFor));
        const matched=required.filter(skill=>candidateKeys.has(keyFor(skill)));
        const missing=required.filter(skill=>!candidateKeys.has(keyFor(skill)));
        return{applicationId:a.applicationId,student:{id:a.studentId,name:a.studentName,username:a.username},applicationStatus:a.status,appliedAt:a.appliedAt,resume:{id:a.resumeId,status:a.resumeStatus||'not_attached',filename:a.resumeFilename||''},requiredSkills:required,matchedSkills:matched,missingSkills:missing,matchPercent:required.length&&a.resumeStatus==='ready'?Math.round(matched.length/required.length*100):null,advisory:true};
      }).sort((a,b)=>(b.matchPercent??-1)-(a.matchPercent??-1)||a.applicationId-b.applicationId);
      audit(u.username,'view_placement_resume_matches',String(job.id),ip);send(res,200,{job:{id:job.id,title:job.title,company:job.company},method:'exact normalized skill overlap',automatedSelection:false,matches});return true;
    }
    x=/^\/api\/admin\/placement\/applications\/(\d{1,9})\/resume$/.exec(p);
    if(x&&m==='GET'){
      const u=auth(req);if(u.role!=='admin')throw httpErr(403,'Administrators only');const row=db.prepare('SELECT r.object_key,r.original_filename,r.mime_type,r.extracted_text,r.parsed_profile_json,r.status FROM placement_applications a JOIN student_resumes r ON r.id=a.resume_id WHERE a.id=? AND r.deleted_at IS NULL').get(Number(x[1]));if(!row||row.status!=='ready')throw httpErr(404,'Private resume not found');const url=presignGet(row.object_key,{expires:60});if(!url)throw httpErr(503,'Private resume storage is not configured');audit(u.username,'access_placement_resume',String(x[1]),ip);send(res,200,{url,expiresInSeconds:60,filename:row.original_filename,mimeType:row.mime_type,parsedText:row.extracted_text,parsedProfile:JSON.parse(row.parsed_profile_json||'{}')});return true;
    }
    x=/^\/api\/admin\/placement\/applications\/(\d{1,9})\/evaluation$/.exec(p);
    if(x&&m==='POST'){
      const u=auth(req);if(u.role!=='admin')throw httpErr(403,'Administrators only');const app=db.prepare('SELECT id FROM placement_applications WHERE id=?').get(Number(x[1]));if(!app)throw httpErr(404,'Application not found');const b=await readJson(req),scores=b.scores;
      const fields=['technical','communication','problemSolving','roleFit'];if(!scores||typeof scores!=='object'||Array.isArray(scores)||Object.keys(scores).some(k=>!fields.includes(k))||fields.some(k=>!Number.isInteger(scores[k])||scores[k]<0||scores[k]>5))throw httpErr(400,'Provide integer scores from 0 to 5 for technical, communication, problemSolving and roleFit');
      const recommendation=b.recommendation;if(!['strong_yes','yes','hold','no'].includes(recommendation))throw httpErr(400,'Choose a valid recommendation');const notes=str(b.notes,2000);const overall=Math.round(fields.reduce((n,k)=>n+scores[k],0)/20*10000)/100;
      db.prepare(`INSERT INTO placement_interview_evaluations(application_id,evaluator_id,rubric_json,overall_score,recommendation,notes) VALUES(?,?,?,?,?,?) ON CONFLICT(application_id) DO UPDATE SET evaluator_id=excluded.evaluator_id,rubric_json=excluded.rubric_json,overall_score=excluded.overall_score,recommendation=excluded.recommendation,notes=excluded.notes,updated_at=datetime('now')`).run(app.id,u.id,JSON.stringify(scores),overall,recommendation,notes);
      audit(u.username,'evaluate_placement_interview',String(app.id),ip);send(res,200,{ok:true,overallScore:overall,recommendation});return true;
    }
    x=/^\/api\/admin\/placement\/applications\/(\d{1,9})\/evaluation$/.exec(p);
    if(x&&m==='GET'){
      const u=auth(req);if(u.role!=='admin')throw httpErr(403,'Administrators only');const row=db.prepare('SELECT evaluator_id evaluatorId,rubric_json rubricJson,overall_score overallScore,recommendation,notes,created_at createdAt,updated_at updatedAt FROM placement_interview_evaluations WHERE application_id=?').get(Number(x[1]));send(res,200,{evaluation:row?{...row,scores:JSON.parse(row.rubricJson)}:null});return true;
    }
    return false;
  }
  return {handle};
}
async function purgeExpiredResumes(db,{fetchImpl=fetch,limit=10}={}){
  const rows=db.prepare("SELECT id,object_key FROM student_resumes WHERE deleted_at IS NOT NULL AND retention_until<=datetime('now') ORDER BY retention_until,id LIMIT ?").all(Math.max(1,Math.min(100,Number(limit)||10)));
  if(!rows.length)return{skipped:false,deleted:0,failed:0,processed:0};let deleted=0,failed=0;
  for(const row of rows){try{const url=presignDelete(row.object_key);if(!url)return{skipped:true,reason:'private_storage_not_configured',deleted,failed,processed:deleted+failed};const response=await fetchImpl(url,{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(10000)});if(!response.ok&&response.status!==404){failed++;continue;}db.prepare('UPDATE placement_applications SET resume_id=NULL WHERE resume_id=?').run(row.id);db.prepare('DELETE FROM student_resumes WHERE id=? AND deleted_at IS NOT NULL').run(row.id);db.prepare("INSERT INTO audit_log(actor,action,target,ip) VALUES('system','purge_private_resume',?,NULL)").run(String(row.id));deleted++;}catch{failed++;}}
  return{skipped:false,deleted,failed,processed:rows.length};
}
module.exports={migrate,placementResumeModule,purgeExpiredResumes,MAX_BYTES,MIME_TYPES};
