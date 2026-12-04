'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { aiModule } = require('../src/ai');

function setup({ role = 'student', apiKey = 'test-secret', fetchImpl, body = { prompt: 'Explain database normalization', mode: 'tutor', consent: true } } = {}) {
  const db = openDb(':memory:');
  const user = { id: 7, username: 'student7', role };
  let sent;
  const mod = aiModule(db, {
    auth: () => user,
    readJson: async () => body,
    send: (_res, status, body) => { sent = { status, body }; },
    httpErr: (status, message) => Object.assign(new Error(message), { status, expose: true }),
    audit: () => {}, apiKey, fetchImpl,
  });
  return { db, mod, user, get sent() { return sent; } };
}

test('student AI endpoint requires student role', async () => {
  const x = setup({ role: 'teacher' });
  await assert.rejects(x.mod.handle({ method: 'POST' }, {}, '/api/student/ai/chat', '127.0.0.1'), e => e.status === 403);
  x.db.close();
});

test('student AI fails closed when provider key is not configured', async () => {
  const x = setup({ apiKey: '' });
  await assert.rejects(x.mod.handle({ method: 'POST' }, {}, '/api/student/ai/chat', '127.0.0.1'), e => e.status === 503);
  x.db.close();
});

test('student AI uses server-side provider credentials and returns answer', async () => {
  let request;
  const x = setup({ fetchImpl: async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'Normalization reduces data redundancy.' } }] }) };
  } });
  const handled = await x.mod.handle({ method: 'POST' }, {}, '/api/student/ai/chat', '127.0.0.1');
  assert.equal(handled, true);
  assert.equal(x.sent.status, 200);
  assert.match(x.sent.body.answer, /reduces data redundancy/);
  assert.equal(request.options.headers.Authorization, 'Bearer test-secret');
  assert.equal(JSON.parse(request.options.body).messages[1].content, 'Explain database normalization');
  x.db.close();
});

test('student AI supports flashcards, summaries, exam preparation and doubt solving modes', async () => {
  for (const mode of ['flashcards','summarize','exam-prep','doubt-solver','placement-prep','interview-practice']) {
    const x = setup({ body: { prompt: 'Help me revise DBMS', mode, consent: true }, fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'Here is a useful learning response.' } }] }) }) });
    await x.mod.handle({ method: 'POST' }, {}, '/api/student/ai/chat', '127.0.0.1');
    assert.equal(x.sent.body.mode, mode);
    x.db.close();
  }
});

test('student AI includes academic progress coach and assessment planner modes', async () => {
  for (const mode of ['progress-coach', 'assignment-planner']) {
    let systemPrompt;
    const x = setup({ body: { prompt: 'Help me plan my next steps', mode, consent: true }, fetchImpl: async (_url, options) => {
      systemPrompt = JSON.parse(options.body).messages[0].content;
      return { ok: true, json: async () => ({ choices: [{ message: { content: 'Here are practical next steps.' } }] }) };
    } });
    await x.mod.handle({ method: 'POST' }, {}, '/api/student/ai/chat', '127.0.0.1');
    assert.equal(x.sent.body.mode, mode);
    assert.match(systemPrompt, mode === 'progress-coach' ? /published grades and attendance summary/ : /upcoming assessment titles and due dates/);
    x.db.close();
  }
});

test('student AI rejects class context that is not part of the student enrolments', async () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users(id,username,name,role,pw_hash,must_change) VALUES(1,'student-scope','Student Scope','student','x',0)").run();
  db.prepare("INSERT INTO users(id,username,name,role,pw_hash,must_change) VALUES(2,'teacher-scope','Teacher Scope','teacher','x',0)").run();
  db.prepare("INSERT INTO courses(id,code,title) VALUES(1,'DBMS','Database Systems')").run();
  db.prepare("INSERT INTO classes(id,course_id,section,term,teacher_id,day,time,room) VALUES(1,1,'A','2026',2,'Mon','10:00-11:00','R1')").run();
  const mod = aiModule(db, { auth: () => ({id:1,username:'student-scope',role:'student'}), readJson: async () => ({prompt:'Explain DBMS',classId:1,consent:true}), send:()=>{}, httpErr:(status,message)=>Object.assign(new Error(message),{status}), audit:()=>{}, apiKey:'key', fetchImpl:async()=>({ok:true,json:async()=>({choices:[{message:{content:'answer'}}]})}) });
  await assert.rejects(mod.handle({method:'POST'},{},'/api/student/ai/chat','127.0.0.1'), e => e.status === 404);
  db.close();
});

test('AI retrieves only enrolled course modules and returns exact source references', async () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users(id,username,name,role,pw_hash,must_change) VALUES(1,'student-rag','Student RAG','student','x',0)").run();
  db.prepare("INSERT INTO users(id,username,name,role,pw_hash,must_change) VALUES(2,'teacher-rag','Teacher RAG','teacher','x',0)").run();
  db.prepare("INSERT INTO courses(id,code,title) VALUES(1,'DBMS','Database Systems')").run();
  db.prepare("INSERT INTO classes(id,course_id,section,term,teacher_id,day,time,room) VALUES(1,1,'A','2026',2,'Mon','10:00-11:00','R1')").run();
  db.prepare('INSERT INTO enrolments(class_id,student_id) VALUES(1,1)').run();
  db.prepare("INSERT INTO modules(id,class_id,title,body,link,position) VALUES(12,1,'Database Indexing','A database index improves lookup performance by organizing key values and pointers to rows.','',1)").run();
  let sent, requestBody;
  const mod = aiModule(db, { auth: () => ({id:1,username:'student-rag',role:'student'}), readJson: async()=>({prompt:'Explain database indexing',mode:'tutor',consent:true}), send:(_r,status,body)=>{sent={status,body};}, httpErr:(status,message)=>Object.assign(new Error(message),{status}), audit:()=>{}, apiKey:'test-key', fetchImpl:async(_url,opts)=>{requestBody=JSON.parse(opts.body);return{ok:true,json:async()=>({choices:[{message:{content:'An index organizes key values for faster lookup [module-12].'}}]})};} });
  await mod.handle({method:'POST'},{},'/api/student/ai/chat','127.0.0.1');
  assert.equal(sent.status,200);
  assert.match(requestBody.messages[0].content,/Database Indexing/);
  assert.match(requestBody.messages[0].content,/module-12/);
  assert.match(requestBody.messages[0].content,/cite factual course-content claims inline/);
  assert.deepEqual(sent.body.sources,[{id:'module-12',course:'DBMS',title:'Database Indexing'}]);
  db.close();
});

test('placement AI receives the student placement profile only in placement modes', async () => {
  const db=openDb(':memory:');
  db.prepare("INSERT INTO users(id,username,name,role,pw_hash,must_change) VALUES(1,'student-place','Student Place','student','x',0)").run();
  db.prepare("INSERT INTO student_placement_profiles(student_id,target_role,target_sector,skills) VALUES(1,'Frontend Developer','Software','React, TypeScript')").run();
  let body;
  const mod=aiModule(db,{auth:()=>({id:1,username:'student-place',role:'student'}),readJson:async()=>({prompt:'Create a placement plan',mode:'placement-prep',consent:true}),send:()=>{},httpErr:(status,message)=>Object.assign(new Error(message),{status}),audit:()=>{},apiKey:'key',fetchImpl:async(_url,opts)=>{body=JSON.parse(opts.body);return{ok:true,json:async()=>({choices:[{message:{content:'A plan'}}]})};}});
  await mod.handle({method:'POST'},{},'/api/student/ai/chat','127.0.0.1');
  assert.match(body.messages[0].content,/Frontend Developer/);
  assert.match(body.messages[0].content,/React, TypeScript/);
  db.close();
});

test('AI practice quiz returns a validated ungraded quiz with four options per question', async () => {
  const quiz = { title: 'DBMS Basics', questions: [1,2,3].map((n) => ({
    question: `Question ${n}: what is a database index?`,
    options: ['A lookup structure','A backup file','A user account','A network cable'],
    correctIndex: 0,
    explanation: 'An index helps locate rows efficiently.',
    difficulty: n === 1 ? 'easy' : n === 2 ? 'medium' : 'hard',
  })) };
  let requestBody;
  const x = setup({ body: { prompt: 'Create a 3-question quiz about database indexes', mode: 'practice-quiz', consent: true }, fetchImpl: async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(quiz) } }] }) };
  } });
  await x.mod.handle({ method: 'POST' }, {}, '/api/student/ai/chat', '127.0.0.1');
  assert.equal(requestBody.response_format.type, 'json_object');
  assert.equal(x.sent.body.quiz.questions.length, 3);
  assert.equal(x.sent.body.quiz.questions[0].correctIndex, 0);
  assert.match(x.sent.body.answer, /ungraded practice/i);
  x.db.close();
});

test('AI practice quiz rejects malformed or unsafe quiz structure', async () => {
  const x = setup({ body: { prompt: 'Make a practice quiz', mode: 'practice-quiz', consent: true }, fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ questions: [{ question: 'Bad question', options: ['A','B'], correctIndex: 8, explanation: 'x', difficulty: 'extreme' }] }) } }] }) }) });
  await assert.rejects(x.mod.handle({ method: 'POST' }, {}, '/api/student/ai/chat', '127.0.0.1'), e => e.status === 502);
  x.db.close();
});

test('teacher AI creates review-only drafts for the teacher assigned to the selected class', async () => {
  const db=openDb(':memory:');
  db.prepare("INSERT INTO users(id,username,name,role,pw_hash,must_change) VALUES(2,'teacher-ai','Teacher AI','teacher','x',0)").run();
  db.prepare("INSERT INTO courses(id,code,title) VALUES(9,'ISE401','Software Engineering')").run();
  db.prepare("INSERT INTO classes(id,course_id,section,term,teacher_id,day,time,room) VALUES(19,9,'B','2026',2,'Tue','10:00-11:00','R2')").run();
  let sent, request;
  const mod=aiModule(db,{auth:()=>({id:2,username:'teacher-ai',role:'teacher'}),readJson:async()=>({classId:19,mode:'lesson-plan',prompt:'Create a lesson plan about software testing',consent:true}),send:(_r,status,body)=>{sent={status,body};},httpErr:(status,message)=>Object.assign(new Error(message),{status}),audit:()=>{},apiKey:'server-secret',fetchImpl:async(url,opts)=>{request={url,opts};return{ok:true,json:async()=>({choices:[{message:{content:'Draft learning outcomes and activities.'}}]})};}});
  assert.equal(await mod.handle({method:'POST'},{},'/api/teacher/ai/assist','127.0.0.1'),true);
  assert.equal(sent.status,200); assert.equal(sent.body.reviewRequired,true); assert.equal(sent.body.class.code,'ISE401');
  assert.match(request.opts.headers.Authorization,/server-secret/);
  assert.match(JSON.parse(request.opts.body).messages[0].content,/Never publish, grade, change attendance/);
  assert.match(JSON.parse(request.opts.body).messages[0].content,/Class context \(non-personal\)/);
  assert.equal(JSON.parse(request.opts.body).messages.length,2);
  db.close();
});

test('teacher AI rejects non-teachers, unassigned classes and missing consent', async () => {
  const base={readJson:async()=>({classId:19,mode:'rubric',prompt:'Create a rubric',consent:true}),send:()=>{},httpErr:(status,message)=>Object.assign(new Error(message),{status}),audit:()=>{},apiKey:'key',fetchImpl:async()=>({ok:true,json:async()=>({choices:[{message:{content:'Draft'}}]})})};
  const db=openDb(':memory:');
  const admin=aiModule(db,{...base,auth:()=>({id:1,username:'admin',role:'admin'})});
  await assert.rejects(admin.handle({method:'POST'},{},'/api/teacher/ai/assist','127.0.0.1'),e=>e.status===403);
  db.prepare("INSERT INTO users(id,username,name,role,pw_hash,must_change) VALUES(2,'teacher-ai','Teacher AI','teacher','x',0)").run();
  db.prepare("INSERT INTO users(id,username,name,role,pw_hash,must_change) VALUES(3,'teacher-owner','Teacher Owner','teacher','x',0)").run();
  db.prepare("INSERT INTO courses(id,code,title) VALUES(9,'ISE401','Software Engineering')").run();
  db.prepare("INSERT INTO classes(id,course_id,section,term,teacher_id,day,time,room) VALUES(19,9,'B','2026',3,'Tue','10:00-11:00','R2')").run();
  const teacher=aiModule(db,{...base,auth:()=>({id:2,username:'teacher-ai',role:'teacher'})});
  await assert.rejects(teacher.handle({method:'POST'},{},'/api/teacher/ai/assist','127.0.0.1'),e=>e.status===404);
  const noConsent=aiModule(db,{...base,readJson:async()=>({classId:19,prompt:'Create a rubric',consent:false}),auth:()=>({id:3,username:'teacher-owner',role:'teacher'})});
  await assert.rejects(noConsent.handle({method:'POST'},{},'/api/teacher/ai/assist','127.0.0.1'),e=>e.status===400);
  db.close();
});

test('admin AI is restricted to administrators and requires aggregate-data consent', async () => {
  const x=setup({role:'teacher',body:{prompt:'Review attendance trends',consent:true}});
  await assert.rejects(x.mod.handle({method:'POST'},{},'/api/admin/ai/insights','127.0.0.1'),e=>e.status===403);
  x.db.close();
  const y=setup({role:'admin',body:{prompt:'Review attendance trends',consent:false}});
  await assert.rejects(y.mod.handle({method:'POST'},{},'/api/admin/ai/insights','127.0.0.1'),e=>e.status===400);
  y.db.close();
});

test('admin AI sends aggregate metrics only and returns review-only institutional guidance', async () => {
  let request, sent, auditEvent;
  const db=openDb(':memory:');
  const mod=aiModule(db,{auth:()=>({id:1,username:'admin-ai',role:'admin'}),readJson:async()=>({prompt:'Suggest operational improvements from these trends',consent:true}),send:(_r,status,body)=>{sent={status,body};},httpErr:(status,message)=>Object.assign(new Error(message),{status}),audit:(...args)=>{auditEvent=args;},apiKey:'admin-server-key',fetchImpl:async(_url,opts)=>{request=JSON.parse(opts.body);return{ok:true,json:async()=>({choices:[{message:{content:'Review attendance data quality and offer supportive follow-up.'}}]})};}});
  await mod.handle({method:'POST'},{},'/api/admin/ai/insights','127.0.0.1');
  const system=request.messages[0].content;
  assert.match(system,/aggregate metrics supplied/);
  assert.match(system,/Never infer individual student performance/);
  assert.doesNotMatch(system,/student7|student7@example/);
  assert.equal(sent.status,200);
  assert.equal(sent.body.reviewRequired,true);
  assert.match(sent.body.disclaimer,/human review/);
  assert.equal(auditEvent[1],'admin_ai_aggregate_insight');
  db.close();
});
