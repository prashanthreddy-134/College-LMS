(() => {
  'use strict';
  const shell = document.querySelector('#shell');
  const side = shell?.querySelector('.side');
  const main = shell?.querySelector('main');
  if (!shell || !side || !main || side.dataset.workspaceNavReady) return;
  side.dataset.workspaceNavReady = '1';

  const title = document.title.toLowerCase();
  const role = title.includes('teacher') ? 'teacher' : title.includes('administrator') ? 'admin' : 'student';

  const rootIds = role === 'student' ? ['overview','class']
    : role === 'teacher' ? ['overview','classes','detail']
    : ['overview','accounts','audit','college','profiles','student-services'];

  const roots = rootIds.map(id => document.getElementById('v-' + id)).filter(Boolean);
  const oldNav = side.querySelector('nav');
  const nav = document.createElement('nav');
  nav.className = 'workspace-main-nav';
  nav.setAttribute('aria-label', role + ' portal sections');
  if (oldNav) oldNav.replaceWith(nav);
  else side.insertBefore(nav, side.querySelector('.who'));

  const entries = [];
  let activeRoot = roots.find(r => !r.hidden) || roots[0];
  let activeFeature = null;

  function splitRoot(root, rootLabel) {
    const nodes = [...root.children];
    const header = nodes.find(n => n.matches('.ph, header.ph')) || null;
    const groups = [];
    let group = null;
    for (const node of nodes) {
      if (node === header) continue;
      if (node.tagName === 'H2' || node.tagName === 'H3') {
        group = document.createElement('section');
        group.className = 'workspace-feature';
        group.dataset.workspaceFeature = '';
        const label = node.textContent.trim().replace(/\s+/g,' ');
        group.dataset.featureLabel = label;
        group.append(node);
        groups.push(group);
      } else if (group) group.append(node);
    }
    const dashboard = document.createElement('section');
    dashboard.className = 'workspace-feature workspace-dashboard';
    dashboard.dataset.workspaceFeature = 'dashboard';
    for (const node of nodes) {
      if (node === header) dashboard.append(node);
      else if (!groups.some(g => g.contains(node)) && !['H2','H3'].includes(node.tagName)) dashboard.append(node);
    }
    root.replaceChildren(dashboard, ...groups);
    return [{id:'dashboard',label:rootLabel,panel:dashboard}, ...groups.map((panel,i)=>({
      id:'feature-'+i,label:panel.dataset.featureLabel,panel
    }))];
  }

  const rootPages = roots.map(root => {
    const id = root.id.slice(2);
    const label = id === 'overview' ? 'Dashboard'
      : id === 'classes' ? 'Classes'
      : id === 'detail' ? 'Class workspace'
      : id === 'class' ? 'Class workspace'
      : id === 'accounts' ? 'Accounts'
      : id === 'audit' ? 'Audit log'
      : id === 'college' ? 'College setup'
      : id === 'profiles' ? 'Academic profiles'
      : id === 'student-services' ? 'Student services' : id;
    const pages = splitRoot(root,label);
    return {root,id,label,pages};
  });

  function showRoot(target) {
    rootPages.forEach(item => item.root.hidden = item !== target);
    activeRoot = target.root;
    activeFeature = target.pages[0];
    target.pages.forEach(page => page.panel.hidden = page !== activeFeature);
    nav.querySelectorAll('[data-root-link]').forEach(b => {
      b.classList.toggle('on', b.dataset.rootLink === target.id);
      b.setAttribute('aria-expanded', String(b.dataset.rootLink === target.id));
    });
    nav.querySelectorAll('[data-feature-link]').forEach(b => {
      b.classList.toggle('on', b.dataset.root === target.id && b.dataset.featureLink === 'dashboard');
    });
  }

  function showFeature(target, page) {
    if (activeRoot !== target.root) showRoot(target);
    target.pages.forEach(p => p.panel.hidden = p !== page);
    activeFeature = page;
    nav.querySelectorAll('[data-feature-link]').forEach(b => {
      const selected = b.dataset.root === target.id && b.dataset.featureLink === page.id;
      b.classList.toggle('on', selected);
      if (selected) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current');
    });
  }

  rootPages.forEach(target => {
    const group = document.createElement('div');
    group.className = 'workspace-nav-group';
    const rootButton = document.createElement('button');
    rootButton.type = 'button';
    rootButton.className = 'workspace-root-link';
    rootButton.dataset.rootLink = target.id;
    rootButton.textContent = target.label;
    rootButton.addEventListener('click', () => showRoot(target));
    group.append(rootButton);

    const sub = document.createElement('div');
    sub.className = 'workspace-subnav';
    target.pages.forEach(page => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.featureLink = page.id;
      b.dataset.root = target.id;
      b.textContent = page.id === 'dashboard' ? 'Overview' : page.label;
      b.addEventListener('click', () => showFeature(target,page));
      sub.append(b);
    });
    group.append(sub);
    nav.append(group);
  });

  // Open the existing default page; API and form event handlers remain untouched.
  const initial = rootPages.find(x => !x.root.hidden) || rootPages[0];
  showRoot(initial);

  // Class detail/back controls can change the visible root outside this navigation.
  const observer = new MutationObserver(() => {
    const visible = rootPages.find(x => !x.root.hidden);
    if (visible && visible.root !== activeRoot) showRoot(visible);
  });
  rootPages.forEach(x => observer.observe(x.root,{attributes:true,attributeFilter:['hidden']}));
})();
