'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test('production migration workspaces exist without replacing the v1.21.0 legacy app', () => {
  for (const file of [
    'apps/web/package.json', 'apps/web/src/main.tsx', 'apps/api/wrangler.toml',
    'apps/api/src/index.ts', 'packages/database/prisma/schema.prisma',
    'docs/migration/PHASE-1-ARCHITECTURE.md', 'docs/migration/PHASE-1-OPERATIONS.md'
  ]) assert.ok(fs.existsSync(path.join(root, file)), `missing ${file}`);
  assert.ok(fs.existsSync(path.join(root, 'src/index.js')));
  assert.ok(fs.existsSync(path.join(root, 'public/student/index.html')));
});

test('new browser bundle contains no privileged provider credentials', () => {
  const files = ['apps/web/src/main.tsx', 'apps/web/src/styles.css', 'apps/web/index.html'];
  const content = files.map((file) => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');
  assert.doesNotMatch(content, /service_role|SUPABASE_SERVICE_ROLE_KEY|DATABASE_URL|OPENAI_API_KEY|-----BEGIN PRIVATE KEY-----/i);
});

test('Cloudflare Worker exposes health endpoint and keeps database keys server-side', () => {
  const worker = fs.readFileSync(path.join(root, 'apps/api/src/index.ts'), 'utf8');
  assert.match(worker, /app\.get\('\/health'/);
  assert.match(worker, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(worker, /Access-Control-Allow-Origin.*\*/i);
});
