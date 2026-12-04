'use strict';
const crypto=require('node:crypto');
const {presignGet,presignPut,presignHead,presignDelete}=require('./storage');
const ALLOWED=new Map([
 ['application/pdf','pdf'],
 ['application/vnd.openxmlformats-officedocument.wordprocessingml.document','docx'],
 ['application/vnd.openxmlformats-officedocument.presentationml.presentation','pptx'],
]);
const MAX_BYTES=8*1024*1024;
function migrate(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS course_materials(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      object_key TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK(size_bytes>0),
      status TEXT NOT NULL DEFAULT 'quarantined' CHECK(status IN ('quarantined','published','rejected')),
      uploaded_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_course_materials_class ON course_materials(class_id,status,created_at DESC);
  `);
  const cols=db.prepare('PRAGMA table_info(course_materials)').all().map(x=>x.name);
  const additions=[
    ['version_group_id','INTEGER'],['version_number','INTEGER NOT NULL DEFAULT 1'],['previous_version_id','INTEGER'],
    ['original_filename',"TEXT NOT NULL DEFAULT ''"],['sha256',"TEXT NOT NULL DEFAULT ''"],
    ['scan_status',"TEXT NOT NULL DEFAULT 'not_scanned'"],['upload_status',"TEXT NOT NULL DEFAULT 'legacy'"],
    ['is_current','INTEGER NOT NULL DEFAULT 1'],['published_at','TEXT'],['deleted_at','TEXT'],['retention_until','TEXT'],
    ['staging_object_key','TEXT'],['staging_expires_at','TEXT'],
  ];
  for(const [name,definition] of additions)if(!cols.includes(name))db.exec('ALTER TABLE course_materials ADD COLUMN '+name+' '+definition);
  db.exec(`UPDATE course_materials SET version_group_id=id WHERE version_group_id IS NULL; UPDATE course_materials SET upload_status='legacy',scan_status='legacy' WHERE upload_status='legacy'; CREATE INDEX IF NOT EXISTS idx_course_material_versions ON course_materials(version_group_id,version_number DESC);`);
}
function studentMaterialsModule(db,{auth,readJson,send,httpErr,audit,scanDocument,fetchImpl=fetch}){
  const enrolled=db.prepare('SELECT 1 FROM enrolments WHERE class_id=? AND student_id=?');
  const classRow=db.prepare('SELECT id,teacher_id FROM classes WHERE id=?');
  const canManage=(u,c)=>u.role==='admin'||(u.role==='teacher'&&c&&c.teacher_id===u.id);
  const clean=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
  const publicMaterial=r=>({id:r.id,title:r.title,description:r.description,mimeType:r.mime_type,sizeBytes:r.size_bytes,version:r.version_number,createdAt:r.created_at,originalFilename:r.original_filename});
  async function headObject(key){
    const url=presignHead(key);if(!url)throw httpErr(503,'Private material storage is not configured');
    const r=await fetchImpl(url,{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!r.ok)throw httpErr(r.status===404?409:503,'Uploaded object could not be verified in private storage');
    const size=Number(r.headers.get('content-length'));
    if(!Number.isSafeInteger(size)||size<1||size>MAX_BYTES)throw httpErr(400,'Uploaded file size is invalid');
    return {size,mime:(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()};
  }
  async function downloadForScan(key,size){
    const url=presignGet(key,{expires:60});if(!url)throw httpErr(503,'Private material storage is not configured');
    const r=await fetchImpl(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw httpErr(503,'Private file could not be retrieved for malware scanning');
    const bytes=Buffer.from(await r.arrayBuffer());if(bytes.length!==size||bytes.length>MAX_BYTES)throw httpErr(400,'Uploaded file size did not match the verified object');
    return bytes;
  }
  async function storeVerifiedObject(key,bytes,mime){
    const url=presignPut(key,{expires:300});if(!url)throw httpErr(503,'Private material storage is not configured');
    const r=await fetchImpl(url,{method:'PUT',headers:{'Content-Type':mime},body:bytes,redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw httpErr(503,'Verified file could not be promoted to immutable private storage');
    const head=await headObject(key);
    if(head.size!==bytes.length||head.mime!==mime)throw httpErr(503,'Promoted private file failed final integrity verification');
    const persisted=await downloadForScan(key,bytes.length);
    if(crypto.createHash('sha256').update(persisted).digest('hex')!==crypto.createHash('sha256').update(bytes).digest('hex'))throw httpErr(503,'Promoted private file digest verification failed');
  }
  async function deleteObject(key){
    if(!key)return true;const url=presignDelete(key);if(!url)return false;
    const r=await fetchImpl(url,{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(10000)});
    return r.ok||r.status===404;
  }
  async function handle(req,res,p,ip){
    const m=req.method;
    let x=/^\/api\/classes\/(\d{1,9})\/materials$/.exec(p);
    if(x&&m==='GET'){
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');const id=Number(x[1]);if(!enrolled.get(id,u.id))throw httpErr(404,'Class not found');
      const rows=db.prepare("SELECT id,title,description,mime_type,size_bytes,version_number,original_filename,created_at FROM course_materials WHERE class_id=? AND status='published' AND is_current=1 AND deleted_at IS NULL ORDER BY published_at DESC,id DESC").all(id);
      send(res,200,{materials:rows.map(publicMaterial)});return true;
    }
    x=/^\/api\/classes\/(\d{1,9})\/materials\/manage$/.exec(p);
    if(x&&m==='GET'){
      const u=auth(req);if(!['teacher','admin'].includes(u.role))throw httpErr(403,'Staff only');const c=classRow.get(Number(x[1]));if(!c||!canManage(u,c))throw httpErr(404,'Class not found');
      const materials=db.prepare('SELECT id,title,description,mime_type,size_bytes,version_number,previous_version_id,original_filename,status,scan_status,upload_status,is_current,created_at,published_at,deleted_at FROM course_materials WHERE class_id=? ORDER BY COALESCE(version_group_id,id),version_number DESC').all(c.id);
      send(res,200,{materials});return true;
    }
    x=/^\/api\/classes\/(\d{1,9})\/materials\/uploads$/.exec(p);
    if(x&&m==='POST'){
      const u=auth(req);if(!['teacher','admin'].includes(u.role))throw httpErr(403,'Staff only');const c=classRow.get(Number(x[1]));if(!c||!canManage(u,c))throw httpErr(404,'Class not found');
      const b=await readJson(req);const title=clean(b.title,120),description=clean(b.description,500),filename=clean(b.filename,120),mime=clean(b.mimeType,120).toLowerCase(),size=Number(b.sizeBytes);
      if(title.length<3)throw httpErr(400,'Material title must contain at least 3 characters');
      if(!filename||/[\\/\0]/.test(filename)||filename==='.'||filename==='..')throw httpErr(400,'Provide a safe original filename');
      if(!ALLOWED.has(mime))throw httpErr(400,'Only PDF, DOCX and PPTX materials are accepted');
      if(!Number.isSafeInteger(size)||size<16||size>MAX_BYTES)throw httpErr(400,'File must be between 16 bytes and 8 MB');
      let previous=null;if(b.replaceMaterialId!==undefined){previous=db.prepare('SELECT * FROM course_materials WHERE id=? AND class_id=? AND deleted_at IS NULL').get(Number(b.replaceMaterialId),c.id);if(!previous||!canManage(u,c))throw httpErr(404,'Material version not found');}
      const groupId=previous?previous.version_group_id:0;
      const version=previous?db.prepare('SELECT COALESCE(MAX(version_number),0)+1 n FROM course_materials WHERE version_group_id=?').get(groupId).n:1;
      const extension=ALLOWED.get(mime);
      const key=`classes/${c.id}/materials/${crypto.randomUUID()}.${extension}`;
      const stagingKey=`staging/course-materials/${crypto.randomUUID()}.${extension}`;
      const putUrl=presignPut(stagingKey,{expires:300});if(!putUrl)throw httpErr(503,'Private material storage is not configured');
      const result=db.prepare(`INSERT INTO course_materials(class_id,title,description,object_key,mime_type,size_bytes,status,uploaded_by,version_group_id,version_number,previous_version_id,original_filename,upload_status,scan_status,is_current,staging_object_key,staging_expires_at) VALUES(?,?,?,?,?,?,'quarantined',?,?,?,?,?,'pending','not_scanned',0,?,datetime('now','+1 day'))`).run(c.id,title,description,key,mime,size,u.id,previous?previous.version_group_id:null,version,previous?previous.id:null,filename,stagingKey);
      const id=Number(result.lastInsertRowid);if(!previous)db.prepare('UPDATE course_materials SET version_group_id=? WHERE id=?').run(id,id);
      audit(u.username,'initiate_course_material_upload',String(id),ip);
      send(res,201,{upload:{id,method:'PUT',url:putUrl,expiresInSeconds:300,requiredHeaders:{'Content-Type':mime},maxBytes:MAX_BYTES},message:'Upload directly to private storage, then call the completion endpoint. The file remains quarantined until malware scanning and staff approval.'});return true;
    }
    x=/^\/api\/materials\/(\d{1,9})\/complete$/.exec(p);
    if(x&&m==='POST'){
      const u=auth(req);if(!['teacher','admin'].includes(u.role))throw httpErr(403,'Staff only');const row=db.prepare('SELECT m.*,c.teacher_id FROM course_materials m JOIN classes c ON c.id=m.class_id WHERE m.id=?').get(Number(x[1]));if(!row||!canManage(u,row)||row.upload_status!=='pending'||!row.staging_object_key)throw httpErr(404,'Pending upload not found');
      const claimed=db.prepare("UPDATE course_materials SET upload_status='scanning' WHERE id=? AND upload_status='pending'").run(row.id);if(!claimed.changes)throw httpErr(409,'Upload is already being processed or is no longer pending');
      try{
        const head=await headObject(row.staging_object_key);if(head.size!==row.size_bytes||head.mime!==row.mime_type)throw new Error('Stored object size or MIME type does not match the declared upload');
        if(typeof scanDocument!=='function')throw new Error('Malware scanner is not available');
        const bytes=await downloadForScan(row.staging_object_key,head.size);const type=ALLOWED.get(row.mime_type);const scanned=scanDocument(bytes,type);
        const actualSha256=crypto.createHash('sha256').update(bytes).digest('hex');
        if(!scanned||scanned.scanStatus!=='clean'||typeof scanned.sha256!=='string'||scanned.sha256.toLowerCase()!==actualSha256)throw new Error('Malware scanner did not confirm a clean file with a matching digest');
        // Never publish the client-writable staging key. Promote the exact scanned bytes to a new key
        // that was never disclosed to the browser; a replayed presigned PUT cannot alter this object.
        await storeVerifiedObject(row.object_key,bytes,row.mime_type);
        // Delete staging now, but retain its key for a delayed sweep: the browser's presigned PUT
        // remains valid briefly and could be replayed after this immediate deletion.
        try{await deleteObject(row.staging_object_key);}catch{}
        db.prepare("UPDATE course_materials SET upload_status='scanned',scan_status='clean',sha256=?,staging_object_key=?,staging_expires_at=? WHERE id=? AND upload_status='scanning'").run(actualSha256,row.staging_object_key,new Date(Date.now()+86400000).toISOString().replace('T',' ').slice(0,19),row.id);
      }catch(error){
        try{await deleteObject(row.staging_object_key);}catch{};try{await deleteObject(row.object_key);}catch{}
        db.prepare("UPDATE course_materials SET upload_status='rejected',scan_status='error',status='rejected',staging_object_key=?,staging_expires_at=?,deleted_at=?,retention_until=? WHERE id=?").run(row.staging_object_key,new Date(Date.now()+86400000).toISOString().replace('T',' ').slice(0,19),new Date().toISOString().replace('T',' ').slice(0,19),new Date(Date.now()+30*86400000).toISOString().replace('T',' ').slice(0,19),row.id);
        audit(u.username,'reject_unscannable_course_material',String(row.id),ip);throw httpErr(422,'Upload rejected: malware scan, validation or private storage promotion failed');
      }
      audit(u.username,'complete_scanned_course_material_upload',String(row.id),ip);send(res,200,{id:row.id,status:'quarantined',scanStatus:'clean',reviewRequired:true});return true;
    }
    x=/^\/api\/materials\/(\d{1,9})\/(publish|reject)$/.exec(p);
    if(x&&m==='POST'){
      const u=auth(req);if(!['teacher','admin'].includes(u.role))throw httpErr(403,'Staff only');const row=db.prepare('SELECT m.*,c.teacher_id FROM course_materials m JOIN classes c ON c.id=m.class_id WHERE m.id=?').get(Number(x[1]));if(!row||!canManage(u,row))throw httpErr(404,'Material not found');
      if(x[2]==='publish'){
        if(row.upload_status!=='scanned'||row.scan_status!=='clean')throw httpErr(409,'Only malware-scanned clean uploads can be published');
        db.exec('BEGIN IMMEDIATE');try{db.prepare("UPDATE course_materials SET is_current=0 WHERE version_group_id=? AND id<>? AND status='published'").run(row.version_group_id,row.id);db.prepare("UPDATE course_materials SET status='published',is_current=1,published_at=datetime('now') WHERE id=?").run(row.id);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
      }else{db.prepare("UPDATE course_materials SET status='rejected',upload_status='rejected',is_current=0,deleted_at=COALESCE(deleted_at,datetime('now')),retention_until=COALESCE(retention_until,datetime('now','+30 days')) WHERE id=?").run(row.id);}
      audit(u.username,`${x[2]}_course_material`,String(row.id),ip);send(res,200,{ok:true,status:x[2]==='publish'?'published':'rejected'});return true;
    }
    x=/^\/api\/materials\/(\d{1,9})\/versions$/.exec(p);
    if(x&&m==='GET'){
      const u=auth(req);if(!['teacher','admin'].includes(u.role))throw httpErr(403,'Staff only');const row=db.prepare('SELECT m.*,c.teacher_id FROM course_materials m JOIN classes c ON c.id=m.class_id WHERE m.id=?').get(Number(x[1]));if(!row||!canManage(u,row))throw httpErr(404,'Material not found');
      const versions=db.prepare('SELECT id,title,version_number,original_filename,mime_type,size_bytes,status,scan_status,created_at,published_at,deleted_at FROM course_materials WHERE version_group_id=? ORDER BY version_number DESC').all(row.version_group_id);
      send(res,200,{versions});return true;
    }
    x=/^\/api\/materials\/(\d{1,9})\/restore$/.exec(p);
    if(x&&m==='POST'){
      const u=auth(req);if(!['teacher','admin'].includes(u.role))throw httpErr(403,'Staff only');const row=db.prepare('SELECT m.*,c.teacher_id FROM course_materials m JOIN classes c ON c.id=m.class_id WHERE m.id=?').get(Number(x[1]));if(!row||!canManage(u,row))throw httpErr(404,'Material version not found');
      if(row.status!=='published'||row.deleted_at)throw httpErr(409,'Only a retained, published version can be restored');
      db.exec('BEGIN IMMEDIATE');try{db.prepare('UPDATE course_materials SET is_current=0 WHERE version_group_id=?').run(row.version_group_id);db.prepare('UPDATE course_materials SET is_current=1 WHERE id=?').run(row.id);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
      audit(u.username,'restore_course_material_version',String(row.id),ip);send(res,200,{ok:true,currentVersion:row.version_number});return true;
    }
    x=/^\/api\/materials\/(\d{1,9})\/delete$/.exec(p);
    if(x&&m==='POST'){
      const u=auth(req);if(!['teacher','admin'].includes(u.role))throw httpErr(403,'Staff only');const row=db.prepare('SELECT m.*,c.teacher_id FROM course_materials m JOIN classes c ON c.id=m.class_id WHERE m.id=?').get(Number(x[1]));if(!row||!canManage(u,row))throw httpErr(404,'Material not found');
      db.prepare("UPDATE course_materials SET is_current=0,deleted_at=datetime('now'),retention_until=datetime('now','+30 days') WHERE id=? AND deleted_at IS NULL").run(row.id);
      audit(u.username,'soft_delete_course_material',String(row.id),ip);send(res,200,{ok:true,retentionDays:30,message:'Material is hidden immediately and scheduled for permanent deletion after the 30-day retention period. Object storage cleanup must run before retention expires.'});return true;
    }
    x=/^\/api\/materials\/(\d{1,9})\/download$/.exec(p);
    if(x&&m==='GET'){
      const u=auth(req);if(u.role!=='student')throw httpErr(403,'Students only');const material=db.prepare("SELECT m.*,c.teacher_id FROM course_materials m JOIN classes c ON c.id=m.class_id WHERE m.id=? AND m.status='published' AND m.is_current=1 AND m.deleted_at IS NULL").get(Number(x[1]));if(!material||!enrolled.get(material.class_id,u.id))throw httpErr(404,'Material not found');
      let url;try{url=presignGet(material.object_key);}catch{throw httpErr(503,'Private material storage is not configured correctly');}
      if(!url)throw httpErr(503,'Private material storage is not configured. Ask the college administrator.');
      audit(u.username,'download_course_material',String(material.id),ip);send(res,200,{url,expiresInSeconds:60,mimeType:material.mime_type});return true;
    }
    return false;
  }
  return {handle};
}
async function purgeExpiredMaterials(db,{fetchImpl=fetch,limit=10}={}){
  const max=Math.max(1,Math.min(100,Number(limit)||10));let deleted=0,failed=0,stagingCleaned=0;
  const stagingRows=db.prepare("SELECT id,staging_object_key,upload_status FROM course_materials WHERE staging_object_key IS NOT NULL AND staging_expires_at<=datetime('now') ORDER BY staging_expires_at,id LIMIT ?").all(max);
  for(const row of stagingRows){
    try{const url=presignDelete(row.staging_object_key);if(!url)return {skipped:true,reason:'private_storage_not_configured',deleted,failed,stagingCleaned,processed:deleted+failed+stagingCleaned};const response=await fetchImpl(url,{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(10000)});if(!response.ok&&response.status!==404){failed++;continue;}
      if(row.upload_status==='pending'||row.upload_status==='scanning'){db.prepare("UPDATE course_materials SET staging_object_key=NULL,staging_expires_at=NULL,upload_status='expired',scan_status='not_scanned',status='rejected',deleted_at=datetime('now'),retention_until=datetime('now','+30 days') WHERE id=?").run(row.id);}else{db.prepare('UPDATE course_materials SET staging_object_key=NULL,staging_expires_at=NULL WHERE id=?').run(row.id);}stagingCleaned++;
    }catch{failed++;}
  }
  const rows=db.prepare("SELECT id,object_key FROM course_materials WHERE deleted_at IS NOT NULL AND retention_until<=datetime('now') AND staging_object_key IS NULL ORDER BY retention_until,id LIMIT ?").all(max);
  for(const row of rows){try{const url=presignDelete(row.object_key);if(!url)return {skipped:true,reason:'private_storage_not_configured',deleted,failed,stagingCleaned,processed:deleted+failed+stagingCleaned};const response=await fetchImpl(url,{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(10000)});if(!response.ok&&response.status!==404){failed++;continue;}db.prepare('DELETE FROM course_materials WHERE id=? AND deleted_at IS NOT NULL').run(row.id);db.prepare("INSERT INTO audit_log(actor,action,target,ip) VALUES('system','purge_course_material',?,NULL)").run(String(row.id));deleted++;}catch{failed++;}}
  return {skipped:false,deleted,failed,stagingCleaned,processed:deleted+failed+stagingCleaned};
}
module.exports={migrate,studentMaterialsModule,purgeExpiredMaterials,MAX_BYTES,ALLOWED};
