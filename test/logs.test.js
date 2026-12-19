// Error log and feedback: API and the admin pages in a real browser.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { TEST_PASSWORD } = require('../support/env');
const client = require('../support/client');
const browserHelper = require('../support/browser');
const db = require('../server/storage/db');
const { logError } = require('../server/logger');

const skip = browserHelper.findChrome() ? false : 'Chrome not found (set CHROME_PATH to run browser tests)';
let base, admin, anon, browser, page, problems;

before(async () => {
  base = await client.start();
  admin = client.api(await client.login());
  anon = client.api(null);
  const e = (message, source, stack, details, minute) => db.db.prepare('INSERT INTO error_log (created_at, message, details, stack, source) VALUES (?, ?, ?, ?, ?)').run(new Date(2026, 0, 2, 10, minute).toISOString(), message, details, stack, source);
  e('Oldest problem', 'http', 'Error: Oldest problem\n    at a (file.js:1:1)', null, 1);
  e('Middle <img src=x onerror="window.__xss=1"> problem', 'socket:join', 'Error: Middle\n    at b (file.js:2:2)', '{"url":"/x"}', 2);
  e('Newest problem', 'client', null, null, 3);
  const f = (player, session, message, minute) => db.db.prepare('INSERT INTO feedback (created_at, player_name, session_name, message) VALUES (?, ?, ?, ?)').run(new Date(2026, 0, 2, 11, minute).toISOString(), player, session, message);
  f('Anna', 'Geography_2026-01-02_10-00-00', 'Loved it!', 1);
  f('Ben', 'Geography_2026-01-02_10-00-00', 'Too fast <b>bold</b>', 2);
  f('Clara', 'Maths_2026-01-03_09-30-15_2', 'Great\nmultiline', 3);
  if (!skip) {
    browser = await browserHelper.launch();
    page = await browser.newPage();
    problems = [];
    page.on('pageerror', (er) => problems.push(`pageerror: ${er.message}`));
    page.on('response', (r) => {
      if (r.status() >= 400 && !/logo\.png|default-bg|favicon/.test(r.url())) problems.push(`http ${r.status()} ${r.url()}`);
    });
    await page.goto(`${base}/admin/login.html`);
    await page.type('#password', TEST_PASSWORD);
    await Promise.all([page.waitForNavigation(), page.click('#submit')]);
  }
});
after(async () => {
  if (browser) await browser.close();
  client.stop();
});

test('the log APIs need the admin login', async () => {
  for (const url of ['/api/admin/logs/errors', '/api/admin/logs/feedback']) assert.equal((await anon('GET', url)).status, 401, url);
});

test('errors come newest first with details and stack', async () => {
  const { status, body } = await admin('GET', '/api/admin/logs/errors');
  assert.equal(status, 200);
  assert.equal(body.total, 3);
  assert.deepEqual(body.errors.map((e) => e.message.slice(0, 6)), ['Newest', 'Middle', 'Oldest']);
  const middle = body.errors[1];
  assert.equal(middle.source, 'socket:join');
  assert.match(middle.stack, /at b/);
  assert.equal(middle.details, '{"url":"/x"}');
  assert.ok(middle.createdAt.startsWith('2026-01-02'));
});

test('feedback comes newest first with name, session name and message', async () => {
  const { body } = await admin('GET', '/api/admin/logs/feedback');
  assert.equal(body.total, 3);
  assert.deepEqual(body.feedback.map((f) => f.playerName), ['Clara', 'Ben', 'Anna']);
  assert.deepEqual(Object.keys(body.feedback[0]).sort(), ['createdAt', 'id', 'message', 'playerName', 'sessionName']);
});

test('paging, search and odd parameters', async () => {
  let r = (await admin('GET', '/api/admin/logs/errors?limit=1&offset=1')).body;
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /^Middle/);
  assert.equal(r.total, 3, 'total counts all matches, not the page');
  r = (await admin('GET', '/api/admin/logs/feedback?q=maths')).body;
  assert.deepEqual(r.feedback.map((f) => f.playerName), ['Clara']);
  r = (await admin('GET', '/api/admin/logs/errors?q=file.js')).body;
  assert.equal(r.total, 2, 'search also looks in the stack trace');
  r = (await admin('GET', `/api/admin/logs/feedback?q=${encodeURIComponent('%')}`)).body;
  assert.equal(r.total, 0, '% is searched as a normal character');
  r = (await admin('GET', `/api/admin/logs/feedback?q=${encodeURIComponent("'; DROP TABLE feedback; --")}`)).body;
  assert.equal(r.total, 0);
  assert.equal((await admin('GET', '/api/admin/logs/feedback')).body.total, 3, 'the table is untouched');
  for (const qs of ['limit=-5', 'limit=abc&offset=zzz', 'limit=100000', 'offset=-1', 'q[]=a']) assert.equal((await admin('GET', `/api/admin/logs/errors?${qs}`)).status, 200, qs);
  assert.ok((await admin('GET', '/api/admin/logs/errors?limit=100000')).body.errors.length <= 200);
});

test('errors that the app logs show up in the list', async () => {
  logError(new Error('Fresh failure'), 'test-source', { hint: 'x' });
  const { body } = await admin('GET', '/api/admin/logs/errors?limit=1');
  assert.equal(body.errors[0].message, 'Fresh failure');
  assert.equal(body.errors[0].source, 'test-source');
  assert.match(body.errors[0].stack, /Fresh failure/);
  db.db.prepare("DELETE FROM error_log WHERE message = 'Fresh failure'").run();
});

const text = (sel) => page.$eval(sel, (n) => n.innerText);

test('error log page: sorted by date, expandable details and stack, safe text', { skip }, async () => {
  await page.goto(`${base}/admin/errors.html`);
  await page.waitForSelector('#list li');
  assert.equal(await page.$$eval('#list li', (l) => l.length), 3);
  const lines = await page.$$eval('#list summary', (s) => s.map((x) => x.innerText.replace(/\s+/g, ' ')));
  assert.match(lines[0], /^02\/01\/2026 - 10:03 client Newest problem$/);
  assert.match(lines[2], /^02\/01\/2026 - 10:01 http Oldest problem$/);
  assert.equal(await page.$eval('#list details', (d) => d.open), false);
  assert.match(await text('#total'), /3 of 3/);
  // expand the middle one
  await (await page.$$('#list summary'))[1].click();
  const body = await page.$eval('#list li:nth-child(2) .log-body', (n) => n.innerText);
  assert.match(body, /Details[\s\S]*"url":"\/x"/);
  assert.match(body, /Stack trace[\s\S]*at b \(file\.js:2:2\)/);
  // the HTML in the message is shown as text and never runs
  assert.match(lines[1], /<img src=x onerror=/);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  // search
  await page.type('#search', 'oldest');
  await page.waitForFunction(() => document.querySelectorAll('#list li').length === 1);
  assert.match(await text('#list'), /Oldest problem/);
  await page.type('#search', ' zzz');
  await page.waitForFunction(() => !document.getElementById('empty').hidden);
  assert.match(await text('#empty'), /No error matches/);
});

test('feedback page: name, session and message, newest first', { skip }, async () => {
  await page.goto(`${base}/admin/feedback.html`);
  await page.waitForSelector('#list li');
  const rows = await page.$$eval('#list li', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ')));
  assert.equal(rows.length, 3);
  assert.match(rows[0], /^Clara in Maths · 03\/01\/2026 - 09:30 02\/01\/2026 - 11:03 Great multiline$/);
  assert.match(rows[1], /Ben in Geography · 02\/01\/2026 - 10:00 02\/01\/2026 - 11:02 Too fast <b>bold<\/b>$/);
  assert.equal(await page.$$eval('#list b', (b) => b.length), 0, 'feedback text is not inserted as HTML');
  assert.equal(await page.$eval('#list .badge', (b) => b.title), 'Maths_2026-01-03_09-30-15_2', 'the raw session name stays available');
  await page.type('#search', 'anna');
  await page.waitForFunction(() => document.querySelectorAll('#list li').length === 1);
});

test('the navigation links to both pages, and "Load more" pages through long lists', { skip }, async () => {
  for (let i = 0; i < 60; i++) db.addFeedback({ playerName: `P${i}`, sessionName: 'Bulk_2026-01-04_08-00-00', message: `bulk ${i}` });
  await page.goto(`${base}/admin/feedback.html`);
  await page.waitForSelector('#list li');
  assert.equal(await page.$$eval('#list li', (l) => l.length), 50);
  assert.equal(await page.$eval('#more', (b) => b.hidden), false);
  await page.click('#more');
  await page.waitForFunction(() => document.querySelectorAll('#list li').length === 63);
  assert.equal(await page.$eval('#more', (b) => b.hidden), true);
  const nav = await page.$$eval('nav a', (a) => a.map((x) => x.textContent));
  assert.deepEqual(nav, ['Quizzes', 'Sessions', 'Feedback', 'Error log']);
  db.db.prepare("DELETE FROM feedback WHERE session_name LIKE 'Bulk_%'").run();
});

test('the log pages need the admin login', { skip }, async () => {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  for (const u of ['/admin/errors.html', '/admin/feedback.html']) {
    await p.goto(`${base}${u}`);
    assert.match(p.url(), /login\.html/);
  }
  await ctx.close();
});

test('no unexpected errors on the log pages', { skip }, async () => {
  assert.deepEqual(problems, []);
});
