'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

const ROOT = path.join(__dirname, '..');
let server, base;
before(async () => {
  server = http.createServer(createApp(openDb(':memory:')));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('landing page is served with a strict CSP and links to the three portals', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.doesNotMatch(r.headers.get('content-security-policy'), /unsafe-inline/);
  const html = await r.text();
  for (const href of ['/student/', '/teacher/', '/admin/']) assert.ok(html.includes(`href="${href}"`), href);
  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /\son[a-z]+=/i);
});

test('the visual system loads no external resources and respects reduced motion', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public/admin/styles.css'), 'utf8');
  assert.doesNotMatch(css, /url\(\s*['"]?https?:/i);
  assert.doesNotMatch(css, /@import/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /:focus-visible/);
});

test('every console still uses the shared stylesheet and the landing page is reachable', async () => {
  for (const p of ['/admin/', '/teacher/', '/student/']) {
    assert.match(await (await fetch(base + p)).text(), /href="(\/admin\/)?styles\.css"|href="\/admin\/styles\.css"/, p);
  }
  assert.equal((await fetch(base + '/%2e%2e/package.json')).status, 404);
});

test('student UI CSP permits private PDF framing only from the configured storage origin',async()=>{
  const old=process.env.STORAGE_ENDPOINT;process.env.STORAGE_ENDPOINT='https://account.r2.cloudflarestorage.com';
  try{const r=await fetch(base+'/student/');const csp=r.headers.get('content-security-policy');assert.match(csp,/frame-src 'self' https:\/\/account\.r2\.cloudflarestorage\.com/);assert.match(csp,/connect-src 'self' https:\/\/account\.r2\.cloudflarestorage\.com/);}
  finally{if(old===undefined)delete process.env.STORAGE_ENDPOINT;else process.env.STORAGE_ENDPOINT=old;}
});

test('student service worker is served from the student scope with safe notification content',async()=>{
  const r=await fetch(base+'/student/sw.js');assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/javascript/);
  const sw=await r.text();assert.match(sw,/addEventListener\('push'/);assert.match(sw,/showNotification/);assert.match(sw,/notificationclick/);assert.match(sw,/String\(parsed\.title/);assert.doesNotMatch(sw,/innerHTML/);
});
