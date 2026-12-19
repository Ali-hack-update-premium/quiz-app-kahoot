const { root } = require('../support/env');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../server/storage/db');
const { server, io } = require('../server');

const BRANDING_FILE = process.env.QUIZ_BRANDING_PATH;
let base;
let tick = 0;

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  io.close();
  server.closeAllConnections?.();
});

function writeBranding(obj) {
  fs.writeFileSync(BRANDING_FILE, typeof obj === 'string' ? obj : JSON.stringify(obj));
  const t = new Date(Date.now() + 5000 * ++tick);
  fs.utimesSync(BRANDING_FILE, t, t);
}

test('/theme.css serves the default theme as CSS that browsers revalidate', async () => {
  const res = await fetch(`${base}/theme.css`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/css/);
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  assert.ok(res.headers.get('etag'));
  const css = await res.text();
  assert.match(css, /--accent: #5b4bdb;/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
});

test('/theme.css answers 304 when nothing has changed', async () => {
  const first = await fetch(`${base}/theme.css`);
  const etag = first.headers.get('etag');
  // Plain http request: fetch() would add "Cache-Control: no-cache" itself, which (correctly) forces a full reply.
  const status = await new Promise((resolve, reject) => {
    http.get(`${base}/theme.css`, { headers: { 'If-None-Match': etag } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    }).on('error', reject);
  });
  assert.equal(status, 304);
});

test('editing branding.json changes the pages on the next request, with no restart', async () => {
  const before = await fetch(`${base}/theme.css`);
  const oldTag = before.headers.get('etag');

  writeBranding({ appName: 'Mathe Quiz', tagline: 'Jede Woche neu', colors: { light: { accent: '#ff5500' } }, radius: '4px' });

  const res = await fetch(`${base}/theme.css`);
  const css = await res.text();
  assert.match(css, /--accent: #ff5500;/);
  assert.match(css, /--radius: 4px;/);
  assert.notEqual(res.headers.get('etag'), oldTag);

  const api = await (await fetch(`${base}/api/branding`)).json();
  assert.equal(api.appName, 'Mathe Quiz');
  assert.equal(api.tagline, 'Jede Woche neu');
});

test('/api/branding exposes only public fields', async () => {
  const text = await (await fetch(`${base}/api/branding`)).text();
  const data = JSON.parse(text);
  assert.deepEqual(Object.keys(data).sort(), ['answerColors', 'appName', 'defaultBackground', 'favicon', 'fonts', 'logo', 'tagline', 'theme']);
  assert.ok(!/password|secret|hash/i.test(text));
});

test('the theme is public: internet visitors through a tunnel can load it', async () => {
  const headers = { 'X-Forwarded-For': '203.0.113.9' };
  assert.equal((await fetch(`${base}/theme.css`, { headers })).status, 200);
  assert.equal((await fetch(`${base}/api/branding`, { headers })).status, 200);
  assert.equal((await fetch(`${base}/shared/base.css`, { headers })).status, 200);
  assert.equal((await fetch(`${base}/shared/brand.js`, { headers })).status, 200);
});

test('a broken branding.json keeps the last good theme and is written to the error log', async () => {
  writeBranding({ appName: 'Stable Name' });
  assert.equal((await (await fetch(`${base}/api/branding`)).json()).appName, 'Stable Name');
  store.db.exec('DELETE FROM error_log');

  writeBranding('{ this is not json');
  const api = await (await fetch(`${base}/api/branding`)).json();
  assert.equal(api.appName, 'Stable Name');
  assert.equal((await fetch(`${base}/theme.css`)).status, 200);

  const rows = store.listErrors().filter((r) => r.source === 'branding');
  assert.equal(rows.length, 1);
  assert.match(rows[0].message, /not valid JSON/);
});

test('invalid values in branding.json are logged and replaced by defaults', async () => {
  store.db.exec('DELETE FROM error_log');
  writeBranding({ colors: { light: { accent: 'red; } body{display:none' } } });
  const css = await (await fetch(`${base}/theme.css`)).text();
  assert.match(css, /--accent: #5b4bdb;/);
  assert.ok(!css.includes('display:none'));
  assert.equal(store.listErrors().filter((r) => r.source === 'branding').length, 1);
});

test('the login and admin pages are styled from the shared theme, not their own colors', async () => {
  for (const url of ['/admin/login.html']) {
    const html = await (await fetch(`${base}${url}`)).text();
    assert.match(html, /href="\/theme\.css"/);
    assert.match(html, /href="\/shared\/base\.css"/);
    assert.match(html, /src="\/shared\/brand\.js"/);
    assert.ok(!/#[0-9a-f]{6}\b/i.test(html), `${url} must not hard-code colors`);
  }
});

test('shared stylesheet uses theme variables and no fixed colors', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'shared', 'base.css'), 'utf8');
  assert.match(css, /var\(--accent\)/);
  assert.match(css, /var\(--bg\)/);
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'base.css must not hard-code colors');
});
