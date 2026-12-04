(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const VIEWS = ['overview', 'classes', 'detail'];
  let me = null, classes = [], current = null, classDoubtStream = null, classDoubtStreamId = null, editingCourseContentId = null;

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
  function setView(view) {
    document.querySelectorAll('nav [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === view));
    for (const v of VIEWS) $('#v-' + v).hidden = v !== view;
  }

  function routeAfterAuth() {
    if (me.mustChange) return show('changePw');
    if (me.role === 'student') {
      toast('This console is for teachers and administrators.');
      return api('POST', '/logout').catch(() => {}).then(() => { me = null; show('signin'); });
    }
    $('#who').textContent = `${me.name} · ${me.role}`;
    const admin = me.role === 'admin';
    $('#courseForm').hidden = !admin;
    $('#teacherField').hidden = !admin;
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

  async function loadClasses() { classes = (await api('GET', '/classes')).classes; return classes; }

  async function loadCourses() {
    const { courses } = await api('GET', '/courses');
    const sel = $('#classForm').elements.courseId;
    if (!courses.length) {
      sel.replaceChildren(el('option', { value: '', text: 'No courses yet. An administrator adds them.' }));
    } else {
      sel.replaceChildren(...courses.map(c => el('option', { value: String(c.id), text: `${c.code} · ${c.title}` })));
    }
  }

  async function renderOverview() {
    await loadClasses();
    const d = new Date().getDay();
    const today = d >= 1 && d <= 6 ? DAYS[d - 1] : null;
    const todays = classes.filter(c => c.day === today).sort((a, b) => a.time.localeCompare(b.time));
    const stats = [
      [me.role === 'admin' ? 'All classes' : 'My classes', classes.length],
      ['Students enrolled', classes.reduce((n, c) => n + c.students, 0)],
      ['Classes today', todays.length],
    ];
    $('#stats').replaceChildren(...stats.map(([label, value]) =>
      el('div', { class: 'glass stat tilt' }, el('span', { class: 'muted', text: label }), el('b', { text: String(value) }))));
    const rows = todays.map(c => el('div', {},
      el('span', { class: 'muted', text: c.time + '  ' }),
      el('span', { text: `${c.course.code} ${c.section} · Room ${c.room}` })));
    loadTimetable().catch(fail);
    const announcementClass=$('#teacherAnnouncementForm').elements.classId;
    announcementClass.replaceChildren(...classes.map(c=>el('option',{value:String(c.id),text:`${c.course.code} · ${c.section}`})));
    const aiClass=$('#teacherAiForm').elements.classId;
    aiClass.replaceChildren(...classes.map(c=>el('option',{value:String(c.id),text:`${c.course.code} · ${c.section}`})));
    await loadTeacherInbox();
    await loadExamReviewQueue();
    await loadExamAppeals();
    $('#today').replaceChildren(...(rows.length ? rows : [el('p', { class: 'muted', text: 'No classes today.' })]));
  }


  async function loadExtensionRequests(){
    if(!current)return;
    const {requests}=await api('GET','/workflows/extension-requests');
    const rows=(requests||[]).filter(r=>r.classId===current.id);
    $('#teacherExtensionRequests').replaceChildren(...(rows.length?rows.map(r=>{
      const card=el('article',{class:'glass card'},
        el('b',{text:`${r.studentName} · ${r.title}`}),
        el('p',{text:r.reason}),
        el('span',{class:'tag',text:`${r.status}${r.requestedUntil?' · requested until '+r.requestedUntil:''}`}));
      if(r.status==='pending'){
        const due=el('input',{type:'date',value:r.requestedUntil||''});
        const note=el('textarea',{rows:'2',maxlength:'500',placeholder:'Decision note (optional)'});
        card.append(el('label',{},'Approved deadline ',due),el('label',{},'Decision note ',note),
          el('button',{text:'Approve request',on:{click:async()=>{try{await api('POST',`/extension-requests/${r.id}/decision`,{status:'approved',newDueDate:due.value,note:note.value.trim()});toast('Extension request approved');await loadExtensionRequests();}catch(err){fail(err);}}}}),
          el('button',{class:'ghost',text:'Reject request',on:{click:async()=>{try{await api('POST',`/extension-requests/${r.id}/decision`,{status:'rejected',note:note.value.trim()});toast('Extension request rejected');await loadExtensionRequests();}catch(err){fail(err);}}}}));
      } else if(r.decisionNote) card.append(el('p',{class:'muted',text:r.decisionNote}));
      return card;
    }):[el('p',{class:'muted',text:'No assignment extension requests for this class.'})]));
  }

  async function loadTeacherInbox(){
    const [notices,calendar]=await Promise.all([api('GET','/notifications'),api('GET','/calendar')]);
    $('#teacherNotifications').replaceChildren(...(notices.notifications.length?notices.notifications.map(n=>el('div',{},el('b',{text:n.title}),el('p',{text:n.body}),!n.readAt?el('button',{class:'ghost sm',text:'Mark read',on:{click:async()=>{try{await api('POST',`/notifications/${n.id}/read`);await loadTeacherInbox();}catch(err){fail(err);}}}}):el('span',{class:'muted',text:'Read'}))):[el('p',{class:'muted',text:'No new notifications.'})]));
    $('#teacherCalendar').replaceChildren(...(calendar.events.length?calendar.events.map(e=>el('div',{},el('b',{text:e.title}),el('span',{class:'muted',text:` · ${e.startDate} – ${e.endDate}`}))):[el('p',{class:'muted',text:'No academic events.'})]));
  }

  async function loadExamReviewQueue(){
    const box=$('#teacherExamReviewQueue');
    try{
      const {attempts}=await api('GET','/workflows/exams/pending-review');
      const pending=attempts.filter(a=>a.questions.some(q=>q.type==='descriptive'));
      box.replaceChildren(...(pending.length?pending.map(a=>{
        const card=el('article',{class:'glass card'},el('h3',{text:`${a.examTitle} · ${a.studentName}`}),el('p',{class:'muted',text:`Attempt #${a.attemptId} · ${a.submittedAt||'Submitted'}`}));
        const inputs=[];
        for(const q of a.questions.filter(q=>q.type==='descriptive')){const input=el('input',{type:'number',min:'0',max:String(q.marks),step:'0.5',required:true});inputs.push([q.number,input]);card.append(el('p',{text:`Q${q.number}: ${q.text} (${q.marks} marks)`}),el('p',{class:'muted',text:`Student answer: ${q.answer||'No answer'}`}),el('label',{},`Marks (0–${q.marks}) `,input));}
        if(!inputs.length)card.append(el('p',{class:'muted',text:'No descriptive answers require manual grading.'}));
        const feedback=el('textarea',{maxlength:'2000',rows:'2',placeholder:'Feedback for the student (optional)'});card.append(el('label',{},'Feedback ',feedback));
        card.append(el('button',{text:'Publish descriptive grade',disabled:!inputs.length,on:{click:async()=>{try{const marks={};for(const [n,input] of inputs){if(input.value==='')throw new Error(`Enter marks for question ${n}`);marks[String(n)]=Number(input.value);}await api('POST',`/exam-attempts/${a.attemptId}/grade`,{marks,feedback:feedback.value});toast('Exam grade and feedback published');await loadExamReviewQueue();}catch(err){fail(err);}}}}));return card;
      }):[el('p',{class:'muted',text:'No descriptive exam attempts are waiting for review.'})]));
    }catch(err){if(err.status!==403)fail(err);box.replaceChildren(el('p',{class:'muted',text:'Exam review queue is unavailable.'}));}
  }
  async function loadExamAppeals(){
    const box=$('#teacherExamAppeals');
    try{const {appeals}=await api('GET','/workflows/exam-review-appeals');box.replaceChildren(...(appeals.filter(a=>a.status==='pending').length?appeals.filter(a=>a.status==='pending').map(a=>el('article',{class:'glass card'},el('b',{text:`${a.examTitle} · ${a.studentName}`}),el('p',{text:a.reason}),el('button',{text:'Approve re-evaluation',on:{click:async()=>{try{await api('POST',`/exam-review-appeals/${a.id}/decision`,{status:'approved',note:'Re-evaluation approved'});toast('Re-evaluation approved');await loadExamAppeals();await loadExamReviewQueue();}catch(err){fail(err);}}}}),el('button',{class:'ghost',text:'Reject',on:{click:async()=>{try{await api('POST',`/exam-review-appeals/${a.id}/decision`,{status:'rejected',note:'Re-evaluation request reviewed'});toast('Request rejected');await loadExamAppeals();}catch(err){fail(err);}}}}))):[el('p',{class:'muted',text:'No pending exam re-evaluation requests.'})]));}catch(err){if(err.status!==403)fail(err);box.replaceChildren(el('p',{class:'muted',text:'Re-evaluation requests are unavailable.'}));}
  }

  async function loadMaterialLibrary(){
    const {materials}=await api('GET',`/classes/${current.id}/materials/manage`);
    const currentPublished=materials.filter(m=>m.is_current&&m.status==='published'&&!m.deleted_at);
    const replace=$('#materialUploadForm').elements.replaceMaterialId;
    replace.replaceChildren(el('option',{value:'',text:'Create new material'}),...currentPublished.map(m=>el('option',{value:String(m.id),text:`${m.title} · v${m.version_number}`})));
    const box=$('#materialLibrary');
    box.replaceChildren(...(materials.length?materials.map(m=>{
      const card=el('article',{class:'glass card'},el('b',{text:`${m.title} · v${m.version_number}`}),el('p',{class:'muted',text:`${m.original_filename||'Legacy file'} · ${m.status} · scan ${m.scan_status} · ${m.upload_status}${m.is_current?' · current':''}`}));
      if(m.upload_status==='scanned'&&m.scan_status==='clean'&&m.status==='quarantined')card.append(el('button',{text:'Publish to students',on:{click:async()=>{try{await api('POST',`/materials/${m.id}/publish`,{});toast('Course material published');await loadMaterialLibrary();}catch(err){fail(err);}}}}),el('button',{class:'ghost',text:'Reject',on:{click:async()=>{try{await api('POST',`/materials/${m.id}/reject`,{});toast('Upload rejected');await loadMaterialLibrary();}catch(err){fail(err);}}}}));
      if(m.status==='published'&&!m.is_current&&!m.deleted_at)card.append(el('button',{class:'ghost sm',text:'Restore this version',on:{click:async()=>{try{await api('POST',`/materials/${m.id}/restore`,{});toast('Previous version restored');await loadMaterialLibrary();}catch(err){fail(err);}}}}));
      if(!m.deleted_at&&m.status!=='rejected')card.append(el('button',{class:'ghost sm',text:'Delete (30-day retention)',on:{click:async()=>{if(!confirm('Hide this material now and schedule permanent deletion after 30 days?'))return;try{await api('POST',`/materials/${m.id}/delete`,{});toast('Material hidden; retention period started');await loadMaterialLibrary();}catch(err){fail(err);}}}}));
      return card;
    }):[el('p',{class:'muted',text:'No course material uploads yet.'})]));
  }
  $('#materialUploadForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements,file=f.file.files[0];
    if(!file||file.size>8*1024*1024||!(/\.(pdf|docx|pptx)$/i.test(file.name))){toast('Choose a PDF, DOCX or PPTX no larger than 8 MB');return;}
    const mime=file.type||({pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'}[file.name.split('.').pop().toLowerCase()]);
    try{
      const payload={title:f.title.value.trim(),description:f.description.value.trim(),filename:file.name,mimeType:mime,sizeBytes:file.size};
      if(f.replaceMaterialId.value)payload.replaceMaterialId=Number(f.replaceMaterialId.value);
      const {upload}=await api('POST',`/classes/${current.id}/materials/uploads`,payload);
      const put=await fetch(upload.url,{method:'PUT',headers:upload.requiredHeaders,body:file,mode:'cors',credentials:'omit',redirect:'error'});
      if(!put.ok)throw new Error('Private storage upload failed. Check bucket CORS and storage permissions.');
      await api('POST',`/materials/${upload.id}/complete`,{});
      e.target.reset();toast('File uploaded and malware-scanned. Staff publication is still required.');await loadMaterialLibrary();
    }catch(err){fail(err);}
  });

  async function loadStudentRisk(){
    const [{students},{reviews}]=await Promise.all([api('GET',`/staff/student-risk?classId=${current.id}`),api('GET','/staff/student-risk/reviews')]);const box=$('#classStudentRisk');
    box.replaceChildren(...(students.length?students.map(s=>{
      const card=el('article',{class:'glass card'},el('b',{text:s.student.name}),el('span',{class:'tag',text:`${s.band.toUpperCase()} support priority · ${s.score}/100`}),el('p',{class:'muted',text:`Attendance ${s.metrics.attendance.percent===null?'n/a':s.metrics.attendance.percent+'%'} · Modules ${s.metrics.modules.percent===null?'n/a':s.metrics.modules.percent+'%'} · Overdue ${s.metrics.overdueAssignments} · Grade average ${s.metrics.publishedGradeAverage===null?'n/a':s.metrics.publishedGradeAverage+'%'}`}));
      for(const flag of s.flags)card.append(el('p',{class:'muted',text:flag.code.replaceAll('_',' ')}));
      const outcome=el('select',{},...['contacted','support_planned','monitoring','resolved','unable_to_reach'].map(v=>el('option',{value:v,text:v.replaceAll('_',' ')})));const note=el('textarea',{rows:'2',maxlength:'1000',placeholder:'Document evidence and agreed support action',required:true});
      card.append(el('label',{},'Support outcome ',outcome),el('label',{},'Review note ',note),el('button',{class:'ghost sm',text:'Save support review',on:{click:async()=>{try{await api('POST',`/staff/student-risk/${s.student.id}/${current.id}/review`,{outcome:outcome.value,note:note.value});toast('Support review saved');note.value='';}catch(err){fail(err);}}}}));return card;
    }):[el('p',{class:'muted',text:'No enrolled students in this class.'})]));
    const ownReviews=reviews.filter(r=>r.classId===current.id);$('#classRiskReviews').replaceChildren(...(ownReviews.length?ownReviews.map(r=>el('div',{},el('b',{text:`${r.studentName} · ${r.outcome.replaceAll('_',' ')}`}),el('p',{class:'muted',text:r.note}),el('span',{class:'muted',text:`${r.reviewedBy} · ${r.createdAt}`}))):[el('p',{class:'muted',text:'No support reviews recorded for this class.'})]));
  }

  function connectClassDoubtStream(id){
    if(classDoubtStreamId===id&&classDoubtStream&&classDoubtStream.readyState!==2)return;
    if(classDoubtStream)classDoubtStream.close();classDoubtStreamId=id;classDoubtStream=new EventSource(`/api/realtime/classes/${id}/stream`);
    classDoubtStream.addEventListener('doubt.message',()=>{if(current&&current.id===id)loadClassDoubts().catch(fail);});
    classDoubtStream.addEventListener('extension.request',()=>{loadTeacherInbox().catch(fail);if(current&&current.id===id)loadExtensionRequests().catch(fail);toast('A student submitted an assignment extension request');});
    classDoubtStream.addEventListener('presence.changed',()=>refreshTeacherDoubtPresence(id));refreshTeacherDoubtPresence(id).catch(()=>{});
  }
  async function refreshTeacherDoubtPresence(id){
    if(!current||current.id!==id)return;
    const {online}=await api('GET',`/realtime/classes/${id}/presence`);
    $('#teacherDoubtPresence').textContent=online.length?`Connected to this discussion: ${online.map(x=>`${x.name} (${x.role})`).join(', ')}`:'No participants currently connected to this discussion';
  }
  async function loadClassDoubts(){
    const {threads}=await api('GET',`/classes/${current.id}/doubts`);const box=$('#teacherDoubts');
    box.replaceChildren(...(threads.length?threads.map(t=>{
      const card=el('article',{class:'glass card'},el('h3',{text:t.subject}),el('span',{class:'tag',text:t.status}),el('p',{class:'muted',text:`Student: ${t.studentName||'Enrolled student'}`}));
      for(const m of t.messages||[])card.append(el('div',{class:'list'},el('b',{text:`${m.authorName} · ${m.authorRole}`}),el('p',{text:m.body})));
      const reply=el('textarea',{required:true,maxlength:'2000',rows:'2',placeholder:'Reply to this student'});const form=el('form',{class:'stack'},reply,el('button',{class:'ghost sm',text:'Send reply'}));
      form.addEventListener('submit',async e=>{e.preventDefault();try{await api('POST',`/doubts/${t.id}/replies`,{body:reply.value.trim()});reply.value='';await loadClassDoubts();}catch(err){fail(err);}});card.append(form);return card;
    }):[el('p',{class:'muted',text:'No student questions for this class yet.'})]));
    connectClassDoubtStream(current.id);
  }

  async function loadKnowledgeDocuments(){
    const {documents}=await api('GET',`/classes/${current.id}/knowledge-documents`);
    $('#knowledgeDocuments').replaceChildren(...(documents.length?documents.map(d=>el('div',{},el('b',{text:d.title}),el('span',{class:'muted',text:` · ${d.status} · review ${d.reviewStatus||'pending'}`}),d.status==='quarantined'&&d.reviewStatus!=='approved'?el('button',{class:'ghost sm',text:'Approve content',on:{click:async()=>{try{await api('POST',`/knowledge-documents/${d.id}/review`,{decision:'approved'});toast('Content review approved');await loadKnowledgeDocuments();}catch(err){fail(err);}}}}):null,d.status==='quarantined'&&d.reviewStatus==='approved'?el('button',{class:'ghost sm',text:'Publish to students and AI',on:{click:async()=>{try{await api('POST',`/knowledge-documents/${d.id}/publish`,{});toast('Knowledge notes published');await loadKnowledgeDocuments();}catch(err){fail(err);}}}}):null)):[el('p',{class:'muted',text:'No course knowledge notes yet.'})]));
  }
  $('#knowledgeForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;
    try{await api('POST',`/classes/${current.id}/knowledge-documents`,{title:f.title.value.trim(),sourceName:f.sourceName.value.trim(),mimeType:'text/plain',extractedText:f.extractedText.value.trim()});e.target.reset();toast('Knowledge notes saved in quarantine for review');await loadKnowledgeDocuments();}
    catch(err){fail(err);}
  });

  $('#knowledgePdfForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements,file=f.file.files[0];
    if(!file||file.size>8*1024*1024||!(/\.(pdf|docx|pptx)$/i.test(file.name))){toast('Choose a PDF, DOCX or PPTX no larger than 8 MB');return;}
    try{
      const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Could not read the selected file'));reader.readAsDataURL(file);});
      const base64=String(dataUrl).split(',')[1];
      await api('POST',`/classes/${current.id}/knowledge-files`,{title:f.title.value.trim(),fileName:file.name,fileBase64:base64});
      e.target.reset();toast('Document passed malware scan and was submitted for academic review');await loadKnowledgeDocuments();
    }catch(err){fail(err);}
  });

  async function renderClasses() {
    await loadClasses();
    const unread=await api('GET','/doubts/unread');const unreadByClass=new Map((unread.unreadByClass||[]).map(x=>[x.classId,x.unreadMessages]));
    const rows = classes.map(c => el('tr', {},
      el('td', { text: `${c.course.code} · ${c.course.title}` }),
      el('td', { text: c.section }),
      el('td', { text: c.term }),
      el('td', { text: `${c.day} ${c.time}` }),
      el('td', { text: c.room }),
      el('td', { text: c.teacher.name }),
      el('td', { text: `${c.students}/${c.capacity || 60}` }),
      el('td', { text: unreadByClass.get(c.id)?`${unreadByClass.get(c.id)} unread messages`:'—' }),
      el('td', {}, el('button', { class: 'ghost sm', text: 'Open', on: { click: () => openClass(c.id) } }))));
    $('#classRows').replaceChildren(...(rows.length ? rows : [
      el('tr', {}, el('td', { colspan: '9', class: 'muted', text: 'No classes yet. Create one above.' })),
    ]));
  }

  async function go(view) {
    setView(view);
    try {
      if (view === 'overview') await renderOverview();
      if (view === 'classes') { await loadCourses(); await renderClasses(); }
    } catch (err) { fail(err); }
  }

  async function openClass(id) {
    try {
      current = (await api('GET', `/classes/${id}`)).class;
      $('#dTitle').textContent = `${current.course.code} · Section ${current.section}`;
      $('#dMeta').textContent = `${current.course.title} · ${current.term} · ${current.day} ${current.time} · Room ${current.room} · ${current.teacher.name} · Capacity ${current.capacity || 60}`;
      renderRoster();
      const gradeStudent=$('#gradeForm').elements.username;
      gradeStudent.replaceChildren(...current.roster.filter(s=>!s.disabled).map(s=>el('option',{value:s.username,text:`${s.name} (${s.username})`})));
      await loadGrades();
      await loadStudentRisk();
      await loadModules();
      await loadCourseContent();
      await loadKnowledgeDocuments();
      await loadMaterialLibrary();
      await loadClassDoubts();
      await loadExtensionRequests();
      await loadAssessments();
      await loadQuestionBank();
      await loadExams();
      await loadAttendanceSummary();
      await loadRecordingList();
      setView('detail');
    } catch (err) { fail(err); }
  }

  function renderRoster() {
    const rows = current.roster.map(s => el('tr', {},
      el('td', { text: s.name }),
      el('td', { text: s.username }),
      el('td', { text: s.disabled ? 'Disabled' : 'Active' }),
      el('td', {}, el('button', { class: 'ghost sm', text: 'Remove', on: { click: () => removeStudent(s) } }))));
    $('#rosterRows').replaceChildren(...(rows.length ? rows : [
      el('tr', {}, el('td', { colspan: '4', class: 'muted', text: 'No students yet. Add one above.' })),
    ]));
  }

  async function removeStudent(s) {
    if (!confirm(`Remove ${s.name} from this class?`)) return;
    try {
      await api('DELETE', `/classes/${current.id}/students/${encodeURIComponent(s.username)}`);
      toast('Student removed');
      await openClass(current.id);
    } catch (err) { fail(err); }
  }


  async function loadGrades(){
    const {grades}=await api('GET','/grades');
    const own=grades.filter(g=>g.classId===current.id);
    $('#gradeList').replaceChildren(...(own.length?own.map(g=>el('div',{},el('b',{text:`${g.studentName} · ${g.title}`}),el('span',{class:'muted',text:` · ${g.marks}/${g.maxMarks} · ${g.published?'Published':'Draft'}`}),!g.published?el('button',{class:'ghost sm',text:'Publish result',on:{click:async()=>{try{await api('POST',`/grades/${g.id}/publish`);toast('Result published');await loadGrades();}catch(err){fail(err);}}}}):null)):[el('p',{class:'muted',text:'No grades recorded for this class yet.'})]));
  }
  $('#gradeForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;
    try{await api('POST',`/classes/${current.id}/grades`,{username:f.username.value,category:f.category.value,title:f.title.value.trim(),marks:Number(f.marks.value),maxMarks:Number(f.maxMarks.value)});e.target.reset();toast('Grade saved as unpublished');await loadGrades();}
    catch(err){fail(err);}
  });
  $('#teacherAnnouncementForm').addEventListener('submit',async e=>{
    e.preventDefault();const f=e.target.elements;
    try{await api('POST','/announcements',{audience:'class',classId:Number(f.classId.value),title:f.title.value.trim(),body:f.body.value.trim()});e.target.reset();toast('Announcement published');}
    catch(err){fail(err);}
  });

  async function loadModules() {
    const { modules } = await api('GET', `/classes/${current.id}/modules`);
    $('#moduleList').replaceChildren(...(modules.length ? modules.map((m, i) => el('div', {},
      el('b', { text: `${i + 1}. ${m.title}` }),
      el('span', { class: 'muted', text: m.link ? '  · has link' : '' }), ' ',
      el('button', { class: 'ghost sm', text: 'Delete', on: { click: () => deleteModule(m) } }))) : [
      el('p', { class: 'muted', text: 'No modules yet. Add the first one below.' })]));
  }

  async function deleteModule(m) {
    if (!confirm(`Delete the module "${m.title}"? Students' progress on it is removed.`)) return;
    try { await api('DELETE', `/modules/${m.id}`); toast('Module deleted'); await loadModules(); }
    catch (err) { fail(err); }
  }

  $('#moduleForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    try {
      await api('POST', `/classes/${current.id}/modules`, { title: f.title.value.trim(), link: f.link.value.trim(), body: f.body.value.trim() });
      e.target.reset();
      toast('Module added');
      await loadModules();
    } catch (err) { fail(err); }
  });

  async function loadCourseContent() {
    const { items } = await api('GET', `/courses/${current.course.id}/content`);
    $('#courseContentList').replaceChildren(...(items.length ? items.map(item => {
      const card = el('article', { class: 'glass card' },
        el('b', { text: `${item.title} · ${item.contentType}` }),
        el('span', { class: 'muted', text: ` · ${item.status.replaceAll('_', ' ')} · version ${item.currentVersion}${item.publishedVersion ? ` · published v${item.publishedVersion}` : ''}` }),
        item.body ? el('p', { text: item.body.slice(0, 500) }) : null,
        item.resourceUrl ? el('a', { href: item.resourceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Open HTTPS resource' }) : null,
        item.reviewNote ? el('p', { class: 'muted', text: `Review note: ${item.reviewNote}` }) : null);
      if (item.status !== 'pending_review') card.append(el('button', { class: 'ghost sm', text: 'Revise draft', on: { click: () => {
        const f = $('#courseContentForm').elements;
        editingCourseContentId = item.id; f.title.value = item.title; f.contentType.value = item.contentType; f.body.value = item.body; f.resourceUrl.value = item.resourceUrl; f.changeNote.value = ''; $('#saveCourseContent').textContent = 'Save revision'; $('#cancelCourseContentEdit').hidden = false; f.title.focus();
      } } }));
      if (['draft', 'rejected'].includes(item.status)) card.append(el('button', { text: 'Submit for admin review', on: { click: async () => { try { await api('POST', `/course-content/${item.id}/submit`); toast('Submitted for administrator review'); await loadCourseContent(); } catch (err) { fail(err); } } } }));
      card.append(el('button', { class: 'ghost sm', text: 'Version history', on: { click: async () => { try { const data = await api('GET', `/course-content/${item.id}/versions`); card.append(el('div', { class: 'list' }, ...data.versions.map(v => el('p', { class: 'muted', text: `v${v.version}${v.isPublished ? ' · currently published' : ''} · ${v.title} · ${v.changeNote || 'No change note'} · ${v.createdAt}` })))); } catch (err) { fail(err); } } } }));
      return card;
    }) : [el('p', { class: 'muted', text: 'No course content drafts yet. Create the first lesson or reading above.' })]));
  }

  $('#courseContentForm').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target.elements;
    const payload = { title: f.title.value.trim(), contentType: f.contentType.value, body: f.body.value.trim(), resourceUrl: f.resourceUrl.value.trim(), changeNote: f.changeNote.value.trim() };
    try {
      if (editingCourseContentId) await api('PATCH', `/course-content/${editingCourseContentId}`, payload);
      else await api('POST', `/courses/${current.course.id}/content`, payload);
      e.target.reset(); editingCourseContentId = null; $('#saveCourseContent').textContent = 'Save draft'; $('#cancelCourseContentEdit').hidden = true;
      toast('Course content draft saved'); await loadCourseContent();
    } catch (err) { fail(err); }
  });
  $('#cancelCourseContentEdit').addEventListener('click', () => { editingCourseContentId = null; $('#courseContentForm').reset(); $('#saveCourseContent').textContent = 'Save draft'; $('#cancelCourseContentEdit').hidden = true; });

  async function loadAssessments() {
    const { assessments } = await api('GET', `/classes/${current.id}/assessments`);
    $('#assessList').replaceChildren(...(assessments.length ? assessments.map(a => el('div', { class: 'slot' },
      el('b', { text: `${a.kind === 'quiz' ? 'Quiz' : 'Assignment'} · ${a.title}` }),
      el('span', { class: 'muted', text: `  due ${a.dueDate || 'no date'} · ${a.maxMarks} marks · ${a.submissions} submitted` }),
      el('div', {},
        el('button', { class: 'ghost sm', text: 'Submissions', on: { click: () => showSubmissions(a) } }), ' ',
        el('button', { class: 'ghost sm', text: 'Delete', on: { click: () => deleteAssessment(a) } })),
      el('div', { id: 'subs-' + a.id }))) : [el('p', { class: 'muted', text: 'No quizzes or assignments yet.' })]));
  }

  async function loadQuestionBank() {
    const { questions } = await api('GET', `/classes/${current.id}/question-bank`);
    $('#questionBankList').replaceChildren(...(questions.length ? questions.map(q => {
      const card = el('article', { class: 'slot' },
        el('b', { text: `${q.questionType.toUpperCase()} · ${q.prompt}` }),
        el('span', { class: 'muted', text: ` · ${q.topic || 'Uncategorized'} · ${q.difficulty} · ${q.marks} marks${q.archived ? ' · ARCHIVED' : ''}` }),
        el('p', { class: 'muted', text: `Outcome: ${q.learningOutcome || 'Not specified'} · Tags: ${q.tags.join(', ') || 'None'}` }),
        q.questionType === 'mcq' ? el('p', { class: 'muted', text: `Options: ${q.options.join(' | ')} · Correct option ${q.correctIndex + 1}` }) : null);
      if (!q.archived) {
        const pick = el('input', { type: 'checkbox', name: 'examQuestion', value: String(q.id), 'aria-label': `Include question ${q.id} in exam` });
        card.append(el('label', { class: 'muted' }, pick, ' Include in exam'), el('button', { class: 'ghost sm', text: 'Archive question', on: { click: async () => { try { await api('DELETE', `/question-bank/${q.id}`); toast('Question archived'); await loadQuestionBank(); } catch (err) { fail(err); } } } }));
      }
      return card;
    }) : [el('p', { class: 'muted', text: 'No questions in this class bank yet.' })]));
  }

  async function loadExams() {
    const { exams } = await api('GET', `/classes/${current.id}/exams`);
    $('#examList').replaceChildren(...(exams.length ? exams.map(exam => {
      const card = el('article', { class: 'slot' },
        el('b', { text: `${exam.title} · ${exam.status}` }),
        el('p', { class: 'muted', text: `${exam.questionCount} questions · ${exam.durationMinutes} minutes · ${exam.maxAttempts} attempt(s)` }),
        el('p', { class: 'muted', text: `${new Date(exam.opensAt).toLocaleString()} – ${new Date(exam.closesAt).toLocaleString()}` }));
      if (exam.published !== undefined) card.append(el('button', { class: 'ghost sm', text: exam.published ? 'Unpublish' : 'Publish', on: { click: async () => {
        try { await api('PATCH', `/exams/${exam.id}`, { published: !exam.published }); toast(exam.published ? 'Exam unpublished' : 'Exam published'); await loadExams(); }
        catch (err) { fail(err); }
      } } }));
      return card;
    }) : [el('p', { class: 'muted', text: 'No exams created for this class yet.' })]));
  }

  $('#examForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    const questionBankIds = [...document.querySelectorAll('#questionBankList input[name="examQuestion"]:checked')].map(x => Number(x.value));
    if (!questionBankIds.length) { toast('Select at least one active question from the question bank'); return; }
    const opensAt = new Date(f.opensAt.value), closesAt = new Date(f.closesAt.value);
    if (Number.isNaN(opensAt.getTime()) || Number.isNaN(closesAt.getTime()) || closesAt <= opensAt) { toast('Choose a valid exam closing time after its opening time'); return; }
    try {
      await api('POST', `/classes/${current.id}/exams`, {
        title: f.title.value.trim(), instructions: f.instructions.value.trim(),
        opensAt: opensAt.toISOString(), closesAt: closesAt.toISOString(),
        durationMinutes: Number(f.durationMinutes.value), maxAttempts: Number(f.maxAttempts.value),
        published: f.published.checked, questionBankIds
      });
      e.target.reset();
      document.querySelectorAll('#questionBankList input[name="examQuestion"]').forEach(x => { x.checked = false; });
      toast('Exam created from the selected question-bank items');
      await loadExams();
    } catch (err) { fail(err); }
  });

  $('#questionBankForm').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target.elements; const type = f.questionType.value;
    const options = f.options.value.split('\n').map(x => x.trim()).filter(Boolean);
    const payload = { questionType: type, prompt: f.prompt.value.trim(), marks: Number(f.marks.value), topic: f.topic.value.trim(), difficulty: f.difficulty.value, learningOutcome: f.learningOutcome.value.trim(), tags: f.tags.value.split(',').map(x => x.trim()).filter(Boolean) };
    if (type === 'mcq') { payload.options = options; payload.correctIndex = Number(f.correctOption.value) - 1; }
    try { await api('POST', `/classes/${current.id}/question-bank`, payload); e.target.reset(); toast('Question saved to class bank'); await loadQuestionBank(); }
    catch (err) { fail(err); }
  });

  async function showSubmissions(a) {
    try {
      const { submissions } = await api('GET', `/assessments/${a.id}/submissions`);
      $('#subs-' + a.id).replaceChildren(...(submissions.length ? submissions.map(s => el('div', { class: 'slot' },
        el('span', { text: `${s.name} (${s.username}) · ${s.submittedAt}${s.late ? ' · LATE' : ''}` }),
        a.kind === 'quiz'
          ? el('span', { class: 'muted', text: `  score ${s.score}/${a.maxMarks}` })
          : gradeForm(a, s))) : [el('p', { class: 'muted', text: 'No submissions yet.' })]));
    } catch (err) { fail(err); }
  }

  function gradeForm(a, s) {
    const score = el('input', { type: 'number', min: '0', max: String(a.maxMarks), required: true, value: s.graded ? String(s.score) : '', 'aria-label': 'Marks' });
    const feedback = el('input', { maxlength: '500', placeholder: 'Feedback', value: s.feedback || '' });
    const form = el('form', { class: 'stack' },
      el('p', { class: 'muted', text: `Answer: ${s.answer || '-'}` }),
      el('div', {}, score, ' ', feedback, ' ', el('button', { class: 'sm', text: s.graded ? 'Update grade' : 'Save grade' })));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await api('POST', `/submissions/${s.id}/grade`, { score: Number(score.value), feedback: feedback.value.trim() });
        toast('Grade saved');
        await showSubmissions(a);
      } catch (err) { fail(err); }
    });
    return form;
  }

  async function deleteAssessment(a) {
    if (!confirm(`Delete "${a.title}" and all its submissions? This cannot be undone.`)) return;
    try { await api('DELETE', `/assessments/${a.id}`); toast('Deleted'); await loadAssessments(); }
    catch (err) { fail(err); }
  }

  $('#assessForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    const kind = f.kind.value;
    let questions = [];
    if (kind === 'quiz') {
      const lines = f.questions.value.split('\n').map(s => s.trim()).filter(Boolean);
      questions = lines.map(line => {
        const p = line.split('|').map(s => s.trim());
        return p.length === 6 ? { text: p[0], options: p.slice(1, 5), correct: Number(p[5]) } : null;
      });
      if (!questions.length || questions.includes(null)) return toast('Each question line: Question | A | B | C | D | correct (1-4)');
    }
    try {
      await api('POST', `/classes/${current.id}/assessments`, {
        kind, title: f.title.value.trim(), dueDate: f.dueDate.value, maxMarks: Number(f.maxMarks.value),
        instructions: f.instructions.value.trim(), questions,
      });
      e.target.reset();
      toast('Published');
      await loadAssessments();
    } catch (err) { fail(err); }
  });

  async function loadTimetable() {
    const { week } = await api('GET', '/timetable');
    $('#timetable').replaceChildren(...DAYS.map(d => el('div', { class: 'glass day' },
      el('h3', { text: d }),
      ...(week[d].length ? week[d].map(s => el('div', { class: 'slot' },
        el('b', { text: s.time }), ` ${s.code} · Section ${s.section}`,
        el('span', { class: 'muted', text: `Room ${s.room} · ${s.teacher}` }))) : [el('p', { class: 'muted', text: 'No classes' })]))));
  }

  let attDate = '';
  $('#attendanceForm').addEventListener('submit', e => {
    e.preventDefault();
    attDate = e.target.elements.date.value;
    if (!attDate) return toast('Choose a date');
    if (!current.roster.length) return $('#attendanceBox').replaceChildren(el('p', { class: 'muted', text: 'Add students to this class first.' }));
    $('#attendanceBox').replaceChildren(
      el('p', { class: 'muted', text: `Marking attendance for ${attDate}` }),
      ...current.roster.map(s => el('div', { class: 'slot' }, el('span', { text: `${s.name} (${s.username})` }),
        el('select', { name: s.username }, ...['present', 'late', 'absent'].map(v => el('option', { value: v, text: v }))))),
      el('button', { text: 'Save attendance', on: { click: saveAttendance } }));
  });

  async function saveAttendance() {
    const records = [...$('#attendanceBox').querySelectorAll('select')].map(s => ({ username: s.name, status: s.value }));
    try {
      await api('POST', `/classes/${current.id}/attendance`, { date: attDate, records });
      toast('Attendance saved');
      await loadAttendanceSummary();
    } catch (err) { fail(err); }
  }

  async function loadAttendanceSummary() {
    $('#attendanceBox').replaceChildren();
    try {
      const { sessions, students } = await api('GET', `/classes/${current.id}/attendance`);
      $('#attendanceSummary').replaceChildren(
        el('p', { class: 'muted', text: `${sessions.length} session${sessions.length === 1 ? '' : 's'} marked` }),
        ...(students.length ? students.map(s => el('div', {}, el('span', { text: `${s.name}: ${s.percent === null ? 'no sessions yet' : s.percent + '%'}` }),
          el('span', { class: 'muted', text: s.eligible ? '' : ' · below minimum attendance' }))) : [el('p', { class: 'muted', text: 'No students enrolled.' })]));
    } catch (err) { fail(err); }
  }

  async function loadRecordingList() {
    const { recordings } = await api('GET', `/classes/${current.id}/recordings`);
    $('#recordingList').replaceChildren(...(recordings.length ? recordings.map(r => el('div', { class: 'slot' },
      el('b', { text: r.title }), el('span', { class: 'muted', text: r.recordedOn ? ` · recorded ${r.recordedOn}` : '' }), ' ',
      el('button', { class: 'ghost sm', text: 'Delete', on: { click: () => deleteRecording(r) } }))) : [el('p', { class: 'muted', text: 'No recordings yet.' })]));
  }

  async function deleteRecording(r) {
    if (!confirm(`Delete the recording "${r.title}"?`)) return;
    try { await api('DELETE', `/recordings/${r.id}`); toast('Recording deleted'); await loadRecordingList(); }
    catch (err) { fail(err); }
  }

  $('#recordingForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    try {
      await api('POST', `/classes/${current.id}/recordings`, { title: f.title.value.trim(), url: f.url.value.trim(), recordedOn: f.recordedOn.value });
      e.target.reset();
      toast('Recording added');
      await loadRecordingList();
    } catch (err) { fail(err); }
  });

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

  $('#teacherAiForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f=e.target.elements, result=$('#teacherAiResult'), button=e.target.querySelector('button[type="submit"],button:not([type])');
    if(!f.consent.checked) return toast('Confirm the AI data-sharing notice first');
    button.disabled=true; button.textContent='Generating…'; result.textContent='Generating a draft…';
    try {
      const data=await api('POST','/teacher/ai/assist',{classId:Number(f.classId.value),mode:f.mode.value,prompt:f.prompt.value.trim(),consent:true});
      result.replaceChildren(el('h3',{text:`${data.mode.replaceAll('-',' ')} · ${data.class.code} ${data.class.section}`}),el('p',{class:'muted',text:data.answer}),el('p',{class:'muted',text:data.disclaimer}));
    } catch(err) { result.textContent=err.message; fail(err); }
    finally { button.disabled=false; button.textContent='Generate draft'; }
  });

  $('#courseForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    try {
      await api('POST', '/courses', { code: f.code.value.trim(), title: f.title.value.trim() });
      e.target.reset();
      toast('Course added');
      await loadCourses();
    } catch (err) { fail(err); }
  });

  $('#classForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements;
    const body = {
      courseId: Number(f.courseId.value), section: f.section.value.trim(), term: f.term.value.trim(),
      day: f.day.value, time: f.time.value.trim(), room: f.room.value.trim(), capacity: Number(f.capacity.value),
    };
    if (me.role === 'admin' && f.teacherUsername.value.trim()) body.teacherUsername = f.teacherUsername.value.trim();
    try {
      await api('POST', '/classes', body);
      e.target.reset();
      toast('Class created');
      await renderClasses();
    } catch (err) { fail(err); }
  });

  $('#addStudentForm').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('POST', `/classes/${current.id}/students`, { username: e.target.elements.username.value.trim() });
      e.target.reset();
      toast('Student added');
      await openClass(current.id);
    } catch (err) { fail(err); }
  });

  $('#deleteClass').addEventListener('click', async () => {
    if (!confirm('Delete this class and remove all its students? This cannot be undone.')) return;
    try {
      await api('DELETE', `/classes/${current.id}`);
      toast('Class deleted');
      go('classes');
    } catch (err) { fail(err); }
  });

  document.addEventListener('click', e => {
    const v = e.target.closest('[data-view]');
    if (v) return go(v.dataset.view);
    if (e.target.closest('[data-logout]')) {
      if(classDoubtStream)classDoubtStream.close();classDoubtStream=null;classDoubtStreamId=null;
      api('POST', '/logout').catch(() => {}).finally(() => { me = null; show('signin'); });
    }
  });

  boot();
})();
