'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDb } = require('../src/db');
const { createApp, createAdmin } = require('../src/app');
let db, server, base, admin, teacher, student, outsider, classId;
function call(method, path, { body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' }; if (cookie) headers.cookie = cookie;
  return fetch(base + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
    .then(async r => ({ status: r.status, data: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] }));
}
async function makeAccount(role, name) {
  const created = await call('POST','/api/admin/users',{cookie:admin,body:{role,name}});
  const login = await call('POST','/api/login',{body:{username:created.data.user.username,password:created.data.temporaryPassword}});
  const changed = await call('POST','/api/change-password',{cookie:login.cookie,body:{currentPassword:created.data.temporaryPassword,newPassword:'College-Test-Password'}});
  return { username:created.data.user.username,cookie:changed.cookie };
}
before(async()=>{
  db=openDb(':memory:'); createAdmin(db,{username:'collegeadmin',name:'College Admin',password:'College-Admin-Password'});
  server=http.createServer(createApp(db)); await new Promise(r=>server.listen(0,'127.0.0.1',r)); base=`http://127.0.0.1:${server.address().port}`;
  admin=(await call('POST','/api/login',{body:{username:'collegeadmin',password:'College-Admin-Password'}})).cookie;
  teacher=await makeAccount('teacher','Teacher One'); student=await makeAccount('student','Student One'); outsider=await makeAccount('student','Student Two');
  await call('POST','/api/courses',{cookie:admin,body:{code:'CSE601',title:'Secure Systems'}});
  const course=(await call('GET','/api/courses',{cookie:teacher.cookie})).data.courses[0];
  classId=(await call('POST','/api/classes',{cookie:teacher.cookie,body:{courseId:course.id,section:'A',term:'2026 Odd',day:'Mon',time:'09:00-10:00',room:'Lab 1'}})).data.class.id;
  await call('POST',`/api/classes/${classId}/students`,{cookie:teacher.cookie,body:{username:student.username}});
});
after(()=>{server.closeAllConnections();server.close();});

test('profiles are private, contact fields are validated, and academic fields cannot be mass-assigned',async()=>{
  assert.equal((await call('GET','/api/profile')).status,401);
  assert.equal((await call('PATCH','/api/profile',{cookie:student.cookie,body:{email:'not-an-email',role:'admin'}})).status,400);
  assert.equal((await call('PATCH','/api/profile',{cookie:student.cookie,body:{email:'student@example.edu',phone:'+91 9876543210',semester:8,rollNo:'FORGED'}})).status,200);
  const own=(await call('GET','/api/profile',{cookie:student.cookie})).data.profile;
  assert.equal(own.email,'student@example.edu'); assert.equal(own.semester,null); assert.equal(own.roll_no,null);
  assert.equal((await call('GET','/api/profile',{cookie:outsider.cookie})).data.profile.email,undefined);
  assert.equal((await call('GET','/api/admin/profiles',{cookie:teacher.cookie})).status,403);
  assert.equal((await call('PUT',`/api/admin/profiles/${student.username}`,{cookie:admin,body:{rollNo:'ISE2026001',departmentId:null,program:'BE ISE',semester:7,section:'A'}})).status,200);
  const adminView=(await call('GET','/api/admin/profiles',{cookie:admin})).data.profiles.find(p=>p.username===student.username);
  assert.equal(adminView.rollNo,'ISE2026001'); assert.equal(adminView.semester,7);
});

test('departments and academic terms are administrator-only and validated',async()=>{
  assert.equal((await call('POST','/api/admin/departments',{cookie:teacher.cookie,body:{code:'ISE',name:'Information Science'}})).status,403);
  const d=await call('POST','/api/admin/departments',{cookie:admin,body:{code:'ISE',name:'Information Science and Engineering'}});
  assert.equal(d.status,201); assert.equal((await call('GET','/api/admin/departments',{cookie:admin})).data.departments.length,1);
  assert.equal((await call('POST','/api/admin/academic-terms',{cookie:admin,body:{label:'2026 Odd',startDate:'2026-08-01',endDate:'2026-12-31',status:'active'}})).status,201);
  assert.equal((await call('POST','/api/admin/academic-terms',{cookie:admin,body:{label:'Invalid',startDate:'2026-12-31',endDate:'2026-01-01'}})).status,400);
});

test('grades are restricted to the class teacher/admin and students see only published own grades',async()=>{
  assert.equal((await call('POST',`/api/classes/${classId}/grades`,{cookie:student.cookie,body:{username:student.username,category:'internal',title:'Internal 1',marks:18,maxMarks:20}})).status,403);
  assert.equal((await call('POST',`/api/classes/${classId}/grades`,{cookie:teacher.cookie,body:{username:outsider.username,category:'internal',title:'Internal 1',marks:18,maxMarks:20}})).status,404);
  const g=await call('POST',`/api/classes/${classId}/grades`,{cookie:teacher.cookie,body:{username:student.username,category:'internal',title:'Internal 1',marks:18,maxMarks:20}});
  assert.equal(g.status,201); assert.equal((await call('GET','/api/grades',{cookie:student.cookie})).data.grades.length,0);
  assert.equal((await call('POST',`/api/grades/${g.data.grade.id}/publish`,{cookie:teacher.cookie})).status,200);
  const visible=(await call('GET','/api/grades',{cookie:student.cookie})).data.grades;
  assert.equal(visible.length,1); assert.equal(visible[0].marks,18);
  assert.equal((await call('GET','/api/grades',{cookie:outsider.cookie})).data.grades.length,0);
});


test('published grade review is student-owned, admin-decided, audited and keeps change history',async()=>{
  const grade=await call('POST',`/api/classes/${classId}/grades`,{cookie:teacher.cookie,body:{username:student.username,category:'exam',title:'Semester Exam',marks:72,maxMarks:100}});
  assert.equal(grade.status,201);
  assert.equal((await call('POST',`/api/grades/${grade.data.grade.id}/publish`,{cookie:teacher.cookie})).status,200);
  assert.equal((await call('POST',`/api/grades/${grade.data.grade.id}/review-requests`,{cookie:outsider.cookie,body:{reason:'Please check my answer sheet carefully.'}})).status,404);
  assert.equal((await call('POST',`/api/grades/${grade.data.grade.id}/review-requests`,{cookie:student.cookie,body:{reason:'Please check my answer sheet carefully.'}})).status,201);
  assert.equal((await call('POST',`/api/grades/${grade.data.grade.id}/review-requests`,{cookie:student.cookie,body:{reason:'Please check my answer sheet carefully.'}})).status,409);
  assert.equal((await call('GET','/api/admin/grade-review-requests',{cookie:teacher.cookie})).status,403);
  const queue=(await call('GET','/api/admin/grade-review-requests',{cookie:admin})).data.requests;
  const request=queue.find(x=>x.gradeId===grade.data.grade.id);assert.ok(request);
  assert.equal((await call('POST',`/api/admin/grade-review-requests/${request.id}/decision`,{cookie:admin,body:{decision:'approved',newMarks:110,note:'Reviewed the official answer sheet.'}})).status,400);
  assert.equal((await call('POST',`/api/admin/grade-review-requests/${request.id}/decision`,{cookie:admin,body:{decision:'approved',newMarks:82,note:'Reviewed the official answer sheet.'}})).status,200);
  const visible=(await call('GET','/api/grades',{cookie:student.cookie})).data.grades.find(x=>x.id===grade.data.grade.id);
  assert.equal(visible.marks,82);
  const history=(await call('GET','/api/admin/grade-change-history',{cookie:admin})).data.history;
  assert.equal(history[0].oldMarks,72);assert.equal(history[0].newMarks,82);
  const mine=(await call('GET','/api/my/grade-review-requests',{cookie:student.cookie})).data.requests.find(x=>x.gradeId===grade.data.grade.id);
  assert.equal(mine.status,'approved');
  assert.equal((await call('GET','/api/admin/grade-change-history',{cookie:teacher.cookie})).status,403);
});

test('announcements fan out to intended recipients; notification reads are owner-scoped',async()=>{
  assert.equal((await call('POST','/api/announcements',{cookie:student.cookie,body:{audience:'all',title:'Hello',body:'World'}})).status,403);
  const a=await call('POST','/api/announcements',{cookie:teacher.cookie,body:{audience:'class',classId,title:'Class update',body:'Bring your lab record.'}});
  assert.equal(a.status,201);
  assert.equal((await call('GET','/api/announcements',{cookie:student.cookie})).data.announcements.length,1);
  assert.equal((await call('GET','/api/announcements',{cookie:outsider.cookie})).data.announcements.length,0);
  const notice=(await call('GET','/api/notifications',{cookie:student.cookie})).data.notifications.find(n=>n.title==='Class update');
  assert.ok(notice); assert.equal((await call('POST',`/api/notifications/${notice.id}/read`,{cookie:outsider.cookie})).status,404);
  assert.equal((await call('POST',`/api/notifications/${notice.id}/read`,{cookie:student.cookie})).status,200);
});

test('calendar is admin-managed and role-filtered',async()=>{
  assert.equal((await call('POST','/api/calendar',{cookie:teacher.cookie,body:{title:'Exam',startDate:'2026-12-10',endDate:'2026-12-10'}})).status,403);
  assert.equal((await call('POST','/api/calendar',{cookie:admin,body:{title:'Semester Exam',description:'End semester',startDate:'2026-12-10',endDate:'2026-12-12',audience:'students'}})).status,201);
  assert.equal((await call('GET','/api/calendar',{cookie:student.cookie})).data.events.length,1);
  assert.equal((await call('GET','/api/calendar',{cookie:teacher.cookie})).data.events.length,0);
});


test('all new college endpoints require authentication and the UI exposes the new workflows',async()=>{
  for (const [method,path] of [['GET','/api/profile'],['GET','/api/admin/departments'],['POST','/api/admin/departments'],['GET','/api/admin/academic-terms'],['POST','/api/admin/academic-terms'],['GET','/api/admin/profiles'],['GET','/api/grades'],['GET','/api/my/grade-review-requests'],['GET','/api/admin/grade-review-requests'],['GET','/api/admin/grade-change-history'],['POST',`/api/grades/${1}/review-requests`],['POST',`/api/classes/${classId}/grades`],['GET','/api/announcements'],['POST','/api/announcements'],['GET','/api/notifications'],['POST','/api/notifications/1/read'],['GET','/api/calendar'],['POST','/api/calendar']]) {
    assert.equal((await call(method,path)).status,401,`${method} ${path}`);
  }
  const studentHtml=await (await fetch(base+'/student/')).text();
  const teacherHtml=await (await fetch(base+'/teacher/')).text();
  const adminHtml=await (await fetch(base+'/admin/')).text();
  assert.match(studentHtml,/studentGrades/); assert.match(studentHtml,/studentProfileForm/);
  assert.match(teacherHtml,/gradeForm/); assert.match(teacherHtml,/teacherAnnouncementForm/);
  assert.match(adminHtml,/departmentForm/); assert.match(adminHtml,/academicProfileForm/); assert.match(adminHtml,/adminGradeReviewRequests/);
});
