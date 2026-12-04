(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const VIEWS = ['overview', 'accounts', 'audit', 'college', 'profiles', 'student-services'];
  let me = null;

  // Builds DOM nodes with textContent, so server data is never parsed as HTML.
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === false || v == null) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null) n.append(c);
    return n;
  }

  async function api(method, path, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (method !== 'GET') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body || {});
    }
    const r = await fetch('/api' + path, opts);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const err = new Error(data.error || 'Something went wrong'); err.status = r.status; throw err; }
    return data;
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('on'), 3500);
  }
  function show(id) { for (const s of ['signin', 'changePw', 'mfa', 'shell']) $('#' + s).hidden = s !== id; }
  function fail(err) {
    if (err.status === 401) { me = null; show('signin'); }
    toast(err.message);
  }

  function routeAfterAuth() {
    if (me.mustChange) return show('changePw');
    if (me.role !== 'admin') {
      toast('This console is for administrators only.');
      return api('POST', '/logout').catch(() => {}).then(() => { me = null; show('signin'); });
    }
    $('#who').textContent = me.name;
    show('shell');
    go('overview');
  }

  function showBootFailure(err) {
    show('signin');
    let panel = $('#sessionRecovery');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'sessionRecovery';
      panel.className = 'glass card';
      const form = $('#loginForm');
      form.parentNode.insertBefore(panel, form);
    }
    panel.hidden = false;
    panel.replaceChildren();
    const message = document.createElement('p');
    message.className = 'muted';
    message.textContent = err && err.status === 401
      ? 'Your session is no longer valid. Please sign in again.'
      : 'The server could not verify your session. This is a connection/server error, not a confirmed logout. Your saved session has not been cleared. Retry without signing in again.';
    panel.append(message);
    if (!err || err.status !== 401) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Retry session check';
      retry.addEventListener('click', boot);
      panel.append(retry);
    }
  }

  async function boot() {
    try {
      const result = await api('GET', '/me');
      me = result.user;
      const recovery = $('#sessionRecovery');
      if (recovery) recovery.remove();
      routeAfterAuth();
    } catch (err) {
      if (err && err.status === 401) me = null;
      showBootFailure(err);
    }
  }

  function showCred(username, pw, title) {
    $('#cred').replaceChildren(el('div', { class: 'glass cred' },
      el('p', { class: 'eyebrow', text: title }),
      el('p', {}, 'Username ', el('b', { text: username })),
      el('p', {}, 'Temporary password ', el('b', { text: pw })),
      el('p', { class: 'muted', text: 'Shown once. Share it privately. The user must change it at first sign-in.' })));
  }

  async function renderOverview() {
    const users = (await api('GET', '/admin/users')).users;
    const events = (await api('GET', '/admin/audit')).events;
    const inbox = (await api('GET','/notifications')).notifications;
    const count = fn => users.filter(fn).length;
    const stats = [
      ['Accounts', users.length],
      ['Teachers', count(u => u.role === 'teacher')],
      ['Students', count(u => u.role === 'student')],
      ['Disabled', count(u => u.disabled)],
      ['Must change password', count(u => u.mustChange)],
    ];
    $('#stats').replaceChildren(...stats.map(([label, value]) =>
      el('div', { class: 'glass stat tilt' }, el('span', { class: 'muted', text: label }), el('b', { text: String(value) }))));
    const rows = events.slice(0, 6).map(ev => el('div', {},
      el('span', { class: 'muted', text: ev.at + '  ' }),
      el('span', { text: `${ev.action} · ${ev.actor || '-'} → ${ev.target || '-'}` })));
    $('#recent').replaceChildren(...(rows.length ? rows : [el('p', { class: 'muted', text: 'No activity yet.' })]));
    $('#adminNotifications').replaceChildren(...(inbox.length?inbox.map(n=>el('div',{},el('b',{text:n.title}),el('p',{text:n.body}),!n.readAt?el('button',{class:'ghost sm',text:'Mark read',on:{click:async()=>{try{await api('POST',`/notifications/${n.id}/read`);await renderOverview();}catch(err){fail(err);}}}}):el('span',{class:'muted',text:'Read'}))):[el('p',{class:'muted',text:'No new notifications.'})]));
  }

  async function resetPw(u) {
    if (!confirm(`Issue a new temporary password for ${u.name}? Their current sessions will end.`)) return;
    try {
      const r = await api('POST', `/admin/users/${encodeURIComponent(u.username)}/reset`);
      showCred(u.username, r.temporaryPassword, 'New temporary password');
      await renderAccounts();
    } catch (err) { fail(err); }
  }

  async function toggle(u) {
    const next = !u.disabled;
    if (next && !confirm(`Disable ${u.name}? They will be signed out immediately.`)) return;
    try {
      await api('POST', `/admin/users/${encodeURIComponent(u.username)}/disable`, { disabled: next });
      toast(next ? 'Account disabled' : 'Account enabled');
      await renderAccounts();
    } catch (err) { fail(err); }
  }

  async function renderAccounts() {
    const users = (await api('GET', '/admin/users')).users;
    $('#userRows').replaceChildren(...users.map(u => {
      const self = u.username === me.username;
      return el('tr', {},
        el('td', { text: u.name }),
        el('td', { text: u.username }),
        el('td', { text: u.role }),
        el('td', { text: u.disabled ? 'Disabled' : u.mustChange ? 'Must change password' : 'Active' }),
        el('td', {},
          el('button', { class: 'ghost sm', disabled: self, text: 'New password', on: { click: () => resetPw(u) } }), ' ',
          el('button', { class: 'ghost sm', disabled: self, text: u.disabled ? 'Enable' : 'Disable', on: { click: () => toggle(u) } })));
    }));
  }

  async function renderAudit() {
    const events = (await api('GET', '/admin/audit')).events;
    const inbox = (await api('GET','/notifications')).notifications;
    $('#auditRows').replaceChildren(...events.map(ev => el('tr', {},
      el('td', { text: ev.at }), el('td', { text: ev.actor || '-' }), el('td', { text: ev.action }),
      el('td', { text: ev.target || '-' }), el('td', { text: ev.ip || '-' }))));
  }

  async function go(view) {
    document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === view));
    for (const v of VIEWS) $('#v-' + v).hidden = v !== view;
    try {
      if (view === 'overview') await renderOverview();
      if (view === 'accounts') await renderAccounts();
      if (view === 'audit') await renderAudit();
      if (view === 'college') await renderCollege();
      if (view === 'profiles') await renderProfiles();
      if (view === 'student-services') await renderStudentServices();
    } catch (err) { fail(err); }
  }

  let mfaState = null;
  function showMfa(r) {
    mfaState = r;
    const enrol = r.mfa === 'enroll';
    $('#mfaTitle').textContent = enrol ? 'Set up two-step sign-in' : 'Enter your code';
    $('#mfaHelp').textContent = enrol
      ? 'Add this key to an authenticator app, then enter the six-digit code it shows.'
      : 'Enter the six-digit code from your authenticator app.';
    $('#mfaKey').hidden = !enrol;
    if (enrol) api('POST', '/login/mfa/setup', { mfaToken: r.mfaToken }).then(s => { $('#mfaKey').textContent = s.secret; }).catch(fail);
    show('mfa');
  }

  $('#adminAiForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form=e.target, button=form.querySelector('button[type="submit"]'), result=$('#adminAiResult');
    if (!form.elements.consent.checked) return toast('Confirm aggregate-data sharing before continuing.');
    button.disabled=true; button.textContent='Analyzing aggregate metrics…';
    result.textContent='Generating an aggregate-only analysis…';
    try {
      const data=await api('POST','/admin/ai/insights',{prompt:form.elements.prompt.value.trim(),consent:true});
      result.replaceChildren(el('p',{text:data.answer}),el('p',{class:'muted',text:data.disclaimer}));
    } catch(err) { result.textContent=err.message; fail(err); }
    finally { button.disabled=false; button.textContent='Generate aggregate insights'; }
  });

  $('#mfaForm').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const r = await api('POST', '/login/mfa', { mfaToken: mfaState.mfaToken, code: e.target.elements.code.value.trim() });
      e.target.reset();
      mfaState = null;
      me = r.user;
      routeAfterAuth();
    } catch (err) {
      if (err.status === 401 && /expired|Sign in again/.test(err.message)) { mfaState = null; show('signin'); }
      toast(err.message);
    }
  });

  $('#mfaCancel').addEventListener('click', () => { mfaState = null; show('signin'); });

  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    try {
      const r = await api('POST', '/login', { username: f.username.value.trim(), password: f.password.value });
      if (r.mfa) return showMfa(r);
      me = r.user;
      e.target.reset();
      routeAfterAuth();
    } catch (err) { fail(err); }
  });

  $('#pwForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    if (f.newPassword.value !== f.repeat.value) return toast('The new passwords do not match');
    try {
      await api('POST', '/change-password', { currentPassword: f.currentPassword.value, newPassword: f.newPassword.value });
      me.mustChange = false;
      e.target.reset();
      toast('Password saved');
      routeAfterAuth();
    } catch (err) { fail(err); }
  });


  async function renderAcademicReport(from='',to=''){
    const query=new URLSearchParams();if(from)query.set('from',from);if(to)query.set('to',to);
    const data=await api('GET',`/reports/academic-summary${query.size?'?'+query.toString():''}`),s=data.summary;
    $('#adminReportSummary').replaceChildren(
      el('p',{},el('b',{text:String(s.students)}),' active students · ',el('b',{text:String(s.classes)}),' classes'),
      el('p',{},'Attendance: ',el('b',{text:s.attendancePercent===null?'No records':`${s.attendancePercent}%`}),` · ${s.attendanceRecords} records · ${s.absentRecords} absent`),
      el('p',{},'Grades: ',el('b',{text:String(s.gradeRecords)}),` records · ${s.publishedGradeRecords} published · average ${s.averageGradePercent===null?'N/A':s.averageGradePercent+'%'}`),
      el('p',{class:'muted',text:`Range: ${data.range.from||'all dates'} to ${data.range.to||'today/latest'}`})
    );
  }
  async function renderCollege(){
    const [departments,terms,calendar,classes]=await Promise.all([api('GET','/admin/departments'),api('GET','/admin/academic-terms'),api('GET','/calendar'),api('GET','/classes')]);
    $('#departmentRows').replaceChildren(...(departments.departments.length?departments.departments.map(d=>el('div',{},el('b',{text:d.code}),` · ${d.name}`)):[el('p',{class:'muted',text:'No departments configured.'})]));
    $('#termRows').replaceChildren(...(terms.terms.length?terms.terms.map(t=>el('div',{},el('b',{text:t.label}),` · ${t.startDate} – ${t.endDate} · ${t.status}`)):[el('p',{class:'muted',text:'No academic terms configured.'})]));
    $('#calendarEvents').replaceChildren(...(calendar.events.length?calendar.events.map(v=>el('div',{},el('b',{text:v.title}),` · ${v.startDate} – ${v.endDate} · ${v.audience}`,v.description?el('p',{text:v.description}):null)):[el('p',{class:'muted',text:'No calendar events.'})]));
    const classOptions=classes.classes.map(c=>el('option',{value:String(c.id),text:`${c.course.code} · ${c.section} · ${c.term}`}));
    const classSelect=$('#adminAnnouncementForm').elements.classId;
    classSelect.replaceChildren(...classOptions.map(o=>o.cloneNode(true)));
    $('#adminTimetableForm').elements.classId.replaceChildren(...classOptions.map(o=>o.cloneNode(true)));
    $('#adminBulkEnrolForm').elements.classId.replaceChildren(...classOptions.map(o=>o.cloneNode(true)));
    $('#adminAnnouncementClassField').hidden=$('#adminAnnouncementForm').elements.audience.value!=='class';
    const reportForm=$('#adminReportForm').elements;await renderAcademicReport(reportForm.from.value,reportForm.to.value);
  }
  async function renderStudentServices(){
    const [gradeReviewRequests,gradeChangeHistory,requests,jobs,apps,eligibilityPolicy,riskSummary,riskReviews,contentReview]=await Promise.all([api('GET','/admin/grade-review-requests'),api('GET','/admin/grade-change-history'),api('GET','/workflows/certificate-requests'),api('GET','/admin/placement/jobs'),api('GET','/admin/placement/applications'),api('GET','/admin/certificate-eligibility-policy'),api('GET','/staff/student-risk'),api('GET','/staff/student-risk/reviews'),api('GET','/admin/course-content/review')]);
    $('#adminGradeReviewRequests').replaceChildren(...(gradeReviewRequests.requests.length?gradeReviewRequests.requests.map(r=>{
      const card=el('article',{class:'glass card'},el('b',{text:`${r.studentName} (${r.username}) · ${r.courseCode} · ${r.gradeTitle}`}),el('p',{text:r.reason}),el('p',{class:'muted',text:`Current mark: ${r.marks}/${r.maxMarks} · Submitted ${r.createdAt}`}));
      const marks=el('input',{type:'number',min:'0',max:String(r.maxMarks),step:'0.01',value:String(r.marks)});
      const note=el('textarea',{rows:'2',maxlength:'500',placeholder:'Document the answer-sheet review and decision (10 characters minimum).'});
      card.append(el('label',{},'Approved marks ',marks),el('label',{},'Decision note ',note),
        el('button',{text:'Approve mark change',on:{click:async()=>{try{await api('POST',`/admin/grade-review-requests/${r.id}/decision`,{decision:'approved',newMarks:Number(marks.value),note:note.value.trim()});toast('Grade review approved and history recorded');await renderStudentServices();}catch(err){fail(err);}}}}),
        el('button',{class:'ghost',text:'Reject review',on:{click:async()=>{try{await api('POST',`/admin/grade-review-requests/${r.id}/decision`,{decision:'rejected',note:note.value.trim()});toast('Grade review rejected with reason');await renderStudentServices();}catch(err){fail(err);}}}}));
      return card;
    }):[el('p',{class:'muted',text:'No published-result reviews are waiting for an administrator.'})]));
    $('#adminGradeChangeHistory').replaceChildren(...(gradeChangeHistory.history.length?gradeChangeHistory.history.map(h=>el('div',{},el('b',{text:`${h.studentUsername} · ${h.gradeTitle}: ${h.oldMarks} → ${h.newMarks}`} ),el('p',{class:'muted',text:`${h.reason} · ${h.createdAt}`}))):[el('p',{class:'muted',text:'No grade changes recorded.'})]));
    const policyForm=$('#certificateEligibilityForm').elements,policy=eligibilityPolicy.policy;
    for(const option of policyForm.appliesTo.options)option.selected=!!policy&&policy.settings.appliesTo.includes(option.value);
    policyForm.minimumAttendancePercent.value=policy&&policy.settings.minimumAttendancePercent!==null?policy.settings.minimumAttendancePercent:'';
    policyForm.minimumPublishedGradePercent.value=policy&&policy.settings.minimumPublishedGradePercent!==null?policy.settings.minimumPublishedGradePercent:'';
    policyForm.requireAllModulesComplete.checked=!!(policy&&policy.settings.requireAllModulesComplete);policyForm.active.checked=!!(policy&&policy.active);
    $('#certificateEligibilityStatus').textContent=policy?`Policy v${policy.version} · ${policy.active?'ACTIVE':'INACTIVE'} · ${policy.settings.appliesTo.join(', ')}`:'No eligibility policy configured. Approvals require a documented manual review.';
    $('#adminCourseContentReview').replaceChildren(...(contentReview.items.length ? contentReview.items.map(item => {
      const card = el('article', { class: 'glass card' },
        el('b', { text: `${item.course.code} · ${item.title}` }),
        el('span', { class: 'muted', text: ` · ${item.contentType} · v${item.currentVersion} · by ${item.authorName}` }),
        item.body ? el('p', { text: item.body.slice(0, 1200) }) : null,
        item.resourceUrl ? el('a', { href: item.resourceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Review HTTPS resource' }) : null,
        item.changeNote ? el('p', { class: 'muted', text: `Change note: ${item.changeNote}` }) : null);
      const note = el('textarea', { maxlength: '500', rows: '2', placeholder: 'Review note (required when rejecting)' });
      card.append(note,
        el('button', { text: 'Approve and publish', on: { click: async () => { try { await api('POST', `/admin/course-content/${item.id}/decision`, { decision: 'approved', note: note.value.trim() }); toast('Course content approved and published'); await renderStudentServices(); } catch (err) { fail(err); } } } }),
        el('button', { class: 'ghost', text: 'Reject with reason', on: { click: async () => { try { await api('POST', `/admin/course-content/${item.id}/decision`, { decision: 'rejected', note: note.value.trim() }); toast('Course content revision rejected'); await renderStudentServices(); } catch (err) { fail(err); } } } }));
      return card;
    }) : [el('p', { class: 'muted', text: 'No course content revisions are waiting for review.' })]));
    $('#adminCertificateRequests').replaceChildren(...(requests.requests.length?requests.requests.map(r=>{
      const card=el('article',{class:'glass card'},el('b',{text:`${r.studentName} · ${r.certificateType}`}),el('p',{text:r.reason||'No additional reason'}),el('span',{class:'tag',text:r.status}));
      if(r.eligibility.configured){card.append(el('p',{class:'muted',text:`Eligibility: ${r.eligibility.eligible?'PASSED':'NOT MET'} · ${r.eligibility.criteria.map(c=>`${c.name}: ${c.actual===null?'no records':c.actual+'%'} / required ${c.required}%`).join(' · ')}`}));}
      else card.append(el('p',{class:'muted',text:r.eligibility.reason}));
      if(r.status==='pending'){
        const note=el('textarea',{maxlength:'500',rows:'2',placeholder:r.eligibility.configured?'Decision note (optional)':'Required manual eligibility review note (20+ characters)'});
        const approve=el('button',{text:'Approve and issue signed PDF',disabled:r.eligibility.configured&&!r.eligibility.eligible,on:{click:async()=>{try{if(!r.eligibility.configured&&note.value.trim().length<20)throw new Error('Enter a manual eligibility review note of at least 20 characters');await api('POST',`/certificate-requests/${r.id}/decision`,{status:'approved',note:note.value.trim()});toast('Certificate approved and issued');await renderStudentServices();}catch(err){fail(err);}}}});
        card.append(note,approve,el('button',{class:'ghost',text:'Reject',on:{click:async()=>{try{await api('POST',`/certificate-requests/${r.id}/decision`,{status:'rejected',note:note.value.trim()});toast('Certificate request rejected');await renderStudentServices();}catch(err){fail(err);}}}}));
      }else card.append(el('p',{class:'muted',text:r.decisionNote||'Decision recorded'}));
      return card;
    }):[el('p',{class:'muted',text:'No certificate requests.'})]));
    $('#adminStudentRisk').replaceChildren(...(riskSummary.students.length?riskSummary.students.map(s=>{
      const card=el('article',{class:'glass card'},el('b',{text:`${s.student.name} · ${s.courseCode} · ${s.courseTitle}`}),el('span',{class:'tag',text:`${s.band.toUpperCase()} support priority · ${s.score}/100`}),el('p',{class:'muted',text:`Attendance ${s.metrics.attendance.percent===null?'n/a':s.metrics.attendance.percent+'%'} · Modules ${s.metrics.modules.percent===null?'n/a':s.metrics.modules.percent+'%'} · Overdue ${s.metrics.overdueAssignments} · Grade ${s.metrics.publishedGradeAverage===null?'n/a':s.metrics.publishedGradeAverage+'%'}`}));
      for(const flag of s.flags)card.append(el('p',{class:'muted',text:flag.code.replaceAll('_',' ')}));
      const outcome=el('select',{},...['contacted','support_planned','monitoring','resolved','unable_to_reach'].map(v=>el('option',{value:v,text:v.replaceAll('_',' ')})));const note=el('textarea',{rows:'2',maxlength:'1000',placeholder:'Document evidence and agreed support action'});
      card.append(el('label',{},'Support outcome ',outcome),el('label',{},'Review note ',note),el('button',{class:'ghost sm',text:'Save support review',on:{click:async()=>{try{await api('POST',`/staff/student-risk/${s.student.id}/${s.classId}/review`,{outcome:outcome.value,note:note.value});toast('Support review saved');note.value='';}catch(err){fail(err);}}}}));return card;
    }):[el('p',{class:'muted',text:'No student risk indicators available.'})]));
    $('#adminRiskReviews').replaceChildren(...(riskReviews.reviews.length?riskReviews.reviews.map(r=>el('div',{},el('b',{text:`${r.studentName} · ${r.outcome.replaceAll('_',' ')}`}),el('p',{class:'muted',text:r.note}),el('span',{class:'muted',text:`Class ${r.classId} · ${r.reviewedBy} · ${r.createdAt}`}))):[el('p',{class:'muted',text:'No support reviews recorded yet.'})]));
    $('#adminPlacementJobs').replaceChildren(...(jobs.jobs.length?jobs.jobs.map(j=>{const card=el('div',{class:'glass card'},el('b',{text:`${j.title} · ${j.company}`}),el('span',{class:'muted',text:` · ${j.status} · ${j.applications} applications${j.closesAt?' · closes '+j.closesAt:''}`}));const result=el('div',{class:'list'});card.append(el('button',{class:'ghost sm',text:'Review resume skill matches',on:{click:async()=>{try{const data=await api('GET',`/admin/placement/jobs/${j.id}/resume-matches`);result.replaceChildren(el('p',{class:'muted',text:'Advisory skill overlap only. This does not shortlist or reject candidates.'}),...(data.matches.length?data.matches.map(m=>el('div',{},el('b',{text:`${m.student.name} · ${m.matchPercent===null?'No scored resume':m.matchPercent+'% skill overlap'}`}),el('p',{class:'muted',text:`${m.resume.filename||m.resume.status} · ${m.applicationStatus}`} ),el('p',{text:m.matchedSkills.length?`Matched: ${m.matchedSkills.join(', ')}`:'No exact required-skill matches'}),m.missingSkills.length?el('p',{class:'muted',text:`Not found: ${m.missingSkills.join(', ')}`}):null)): [el('p',{class:'muted',text:'No applications yet.'})]));}catch(err){fail(err);}}}}),result);return card;}):[el('p',{class:'muted',text:'No placement opportunities created.'})]));
    $('#adminPlacementApplications').replaceChildren(...(apps.applications.length?apps.applications.map(a=>{
      const card=el('article',{class:'glass card'},el('b',{text:`${a.studentName} · ${a.jobTitle} (${a.company})`}),el('p',{class:'muted',text:`${a.status} · ${a.appliedAt}`}),el('p',{text:a.coverNote||''}));
      if(a.resumeId){card.append(el('button',{class:'ghost sm',text:`Open private resume · ${a.resumeFilename||'PDF/DOCX'}`,on:{click:async()=>{try{const r=await api('GET',`/admin/placement/applications/${a.id}/resume`);const details=el('details',{},el('summary',{text:'Parsed resume text'}),el('pre',{text:JSON.stringify(r.parsedProfile,null,2)+'\n\n'+r.parsedText}));card.append(el('a',{href:r.url,target:'_blank',rel:'noopener noreferrer',text:'Open original private file (60 seconds)'}),details);}catch(err){fail(err);}}}}));}
      else if(a.resumeUrl)card.append(el('a',{href:a.resumeUrl,target:'_blank',rel:'noopener noreferrer',text:'Open external resume link'}));
      else card.append(el('p',{class:'muted',text:'No resume attached'}));
      const scores={};for(const [key,label] of [['technical','Technical'],['communication','Communication'],['problemSolving','Problem solving'],['roleFit','Role fit']]){const input=el('input',{type:'number',min:'0',max:'5',step:'1',value:'3',required:true});scores[key]=input;card.append(el('label',{},`${label} (0–5) `,input));}
      const recommendation=el('select',{},...['strong_yes','yes','hold','no'].map(v=>el('option',{value:v,text:v.replace('_',' ')})));const notes=el('textarea',{maxlength:'2000',rows:'2',placeholder:'Evidence-based interview notes'});
      card.append(el('label',{},'Recommendation ',recommendation),el('label',{},'Evaluation notes ',notes),el('button',{text:'Save structured interview evaluation',on:{click:async()=>{try{const values={};for(const [k,input] of Object.entries(scores)){if(input.value==='')throw new Error('Complete all four competency scores');values[k]=Number(input.value);}await api('POST',`/admin/placement/applications/${a.id}/evaluation`,{scores:values,recommendation:recommendation.value,notes:notes.value});toast('Structured interview evaluation saved');}catch(err){fail(err);}}}}));
      card.append(el('label',{},'Update application status ',el('select',{id:`application-status-${a.id}`},...['shortlisted','interview','selected','rejected','withdrawn'].map(v=>el('option',{value:v,text:v,selected:a.status===v})))),el('button',{text:'Save status',on:{click:async()=>{try{const status=$(`#application-status-${a.id}`).value;await api('POST',`/admin/placement/applications/${a.id}/status`,{status,note:'Updated by placement administration'});toast('Application status updated');await renderStudentServices();}catch(err){fail(err);}}}}));
      return card;
    }):[el('p',{class:'muted',text:'No placement applications yet.'})]));
  }
  $('#certificateEligibilityForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;const payload={appliesTo:Array.from(f.appliesTo.selectedOptions).map(o=>o.value),minimumAttendancePercent:f.minimumAttendancePercent.value===''?null:Number(f.minimumAttendancePercent.value),minimumPublishedGradePercent:f.minimumPublishedGradePercent.value===''?null:Number(f.minimumPublishedGradePercent.value),requireAllModulesComplete:f.requireAllModulesComplete.checked,active:f.active.checked};
    try{await api('PUT','/admin/certificate-eligibility-policy',payload);toast('College certificate eligibility policy saved');await renderStudentServices();}catch(err){fail(err);}
  });

  $('#placementJobForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;
    try{await api('POST','/admin/placement/jobs',{title:f.title.value.trim(),company:f.company.value.trim(),location:f.location.value.trim(),employmentType:f.employmentType.value,description:f.description.value.trim(),eligibility:f.eligibility.value.trim(),skills:f.skills.value.trim(),applicationUrl:f.applicationUrl.value.trim(),closesAt:f.closesAt.value,status:f.status.value});e.target.reset();toast('Placement opportunity saved');await renderStudentServices();}
    catch(err){fail(err);}
  });

  async function renderProfiles(){
    const [{profiles},{departments}]=await Promise.all([api('GET','/admin/profiles'),api('GET','/admin/departments')]);
    const dept=$('#academicProfileForm').elements.departmentId;
    dept.replaceChildren(el('option',{value:'',text:'Unassigned'}),...departments.map(d=>el('option',{value:String(d.id),text:`${d.code} · ${d.name}`}))); 
    $('#profileRows').replaceChildren(...(profiles.length?profiles.map(p=>el('tr',{},el('td',{text:p.name}),el('td',{text:p.username}),el('td',{text:p.role}),el('td',{text:p.rollNo||'—'}),el('td',{text:p.department||'—'}),el('td',{text:p.semester==null?'—':String(p.semester)}),el('td',{text:p.email||'—'}),el('td',{text:p.phone||'—'}))):[el('tr',{},el('td',{colspan:'8',class:'muted',text:'No academic profiles yet.'}))]));
  }

  $('#academicProfileForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;
    const body={rollNo:f.rollNo.value.trim(),departmentId:f.departmentId.value||null,program:f.program.value.trim(),semester:f.semester.value||null,section:f.section.value.trim(),designation:f.designation.value.trim(),guardianName:f.guardianName.value.trim(),guardianPhone:f.guardianPhone.value.trim()};
    try{await api('PUT',`/admin/profiles/${encodeURIComponent(f.username.value.trim())}`,body);toast('Academic profile saved');await renderProfiles();}
    catch(err){fail(err);}
  });

  let bulkEnrolPreviewState=null;
  $('#adminTimetableForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;
    try{const r=await api('PATCH',`/admin/classes/${encodeURIComponent(f.classId.value)}/timetable`,{day:f.day.value,time:f.time.value.trim(),room:f.room.value.trim(),...(f.teacherUsername.value.trim()?{teacherUsername:f.teacherUsername.value.trim()}: {})});toast(`Timetable updated for ${r.class.course.code} · ${r.class.section}`);}
    catch(err){fail(err);}
  });
  const bulkEnrolPayload=()=>{const f=$('#adminBulkEnrolForm').elements;return {classId:f.classId.value,usernames:f.usernames.value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean)};};
  $('#bulkEnrolPreview').addEventListener('click',async()=>{
    const p=bulkEnrolPayload();if(!p.usernames.length)return toast('Enter at least one student username.');
    const report=$('#bulkEnrolReport'),commit=$('#bulkEnrolCommit');commit.disabled=true;bulkEnrolPreviewState=null;
    try{const r=await api('POST',`/admin/classes/${encodeURIComponent(p.classId)}/enrolments/bulk`,{usernames:p.usernames});bulkEnrolPreviewState={...p,canCommit:r.canCommit};report.replaceChildren(el('p',{text:`${r.validCount} valid · ${r.invalidCount} issue(s)`}),...(r.issues||[]).map(i=>el('p',{class:'muted',text:`${i.username||'Allocation'}: ${i.reason}`})));commit.disabled=!r.canCommit;}
    catch(err){report.textContent=err.message;fail(err);}
  });
  $('#bulkEnrolCommit').addEventListener('click',async()=>{
    if(!bulkEnrolPreviewState?.canCommit)return toast('Run a successful preview first.');
    const p=bulkEnrolPreviewState;$('#bulkEnrolCommit').disabled=true;
    try{const r=await api('POST',`/admin/classes/${encodeURIComponent(p.classId)}/enrolments/bulk`,{usernames:p.usernames,commit:true});$('#bulkEnrolReport').textContent=`Successfully allocated ${r.enrolledCount} students.`;bulkEnrolPreviewState=null;toast('Bulk allocation completed');}
    catch(err){$('#bulkEnrolReport').textContent=err.message;fail(err);}
  });

  $('#adminReportForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.target.elements;try{await renderAcademicReport(f.from.value,f.to.value);}catch(err){fail(err);}});

  $('#departmentForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.target.elements;try{await api('POST','/admin/departments',{code:f.code.value.trim(),name:f.name.value.trim()});e.target.reset();toast('Department created');await renderCollege();}catch(err){fail(err);}});
  $('#termForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.target.elements;try{await api('POST','/admin/academic-terms',{label:f.label.value.trim(),startDate:f.startDate.value,endDate:f.endDate.value,status:f.status.value});e.target.reset();toast('Academic term created');await renderCollege();}catch(err){fail(err);}});

  $('#adminAnnouncementForm').elements.audience.addEventListener('change',e=>{ $('#adminAnnouncementClassField').hidden=e.target.value!=='class'; });
  $('#adminAnnouncementForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;const audience=f.audience.value;
    try{await api('POST','/announcements',{audience,classId:audience==='class'?Number(f.classId.value):null,title:f.title.value.trim(),body:f.body.value.trim()});e.target.reset();$('#adminAnnouncementClassField').hidden=true;toast('Announcement published');}
    catch(err){fail(err);}
  });

  $('#calendarForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.target.elements;try{await api('POST','/calendar',{title:f.title.value.trim(),description:f.description.value.trim(),startDate:f.startDate.value,endDate:f.endDate.value,audience:f.audience.value});e.target.reset();toast('Calendar event created');}catch(err){fail(err);}});

  let previewedImportCsv = null;
  const importCsv = $('#bulkImportCsv');
  const importCommit = $('#bulkImportCommit');
  const importReport = $('#bulkImportReport');
  const importCredentials = $('#bulkImportCredentials');
  function invalidateImportPreview() {
    previewedImportCsv = null;
    importCommit.disabled = true;
    importCredentials.replaceChildren();
  }
  importCsv.addEventListener('input', invalidateImportPreview);
  $('#bulkImportPreview').addEventListener('click', async () => {
    invalidateImportPreview();
    importReport.replaceChildren();
    try {
      const csv = importCsv.value;
      const r = await api('POST', '/admin/import/preview', { csv });
      const summary = el('p', { text: `${r.total} rows · ${r.validCount} valid · ${r.invalidCount} validation issues` });
      const issues = r.issues.map(x => el('li', { text: `Line ${x.line} · ${x.field}: ${x.message}` }));
      importReport.replaceChildren(summary, ...(issues.length ? [el('ul', {}, ...issues)] : [el('p', { class: 'muted', text: 'All rows passed validation. No accounts have been created yet.' })]));
      if (r.canCommit) { previewedImportCsv = csv; importCommit.disabled = false; }
    } catch (err) { fail(err); }
  });
  importCommit.addEventListener('click', async () => {
    if (previewedImportCsv === null || previewedImportCsv !== importCsv.value) return toast('Validate the current CSV before importing');
    if (!confirm('Create all accounts in this CSV? This action cannot be undone from this screen.')) return;
    importCommit.disabled = true;
    try {
      const r = await api('POST', '/admin/import/commit', { csv: previewedImportCsv });
      previewedImportCsv = null;
      importCsv.value = '';
      importReport.replaceChildren(el('p', { text: `${r.createdCount} accounts created successfully.` }));
      importCredentials.replaceChildren(
        el('p', { class: 'muted', text: 'Temporary credentials are displayed once. Copy or securely distribute them now; do not send this list in a public channel.' }),
        ...r.accounts.map(a => el('div', { class: 'glass card' },
          el('b', { text: `${a.name} · ${a.role}` }),
          el('p', { text: `Username: ${a.username}` }),
          el('p', { text: `Temporary password: ${a.temporaryPassword}` }))));
      toast('Bulk account import completed');
      await renderAccounts();
    } catch (err) { fail(err); }
  });

  $('#createForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    try {
      const r = await api('POST', '/admin/users', { name: f.name.value.trim(), role: f.role.value });
      e.target.reset();
      showCred(r.user.username, r.temporaryPassword, `Created ${r.user.name} (${r.user.role})`);
      await renderAccounts();
    } catch (err) { fail(err); }
  });

  document.addEventListener('click', e => {
    const v = e.target.closest('[data-view]');
    if (v) return go(v.dataset.view);
    if (e.target.closest('[data-logout]')) {
      api('POST', '/logout').catch(() => {}).finally(() => { me = null; show('signin'); });
    }
  });

  document.addEventListener('pointermove', e => {
    const c = e.target.closest && e.target.closest('.tilt');
    if (!c) return;
    const r = c.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
    c.style.transform = `perspective(800px) rotateX(${(-y * 8).toFixed(2)}deg) rotateY(${(x * 8).toFixed(2)}deg)`;
  });
  document.addEventListener('pointerout', e => {
    const c = e.target.closest && e.target.closest('.tilt');
    if (c && !c.contains(e.relatedTarget)) c.style.transform = '';
  });

  boot();
})();
