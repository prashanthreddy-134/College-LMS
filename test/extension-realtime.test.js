'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
test('extension request and decision workflows publish scoped realtime events', () => {
  const workflows = fs.readFileSync(path.join(root, 'src/workflows.js'), 'utf8');
  assert.match(workflows, /event:\s*'extension\.request'/);
  assert.match(workflows, /event:\s*'extension\.decision'/);
  assert.match(workflows, /recipientIds:\s*\[u\.id,\s*a\.teacher_id\]/);
  assert.match(workflows, /recipientIds:\s*\[row\.student_id,\s*row\.teacher_id\]/);
});
test('student and teacher portals refresh visible request-related data from realtime events', () => {
  const student = fs.readFileSync(path.join(root, 'public/student/app.js'), 'utf8');
  const teacher = fs.readFileSync(path.join(root, 'public/teacher/app.js'), 'utf8');
  assert.match(student, /addEventListener\('extension\.decision'.*loadClassWorkflows\(id\)/);
  assert.match(teacher, /addEventListener\('extension\.request'.*loadTeacherInbox\(\)/);
});
