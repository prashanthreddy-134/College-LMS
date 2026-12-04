'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {openDb}=require('../src/db');
const {phase1CompletionModule,certificatePdf,certificateQrMatrix}=require('../src/phase1_completion');
const {aiModule}=require('../src/ai');
const {expireExpiredAttempts}=require('../src/exams');
function fixture(extra={}){
 const db=openDb(':memory:');
 db.prepare("INSERT INTO users(id,username,name,role,pw_hash,must_change) VALUES(1,'student-one','Student One','student','x',0),(2,'teacher-one','Teacher One','teacher','x',0),(3,'admin-one','Admin One','admin','x',0),(4,'student-two','Student Two','student','x',0)").run();
 db.prepare("INSERT INTO courses(id,code,title) VALUES(1,'ISE101','Information Science')").run();
 db.prepare("INSERT INTO classes(id,course_id,section,term,teacher_id,day,time,room) VALUES(1,1,'A','2026',2,'Mon','10:00-11:00','R1')").run();
 db.prepare('INSERT INTO enrolments(class_id,student_id) VALUES(1,1)').run();
 const users={student:{id:1,username:'student-one',role:'student'},teacher:{id:2,username:'teacher-one',role:'teacher'},admin:{id:3,username:'admin-one',role:'admin'}};
 let sent,current='student';
 const deps={auth:()=>users[current],readJson:async req=>req.body||{},readLargeJson:async req=>req.body||{},...extra,send:(_res,status,body)=>{sent={status,body};},httpErr:(status,message)=>Object.assign(new Error(message),{status,expose:true}),audit:()=>{}};
 const mod=phase1CompletionModule(db,deps);
 return {db,users,mod,deps,get sent(){return sent;},setRole(role){current=role;}};
}
test('course knowledge is quarantined, requires staff academic review and publication, and is class scoped',async()=>{
 const x=fixture(), text='Database normalization organizes relational data into well-structured tables. First normal form removes repeating groups. Second normal form removes partial dependencies. Third normal form removes transitive dependencies. This improves consistency and reduces anomalies.';
 await assert.rejects(x.mod.handle({method:'POST',body:{title:'DBMS notes',extractedText:text}},{},'/api/classes/1/knowledge-documents','ip'),e=>e.status===404);
 x.setRole('teacher');
 await x.mod.handle({method:'POST',body:{title:'DBMS notes',sourceName:'dbms.pdf',mimeType:'application/pdf',extractedText:text}},{},'/api/classes/1/knowledge-documents','ip');
 const id=x.sent.body.document.id;assert.equal(x.sent.body.document.status,'quarantined');assert.ok(x.sent.body.document.chunks>=1);
 x.setRole('student');
 await x.mod.handle({method:'GET'},{},'/api/classes/1/knowledge-documents','ip');assert.equal(x.sent.body.documents.length,0);
 x.setRole('teacher');
 await assert.rejects(x.mod.handle({method:'POST',body:{}},{},`/api/knowledge-documents/${id}/publish`,'ip'),e=>e.status===409);
 await x.mod.handle({method:'POST',body:{decision:'approved'}},{},`/api/knowledge-documents/${id}/review`,'ip');
 await x.mod.handle({method:'POST',body:{}},{},`/api/knowledge-documents/${id}/publish`,'ip');
 x.setRole('student');await x.mod.handle({method:'GET'},{},'/api/classes/1/knowledge-documents','ip');assert.equal(x.sent.body.documents.length,1);
 x.setRole('student');
 let requestBody;
 const ai=aiModule(x.db,{auth:()=>x.users.student,readJson:async()=>({prompt:'Explain third normal form and transitive dependencies',mode:'tutor',consent:true,classId:1}),send:(_r,status,body)=>{x.aiSent={status,body};},httpErr:(status,message)=>Object.assign(new Error(message),{status,expose:true}),audit:()=>{},apiKey:'test',fetchImpl:async(_url,opts)=>{requestBody=JSON.parse(opts.body);return{ok:true,json:async()=>({choices:[{message:{content:'3NF removes transitive dependencies [document-1-chunk-1].'}}]})};}});
 await ai.handle({method:'POST'},{},'/api/student/ai/chat','ip');
 assert.match(JSON.stringify(requestBody.messages[0]),/transitive dependencies/);
 assert.ok(x.aiSent.body.sources.some(s=>s.id.startsWith('document-')&&s.snippet.includes('Database normalization')));
 x.db.close();
});
test('original PDF upload requires a malware scan, stores only extracted text in quarantine, and remains unpublished',async()=>{
 const digest='a'.repeat(64),fakeBuffer=Buffer.from('%PDF-1.7\ncontent\n%%EOF');
 const x=fixture({scanPdf:buffer=>{assert.deepEqual(buffer,fakeBuffer);return{text:'This extracted PDF content is sufficiently long to pass the minimum extraction requirement. '.repeat(4),sha256:digest,bytes:buffer.length,scanStatus:'clean'};}});
 x.setRole('student');await assert.rejects(x.mod.handle({method:'POST',body:{}},{},'/api/classes/1/knowledge-files','ip'),e=>e.status===404);
 x.setRole('teacher');
 await x.mod.handle({method:'POST',body:{title:'Unit 1 PDF',fileName:'unit1.pdf',fileBase64:fakeBuffer.toString('base64')}},{},'/api/classes/1/knowledge-files','ip');
 assert.equal(x.sent.status,201);assert.equal(x.sent.body.document.scanStatus,'clean');assert.equal(x.sent.body.document.status,'quarantined');
 const row=x.db.prepare('SELECT mime_type,scan_status,review_status,status,extracted_text FROM course_knowledge_documents WHERE id=?').get(x.sent.body.document.id);
 assert.equal(row.mime_type,'application/pdf');assert.equal(row.scan_status,'clean');assert.equal(row.review_status,'pending');assert.equal(row.status,'quarantined');assert.match(row.extracted_text,/extracted PDF content/);
 x.setRole('student');await x.mod.handle({method:'GET'},{},'/api/classes/1/knowledge-documents','ip');assert.equal(x.sent.body.documents.length,0);x.db.close();
});

test('descriptive exam grading is teacher scoped, validates marks and publishes student result',async()=>{
 const x=fixture();
 const now=Date.now();
 const exam=x.db.prepare("INSERT INTO exams(class_id,title,opens_at,closes_at,duration_minutes,max_attempts,questions_json,published,created_by) VALUES(1,'DBMS Final',?,?,60,1,?,1,2)").run(now-10000,now+3600000,JSON.stringify([{type:'descriptive',text:'Explain normalization',marks:10}]));
 const attempt=x.db.prepare("INSERT INTO exam_attempts(exam_id,student_id,started_at,expires_at,questions_json,answers_json,status,mcq_score,max_mcq_score,submitted_at) VALUES(?,1,?,?,?,'{\"1\":\"Normalization reduces anomalies\"}','submitted',0,0,?)").run(Number(exam.lastInsertRowid),now-1000,now,JSON.stringify([{type:'descriptive',text:'Explain normalization',marks:10}]),now);
 const id=Number(attempt.lastInsertRowid);
 x.setRole('teacher');await x.mod.handle({method:'GET'},{},'/api/workflows/exams/pending-review','ip');assert.equal(x.sent.body.attempts.length,1);
 await assert.rejects(x.mod.handle({method:'POST',body:{marks:{1:11}}},{},`/api/exam-attempts/${id}/grade`,'ip'),e=>e.status===400);
 await x.mod.handle({method:'POST',body:{marks:{1:8},feedback:'Good explanation; include examples next time.'}},{},`/api/exam-attempts/${id}/grade`,'ip');assert.equal(x.sent.body.totalMarks,8);
 await assert.rejects(x.mod.handle({method:'POST',body:{marks:{1:9}}},{},`/api/exam-attempts/${id}/grade`,'ip'),e=>e.status===409);
 x.setRole('student');await x.mod.handle({method:'POST',body:{reason:'I believe the answer includes all required normalization concepts.'}},{},`/api/exam-attempts/${id}/review-appeals`,'ip');const appealId=x.sent.body.appealId;
 x.setRole('teacher');await x.mod.handle({method:'POST',body:{status:'approved',note:'Re-review approved'}},{},`/api/exam-review-appeals/${appealId}/decision`,'ip');
 await x.mod.handle({method:'POST',body:{marks:{1:9},feedback:'Re-reviewed with additional credit.'}},{},`/api/exam-attempts/${id}/grade`,'ip');
 x.setRole('student');await x.mod.handle({method:'GET'},{},`/api/exam-attempts/${id}/result`,'ip');assert.equal(x.sent.body.result.descriptiveMarks['1'],9);assert.equal(x.sent.body.result.reviewed,true);assert.match(x.sent.body.result.feedback,/additional credit/);
 x.db.close();
});
test('placement jobs are published to students and applications/status remain private and validated',async()=>{
 const x=fixture();x.setRole('admin');
 await x.mod.handle({method:'POST',body:{title:'Graduate Engineer Trainee',company:'BCE Partner',description:'Entry-level software engineering role with structured training and mentorship.',skills:'JavaScript, SQL',status:'published'}},{},'/api/admin/placement/jobs','ip');
 const job=x.sent.body.jobId;x.setRole('student');
 await x.mod.handle({method:'GET'},{},'/api/placement/jobs','ip');assert.equal(x.sent.body.jobs.length,1);
 await x.mod.handle({method:'POST',body:{resumeUrl:'https://example.com/resume.pdf',coverNote:'Interested in the role.'}},{},`/api/placement/jobs/${job}/apply`,'ip');
 await x.mod.handle({method:'GET'},{},'/api/student/placement-applications','ip');assert.equal(x.sent.body.applications.length,1);
 x.setRole('admin');const appId=x.db.prepare('SELECT id FROM placement_applications WHERE job_id=? AND student_id=1').get(job).id;
 await x.mod.handle({method:'POST',body:{status:'shortlisted',note:'Proceed to screening'}},{},`/api/admin/placement/applications/${appId}/status`,'ip');assert.equal(x.sent.body.status,'shortlisted');
 x.db.close();
});
test('certificate PDF output is a valid PDF envelope with verification details',()=>{
 const pdf=certificatePdf({title:'Completion Certificate',student:'Student One',type:'course-completion',code:'abc-123',issued:'03/12/2026'});
 assert.equal(pdf.subarray(0,8).toString(),'%PDF-1.4');assert.match(pdf.toString('ascii'),/Student One/);assert.match(pdf.toString('ascii'),/abc-123/);assert.match(pdf.toString('ascii'),/%%EOF/);
});

test('exam expiry worker finalizes expired attempts without waiting for another student request',()=>{
 const x=fixture(),now=Date.now();
 const e=x.db.prepare("INSERT INTO exams(class_id,title,opens_at,closes_at,duration_minutes,max_attempts,questions_json,published,created_by) VALUES(1,'Timed quiz',?,?,10,1,?,1,2)").run(now-10000,now+3600000,JSON.stringify([{type:'mcq',text:'2+2?',marks:5,options:['3','4'],correct:1},{type:'descriptive',text:'Explain',marks:5}]));
 x.db.prepare("INSERT INTO exam_attempts(exam_id,student_id,started_at,expires_at,questions_json,answers_json,status,max_mcq_score) VALUES(?,1,?,?,?,'{\"1\":1}','in_progress',5)").run(Number(e.lastInsertRowid),now-60000,now-1000,JSON.stringify([{type:'mcq',text:'2+2?',marks:5,options:['3','4'],correct:1},{type:'descriptive',text:'Explain',marks:5}]));
 assert.equal(expireExpiredAttempts(x.db,now),1);const row=x.db.prepare('SELECT status,mcq_score,max_mcq_score,submitted_at FROM exam_attempts').get();assert.equal(row.status,'auto_submitted');assert.equal(row.mcq_score,5);assert.equal(row.max_mcq_score,5);assert.equal(row.submitted_at,now);
 assert.equal(expireExpiredAttempts(x.db,now),0);x.db.close();
});

test('approved knowledge chunks are indexed with FTS5 and stay synchronized on update/delete',()=>{
 const x=fixture();
 const doc=x.db.prepare("INSERT INTO course_knowledge_documents(class_id,title,extracted_text,content_sha256,status,scan_status,review_status,uploaded_by) VALUES(1,'Index test','SQLite full text search material','digest','published','clean','approved',2)").run();
 const id=Number(doc.lastInsertRowid);
 const chunk=x.db.prepare("INSERT INTO course_knowledge_chunks(document_id,class_id,chunk_index,content) VALUES(?,1,0,'Relational database indexing improves query retrieval')").run(id);
 const chunkId=Number(chunk.lastInsertRowid);
 assert.equal(x.db.prepare("SELECT count(*) n FROM course_knowledge_fts WHERE course_knowledge_fts MATCH 'relational AND retrieval'").get().n,1);
 x.db.prepare('UPDATE course_knowledge_chunks SET content=? WHERE id=?').run('Transaction isolation prevents dirty reads',chunkId);
 assert.equal(x.db.prepare("SELECT count(*) n FROM course_knowledge_fts WHERE course_knowledge_fts MATCH 'relational'").get().n,0);
 assert.equal(x.db.prepare("SELECT count(*) n FROM course_knowledge_fts WHERE course_knowledge_fts MATCH 'isolation'").get().n,1);
 x.db.prepare('DELETE FROM course_knowledge_chunks WHERE id=?').run(chunkId);
 assert.equal(x.db.prepare("SELECT count(*) n FROM course_knowledge_fts WHERE course_knowledge_fts MATCH 'isolation'").get().n,0);
 x.db.close();
});

test('secure original-file ingestion accepts DOCX/PPTX only through the scanner adapter and keeps them quarantined',async()=>{
 const buffer=Buffer.from('PK\x03\x04fake-ooxml-archive');
 for(const type of ['docx','pptx']){
  let scannedType='';
  const x=fixture({scanDocument:(bytes,kind)=>{assert.deepEqual(bytes,buffer);scannedType=kind;return{text:`Extracted ${kind.toUpperCase()} academic content with enough words for chunking and secure staff review. `.repeat(3),sha256:(type==='docx'?'d':'p').repeat(64),bytes:bytes.length,scanStatus:'clean',mimeType:type==='docx'?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/vnd.openxmlformats-officedocument.presentationml.presentation'};}});
  x.setRole('teacher');
  await x.mod.handle({method:'POST',body:{title:`Course ${type}`,fileName:`course.${type}`,fileBase64:buffer.toString('base64')}},{},'/api/classes/1/knowledge-files','ip');
  assert.equal(scannedType,type);assert.equal(x.sent.status,201);assert.equal(x.sent.body.document.status,'quarantined');
  const row=x.db.prepare('SELECT mime_type,scan_status,review_status,status FROM course_knowledge_documents').get();
  assert.equal(row.scan_status,'clean');assert.equal(row.review_status,'pending');assert.equal(row.status,'quarantined');assert.match(row.mime_type,/wordprocessingml|presentationml/);
  await assert.rejects(x.mod.handle({method:'POST',body:{title:'Macro file',fileName:'bad.docm',fileBase64:buffer.toString('base64')}},{},'/api/classes/1/knowledge-files','ip'),e=>e.status===415);
  x.db.close();
 }
});

test('Ed25519 certificate signatures detect tampering and legacy certificates remain explicitly unsigned',()=>{
 const crypto=require('node:crypto');
 const {signCertificate,verifyCertificate,loadSigningKeys}=require('../src/certificate_signing');
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
 const env={NODE_ENV:'test',CERT_SIGNING_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'}),CERT_SIGNING_PUBLIC_KEY:publicKey.export({type:'spki',format:'pem'}),CERT_SIGNING_KEY_ID:'test-key-2026'};
 assert.equal(loadSigningKeys(env).keyId,'test-key-2026');
 const x=fixture();
 const result=x.db.prepare("INSERT INTO student_certificates(student_id,certificate_type,title,verification_code,file_url) VALUES(1,'course-completion','Course Completion Certificate','12345678-1234-1234-1234-123456789abc','pending')").run();
 const id=Number(result.lastInsertRowid);
 signCertificate(x.db,id,env);
 let row=x.db.prepare('SELECT c.id,c.student_id,c.title,c.certificate_type,c.verification_code,c.issued_at,u.name student_name,c.signature,c.signing_key_id,c.public_key_pem,c.signed_payload FROM student_certificates c JOIN users u ON u.id=c.student_id WHERE c.id=?').get(id);
 assert.deepEqual(verifyCertificate(row),{signed:true,verified:true,reason:'valid',keyId:'test-key-2026'});
 x.db.prepare("UPDATE student_certificates SET title='Tampered Certificate' WHERE id=?").run(id);
 row=x.db.prepare('SELECT c.id,c.student_id,c.title,c.certificate_type,c.verification_code,c.issued_at,u.name student_name,c.signature,c.signing_key_id,c.public_key_pem,c.signed_payload FROM student_certificates c JOIN users u ON u.id=c.student_id WHERE c.id=?').get(id);
 assert.equal(verifyCertificate(row).verified,false);assert.equal(verifyCertificate(row).reason,'claims_changed');
 assert.deepEqual(verifyCertificate({}),{signed:false,verified:false,reason:'legacy_unsigned'});
 assert.throws(()=>loadSigningKeys({CERT_SIGNING_PRIVATE_KEY:env.CERT_SIGNING_PRIVATE_KEY,CERT_SIGNING_KEY_ID:'missing-public'}),/requires/);
 x.db.close();
});

test('certificate QR matrix is standards-compliant and sized within QR version limits',()=>{
 const matrix=certificateQrMatrix('https://lms.example.edu/api/certificates/verify/12345678-1234-1234-1234-123456789012');
 assert.ok(matrix.length>=21&&matrix.length<=177);assert.equal(matrix.length,matrix[0].length);assert.ok(matrix.some(row=>row.some(Boolean)));
});
