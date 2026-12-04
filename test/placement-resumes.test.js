'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const crypto=require('node:crypto');
const {openDb}=require('../src/db');
const {createApp,createAdmin}=require('../src/app');
let db,server,base,admin,student,outsider,teacher,jobId;
const originalEnv={};
for(const k of ['STORAGE_ENDPOINT','STORAGE_BUCKET','STORAGE_ACCESS_KEY_ID','STORAGE_SECRET_ACCESS_KEY','STORAGE_REGION'])originalEnv[k]=process.env[k];
for(const [k,v] of Object.entries({STORAGE_ENDPOINT:'https://account.r2.cloudflarestorage.com',STORAGE_BUCKET:'bce-private',STORAGE_ACCESS_KEY_ID:'test-access',STORAGE_SECRET_ACCESS_KEY:'test-secret',STORAGE_REGION:'auto'}))process.env[k]=v;
const payload=Buffer.alloc(128,66);
const storageFetch=async(_url,opts)=>opts.method==='HEAD'?new Response(null,{status:200,headers:{'content-length':'128','content-type':'application/pdf'}}):new Response(payload,{status:200,headers:{'content-type':'application/pdf'}});
let scannerFails=false;
const scanDocument=(bytes,type)=>{if(scannerFails)throw new Error('simulated scanner failure');return{scanStatus:'clean',sha256:crypto.createHash('sha256').update(bytes).digest('hex'),text:'Asha Kumar\nasha.kumar@example.com\n+919876543210\nTechnical Skills\nJavaScript, React, Node.js, SQL\nEducation\nB.E. Information Science\nExperience\nSoftware engineering internship and academic projects.',type};};
async function call(method,path,{body,cookie}={}){const headers={'content-type':'application/json'};if(cookie)headers.cookie=cookie;const r=await fetch(base+path,{method,headers,body:method==='GET'?undefined:JSON.stringify(body??{})});return{status:r.status,data:await r.json().catch(()=>null),cookie:(r.headers.get('set-cookie')||'').split(';')[0]};}
async function account(role,name){const x=await call('POST','/api/admin/users',{cookie:admin,body:{role,name}});const l=await call('POST','/api/login',{body:{username:x.data.user.username,password:x.data.temporaryPassword}});const c=await call('POST','/api/change-password',{cookie:l.cookie,body:{currentPassword:x.data.temporaryPassword,newPassword:'Fresh-Pass-123'}});return{username:x.data.user.username,cookie:c.cookie};}
before(async()=>{db=openDb(':memory:');createAdmin(db,{username:'resumeadmin',name:'Resume Admin',password:'Resume-Admin-123'});server=http.createServer(createApp(db,{scanDocumentImpl:scanDocument,storageFetch}));await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;admin=(await call('POST','/api/login',{body:{username:'resumeadmin',password:'Resume-Admin-123'}})).cookie;student=await account('student','Resume Student');outsider=await account('student','Other Resume Student');teacher=await account('teacher','Resume Teacher');const job=await call('POST','/api/admin/placement/jobs',{cookie:admin,body:{title:'Graduate Software Engineer',company:'BCE Partner',description:'Graduate role building and testing secure web applications with a collaborative engineering team.',status:'published'}});jobId=job.data.jobId;});
after(()=>{server.closeAllConnections();server.close();db.close();for(const [k,v] of Object.entries(originalEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
test('private resume upload validates owner, scans and parses before activating the resume',async()=>{
  assert.equal((await call('POST','/api/student/resumes/uploads',{cookie:teacher.cookie,body:{filename:'resume.pdf',mimeType:'application/pdf',sizeBytes:128}})).status,403);
  assert.equal((await call('POST','/api/student/resumes/uploads',{cookie:student.cookie,body:{filename:'resume.exe',mimeType:'application/pdf',sizeBytes:128}})).status,400);
  const init=await call('POST','/api/student/resumes/uploads',{cookie:student.cookie,body:{filename:'resume.pdf',mimeType:'application/pdf',sizeBytes:128}});assert.equal(init.status,201);assert.equal(init.data.upload.method,'PUT');
  const id=init.data.upload.id;assert.equal((await call('POST',`/api/student/resumes/${id}/complete`,{cookie:outsider.cookie})).status,404);
  const complete=await call('POST',`/api/student/resumes/${id}/complete`,{cookie:student.cookie});assert.equal(complete.status,200);assert.equal(complete.data.resume.status,'ready');
  const current=await call('GET','/api/student/resumes/current',{cookie:student.cookie});assert.equal(current.data.resume.id,id);assert.equal(current.data.resume.status,'ready');
  assert.equal((await call('GET','/api/student/resumes/current',{cookie:outsider.cookie})).data.resume,null);
});
test('secure resume attaches to a placement application and is accessible only to placement administrators',async()=>{
  const resume=(await call('GET','/api/student/resumes/current',{cookie:student.cookie})).data.resume;
  const applied=await call('POST',`/api/placement/jobs/${jobId}/apply`,{cookie:student.cookie,body:{resumeId:resume.id,coverNote:'Interested in the graduate software role.'}});assert.equal(applied.status,201);
  const applicationId=applied.data.applicationId;
  assert.equal((await call('GET',`/api/admin/placement/applications/${applicationId}/resume`,{cookie:teacher.cookie})).status,403);
  assert.equal((await call('GET',`/api/admin/placement/applications/${applicationId}/resume`,{cookie:outsider.cookie})).status,403);
  const adminResume=await call('GET',`/api/admin/placement/applications/${applicationId}/resume`,{cookie:admin});assert.equal(adminResume.status,200);assert.match(adminResume.data.url,/X-Amz-Signature=/);assert.match(adminResume.data.parsedText,/JavaScript, React, Node\.js/);assert.ok(adminResume.data.parsedProfile.skills.includes('React'));assert.equal(adminResume.data.parsedProfile.email,'asha.kumar@example.com');
  const apps=await call('GET','/api/admin/placement/applications',{cookie:admin});assert.equal(apps.data.applications[0].resumeId,resume.id);assert.equal(apps.data.applications[0].resumeFilename,'resume.pdf');
  db.prepare('UPDATE placement_jobs SET skills=? WHERE id=?').run('JavaScript, React, Node.js, SQL, Python',jobId);
  assert.equal((await call('GET',`/api/admin/placement/jobs/${jobId}/resume-matches`,{cookie:teacher.cookie})).status,403);
  const matches=await call('GET',`/api/admin/placement/jobs/${jobId}/resume-matches`,{cookie:admin});assert.equal(matches.status,200);
  assert.equal(matches.data.automatedSelection,false);assert.equal(matches.data.method,'exact normalized skill overlap');
  assert.equal(matches.data.matches[0].matchPercent,80);assert.deepEqual(matches.data.matches[0].matchedSkills,['JavaScript','React','Node.js','SQL']);assert.deepEqual(matches.data.matches[0].missingSkills,['Python']);
  assert.equal(matches.data.matches[0].applicationStatus,'applied');
});
test('placement interview evaluation requires a complete rubric and stores a structured human decision',async()=>{
  const app=(await call('GET','/api/admin/placement/applications',{cookie:admin})).data.applications[0];
  assert.equal((await call('POST',`/api/admin/placement/applications/${app.id}/evaluation`,{cookie:teacher.cookie,body:{scores:{technical:5,communication:4,problemSolving:4,roleFit:3},recommendation:'yes'}})).status,403);
  assert.equal((await call('POST',`/api/admin/placement/applications/${app.id}/evaluation`,{cookie:admin,body:{scores:{technical:8,communication:4,problemSolving:4,roleFit:3},recommendation:'yes'}})).status,400);
  const saved=await call('POST',`/api/admin/placement/applications/${app.id}/evaluation`,{cookie:admin,body:{scores:{technical:5,communication:4,problemSolving:4,roleFit:3},recommendation:'yes',notes:'Good debugging evidence and clear communication during the interview.'}});assert.equal(saved.status,200);assert.equal(saved.data.overallScore,80);
  const read=await call('GET',`/api/admin/placement/applications/${app.id}/evaluation`,{cookie:admin});assert.equal(read.data.evaluation.scores.technical,5);assert.equal(read.data.evaluation.recommendation,'yes');
  assert.equal((await call('GET',`/api/admin/placement/applications/${app.id}/evaluation`,{cookie:student.cookie})).status,403);
});
test('failed malware scanning rejects the new resume without replacing the existing active resume',async()=>{
  const before=(await call('GET','/api/student/resumes/current',{cookie:student.cookie})).data.resume;
  scannerFails=true;const init=await call('POST','/api/student/resumes/uploads',{cookie:student.cookie,body:{filename:'bad.pdf',mimeType:'application/pdf',sizeBytes:128}});assert.equal(init.status,201);
  const failed=await call('POST',`/api/student/resumes/${init.data.upload.id}/complete`,{cookie:student.cookie});assert.equal(failed.status,422);
  const afterResume=(await call('GET','/api/student/resumes/current',{cookie:student.cookie})).data.resume;assert.equal(afterResume.id,before.id);scannerFails=false;
});
test('student resume deletion uses a 30-day retention window before object purge',async()=>{
  const {purgeExpiredResumes}=require('../src/placement_resumes');
  const current=(await call('GET','/api/student/resumes/current',{cookie:student.cookie})).data.resume;
  assert.ok(current);assert.equal((await call('POST',`/api/student/resumes/${current.id}/delete`,{cookie:student.cookie})).status,200);
  const hidden=(await call('GET','/api/student/resumes/current',{cookie:student.cookie})).data.resume;assert.equal(hidden,null);
  db.prepare("UPDATE student_resumes SET retention_until=datetime('now','-1 day') WHERE id=?").run(current.id);
  let method='';const result=await purgeExpiredResumes(db,{fetchImpl:async(_url,opts)=>{method=opts.method;return new Response(null,{status:204});}});
  assert.equal(method,'DELETE');assert.equal(result.deleted,1);assert.equal(db.prepare('SELECT 1 FROM student_resumes WHERE id=?').get(current.id),undefined);
  assert.equal(db.prepare('SELECT resume_id FROM placement_applications WHERE resume_id=?').get(current.id),undefined);
});
