// The GitHub Pages site in a real browser, talking to the real Worker bundle (workerd) and the fake Supabase.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { Miniflare } = require('miniflare');
const { build } = require('../cloud/build');
const fake = require('../support/fake-supabase');
const browserHelper = require('../support/browser');

const skip = browserHelper.findChrome() ? false : 'Chrome not found (set CHROME_PATH to run browser tests)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = '/quiz-app';

let sb, mf, workerUrl, site, siteUrl, browser, token, problems;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-pages-'));

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
function serve(root) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (!p.startsWith(`${BASE}/`) && p !== BASE) { res.writeHead(404); return res.end(); }
      p = p.slice(BASE.length) || '/';
      let file = path.join(root, p);
      if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}
const api = async (p, { method = 'GET', body, auth = true } = {}) => {
  const res = await fetch(`${workerUrl}${p}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: auth && token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, data: await res.json().catch(() => null) };
};

const quiz = {
  title: 'Pages Quiz', language: 'en',
  questions: [
    { type: 'mcq', text: '<p>Capital of France?</p>', answers: [{ id: 'a', text: 'Paris', correct: true }, { id: 'b', text: 'Rome', correct: false }], timeLimitSec: 30, weight: 10 },
    { type: 'tf', text: '<p>The sky is blue.</p>', answers: [{ id: 'true', correct: true }, { id: 'false', correct: false }], timeLimitSec: 30, weight: 10 },
  ],
};

before(async () => {
  if (skip) return;
  sb = fake.create({ key: 'sb_secret_test' });
  const port = await sb.start();
  const out = path.join(dir, 'worker.js');
  const workerPort = await new Promise((resolve) => { const probe = http.createServer().listen(0, '127.0.0.1', () => { const { port: free } = probe.address(); probe.close(() => resolve(free)); }); });
  await build({ outfile: out, settings: { SUPABASE_URL: typeof port === 'string' ? port : `http://127.0.0.1:${port.port || port}`, SUPABASE_KEY: 'sb_secret_test', ADMIN_PASSWORD: 'pw', WORKER_URL: `http://127.0.0.1:${workerPort}` } });
  mf = new Miniflare({ host: '127.0.0.1', port: workerPort, name: 'w', modules: true, script: fs.readFileSync(out, 'utf8'), compatibilityDate: '2024-09-01' });
  workerUrl = String(await mf.ready).replace(/\/+$/, '');
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'build-pages.js')], { env: { ...process.env, PAGES_OUT: path.join(dir, 'site'), PAGES_BASE: BASE, WORKER_URL: workerUrl, POLL_MS: '600' }, stdio: 'pipe' });
  site = await serve(path.join(dir, 'site'));
  siteUrl = `http://127.0.0.1:${site.address().port}${BASE}`;
  browser = await browserHelper.launch();
  problems = [];
  const login = await api('/api/admin/login', { method: 'POST', body: { password: 'pw' }, auth: false });
  token = login.data.token;
  assert.equal((await api('/api/admin/templates', { method: 'POST', body: quiz })).status, 201);
});
after(async () => {
  if (browser) await browser.close();
  if (site) site.close();
  if (mf) await mf.dispose();
  if (sb) await sb.stop();
});

async function newPage(name, viewport = { width: 390, height: 800, isMobile: true, hasTouch: true }) {
  const ctx = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser);
  const page = await ctx.newPage();
  await page.setViewport(viewport);
  page.on('pageerror', (e) => problems.push(`${name}: pageerror ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (404|401)/.test(m.text())) problems.push(`${name}: console ${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon|status of 401/.test(r.url()) && r.status() !== 401) problems.push(`${name}: http ${r.status()} ${r.url()}`); });
  return page;
}

test('the admin logs in on the Pages site and sees the quizzes and a QR code', { skip }, async () => {
  const page = await newPage('admin', { width: 1280, height: 900 });
  await page.goto(`${siteUrl}/admin/`);
  await page.waitForFunction(() => location.pathname.endsWith('/admin/login.html'), { timeout: 8000 });
  await page.type('input[type=password]', 'wrong');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /wrong/i.test(document.body.innerText), { timeout: 8000 });
  await page.$eval('input[type=password]', (i) => (i.value = ''));
  await page.type('input[type=password]', 'pw');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.pathname === '/quiz-app/admin/' && /Pages Quiz/.test(document.body.innerText), { timeout: 10000 });
  const created = await api('/api/admin/sessions', { method: 'POST', body: { quiz: 'Pages Quiz' } });
  await page.goto(`${siteUrl}/admin/session.html?code=${created.data.code}`);
  await page.waitForSelector('img.qr', { timeout: 8000 });
  await page.waitForFunction(() => { const i = document.querySelector('img.qr'); return i && i.complete && i.naturalWidth > 0; }, { timeout: 8000 });
  assert.match(await page.$eval('img.qr', (i) => i.src), new RegExp(`^${workerUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/api/admin/sessions/${created.data.code}/qr.svg`));
  await page.close(); // an open page would ask once more for the closed session
  await api(`/api/admin/sessions/${created.data.code}`, { method: 'DELETE' });
  assert.deepEqual(problems, []);
});

// The page keeps itself up to date: nobody presses reload.
test('the live session page follows the quiz: joining, countdown, answers, background', { skip }, async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'a.png');
  const up = await (await fetch(`${workerUrl}/api/admin/backgrounds`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` } })).json();
  assert.equal((await api('/api/admin/templates', { method: 'POST', body: { ...quiz, title: 'Live Quiz', background: up.file } })).status, 201);
  const { data } = await api('/api/admin/sessions', { method: 'POST', body: { quiz: 'Live Quiz' } });
  const page = await newPage('live', { width: 1280, height: 900 });
  await page.goto(`${siteUrl}/admin/login.html`);
  await page.type('input[type=password]', 'pw');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Live Quiz/.test(document.body.innerText), { timeout: 10000 });
  await page.goto(`${siteUrl}/admin/session.html?code=${data.code}`);
  await page.waitForSelector('img.qr', { timeout: 8000 });
  const shows = (id, re) => page.waitForFunction((i, r) => new RegExp(r).test(document.getElementById(i).textContent), { timeout: 8000 }, id, re);
  assert.match(await page.$eval('#bg', (b) => b.style.getPropertyValue('--quiz-background')), new RegExp(`/backgrounds/${up.file}`));

  const phone = await newPage('phone');
  await phone.goto(`${siteUrl}/play/?s=${data.code}`);
  await phone.waitForSelector('form.join-card input');
  assert.match(await phone.evaluate(() => document.documentElement.outerHTML), new RegExp(`/backgrounds/${up.file}`));
  await phone.type('form.join-card input', 'Zed');
  await phone.click('form.join-card button[type=submit]');
  await shows('players', 'Zed');
  await page.click('#btn-main');
  await shows('phase-badge', 'Players are answering');
  const seconds = () => page.$eval('#timer-fact', (e) => parseInt(e.textContent, 10));
  const first = await seconds();
  await sleep(2200);
  assert.ok((await seconds()) < first, 'the countdown runs');
  await phone.waitForSelector('.qv-answer[data-id="a"]:not(:disabled)');
  await phone.click('.qv-answer[data-id="a"]');
  await shows('answered-fact', '^1 of 1');
  await shows('phase-badge', 'revealed');

  await page.goto(`${siteUrl}/admin/sessions.html`);
  await page.waitForFunction((c) => document.body.innerText.includes(c), { timeout: 8000 }, data.code); // the list of open sessions
  await api(`/api/admin/sessions/${data.code}`, { method: 'DELETE' });
  await page.waitForFunction((c) => !document.body.innerText.includes(c), { timeout: 8000 }, data.code);
  assert.deepEqual(problems, []);
});

test('the admin downloads a quiz with its answers, without a session', { skip }, async () => {
  const page = await newPage('answers', { width: 1280, height: 900 });
  await page.goto(`${siteUrl}/admin/login.html`);
  await page.type('input[type=password]', 'pw');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Pages Quiz/.test(document.body.innerText), { timeout: 10000 });
  assert.equal(await page.evaluate(() => typeof window.QuizPdf), 'undefined'); // the big PDF code is not loaded until it is needed
  await page.evaluate(() => {
    const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b) => { b.arrayBuffer().then((a) => { window.__pdf = { type: b.type, size: a.byteLength, head: String.fromCharCode(...new Uint8Array(a).slice(0, 5)) }; }); return make(b); };
    HTMLAnchorElement.prototype.click = function () { window.__name = this.download; };
    const tr = [...document.querySelectorAll('#rows tr')].find((r) => /Pages Quiz/.test(r.innerText));
    [...tr.querySelectorAll('button')].find((b) => b.textContent === 'Answers PDF').click();
  });
  await page.waitForFunction(() => window.__pdf && window.__name, { timeout: 15000 });
  const got = await page.evaluate(() => ({ ...window.__pdf, name: window.__name, message: document.getElementById('message').textContent }));
  assert.equal(got.name, 'Pages Quiz_answers.pdf');
  assert.equal(got.type, 'application/pdf');
  assert.equal(got.head, '%PDF-');
  assert.ok(got.size > 5000);
  assert.equal(got.message, '');
  await page.close();
  assert.deepEqual(problems, []);
});

test('two phones play a whole quiz on the Pages site and get a PDF', { skip }, async () => {
  const { data } = await api('/api/admin/sessions', { method: 'POST', body: { quiz: 'Pages Quiz' } });
  const code = data.code;
  const phones = [];
  for (const name of ['Anna', 'Ben']) {
    const p = await newPage(name);
    await p.goto(`${siteUrl}/play/?s=${code}`);
    await p.waitForSelector('form.join-card input');
    await p.type('form.join-card input', name);
    await p.click('form.join-card button[type=submit]');
    await p.waitForSelector('#lobby-count');
    phones.push(p);
  }
  await phones[0].waitForFunction(() => /Players: 2/.test(document.getElementById('lobby-count').textContent), { timeout: 8000 });
  await api(`/api/admin/sessions/${code}/start`, { method: 'POST' });
  for (const p of phones) await p.waitForSelector('.qv[data-phase="answering"] .qv-answer:not(:disabled)', { timeout: 12000 });
  for (const p of phones) await p.click('.qv-answer[data-id="a"]');
  for (const p of phones) await p.waitForSelector('.qv[data-phase="reveal"]', { timeout: 10000 }); // both answered: the results come at once
  await api(`/api/admin/sessions/${code}/next`, { method: 'POST' });
  for (const p of phones) await p.waitForSelector('.qv[data-phase="answering"] .qv-answer:not(:disabled)', { timeout: 12000 });
  for (const p of phones) await p.click('.qv-answer[data-id="true"]');
  for (const p of phones) await p.waitForSelector('.qv[data-phase="reveal"]', { timeout: 10000 });
  await api(`/api/admin/sessions/${code}/next`, { method: 'POST' });
  const state = (await api(`/api/admin/sessions/${code}`)).data;
  if (state.phase !== 'finished') await api(`/api/admin/sessions/${code}/next`, { method: 'POST' });

  const p = phones[0];
  await p.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /pdf/i.test(b.textContent) && !b.disabled), { timeout: 12000 });
  await p.evaluate(() => {
    const make = URL.createObjectURL.bind(URL);
    window.__blobs = [];
    URL.createObjectURL = (b) => { window.__blobs.push({ size: b.size, type: b.type }); return make(b); };
    HTMLAnchorElement.prototype.click = function () {};
    const orig = window.QuizPdf.make;
    window.QuizPdf.make = async (...a) => { try { return await orig(...a); } catch (e) { window.__err = String(e.stack).slice(0, 500); throw e; } };
  });
  await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /pdf/i.test(b.textContent)).click());
  await p.waitForFunction(() => window.__blobs.length > 0, { timeout: 20000 }).catch(async (e) => { const info = await p.evaluate(() => ({ q: window.__err, btns: [...document.querySelectorAll('button')].map((b) => b.textContent + (b.disabled ? '(d)' : '')), banner: (document.getElementById('banner') || {}).innerText })); throw new Error(`${e.message}; ${problems.join(' | ')}; ${JSON.stringify(info)}`); });
  const blob = (await p.evaluate(() => window.__blobs))[0];
  assert.equal(blob.type, 'application/pdf');
  assert.ok(blob.size > 3000, `the PDF has content (${blob.size} bytes)`);
  assert.deepEqual(problems.filter((x) => !/pdf/i.test(x)), []);
});
