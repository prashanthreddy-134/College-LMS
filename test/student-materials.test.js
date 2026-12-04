'use strict';
const {test,before,after}=require('node:test');const assert=require('node:assert/strict');const http=require('node:http');const {openDb}=require('../src/db');const {createApp,createAdmin}=require('../src/app');
let db,server,base,admin,teacher,student,outsider,classId,materialId;
async function call(method,path,{body,cookie}={}){const headers={'content-type':'application/json'};if(cookie)headers.cookie=cookie;const r=await fetch(base+path,{method,headers,body:method==='GET'?undefined:JSON.stringify(body??{})});return{status:r.status,data:await r.json().catch(()=>null),cookie:(r.headers.get('set-cookie')||'').split(';')[0]};}
async function account(role,name){const x=await call('POST','/api/admin/users',{cookie:admin,body:{role,name}});const l=await call('POST','/api/login',{body:{username:x.data.user.username,password:x.data.temporaryPassword}});const c=await call('POST','/api/change-password',{cookie:l.cookie,body:{currentPassword:x.data.temporaryPassword,newPassword:'Fresh-Pass-123'}});return{username:x.data.user.username,cookie:c.cookie};}
before(async()=>{db=openDb(':memory:');createAdmin(db,{username:'matadmin',name:'Material Admin',password:'Material-Admin-123'});server=http.createServer(createApp(db));await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;admin=(await call('POST','/api/login',{body:{username:'matadmin',password:'Material-Admin-123'}})).cookie;teacher=await account('teacher','Material Teacher');student=await account('student','Material Student');outsider=await account('student','Material Outsider');await call('POST','/api/courses',{cookie:admin,body:{code:'MAT101',title:'Materials'}});const cid=(await call('GET','/api/courses',{cookie:teacher.cookie})).data.courses[0].id;classId=(await call('POST','/api/classes',{cookie:teacher.cookie,body:{courseId:cid,section:'A',term:'2026',day:'Wed',time:'10:00-11:00',room:'R3'}})).data.class.id;await call('POST',`/api/classes/${classId}/students`,{cookie:teacher.cookie,body:{username:student.username}});const r=db.prepare("INSERT INTO course_materials(class_id,title,description,object_key,mime_type,size_bytes,status,uploaded_by) VALUES(?,?,?,?,?,?,?,?)").run(classId,'Lecture PDF','Week one notes','classes/1/lecture.pdf','application/pdf',12000,'published',2);materialId=Number(r.lastInsertRowid);});
after(()=>{server.closeAllConnections();server.close();});
test('course materials are visible only to enrolled students and never reveal storage keys',async()=>{const r=await call('GET',`/api/classes/${classId}/materials`,{cookie:student.cookie});assert.equal(r.status,200);assert.equal(r.data.materials[0].title,'Lecture PDF');assert.equal(JSON.stringify(r.data).includes('object_key'),false);assert.equal(JSON.stringify(r.data).includes('classes/1/lecture.pdf'),false);assert.equal((await call('GET',`/api/classes/${classId}/materials`,{cookie:outsider.cookie})).status,404);assert.equal((await call('GET',`/api/classes/${classId}/materials`,{cookie:teacher.cookie})).status,403);});
test('student file downloads use short-lived HTTPS presigned URLs and fail closed without storage config',async()=>{const names=['STORAGE_ENDPOINT','STORAGE_BUCKET','STORAGE_ACCESS_KEY_ID','STORAGE_SECRET_ACCESS_KEY','STORAGE_REGION'];const old=Object.fromEntries(names.map(k=>[k,process.env[k]]));try{for(const k of names)delete process.env[k];assert.equal((await call('GET',`/api/materials/${materialId}/download`,{cookie:student.cookie})).status,503);process.env.STORAGE_ENDPOINT='https://account.r2.cloudflarestorage.com';process.env.STORAGE_BUCKET='bce-private';process.env.STORAGE_ACCESS_KEY_ID='test-access';process.env.STORAGE_SECRET_ACCESS_KEY='test-secret';process.env.STORAGE_REGION='auto';const r=await call('GET',`/api/materials/${materialId}/download`,{cookie:student.cookie});assert.equal(r.status,200);assert.match(r.data.url,/https:\/\/account\.r2\.cloudflarestorage\.com/);assert.match(r.data.url,/X-Amz-Expires=60/);assert.match(r.data.url,/X-Amz-Signature=/);assert.equal(r.data.expiresInSeconds,60);assert.equal((await call('GET',`/api/materials/${materialId}/download`,{cookie:outsider.cookie})).status,404);}finally{for(const k of names){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}}});

test('staff upload lifecycle scans privately, publishes versions, preserves history and soft-deletes',async()=>{
  const names=['STORAGE_ENDPOINT','STORAGE_BUCKET','STORAGE_ACCESS_KEY_ID','STORAGE_SECRET_ACCESS_KEY','STORAGE_REGION'];
  const old=Object.fromEntries(names.map(k=>[k,process.env[k]]));
  try{
    process.env.STORAGE_ENDPOINT='https://account.r2.cloudflarestorage.com';process.env.STORAGE_BUCKET='bce-private';process.env.STORAGE_ACCESS_KEY_ID='test-access';process.env.STORAGE_SECRET_ACCESS_KEY='test-secret';process.env.STORAGE_REGION='auto';
    const payload=Buffer.alloc(100,65);const objects=new Map();const requests=[];
    const objectKey=url=>decodeURIComponent(new URL(url).pathname.split('/').slice(2).join('/'));
    // Deterministic private S3 transport. It models object bytes by key and records every method.
    const storageFetch=async(url,opts)=>{const key=objectKey(url);requests.push({method:opts.method,key});
      if(opts.method==='PUT'){objects.set(key,Buffer.from(opts.body));return new Response(null,{status:200});}
      if(opts.method==='HEAD'){const bytes=objects.get(key)||payload;return new Response(null,{status:200,headers:{'content-length':String(bytes.length),'content-type':'application/pdf'}});}
      if(opts.method==='GET'){const bytes=objects.get(key)||payload;return new Response(bytes,{status:200,headers:{'content-type':'application/pdf'}});}
      if(opts.method==='DELETE'){objects.delete(key);return new Response(null,{status:204});}
      return new Response(null,{status:405});
    };
    // Recreate the app with the same in-memory DB and injected deterministic scanner/storage transport.
    server.closeAllConnections();server.close();
    server=http.createServer(createApp(db,{scanDocumentImpl:(bytes,type)=>({scanStatus:'clean',sha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex'),type}),storageFetch}));
    await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
    const init=await call('POST',`/api/classes/${classId}/materials/uploads`,{cookie:teacher.cookie,body:{title:'Lecture Notes',description:'First release',filename:'lecture.pdf',mimeType:'application/pdf',sizeBytes:100}});
    assert.equal(init.status,201);assert.equal(init.data.upload.method,'PUT');assert.match(init.data.upload.url,/X-Amz-Signature=/);
    const id=init.data.upload.id;const stagingKey=objectKey(init.data.upload.url);objects.set(stagingKey,payload);
    assert.equal((await call('POST',`/api/materials/${id}/complete`,{cookie:teacher.cookie})).status,200);
    const promoted=db.prepare('SELECT object_key,staging_object_key,upload_status,scan_status FROM course_materials WHERE id=?').get(id);
    assert.equal(promoted.upload_status,'scanned');assert.equal(promoted.scan_status,'clean');assert.notEqual(promoted.object_key,stagingKey);assert.equal(promoted.staging_object_key,stagingKey);
    assert.equal(objects.has(stagingKey),false);assert.deepEqual(objects.get(promoted.object_key),payload);
    // Replaying the still-live browser PUT URL can only recreate the staging key, never the published object.
    objects.set(stagingKey,Buffer.from('malicious replay'));
    assert.equal((await call('POST',`/api/materials/${id}/publish`,{cookie:teacher.cookie})).status,200);
    const studentDownload=await call('GET',`/api/materials/${id}/download`,{cookie:student.cookie});assert.equal(studentDownload.status,200);
    assert.equal(decodeURIComponent(new URL(studentDownload.data.url).pathname.split('/').slice(2).join('/')),promoted.object_key);assert.deepEqual(objects.get(promoted.object_key),payload);
    assert.ok(requests.some(r=>r.method==='PUT'&&r.key===promoted.object_key));assert.ok(requests.some(r=>r.method==='GET'&&r.key===promoted.object_key),'promoted object is downloaded again for digest verification');
    let visible=await call('GET',`/api/classes/${classId}/materials`,{cookie:student.cookie});assert.equal(visible.data.materials.some(x=>x.id===id),true);
    const next=await call('POST',`/api/classes/${classId}/materials/uploads`,{cookie:teacher.cookie,body:{title:'Lecture Notes',description:'Updated release',filename:'lecture-v2.pdf',mimeType:'application/pdf',sizeBytes:100,replaceMaterialId:id}});
    assert.equal(next.status,201);const id2=next.data.upload.id;objects.set(objectKey(next.data.upload.url),payload);
    assert.equal((await call('POST',`/api/materials/${id2}/complete`,{cookie:teacher.cookie})).status,200);
    assert.equal((await call('POST',`/api/materials/${id2}/publish`,{cookie:teacher.cookie})).status,200);
    visible=await call('GET',`/api/classes/${classId}/materials`,{cookie:student.cookie});assert.equal(visible.data.materials.some(x=>x.id===id),false);assert.equal(visible.data.materials.some(x=>x.id===id2),true);
    const history=await call('GET',`/api/materials/${id2}/versions`,{cookie:teacher.cookie});assert.equal(history.status,200);assert.deepEqual(history.data.versions.map(v=>v.version_number),[2,1]);
    assert.equal((await call('POST',`/api/materials/${id2}/delete`,{cookie:teacher.cookie})).status,200);
    visible=await call('GET',`/api/classes/${classId}/materials`,{cookie:student.cookie});assert.equal(visible.data.materials.some(x=>x.id===id2),false);
  }finally{
    for(const k of names){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}
  }
});

test('a previous published material version can be restored after a replacement',async()=>{
  const names=['STORAGE_ENDPOINT','STORAGE_BUCKET','STORAGE_ACCESS_KEY_ID','STORAGE_SECRET_ACCESS_KEY'];const old=Object.fromEntries(names.map(k=>[k,process.env[k]]));
  try{
    process.env.STORAGE_ENDPOINT='https://account.r2.cloudflarestorage.com';process.env.STORAGE_BUCKET='bce-private';process.env.STORAGE_ACCESS_KEY_ID='test-access';process.env.STORAGE_SECRET_ACCESS_KEY='test-secret';
    const rows=db.prepare("SELECT id,version_group_id,version_number,status FROM course_materials WHERE title='Lecture Notes' ORDER BY version_number").all();
    if(rows.length>=2){const oldVersion=rows[0];const newest=rows[1];
      // Restore a previous published version, keeping the newer version in history.
      const r=await call('POST',`/api/materials/${oldVersion.id}/restore`,{cookie:teacher.cookie});assert.equal(r.status,200);
      const visible=await call('GET',`/api/classes/${classId}/materials`,{cookie:student.cookie});assert.equal(visible.data.materials.some(x=>x.id===oldVersion.id),true);
      assert.equal(visible.data.materials.some(x=>x.id===newest.id),false);
    }
  }finally{for(const k of names){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}}
});

test('expired private material retention purges objects and metadata only after deadline',async()=>{
  const {purgeExpiredMaterials}=require('../src/student_materials');
  const names=['STORAGE_ENDPOINT','STORAGE_BUCKET','STORAGE_ACCESS_KEY_ID','STORAGE_SECRET_ACCESS_KEY'];const old=Object.fromEntries(names.map(k=>[k,process.env[k]]));
  try{
    process.env.STORAGE_ENDPOINT='https://account.r2.cloudflarestorage.com';process.env.STORAGE_BUCKET='bce-private';process.env.STORAGE_ACCESS_KEY_ID='test-access';process.env.STORAGE_SECRET_ACCESS_KEY='test-secret';
    const r=db.prepare("INSERT INTO course_materials(class_id,title,object_key,mime_type,size_bytes,status,uploaded_by,version_group_id,deleted_at,retention_until) VALUES(?,?,?,?,?,'rejected',2,999,datetime('now','-31 days'),datetime('now','-1 day'))").run(classId,'Expired','classes/1/materials/expired.pdf','application/pdf',100);
    let method='';const result=await purgeExpiredMaterials(db,{fetchImpl:async(_url,opts)=>{method=opts.method;return new Response(null,{status:204});}});
    assert.equal(method,'DELETE');assert.equal(result.deleted,1);assert.equal(db.prepare('SELECT 1 FROM course_materials WHERE id=?').get(Number(r.lastInsertRowid)),undefined);
  }finally{for(const k of names){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}}
});


test('expired staging uploads are swept and cannot remain as abandoned private objects',async()=>{
  const {purgeExpiredMaterials}=require('../src/student_materials');
  const names=['STORAGE_ENDPOINT','STORAGE_BUCKET','STORAGE_ACCESS_KEY_ID','STORAGE_SECRET_ACCESS_KEY'];const old=Object.fromEntries(names.map(k=>[k,process.env[k]]));
  try{
    process.env.STORAGE_ENDPOINT='https://account.r2.cloudflarestorage.com';process.env.STORAGE_BUCKET='bce-private';process.env.STORAGE_ACCESS_KEY_ID='test-access';process.env.STORAGE_SECRET_ACCESS_KEY='test-secret';
    const r=db.prepare("INSERT INTO course_materials(class_id,title,object_key,mime_type,size_bytes,status,uploaded_by,version_group_id,upload_status,staging_object_key,staging_expires_at) VALUES(?,?,?,?,?,'quarantined',2,777,'pending','staging/course-materials/abandoned.pdf',datetime('now','-1 day'))").run(classId,'Abandoned','classes/1/materials/abandoned.pdf','application/pdf',100);
    let deletedKey='';const result=await purgeExpiredMaterials(db,{fetchImpl:async(url,opts)=>{deletedKey=decodeURIComponent(new URL(url).pathname.split('/').slice(2).join('/'));return new Response(null,{status:204});}});
    const row=db.prepare('SELECT upload_status,status,staging_object_key,deleted_at,retention_until FROM course_materials WHERE id=?').get(Number(r.lastInsertRowid));
    assert.equal(result.stagingCleaned,1);assert.equal(deletedKey,'staging/course-materials/abandoned.pdf');assert.equal(row.upload_status,'expired');assert.equal(row.status,'rejected');assert.equal(row.staging_object_key,null);assert.ok(row.deleted_at);assert.ok(row.retention_until);
  }finally{for(const k of names){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}}
});


test('course material promotion rejects a final object whose persisted digest differs from scanned bytes',async()=>{
  const names=['STORAGE_ENDPOINT','STORAGE_BUCKET','STORAGE_ACCESS_KEY_ID','STORAGE_SECRET_ACCESS_KEY','STORAGE_REGION'];const old=Object.fromEntries(names.map(k=>[k,process.env[k]]));
  try{
    process.env.STORAGE_ENDPOINT='https://account.r2.cloudflarestorage.com';process.env.STORAGE_BUCKET='bce-private';process.env.STORAGE_ACCESS_KEY_ID='test-access';process.env.STORAGE_SECRET_ACCESS_KEY='test-secret';process.env.STORAGE_REGION='auto';
    const cleanBytes=Buffer.alloc(100,65),corruptBytes=Buffer.alloc(100,66),objects=new Map();
    const objectKey=url=>decodeURIComponent(new URL(url).pathname.split('/').slice(2).join('/'));
    const storageFetch=async(url,opts)=>{const key=objectKey(url);if(opts.method==='PUT'){objects.set(key,corruptBytes);return new Response(null,{status:200});}if(opts.method==='HEAD'){const b=objects.get(key)||cleanBytes;return new Response(null,{status:200,headers:{'content-length':String(b.length),'content-type':'application/pdf'}});}if(opts.method==='GET')return new Response(objects.get(key)||cleanBytes,{status:200});if(opts.method==='DELETE'){objects.delete(key);return new Response(null,{status:204});}return new Response(null,{status:405});};
    server.closeAllConnections();server.close();server=http.createServer(createApp(db,{scanDocumentImpl:(bytes,type)=>({scanStatus:'clean',sha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex'),type}),storageFetch}));await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
    const init=await call('POST',`/api/classes/${classId}/materials/uploads`,{cookie:teacher.cookie,body:{title:'Digest Check',filename:'digest.pdf',mimeType:'application/pdf',sizeBytes:100}});assert.equal(init.status,201);objects.set(objectKey(init.data.upload.url),cleanBytes);
    assert.equal((await call('POST',`/api/materials/${init.data.upload.id}/complete`,{cookie:teacher.cookie})).status,422);
    const row=db.prepare('SELECT status,upload_status,scan_status FROM course_materials WHERE id=?').get(init.data.upload.id);assert.equal(row.status,'rejected');assert.equal(row.upload_status,'rejected');assert.equal(row.scan_status,'error');
    assert.equal((await call('POST',`/api/materials/${init.data.upload.id}/publish`,{cookie:teacher.cookie})).status,409);
  }finally{for(const k of names){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}}
});
