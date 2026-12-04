

'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {openDb}=require('../src/db');
const {createApp,createAdmin}=require('../src/app');
let db,server,base,admin,teacher,student,outsider,classId;
async function call(method,path,{body,cookie}={}){const headers={'content-type':'application/json'};if(cookie)headers.cookie=cookie;const r=await fetch(base+path,{method,headers,body:method==='GET'?undefined:JSON.stringify(body??{})});return{status:r.status,data:await r.json().catch(()=>null),cookie:(r.headers.get('set-cookie')||'').split(';')[0]};}
async function account(role,name){const x=await call('POST','/api/admin/users',{cookie:admin,body:{role,name}});const l=await call('POST','/api/login',{body:{username:x.data.user.username,password:x.data.temporaryPassword}});const c=await call('POST','/api/change-password',{cookie:l.cookie,body:{currentPassword:x.data.temporaryPassword,newPassword:'Fresh-Pass-123'}});return{username:x.data.user.username,cookie:c.cookie};}
before(async()=>{db=openDb(':memory:');createAdmin(db,{username:'liveadmin',name:'Live Admin',password:'Live-Admin-123'});server=http.createServer(createApp(db));await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;admin=(await call('POST','/api/login',{body:{username:'liveadmin',password:'Live-Admin-123'}})).cookie;teacher=await account('teacher','Live Teacher');student=await account('student','Live Student');outsider=await account('student','Unenrolled Student');await call('POST','/api/courses',{cookie:admin,body:{code:'LIVE101',title:'Live Discussions'}});const course=(await call('GET','/api/courses',{cookie:teacher.cookie})).data.courses[0];classId=(await call('POST','/api/classes',{cookie:teacher.cookie,body:{courseId:course.id,section:'A',term:'2026',day:'Thu',time:'11:00-12:00',room:'L1'}})).data.class.id;await call('POST',`/api/classes/${classId}/students`,{cookie:teacher.cookie,body:{username:student.username}});});
after(()=>{server.closeAllConnections();server.close();db.close();});
test('authenticated class SSE streams deliver only participant discussion updates',async()=>{
  assert.equal((await call('GET',`/api/realtime/classes/${classId}/stream`,{cookie:outsider.cookie})).status,404);
  const teacherResponse=await fetch(`${base}/api/realtime/classes/${classId}/stream`,{headers:{cookie:teacher.cookie}});assert.equal(teacherResponse.status,200);assert.match(teacherResponse.headers.get('content-type'),/text\/event-stream/);
  const studentResponse=await fetch(`${base}/api/realtime/classes/${classId}/stream`,{headers:{cookie:student.cookie}});assert.equal(studentResponse.status,200);
  const teacherReader=teacherResponse.body.getReader(),studentReader=studentResponse.body.getReader(),decoder=new TextDecoder();
  const teacherReady=decoder.decode((await teacherReader.read()).value);const studentReady=decoder.decode((await studentReader.read()).value);assert.match(teacherReady,/event: ready/);assert.match(studentReady,/event: ready/);
  const teacherPresence=await call('GET',`/api/realtime/classes/${classId}/presence`,{cookie:teacher.cookie});
  assert.equal(teacherPresence.status,200);assert.deepEqual(new Set(teacherPresence.data.online.map(x=>x.id)),new Set([db.prepare('SELECT id FROM users WHERE username=?').get(teacher.username).id,db.prepare('SELECT id FROM users WHERE username=?').get(student.username).id]));
  const studentPresence=await call('GET',`/api/realtime/classes/${classId}/presence`,{cookie:student.cookie});
  assert.deepEqual(studentPresence.data.online.map(x=>x.role),['teacher']);
  const teacherChange=decoder.decode((await teacherReader.read()).value);assert.match(teacherChange,/event: presence\.changed/);
  const created=await call('POST',`/api/classes/${classId}/doubts`,{cookie:student.cookie,body:{subject:'Live update test',body:'Can you explain this topic with an example?'}});assert.equal(created.status,201);
  const teacherEvent=decoder.decode((await teacherReader.read()).value);const studentEvent=decoder.decode((await studentReader.read()).value);
  assert.match(teacherEvent,/event: doubt\.message/);assert.match(teacherEvent,/Can you explain this topic/);assert.match(studentEvent,/event: doubt\.message/);
  await teacherReader.cancel();await studentReader.cancel();
});
test('logout immediately closes the users authenticated event stream', async () => {
  const response = await fetch(
    `${base}/api/realtime/classes/${classId}/stream`,
    { headers: { cookie: student.cookie } }
  );

  assert.equal(response.status, 200);

  const reader = response.body.getReader();

  // Consume the initial ready event.
  const first = await reader.read();
  assert.equal(first.done, false);
  assert.match(new TextDecoder().decode(first.value), /event: ready/);

  // Logout must terminate the existing authenticated stream.
  const logout = await call('POST', '/api/logout', {
    cookie: student.cookie
  });

  assert.equal(logout.status, 200);

  // Drain buffered events and wait for the actual stream closure.
  let timeout;
  try {
    const closed = await Promise.race([
      (async () => {
        while (true) {
          const result = await reader.read();
          if (result.done) return true;
        }
      })(),
      new Promise(resolve => {
        timeout = setTimeout(() => resolve(false), 2000);
      })
    ]);

    assert.equal(closed, true, 'SSE stream did not close after logout');
  } finally {
    clearTimeout(timeout);
    await reader.cancel().catch(() => {});
  }
});
test('live event connections are capped per account to prevent resource exhaustion',async()=>{
  const responses=[];const readers=[];
  try{
    for(let i=0;i<3;i++){const r=await fetch(`${base}/api/realtime/classes/${classId}/stream`,{headers:{cookie:teacher.cookie}});assert.equal(r.status,200);responses.push(r);const reader=r.body.getReader();readers.push(reader);await reader.read();}
    const fourth=await call('GET',`/api/realtime/classes/${classId}/stream`,{cookie:teacher.cookie});assert.equal(fourth.status,429);
  }finally{for(const reader of readers){await reader.cancel().catch(()=>{});}}
});

test('presence endpoint does not expose unrelated class or student presence',async()=>{
  assert.equal((await call('GET',`/api/realtime/classes/${classId}/presence`,{cookie:outsider.cookie})).status,404);
  assert.equal((await call('GET',`/api/realtime/classes/999999/presence`,{cookie:teacher.cookie})).status,404);
});
