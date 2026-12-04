'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/student/index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/student/app.js'), 'utf8');

test('student portal exposes extension, doubt discussion and course feedback workflows', () => {
  for (const id of ['extensionRequests', 'doubtForm', 'doubtThreads', 'feedbackForm', 'myFeedback']) {
    assert.match(html, new RegExp(`id="${id}"`), `missing student UI element: ${id}`);
  }
  for (const route of ['/workflows/extension-requests', '/extension-requests', '/doubts/', '/feedback']) {
    assert.ok(js.includes(route), `student UI does not call ${route}`);
  }
});

test('student workflow rendering uses text nodes and does not introduce unsafe HTML sinks', () => {
  assert.match(js, /textContent\s*=/);
  assert.doesNotMatch(js, /\.innerHTML\s*=|insertAdjacentHTML\s*\(/);
});


test('student AI companion exposes tutor, study-plan and practice modes with explicit data consent', () => {
  assert.match(html, /id="studentAiForm"/);
  assert.match(html, /value="tutor"/);
  assert.match(html, /value="study-plan"/);
  assert.match(html, /value="practice"/);
  assert.match(html, /name="consent" required/);
  assert.ok(js.includes("'/student/ai/chat'"));
  assert.ok(js.includes('fields.consent.checked'));
});
test('student portal exposes subject analytics, attendance appeals and certificate lifecycle views', () => {
  for (const id of ['studentAnalytics','attendanceAppealForm','attendanceAppeals','certificateRequestForm','certificateRequests','studentCertificates']) {
    assert.match(html, new RegExp(`id="${id}"`), `missing student feature: ${id}`);
  }
  for (const route of ['/student/analytics','/student/attendance-appeals','/student/certificate-requests','/student/certificates']) {
    assert.ok(js.includes(route), `student UI does not call ${route}`);
  }
});
test('student AI includes extended study tools without removing consent controls', () => {
  for (const mode of ['flashcards','summarize','exam-prep','doubt-solver']) assert.match(html,new RegExp(`value="${mode}"`));
  assert.match(html,/name="consent" required/);
});
test('student portal exposes server-timed exams, achievements, notification controls and placement preparation', () => {
  for (const id of ['examList','studentExperience','notificationPreferencesForm','placementProfileForm']) assert.match(html,new RegExp(`id="${id}"`));
  for (const route of ['/classes/${id}/exams','/exam-attempts/','/student/experience','/student/notification-preferences','/student/placement-profile']) assert.ok(js.includes(route));
  for (const mode of ['placement-prep','interview-practice']) assert.match(html,new RegExp(`value="${mode}"`));
});
test('student class view includes secure published material access',()=>{
  assert.match(html,/id="materialList"/);
  assert.ok(js.includes('/materials/${m.id}/download'));
  assert.ok(js.includes("window.location.assign(r.url)"));
});
test('AI practice quiz mode renders a browser-scored ungraded quiz without HTML injection',()=>{
  assert.match(html,/value="practice-quiz"/);
  assert.ok(js.includes('renderAiPracticeQuiz'));
  assert.ok(js.includes('Check my answers'));
  assert.ok(js.includes('not been saved as an official grade'));
  assert.doesNotMatch(js,/\.innerHTML\s*=|insertAdjacentHTML\s*\(/);
});
test('student placement board, application tracking and downloadable certificates are exposed',()=>{
  for(const id of ['placementJobs','placementApplications']) assert.match(html,new RegExp(`id="${id}"`));
  for(const route of ['/placement/jobs','/student/placement-applications','/placement/jobs/${j.id}/apply','/student/certificates/${c.id}/download']) assert.ok(js.includes(route));
  assert.match(js,/Verify certificate/);
});

test('teacher portal exposes exam grading and reviewed knowledge ingestion controls',()=>{
  const teacherHtml=fs.readFileSync(path.join(root,'public/teacher/index.html'),'utf8');
  const teacherJs=fs.readFileSync(path.join(root,'public/teacher/app.js'),'utf8');
  for(const id of ['teacherExamReviewQueue','teacherExamAppeals','knowledgeForm','knowledgeDocuments'])assert.match(teacherHtml,new RegExp(`id=\"${id}\"`));
  for(const route of ['/workflows/exams/pending-review','/workflows/exam-review-appeals','/knowledge-documents/${d.id}/review','/knowledge-documents/${d.id}/publish'])assert.ok(teacherJs.includes(route));
});
test('admin portal exposes certificate issuance and placement management',()=>{
  const adminHtml=fs.readFileSync(path.join(root,'public/admin/index.html'),'utf8');
  const adminJs=fs.readFileSync(path.join(root,'public/admin/app.js'),'utf8');
  for(const id of ['adminCertificateRequests','placementJobForm','adminPlacementJobs','adminPlacementApplications'])assert.match(adminHtml,new RegExp(`id=\"${id}\"`));
  for(const route of ['/workflows/certificate-requests','/admin/placement/jobs','/admin/placement/applications','/admin/placement/applications/${a.id}/status'])assert.ok(adminJs.includes(route));
});
test('teacher portal exposes private material upload, review, version restore and retention controls',()=>{
  const teacherHtml=fs.readFileSync(path.join(root,'public/teacher/index.html'),'utf8');
  const teacherJs=fs.readFileSync(path.join(root,'public/teacher/app.js'),'utf8');
  for(const id of ['materialUploadForm','materialLibrary'])assert.match(teacherHtml,new RegExp(`id="${id}"`));
  for(const route of ['/materials/uploads','/materials/${upload.id}/complete','/materials/${m.id}/publish','/materials/${m.id}/restore','/materials/${m.id}/delete'])assert.ok(teacherJs.includes(route));
  assert.match(teacherJs,/method:'PUT'/);
});
test('student and admin portals expose private resume upload and structured placement evaluation',()=>{
  const studentHtml=fs.readFileSync(path.join(root,'public/student/index.html'),'utf8');
  const studentJs=fs.readFileSync(path.join(root,'public/student/app.js'),'utf8');
  const adminJs=fs.readFileSync(path.join(root,'public/admin/app.js'),'utf8');
  for(const id of ['placementResumeForm','studentResumeStatus'])assert.match(studentHtml,new RegExp(`id="${id}"`));
  for(const route of ['/student/resumes/uploads','/student/resumes/current','/student/resumes/${upload.id}/complete','/admin/placement/applications/${a.id}/resume','/admin/placement/applications/${a.id}/evaluation'])assert.ok(studentJs.includes(route)||adminJs.includes(route));
  assert.match(adminJs,/Technical/);assert.match(adminJs,/Problem solving/);assert.match(adminJs,/Save structured interview evaluation/);
});
test('student and teacher class discussion consoles subscribe to authenticated live updates',()=>{
  const teacherHtml=fs.readFileSync(path.join(root,'public/teacher/index.html'),'utf8');
  const teacherJs=fs.readFileSync(path.join(root,'public/teacher/app.js'),'utf8');
  assert.match(teacherHtml,/id="teacherDoubts"/);
  assert.match(js,/new EventSource\(`\/api\/realtime\/classes/);
  assert.match(teacherJs,/new EventSource\(`\/api\/realtime\/classes/);
  assert.match(teacherJs,/loadClassDoubts/);
});
test('admin portal exposes college-configurable certificate eligibility criteria and blocks failed-policy approvals',()=>{
  const adminHtml=fs.readFileSync(path.join(root,'public/admin/index.html'),'utf8');
  const adminJs=fs.readFileSync(path.join(root,'public/admin/app.js'),'utf8');
  for(const id of ['certificateEligibilityForm','certificateEligibilityStatus','adminCertificateRequests'])assert.match(adminHtml,new RegExp(`id="${id}"`));
  assert.ok(adminJs.includes('/admin/certificate-eligibility-policy'));
  assert.match(adminJs,/minimumAttendancePercent/);assert.match(adminJs,/minimumPublishedGradePercent/);assert.match(adminJs,/NOT MET/);
});
test('student, teacher and admin portals expose human-reviewed learning-support indicators',()=>{
  const studentHtml=fs.readFileSync(path.join(root,'public/student/index.html'),'utf8');
  const teacherHtml=fs.readFileSync(path.join(root,'public/teacher/index.html'),'utf8');
  const adminHtml=fs.readFileSync(path.join(root,'public/admin/index.html'),'utf8');
  const teacherJs=fs.readFileSync(path.join(root,'public/teacher/app.js'),'utf8');
  const adminJs=fs.readFileSync(path.join(root,'public/admin/app.js'),'utf8');
  assert.match(studentHtml,/id="studentRiskSummary"/);assert.match(teacherHtml,/id="classStudentRisk"/);assert.match(teacherHtml,/id="classRiskReviews"/);assert.match(adminHtml,/id="adminStudentRisk"/);assert.match(adminHtml,/id="adminRiskReviews"/);
  assert.ok(teacherJs.includes('/staff/student-risk?classId='));assert.ok(adminJs.includes("api('GET','/staff/student-risk')"));
  assert.match(teacherJs,/Save support review/);assert.match(adminJs,/Save support review/);
});

test('student course materials include a private in-app PDF reader with safe lifecycle controls',()=>{
  for(const id of ['materialReader','materialReaderTitle','materialReaderFrame','closeMaterialReader'])assert.match(html,new RegExp(`id="${id}"`));
  assert.match(html,/sandbox="allow-scripts allow-same-origin"/);
  assert.ok(js.includes("result.url"));
  assert.ok(js.includes("$('#materialReaderFrame').src = 'about:blank'"));
  assert.ok(js.includes("m.mimeType==='application/pdf'"));
});
test('student and teacher portals expose class presence and unread discussion indicators',()=>{
  const student=fs.readFileSync(path.join(root,'public/student/index.html'),'utf8');
  const studentJs=fs.readFileSync(path.join(root,'public/student/app.js'),'utf8');
  const teacher=fs.readFileSync(path.join(root,'public/teacher/index.html'),'utf8');
  const teacherJs=fs.readFileSync(path.join(root,'public/teacher/app.js'),'utf8');
  assert.match(student,/id="doubtPresence"/);assert.match(studentJs,/\/doubts\/unread/);assert.match(studentJs,/presence\.changed/);
  assert.match(teacher,/id="teacherDoubtPresence"/);assert.match(teacherJs,/\/doubts\/unread/);assert.match(teacherJs,/presence\.changed/);
});

test('admin placement portal exposes advisory resume skill matching without automated selection',()=>{
  const adminJs=fs.readFileSync(path.join(root,'public/admin/app.js'),'utf8');
  assert.match(adminJs,/Review resume skill matches/);assert.match(adminJs,/Advisory skill overlap only/);
});
test('admin portal exposes aggregate-only AI insights with explicit consent and safe text rendering',()=>{
  const adminHtml=fs.readFileSync(path.join(root,'public/admin/index.html'),'utf8');
  const adminJs=fs.readFileSync(path.join(root,'public/admin/app.js'),'utf8');
  assert.match(adminHtml,/id="adminAiForm"/);
  assert.match(adminHtml,/name="consent" type="checkbox" required/);
  assert.match(adminHtml,/id="adminAiResult"/);
  assert.ok(adminJs.includes("'/admin/ai/insights'"));
  assert.match(adminJs,/result\.replaceChildren\(el\('p',\{text:data\.answer\}\)/);
  assert.doesNotMatch(adminJs,/adminAiResult\.innerHTML\s*=/);
});
