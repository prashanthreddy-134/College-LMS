(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  let me = null, dash = [], current = null, extensionRequests = [], doubtStream = null, doubtStreamClassId = null, doubtUnreadByClass = new Map();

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
    toast.t = setTimeout(() => t.classList.remove('on'), 4000);
  }
  function show(id) { for (const s of ['signin', 'changePw', 'shell']) $('#' + s).hidden = s !== id; }
  function fail(err) {
    if (err.status === 401) { me = null; show('signin'); }
    toast(err.message);
  }
  function setView(v) { $('#v-overview').hidden = v !== 'overview'; $('#v-class').hidden = v !== 'class'; }

  function routeAfterAuth() {
    if (me.mustChange) return show('changePw');
    if (me.role !== 'student') {
      toast('This console is for students. Staff use the admin or teacher console.');
      return api('POST', '/logout').catch(() => {}).then(() => { me = null; show('signin'); });
    }
    $('#who').textContent = me.name;
    show('shell');
    overview();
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

  function classCard(c) {
    const pct = c.modules.total ? Math.round(c.modules.done / c.modules.total * 100) : 0;
    const fill = el('span', { class: 'fill' });
    fill.style.width = pct + '%';
    return el('article', { class: 'glass card tilt' },
      el('span', { class: 'tag', text: `${c.course.code} · Section ${c.section}` }),
      el('h3', { text: c.course.title }),
      el('p', { class: 'muted', text: `${c.teacher} · ${c.day} ${c.time} · Room ${c.room}` }),
      doubtUnreadByClass.get(c.id) ? el('span',{class:'tag',text:`${doubtUnreadByClass.get(c.id)} unread replies`}) : null,
      el('div', { class: 'bar' }, fill),
      el('p', { class: 'muted', text: `${c.modules.done} of ${c.modules.total} modules done` }),
      el('button', { text: 'Open class', on: { click: () => openClass(c.id) } }));
  }

  async function overview() {
    setView('overview');
    loadTimetable().catch(fail);
    try {
      const [dashboard,unread]=await Promise.all([api('GET','/student/dashboard'),api('GET','/doubts/unread')]);
      dash=dashboard.classes;doubtUnreadByClass=new Map((unread.unreadByClass||[]).map(x=>[x.classId,x.unreadMessages]));
      updateAiCourses();
      const total = dash.reduce((n, c) => n + c.modules.total, 0);
      const done = dash.reduce((n, c) => n + c.modules.done, 0);
      $('#stats').replaceChildren(...[['My classes', dash.length], ['Modules completed', `${done} of ${total}`]].map(([label, value]) =>
        el('div', { class: 'glass stat tilt' }, el('span', { class: 'muted', text: label }), el('b', { text: String(value) }))));
      $('#classCards').replaceChildren(...(dash.length ? dash.map(classCard) : [
        el('p', { class: 'muted', text: 'You are not enrolled in any classes yet. Your teacher adds you.' }),
      ]));
      await loadStudentExtras();
    } catch (err) { fail(err); }
  }


  async function loadStudentExtras() {
    const [grades, gradeReviews, announcements, notifications, calendar, profile, experience, preferences, placement, placementJobs, placementApplications, currentResume, riskSummary] = await Promise.all([
      api('GET','/grades'), api('GET','/my/grade-review-requests'), api('GET','/announcements'), api('GET','/notifications'), api('GET','/calendar'), api('GET','/profile'),
      api('GET','/student/experience'), api('GET','/student/notification-preferences'), api('GET','/student/placement-profile'),
      api('GET','/placement/jobs'), api('GET','/student/placement-applications'), api('GET','/student/resumes/current'), api('GET','/student/risk-summary'),
    ]);
    const reviewByGrade=new Map(gradeReviews.requests.map(r=>[r.gradeId,r]));
    $('#studentGrades').replaceChildren(...(grades.grades.length ? grades.grades.map(g => {
      const card=el('article',{class:'glass card'},el('b',{text:g.title}),el('span',{class:'muted',text:` · ${g.courseCode} · ${g.category} · ${g.marks}/${g.maxMarks}`}));
      const review=reviewByGrade.get(g.id);
      if(review){card.append(el('span',{class:'tag',text:`Review ${review.status}`}),review.decisionNote?el('p',{class:'muted',text:review.decisionNote}):null);}
      else {
        const reason=el('textarea',{rows:'2',maxlength:'1000',placeholder:'Explain why this published result should be checked (15 characters minimum).'});
        card.append(reason,el('button',{class:'ghost sm',text:'Request result review',on:{click:async()=>{try{await api('POST',`/grades/${g.id}/review-requests`,{reason:reason.value.trim()});toast('Result review request submitted');await loadStudentExtras();}catch(err){fail(err);}}}}));
      }
      return card;
    }) : [el('p',{class:'muted',text:'No published results yet.'})]));
    const riskLabels={attendance_below_threshold:'Attendance below the configured threshold',overdue_assignments:'Overdue assignments',low_published_grade_average:'Low published-grade average',low_module_completion:'Low module completion',attendance_declining_trend:'Attendance has declined recently',published_grades_declining_trend:'Recent published grades have declined'};
    $('#studentRiskSummary').replaceChildren(...(riskSummary.indicators.length?riskSummary.indicators.map(r=>el('article',{class:'glass card'},el('b',{text:`${r.courseCode} · ${r.courseTitle}`}),el('span',{class:'tag',text:`${r.band.toUpperCase()} support priority · ${r.score}/100`}),el('p',{class:'muted',text:`Attendance ${r.metrics.attendance.percent===null?'not recorded':r.metrics.attendance.percent+'%'} · Modules ${r.metrics.modules.percent===null?'not available':r.metrics.modules.percent+'%'} · Overdue assignments ${r.metrics.overdueAssignments} · Published grade average ${r.metrics.publishedGradeAverage===null?'not available':r.metrics.publishedGradeAverage+'%'}`} ),...(r.flags.length?r.flags.map(f=>el('p',{class:'muted',text:riskLabels[f.code]||f.code} )):[el('p',{class:'muted',text:'No current support flags.'})]))):[el('p',{class:'muted',text:'No enrolled-class indicators are available yet.'})]));
    $('#studentAnnouncements').replaceChildren(...(announcements.announcements.length ? announcements.announcements.map(a=>el('article',{},el('b',{text:a.title}),el('p',{text:a.body}),el('span',{class:'muted',text:`${a.createdBy} · ${a.createdAt}`}))) : [el('p',{class:'muted',text:'No announcements.'})]));
    $('#studentNotifications').replaceChildren(...(notifications.notifications.length ? notifications.notifications.map(n=>el('div',{},el('b',{text:n.title}),el('p',{text:n.body}),!n.readAt?el('button',{class:'ghost sm',text:'Mark read',on:{click:async()=>{await api('POST',`/notifications/${n.id}/read`);await loadStudentExtras();}}}):el('span',{class:'muted',text:'Read'}))) : [el('p',{class:'muted',text:'You are all caught up.'})]));
    $('#studentCalendar').replaceChildren(...(calendar.events.length ? calendar.events.map(e=>el('div',{},el('b',{text:e.title}),el('p',{text:e.description}),el('span',{class:'muted',text:`${e.startDate} – ${e.endDate}`}))) : [el('p',{class:'muted',text:'No upcoming academic events.'})]));
    $('#studentProfileForm').elements.email.value=profile.profile.email||''; $('#studentProfileForm').elements.phone.value=profile.profile.phone||'';
    $('#studentExperience').replaceChildren(el('h3',{text:`Level ${experience.level} · ${experience.xp} XP`}),el('p',{class:'muted',text:`Learning streak: ${experience.streak} day(s) · ${experience.xp} / ${experience.nextLevelXp} XP toward next level`}),el('p',{class:'muted',text:`Modules ${experience.stats.modules} · Quizzes ${experience.stats.quizzes} · Assignments ${experience.stats.assignments} · Attendance ${experience.stats.attendance} · Doubts ${experience.stats.doubts}`} ),...(experience.badges.length?experience.badges.map(b=>el('span',{class:'tag',text:`${b.title} — ${b.description}`})):[el('p',{class:'muted',text:'Complete learning activities to unlock achievement badges.'})]));
    const pf=$('#notificationPreferencesForm').elements;for(const [k,v] of Object.entries(preferences.preferences)){const name=k[0].toLowerCase()+k.slice(1);if(pf[name])pf[name].checked=v;}
    const pp=$('#placementProfileForm').elements;pp.targetRole.value=placement.profile.target_role||'';pp.targetSector.value=placement.profile.target_sector||'';pp.skills.value=placement.profile.skills||'';pp.resumeUrl.value=placement.profile.resume_url||'';
    const resumeBox=$('#studentResumeStatus');
    if(currentResume.resume){const r=currentResume.resume;resumeBox.replaceChildren(el('b',{text:`Current resume · v${r.version_number}`}),el('p',{class:'muted',text:`${r.original_filename} · ${r.status} · ${r.mime_type} · ${r.size_bytes} bytes`}),el('button',{class:'ghost sm',text:'Remove resume',on:{click:async()=>{try{await api('POST',`/student/resumes/${r.id}/delete`,{});toast('Resume removed from your active profile');await loadStudentExtras();}catch(err){fail(err);}}}}));}
    else resumeBox.replaceChildren(el('p',{class:'muted',text:'No private resume uploaded. You can still use an HTTPS resume link in your placement profile.'}));
    $('#placementJobs').replaceChildren(...(placementJobs.jobs.length ? placementJobs.jobs.map(j=>el('article',{class:'glass card'},
      el('span',{class:'tag',text:j.company}),el('h3',{text:j.title}),el('p',{class:'muted',text:`${j.location} · ${j.employmentType}`}),
      el('p',{text:j.description}),j.eligibility?el('p',{class:'muted',text:`Eligibility: ${j.eligibility}`}):null,j.skills?el('p',{class:'muted',text:`Skills: ${j.skills}`}):null,
      j.closesAt?el('p',{class:'muted',text:`Apply by ${j.closesAt}`}):null,
      j.applicationStatus?el('span',{class:'tag',text:`Application: ${j.applicationStatus}`}):el('button',{text:'Apply',on:{click:async()=>{const payload={};if(currentResume.resume&&currentResume.resume.status==='ready')payload.resumeId=currentResume.resume.id;else if(placement.profile.resume_url)payload.resumeUrl=placement.profile.resume_url;else{toast('Upload a private PDF/DOCX resume or add an HTTPS resume link first.');return;}try{await api('POST',`/placement/jobs/${j.id}/apply`,payload);toast('Application submitted');await loadStudentExtras();}catch(err){fail(err);}}}})
    )):[el('p',{class:'muted',text:'No placement opportunities are currently published.'})]));
    $('#placementApplications').replaceChildren(...(placementApplications.applications.length?placementApplications.applications.map(a=>el('div',{},el('b',{text:`${a.title} · ${a.company}`}),el('p',{class:'muted',text:`${a.status}${a.statusNote?' · '+a.statusNote:''} · Applied ${a.appliedAt}`}))):[el('p',{class:'muted',text:'You have not applied to any placement opportunities yet.'})]));
    const att = await api('GET', '/student/attendance');
    const insights = [];
    for (const c of dash) {
      const pct = c.modules.total ? Math.round(c.modules.done / c.modules.total * 100) : 0;
      const a = att.classes.find(x => x.classId === c.id);
      const card = el('article', { class: 'glass card' },
        el('h3', { text: `${c.course.code} · ${c.course.title}` }),
        el('p', { class: 'muted', text: `Module progress: ${c.modules.done}/${c.modules.total} (${pct}%)` }));
      const bar = el('div', { class: 'bar' }); const fill = el('span', { class: 'fill' }); fill.style.width = `${pct}%`; bar.append(fill); card.append(bar);
      if (a && a.total) card.append(el('p', { class: a.eligible ? 'muted' : 'warning', text: `Attendance: ${a.percent}% · ${a.present} present · ${a.late} late · ${a.absent} absent` }));
      else card.append(el('p', { class: 'muted', text: 'Attendance not recorded yet.' }));
      if (a && !a.eligible) card.append(el('p', { class: 'warning', text: `Shortage alert: below the ${att.minAttendance}% attendance requirement. Contact your teacher promptly.` }));
      insights.push(card);
    }
    $('#studentInsights').replaceChildren(...(insights.length ? insights : [el('p', { class: 'muted', text: 'Insights will appear after you are enrolled in classes.' })]));
    await loadStudentPortalExtras();
  }

  async function loadStudentPortalExtras() {
    const [analytics, appeals, requests, certificates] = await Promise.all([
      api('GET','/student/analytics'), api('GET','/student/attendance-appeals'),
      api('GET','/student/certificate-requests'), api('GET','/student/certificates'),
    ]);
    $('#studentAnalytics').replaceChildren(...(analytics.subjects.length ? analytics.subjects.map(s => el('article',{class:'glass card'},
      el('h3',{text:`${s.code} · ${s.title}`}),
      el('p',{class:'muted',text:`Modules: ${s.modules.completed}/${s.modules.total} (${s.modules.percent}%)`}),
      el('p',{class:'muted',text:`Attendance: ${s.attendance.percent===null?'Not recorded':s.attendance.percent+'%'} · ${s.attendance.attended}/${s.attendance.total}`}),
      el('p',{class:'muted',text:`Assignments submitted: ${s.submissions}`}))) : [el('p',{class:'muted',text:'Subject analytics will appear after enrolment and activity.'})]));
    const appealSelect=$('#appealClass'), previous=appealSelect.value;
    appealSelect.replaceChildren(...dash.map(c=>el('option',{value:String(c.id),text:`${c.course.code} · ${c.course.title}`})));
    if(dash.some(c=>String(c.id)===previous)) appealSelect.value=previous;
    $('#attendanceAppeals').replaceChildren(...(appeals.appeals.length ? appeals.appeals.map(a=>el('div',{},
      el('b',{text:`${a.code} · ${a.session_date}`}),el('p',{class:'muted',text:`${a.status} · ${a.reason}`}),a.decision_note?el('p',{text:a.decision_note}):null)) : [el('p',{class:'muted',text:'No attendance correction requests.'})]));
    $('#certificateRequests').replaceChildren(...(requests.requests.length ? requests.requests.map(r=>el('div',{},
      el('b',{text:r.certificate_type}),el('span',{class:'muted',text:` · ${r.status} · ${r.created_at}`}),r.decision_note?el('p',{text:r.decision_note}):null)) : [el('p',{class:'muted',text:'No certificate requests.'})]));
    $('#studentCertificates').replaceChildren(...(certificates.certificates.length ? certificates.certificates.map(c=>el('div',{},
      el('b',{text:c.title}),el('p',{class:'muted',text:`${c.certificate_type} · Issued ${c.issued_at} · Verification ${c.verification_code}`}),
      el('a',{href:`/api/student/certificates/${c.id}/download`,target:'_blank',rel:'noopener noreferrer',text:'Download PDF certificate'}),el('a',{href:`/api/certificates/verify/${c.verification_code}`,target:'_blank',rel:'noopener noreferrer',text:'Verify certificate'}))) : [el('p',{class:'muted',text:'No certificates issued yet.'})]));
  }

  $('#attendanceAppealForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;
    try{await api('POST','/student/attendance-appeals',{classId:Number(f.classId.value),sessionDate:f.sessionDate.value,reason:f.reason.value.trim()});e.target.reset();toast('Attendance review request submitted');await loadStudentPortalExtras();}
    catch(err){fail(err);}
  });
  $('#certificateRequestForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;
    try{await api('POST','/student/certificate-requests',{type:f.type.value,reason:f.reason.value.trim()});e.target.reset();toast('Certificate request submitted');await loadStudentPortalExtras();}
    catch(err){fail(err);}
  });

  function base64UrlBytes(value) { const padded=value.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((value.length+3)%4); return Uint8Array.from(atob(padded),c=>c.charCodeAt(0)); }
  async function enableBrowserPush() {
    if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)) throw new Error('This browser does not support push notifications');
    if(location.protocol!=='https:'&&location.hostname!=='localhost') throw new Error('Browser push requires HTTPS');
    const key=await api('GET','/student/push/public-key');
    const permission=await Notification.requestPermission(); if(permission!=='granted') throw new Error('Notification permission was not granted');
    const registration=await navigator.serviceWorker.register('/student/sw.js',{scope:'/student/'});
    let subscription=await registration.pushManager.getSubscription();
    const desiredKey=base64UrlBytes(key.publicKey);
    if(subscription&&subscription.options&&subscription.options.applicationServerKey){
      const existingKey=new Uint8Array(subscription.options.applicationServerKey);
      const same=existingKey.length===desiredKey.length&&existingKey.every((value,index)=>value===desiredKey[index]);
      if(!same){await subscription.unsubscribe();subscription=null;}
    }
    if(!subscription) subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:desiredKey});
    await api('POST','/student/push/subscription',{subscription:subscription.toJSON()});
  }
  async function disableBrowserPush() {
    if(!('serviceWorker' in navigator)) return;
    const registration=await navigator.serviceWorker.getRegistration('/student/');
    const subscription=registration&&await registration.pushManager.getSubscription();
    if(subscription){await api('DELETE','/student/push/subscription',{endpoint:subscription.endpoint});await subscription.unsubscribe();}
  }
  $('#notificationPreferencesForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;const payload={};for(const k of ['inApp','email','webPush','assignmentReminders','examReminders','attendanceAlerts','teacherReplies'])payload[k]=f[k].checked;
    try{if(payload.webPush) await enableBrowserPush(); else await disableBrowserPush(); await api('PUT','/student/notification-preferences',payload);toast('Notification preferences saved');}catch(err){f.webPush.checked=false;fail(err);}
  });
  $('#placementProfileForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;
    try{await api('PUT','/student/placement-profile',{targetRole:f.targetRole.value,targetSector:f.targetSector.value,skills:f.skills.value,resumeUrl:f.resumeUrl.value});toast('Placement profile saved');}catch(err){fail(err);}
  });
  $('#placementResumeForm').addEventListener('submit',async e=>{
    e.preventDefault();const file=e.target.elements.file.files[0];if(!file||file.size>8*1024*1024||!(/\.(pdf|docx)$/i.test(file.name))){toast('Choose a PDF or DOCX resume no larger than 8 MB');return;}
    const mime=file.type||({pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}[file.name.split('.').pop().toLowerCase()]);
    try{const {upload}=await api('POST','/student/resumes/uploads',{filename:file.name,mimeType:mime,sizeBytes:file.size});const put=await fetch(upload.url,{method:'PUT',headers:upload.requiredHeaders,body:file,mode:'cors',credentials:'omit',redirect:'error'});if(!put.ok)throw new Error('Private resume upload failed. Check storage CORS and permissions.');await api('POST',`/student/resumes/${upload.id}/complete`,{});e.target.reset();toast('Resume scanned and parsed successfully');await loadStudentExtras();}catch(err){fail(err);}
  });

  document.querySelectorAll('[data-ai-prompt]').forEach(button => button.addEventListener('click', () => {
    const form = $('#studentAiForm');
    form.elements.prompt.value = button.dataset.aiPrompt;
    if (button.dataset.aiPrompt.includes('7-day')) form.elements.mode.value = 'assignment-planner';
    else if (button.dataset.aiPrompt.includes('academic progress')) form.elements.mode.value = 'progress-coach';
    else form.elements.mode.value = 'tutor';
    form.elements.prompt.focus();
  }));

  $('#studentAiForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target, fields = form.elements, button = $('#studentAiSubmit'), result = $('#studentAiResult');
    button.disabled = true; button.textContent = 'Thinking…';
    result.hidden = false; result.textContent = 'BCE AI is preparing your response…';
    try {
      const payload = { prompt: fields.prompt.value.trim(), mode: fields.mode.value, consent: fields.consent.checked };
      if (fields.classId.value) payload.classId = Number(fields.classId.value);
      const data = await api('POST', '/student/ai/chat', payload);
      result.replaceChildren(
        el('h3', { text: 'BCE AI response' }),
        el('p', { class: 'ai-answer', text: data.answer }),
        ...(data.quiz ? [renderAiPracticeQuiz(data.quiz)] : []),
        el('p', { class: 'muted', text: data.groundedIn.length ? `Course context: ${data.groundedIn.join(', ')}` : 'No enrolled course context was available.' }),
        ...(data.sources||[]).map(s=>el('div',{class:'muted'},el('b',{text:`Source: [${s.id}] ${s.course} · ${s.title}`}),s.snippet?el('p',{text:s.snippet}):null)),
        el('p', { class: 'muted', text: data.disclaimer })
      );
    } catch (err) {
      result.textContent = err.message;
      fail(err);
    } finally { button.disabled = false; button.textContent = 'Ask BCE AI'; }
  });

  function renderAiPracticeQuiz(quiz) {
    const panel = el('section', { class: 'glass list' }, el('h3', { text: quiz.title || 'AI Practice Quiz' }));
    const groups = quiz.questions.map((q, index) => {
      const name = `ai-practice-${index}`;
      const fieldset = el('fieldset', { class: 'stack' }, el('legend', { text: `${index + 1}. ${q.question}` }), el('p', { class: 'muted', text: `Difficulty: ${q.difficulty}` }));
      q.options.forEach((option, optionIndex) => {
        const input = el('input', { type: 'radio', name, value: String(optionIndex), required: true });
        fieldset.append(el('label', { class: 'choice' }, input, document.createTextNode(` ${option}`)));
      });
      return { q, fieldset, name };
    });
    const submit = el('button', { type: 'button', text: 'Check my answers' });
    const feedback = el('div', { 'aria-live': 'polite' });
    submit.addEventListener('click', () => {
      const unanswered = groups.find(g => !panel.querySelector(`input[name="${g.name}"]:checked`));
      if (unanswered) { toast('Answer every question before checking your score.'); return; }
      let score = 0;
      groups.forEach(({ q, fieldset, name }, index) => {
        const chosen = Number(panel.querySelector(`input[name="${name}"]:checked`).value);
        if (chosen === q.correctIndex) score++;
        fieldset.append(el('p', { class: 'muted', text: `${chosen === q.correctIndex ? 'Correct' : `Incorrect — correct answer: ${q.options[q.correctIndex]}`}. ${q.explanation}` }));
        fieldset.querySelectorAll('input').forEach(input => { input.disabled = true; });
      });
      feedback.replaceChildren(el('h3', { text: `Your practice score: ${score}/${groups.length}` }), el('p', { text: 'This is practice only. It has not been saved as an official grade.' }));
      submit.disabled = true;
    });
    panel.append(...groups.map(g => g.fieldset), submit, feedback);
    return panel;
  }

  function updateAiCourses() {
    const select = $('#aiClass');
    const selected = select.value;
    select.replaceChildren(el('option', { value: '', text: 'All my enrolled courses' }), ...dash.map(c =>
      el('option', { value: String(c.id), text: `${c.course.code} · ${c.course.title}` })));
    if (dash.some(c => String(c.id) === selected)) select.value = selected;
  }

  $('#studentProfileForm').addEventListener('submit',async e=>{
    e.preventDefault(); const f=e.target.elements;
    try { await api('PATCH','/profile',{email:f.email.value.trim(),phone:f.phone.value.trim()}); toast('Contact details saved'); }
    catch(err){fail(err);}
  });

  function renderModules(modules) {
    $('#moduleList').replaceChildren(...(modules.length ? modules.map(m => el('article', { class: 'glass card' },
      el('h3', { text: `${m.position}. ${m.title}` }),
      m.body ? el('p', { text: m.body }) : null,
      m.link ? el('a', { href: m.link, target: '_blank', rel: 'noopener noreferrer', text: 'Open resource' }) : null,
      el('button', {
        class: m.completed ? 'ghost' : '',
        text: m.completed ? 'Completed · undo' : 'Mark complete',
        on: { click: () => toggle(m, !m.completed) },
      }))) : [el('p', { class: 'muted', text: 'No modules published yet.' })]));
  }

  function renderCourseContent(items) {
    $('#courseContentList').replaceChildren(...(items.length ? items.map(item => el('article', { class: 'glass card' },
      el('h3', { text: item.title }),
      el('span', { class: 'muted', text: `${item.contentType} · version ${item.publishedVersion || item.currentVersion}` }),
      item.body ? el('p', { text: item.body }) : null,
      item.resourceUrl ? el('a', { href: item.resourceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Open course resource' }) : null
    )) : [el('p', { class: 'muted', text: 'No additional approved course content is published yet.' })]));
  }

  async function openMaterialReader(material) {
    try {
      const result = await api('GET', `/materials/${material.id}/download`);
      $('#materialReaderTitle').textContent = material.title;
      $('#materialReaderFrame').src = result.url;
      $('#materialReader').hidden = false;
      $('#closeMaterialReader').focus();
    } catch (err) { fail(err); }
  }
  function closeMaterialReader() {
    $('#materialReaderFrame').src = 'about:blank';
    $('#materialReader').hidden = true;
  }
  $('#closeMaterialReader').addEventListener('click', closeMaterialReader);
  $('#materialReader').addEventListener('click', e => { if (e.target === $('#materialReader')) closeMaterialReader(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#materialReader').hidden) closeMaterialReader(); });

  function renderMaterials(materials) {
    $('#materialList').replaceChildren(...(materials.length?materials.map(m=>el('article',{class:'glass card'},
      el('h3',{text:m.title}),el('p',{class:'muted',text:`${m.mimeType} · ${(m.sizeBytes/1024).toFixed(1)} KB · ${m.createdAt}`}),m.description?el('p',{text:m.description}):null,
      m.mimeType==='application/pdf'?el('button',{text:'Read PDF',on:{click:()=>openMaterialReader(m)}}):null,
      el('button',{class:'ghost',text:'Secure download',on:{click:async()=>{try{const r=await api('GET',`/materials/${m.id}/download`);window.location.assign(r.url);}catch(err){fail(err);}}}}))) : [el('p',{class:'muted',text:'No published course files are available. Your teacher can publish PDF, PPT and notes in the course material library.'})]));
  }

  function quizForm(a) {
    const form = el('form', { class: 'stack' },
      ...a.questions.map((qq, i) => el('fieldset', {},
        el('legend', { text: `${i + 1}. ${qq.text}` }),
        ...qq.options.map((o, j) => el('label', {},
          el('input', { type: 'radio', name: `q${i}`, value: String(j + 1), required: true }), ` ${o}`)))),
      el('button', { text: 'Submit quiz' }));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const answers = a.questions.map((_, i) => Number(form.querySelector(`[name="q${i}"]:checked`).value));
      try {
        const r = await api('POST', `/assessments/${a.id}/submit`, { answers });
        toast(`Submitted: ${r.correct} of ${r.total} correct, score ${r.score}/${r.maxMarks}`);
        await openClass(current.id);
      } catch (err) { fail(err); }
    });
    return form;
  }

  function assignForm(a) {
    const ta = el('textarea', { maxlength: '2000', placeholder: 'Your answer, or an https:// link' });
    const form = el('form', { class: 'stack' }, ta, el('button', { text: 'Submit' }));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await api('POST', `/assessments/${a.id}/submit`, { answer: ta.value.trim() });
        toast('Submitted');
        await openClass(current.id);
      } catch (err) { fail(err); }
    });
    return form;
  }

  function assessCard(a) {
    const mine = a.mine || { submitted: false };
    let status = 'Not submitted';
    if (mine.submitted) {
      status = mine.graded && mine.score !== null ? `Score ${mine.score}/${a.maxMarks}` : 'Submitted, awaiting grade';
    }
    const due = a.dueDate ? `Due ${a.dueDate}${mine.late ? ' · submitted late' : ''}` : 'No due date';
    const kids = [
      el('span', { class: 'tag', text: a.kind === 'quiz' ? 'Quiz' : 'Assignment' }),
      el('h3', { text: a.title }),
      el('p', { class: 'muted', text: `${due} · ${status}` }),
    ];
    if (a.instructions) kids.push(el('p', { text: a.instructions }));
    if (mine.feedback) kids.push(el('p', { class: 'muted', text: `Feedback: ${mine.feedback}` }));
    if (a.kind === 'quiz' && !mine.submitted) kids.push(quizForm(a));
    if (a.kind === 'assignment' && !mine.graded) {
      kids.push(assignForm(a));
      const existing = extensionRequests.find(r => r.assessmentId === a.id);
      if (existing) kids.push(el('p', { class: 'muted', text: `Extension request: ${existing.status}${existing.approvedUntil ? ` · new deadline ${existing.approvedUntil}` : ''}` }));
      else kids.push(extensionForm(a));
    }
    return el('article', { class: 'glass card' }, ...kids);
  }

  async function openClass(id) {
    try {
      const info = dash.find(c => c.id === id);
      const { modules } = await api('GET', `/classes/${id}/modules`);
      const { items: courseContent } = await api('GET', `/courses/${info.course.id}/content`);
      const { materials } = await api('GET', `/classes/${id}/materials`);
      const { assessments } = await api('GET', `/classes/${id}/assessments`);
      const { exams } = await api('GET', `/classes/${id}/exams`);
      current = info;
      $('#cTitle').textContent = `${info.course.code} · ${info.course.title}`;
      $('#cMeta').textContent = `Section ${info.section} · ${info.term} · ${info.teacher}`;
      await loadClassWorkflows(id);
      renderModules(modules);
      renderCourseContent(courseContent || []);
      renderMaterials(materials||[]);
      $('#assessList').replaceChildren(...(assessments.length ? assessments.map(assessCard) : [
        el('p', { class: 'muted', text: 'No quizzes or assignments yet.' }),
      ]));
      renderExams(exams||[]);
      await loadAttendance(id);
      await loadRecordings(id);
      setView('class');
    } catch (err) { fail(err); }
  }


  function renderExams(exams) {
    $('#examList').replaceChildren(...(exams.length?exams.map(ex=>el('article',{class:'glass card'},
      el('span',{class:'tag',text:ex.status}),el('h3',{text:ex.title}),el('p',{class:'muted',text:`${ex.durationMinutes} minutes · ${ex.attemptsUsed}/${ex.maxAttempts} attempts · Opens ${new Date(ex.opensAt).toLocaleString()} · Closes ${new Date(ex.closesAt).toLocaleString()}`}),
      ex.instructions?el('p',{text:ex.instructions}):null,
      el('button',{text:ex.activeAttemptId?'Resume exam':'Start exam',disabled:!ex.activeAttemptId&&ex.status!=='available',on:{click:()=>startExam(ex.activeAttemptId||ex.id,!!ex.activeAttemptId)}}))) : [el('p',{class:'muted',text:'No online examinations are published for this class yet.'})]));
  }
  async function startExam(id,resume=false) {
    try {
      const data=resume?await api('GET',`/exam-attempts/${id}`):await api('POST',`/exams/${id}/start`,{});
      const attemptId=resume?id:data.attemptId;let state=resume?data.attempt:data;let timer=null;
      const panel=el('article',{class:'glass panel'}),clock=el('h3',{text:''}),content=el('div',{class:'stack'}),save=el('p',{class:'muted',text:'Answers save as you work.'});
      const pendingWrites=new Map(),debounces=new Map(),latestValues=new Map();
      const render=()=>{content.replaceChildren(...state.questions.map(q=>{
        const box=el('fieldset',{class:'stack'},el('legend',{text:`${q.id}. ${q.text} (${q.marks} marks)`}));
        if(q.type==='mcq')q.options.forEach((option,i)=>{const input=el('input',{type:'radio',name:`exam-q-${q.id}`,value:String(i)});input.checked=String(i)===String(q.answer);input.addEventListener('change',()=>saveAnswer(q.id,i));box.append(el('label',{},input,` ${option}`));});
        else {const area=el('textarea',{rows:'4',maxlength:'8000',placeholder:'Write your answer...'});area.value=q.answer||'';area.addEventListener('input',()=>{latestValues.set(q.id,area.value);clearTimeout(debounces.get(q.id));save.textContent='Saving answer…';debounces.set(q.id,setTimeout(()=>saveAnswer(q.id,area.value),500));});box.append(area);}
        return box;
      }));};
      async function saveAnswer(questionId,answer){const work=api('PUT',`/exam-attempts/${attemptId}/answers`,{questionId,answer}).then(()=>{save.textContent='All answers saved';}).catch(err=>{save.textContent=err.message;throw err;}).finally(()=>pendingWrites.delete(questionId));pendingWrites.set(questionId,work);return work;}
      async function submit(auto=false){if(timer)clearInterval(timer);for(const [qid,value] of latestValues){clearTimeout(debounces.get(qid));try{await saveAnswer(qid,value);}catch(_){}}try{await Promise.allSettled([...pendingWrites.values()]);const r=await api('POST',`/exam-attempts/${attemptId}/submit`,{});panel.replaceChildren(el('h2',{text:auto?'Time expired — exam auto-submitted':'Exam submitted'}),el('p',{text:`MCQ score: ${r.mcqScore}/${r.maxMcqScore}. Descriptive answers pending teacher review: ${r.descriptivePendingReview}.`} ),el('button',{text:'Back to class',on:{click:()=>openClass(current.id)}}));}catch(err){fail(err);}}
      panel.append(el('h2',{text:'Exam in progress'}),clock,el('p',{class:'muted',text:'Your timer is controlled by the server. Refreshing the page will not reset it.'}),content,save,el('button',{text:'Submit exam',on:{click:()=>submit(false)}}));
      $('#examList').replaceChildren(panel);render();
      const expires=Date.parse(state.expiresAt);const tick=()=>{const left=Math.max(0,Math.ceil((expires-Date.now())/1000));clock.textContent=`Time remaining: ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}`;if(left===0)submit(true);};tick();timer=setInterval(tick,1000);
    } catch(err){fail(err);}
  }

  function extensionForm(a) {
    const reason = el('textarea', { required: true, minlength: '10', maxlength: '1000', placeholder: 'Explain why you need more time.' });
    const until = el('input', { type: 'date' });
    const form = el('form', { class: 'stack' }, el('label', {}, 'Reason ', reason), el('label', {}, 'Requested new deadline ', until), el('button', { class: 'ghost sm', text: 'Request extension' }));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await api('POST', `/assessments/${a.id}/extension-requests`, { reason: reason.value.trim(), requestedUntil: until.value });
        toast('Extension request sent to your teacher');
        await openClass(current.id);
      } catch (err) { fail(err); }
    });
    return form;
  }

  function connectDoubtStream(id){
    if(doubtStreamClassId===id&&doubtStream&&doubtStream.readyState!==2)return;
    if(doubtStream)doubtStream.close();doubtStreamClassId=id;doubtStream=new EventSource(`/api/realtime/classes/${id}/stream`);
    doubtStream.addEventListener('doubt.message',async()=>{if(current&&current.id===id){try{const {threads}=await api('GET',`/classes/${id}/doubts`);renderDoubts(threads||[]);}catch(err){if(err.status===401)fail(err);}}});
    doubtStream.addEventListener('extension.decision',()=>{if(current&&current.id===id)loadClassWorkflows(id).catch(fail);});
    doubtStream.addEventListener('presence.changed',()=>refreshDoubtPresence(id));refreshDoubtPresence(id).catch(()=>{});
  }

  async function refreshDoubtPresence(id){
    if(!current||current.id!==id)return;
    const {online}=await api('GET',`/realtime/classes/${id}/presence`);
    $('#doubtPresence').textContent=online.length?`Teacher connected to this discussion: ${online.map(x=>x.name).join(', ')}`:'Teacher is not connected to this discussion';
  }

  async function loadClassWorkflows(id) {
    const [requests, doubts, feedback] = await Promise.all([
      api('GET', '/workflows/extension-requests'),
      api('GET', `/classes/${id}/doubts`),
      api('GET', '/my/feedback'),
    ]);
    extensionRequests = requests.requests || [];
    const ownRequests = extensionRequests.filter(r => r.classId === id);
    $('#extensionRequests').replaceChildren(...(ownRequests.length ? ownRequests.map(r => el('div', {},
      el('b', { text: r.title }), el('p', { class: 'muted', text: `${r.status}${r.requestedUntil ? ` · requested ${r.requestedUntil}` : ''}${r.approvedUntil ? ` · approved until ${r.approvedUntil}` : ''}` }),
      r.decisionNote ? el('p', { text: `Teacher note: ${r.decisionNote}` }) : null)) : [el('p', { class: 'muted', text: 'No extension requests for this class yet.' })]));
    renderDoubts(doubts.threads || []);
    connectDoubtStream(id);
    const mine = feedback.feedback || [];
    const existing = mine.find(f => f.classId === id);
    $('#myFeedback').textContent = existing ? `Your feedback: ${existing.rating}/5 · ${existing.comments || 'No comment'}` : 'You have not submitted feedback for this course.';
    $('#feedbackForm').hidden = !!existing;
  }

  function renderDoubts(threads) {
    $('#doubtThreads').replaceChildren(...(threads.length ? threads.map(t => {
      const card = el('article', { class: 'glass card' }, el('h3', { text: t.subject }), el('span', { class: 'tag', text: t.status }));
      for (const m of t.messages || []) card.append(el('div', { class: 'list' }, el('b', { text: `${m.authorName} · ${m.authorRole}` }), el('p', { text: m.body })));
      const reply = el('textarea', { required: true, maxlength: '2000', rows: '2', placeholder: 'Write a reply...' });
      const form = el('form', { class: 'stack' }, reply, el('button', { class: 'ghost sm', text: 'Reply' }));
      form.addEventListener('submit', async e => {
        e.preventDefault();
        try { await api('POST', `/doubts/${t.id}/replies`, { body: reply.value.trim() }); await openClass(current.id); }
        catch (err) { fail(err); }
      });
      card.append(form); return card;
    }) : [el('p', { class: 'muted', text: 'No questions yet. Ask your teacher using the form above.' })]));
  }

  $('#doubtForm').addEventListener('submit', async e => {
    e.preventDefault(); const f=e.target.elements;
    try { await api('POST', `/classes/${current.id}/doubts`, { subject:f.subject.value.trim(), body:f.body.value.trim() }); e.target.reset(); toast('Question sent'); await openClass(current.id); }
    catch(err) { fail(err); }
  });

  $('#feedbackForm').addEventListener('submit', async e => {
    e.preventDefault(); const f=e.target.elements;
    try { await api('POST', `/classes/${current.id}/feedback`, { rating:Number(f.rating.value), comments:f.comments.value.trim() }); toast('Feedback submitted'); await openClass(current.id); }
    catch(err) { fail(err); }
  });

  async function toggle(m, done) {
    try {
      await api('POST', `/modules/${m.id}/complete`, { done });
      const [dashboard,unread]=await Promise.all([api('GET','/student/dashboard'),api('GET','/doubts/unread')]);
      dash=dashboard.classes;doubtUnreadByClass=new Map((unread.unreadByClass||[]).map(x=>[x.classId,x.unreadMessages]));
      await openClass(current.id);
    } catch (err) { fail(err); }
  }

  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  async function loadTimetable() {
    const { week } = await api('GET', '/timetable');
    $('#timetable').replaceChildren(...DAYS.map(d => el('div', { class: 'glass day' },
      el('h3', { text: d }),
      ...(week[d].length ? week[d].map(s => el('div', { class: 'slot' },
        el('b', { text: s.time }), ` ${s.code} · Section ${s.section}`,
        el('span', { class: 'muted', text: `Room ${s.room} · ${s.teacher}` }))) : [el('p', { class: 'muted', text: 'No classes' })]))));
  }

  async function loadAttendance(id) {
    const { classes } = await api('GET', '/student/attendance');
    const mine = classes.find(c => c.classId === id);
    $('#attendance').replaceChildren(mine && mine.total ? el('div', {},
      el('b', { text: `${mine.percent}% attended` }),
      el('span', { class: 'muted', text: ` · ${mine.present} present, ${mine.late} late, ${mine.absent} absent, of ${mine.total} classes` }),
      el('p', { class: mine.eligible ? 'muted' : 'ok', text: mine.eligible ? 'Attendance is above the minimum.' : 'Attendance is below the minimum. Talk to your teacher.' }))
      : el('p', { class: 'muted', text: 'No attendance marked yet.' }));
  }

  async function loadRecordings(id) {
    const { recordings } = await api('GET', `/classes/${id}/recordings`);
    $('#recordings').replaceChildren(...(recordings.length ? recordings.map(r => el('article', { class: 'glass card' },
      el('h3', { text: r.title }),
      el('p', { class: 'muted', text: r.recordedOn ? `Recorded ${r.recordedOn}` : 'Recording' }),
      el('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer', text: 'Watch recording' }))) : [
      el('p', { class: 'muted', text: 'No recordings yet.' })]));
  }

  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    try {
      me = (await api('POST', '/login', { username: f.username.value.trim(), password: f.password.value })).user;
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

  document.addEventListener('click', e => {
    if (e.target.closest('[data-back]')) return overview();
    if (e.target.closest('[data-logout]')) {
      if(doubtStream)doubtStream.close();doubtStream=null;doubtStreamClassId=null;
      api('POST', '/logout').catch(() => {}).finally(() => { me = null; show('signin'); });
    }
  });

  boot();
})();
