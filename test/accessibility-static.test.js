'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const pages = ['public/index.html', 'public/student/index.html', 'public/teacher/index.html', 'public/admin/index.html'];

test('all portal documents declare language and responsive viewport', () => {
  for (const file of pages) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(html, /<html\b[^>]*\blang="[a-z-]+"/i, file);
    assert.match(html, /<meta\s+name="viewport"/i, file);
    assert.match(html, /<main\b/i, file);
  }
});

test('static form controls have programmatic labels and buttons have accessible names', () => {
  for (const file of pages) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    const controls = [...html.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)];
    const labelledControls = [...html.matchAll(/<label\b[^>]*>[\s\S]*?<(?:input|select|textarea)\b[\s\S]*?<\/label>/gi)];
    const explicitlyNamed = controls.filter(([, , attrs]) => /\baria-label\s*=|\baria-labelledby\s*=|\btitle\s*=/.test(attrs));
    assert.equal(labelledControls.length + explicitlyNamed.length, controls.length, `${file}: every control must have an accessible name`);
    const buttons = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)];
    for (const [, attrs, content] of buttons) {
      const text = content.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/g, ' ').trim();
      assert.ok(text || /\baria-label\s*=|\btitle\s*=/.test(attrs), `${file}: unnamed button`);
    }
    const images = [...html.matchAll(/<img\b([^>]*)>/gi)];
    for (const [, attrs] of images) assert.match(attrs, /\balt\s*=/i, `${file}: image missing alt`);
  }
});

test('shared stylesheet includes visible keyboard focus and reduced-motion support', () => {
  const css = fs.readFileSync(path.join(root, 'public/admin/styles.css'), 'utf8');
  assert.match(css, /:focus-visible\s*\{/);
  assert.match(css, /prefers-reduced-motion\s*:\s*reduce/);
});

test('important dynamic status and modal regions expose assistive-technology semantics', () => {
  const student = fs.readFileSync(path.join(root, 'public/student/index.html'), 'utf8');
  const teacher = fs.readFileSync(path.join(root, 'public/teacher/index.html'), 'utf8');
  const admin = fs.readFileSync(path.join(root, 'public/admin/index.html'), 'utf8');
  assert.match(student, /id="materialReader"[^>]*role="dialog"[^>]*aria-modal="true"/);
  assert.match(student, /id="studentRiskSummary"[^>]*aria-live="polite"/);
  assert.match(student, /id="toast"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(teacher, /id="teacherDoubts"[^>]*aria-live="polite"/);
  assert.match(admin, /id="toast"[^>]*role="status"[^>]*aria-live="polite"/);
});
