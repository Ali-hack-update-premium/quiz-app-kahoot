// The admin side of a live session in a real browser: Start session button, QR code, lobby, controls, leaderboard, saved results.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TEST_PASSWORD } = require('../support/env');
const client = require('../support/client');
const browserHelper = require('../support/browser');
const files = require('../server/storage/files');
const { connect, call, waitState } = require('../support/sockets');

const skip = browserHelper.findChrome() ? false : 'Chrome not found (set CHROME_PATH to run browser tests)';
const IGNORED = /logo\.png|default-bg|favicon|status of (404|403|400|429)/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let base, browser, page, admin, problems;
const sockets = [];
const players = async (code, names) => {
  const out = [];
  for (const name of names) {
    const s = await connect(base, '/play');
    sockets.push(s);
    assert.equal((await call(s, 'join', { code, name })).ok, true);
    out.push(s);
  }
  return out;
};
const quizBody = (title, language = 'en') => ({
  title,
  language,
  background: null,
  questions: [
    { type: 'mcq', text: '<p>Capital of France?</p>', answers: [{ id: 'a', text: 'Paris', correct: true }, { id: 'b', text: 'Rome', correct: false }], timeLimitSec: 30, weight: 10 },
    { type: 'tf', text: '<p>The sky is blue.</p>', answers: [{ id: 'true', correct: true }, { id: 'false', correct: false }], timeLimitSec: 30, weight: 10 },
  ],
});

before(async () => {
  if (skip) return;
  base = await client.start();
  admin = client.api(await client.login());
  client.manager.introMs = 400;
  client.manager.maxActive = 50;
  browser = await browserHelper.launch();
  page = await browser.newPage();
  page.on('dialog', (d) => d.accept());
  problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !IGNORED.test(m.text())) problems.push(`console: ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && !IGNORED.test(r.url()) && !/ZZZZZZ$/.test(r.url()) && r.status() !== 429) problems.push(`http ${r.status()}: ${r.url()}`);
  });
  await page.goto(`${base}/admin/login.html`);
  await page.type('#password', TEST_PASSWORD);
  await Promise.all([page.waitForNavigation(), page.click('#submit')]);
  for (const body of [quizBody('Live Quiz'), quizBody('Arabic Live', 'ar')]) assert.equal((await admin('POST', '/api/admin/templates', body)).status, 201);
});
after(async () => {
  sockets.forEach((s) => s.close());
  if (browser) await browser.close();
  if (!skip) client.stop();
});

const text = (sel) => page.$eval(sel, (n) => n.innerText);
const waitPhase = (phase) => page.waitForFunction((p) => document.getElementById('phase-badge') && document.getElementById('phase-badge').textContent === p, { timeout: 8000 }, phase);

test('every quiz row has a Start session button; it opens a session page with QR code and code', { skip }, async () => {
  await page.goto(`${base}/admin/`);
  await page.waitForSelector('#rows tr');
  const buttons = await page.$$eval('#rows tr', (rows) => rows.map((r) => ({ title: r.querySelector('td').innerText, start: [...r.querySelectorAll('button')].some((b) => /Start session/.test(b.textContent)) })));
  assert.equal(buttons.length, 2);
  assert.ok(buttons.every((b) => b.start), JSON.stringify(buttons));
  const row = (await page.$$('#rows tr'))[(await page.$$eval('#rows tr', (r) => r.map((x) => x.innerText))).findIndex((t) => t.startsWith('Live Quiz'))];
  await Promise.all([page.waitForNavigation(), (await row.$$('button'))[0].click()]);
  assert.match(page.url(), /\/admin\/session\.html\?code=[A-Z0-9]{6}$/);
  const code = new URL(page.url()).searchParams.get('code');
  assert.ok(client.manager.get(code), 'the session exists on the server');
  await page.waitForSelector('.qr');
  await page.waitForFunction(() => document.querySelector('.qr').naturalWidth > 0);
  assert.equal(await text('.code-big'), code);
  assert.match(await text('.join-link code'), new RegExp(`/play/\\?s=${code}$`));
  assert.equal(await text('#phase-badge'), 'Waiting for players');
  assert.equal(await page.$eval('#btn-main', (b) => b.disabled), true, 'Start is disabled without players');
  assert.equal(await page.$eval('#btn-prev', (b) => b.hidden), true);

  // clicking the QR code shows it full screen; clicking again closes it
  await page.click('.qr');
  await page.waitForSelector('.qr-full img');
  const big = await page.$eval('.qr-full img', (i) => i.getBoundingClientRect().width);
  const small = await page.$eval('.qr', (i) => i.getBoundingClientRect().width);
  assert.ok(big > small, `full screen QR (${big}) is bigger than the small one (${small})`);
  await page.click('.qr-full');
  assert.equal(await page.$('.qr-full'), null);

  // everything scales with the screen: the root font size grows on a wide screen
  const rootSize = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  await page.setViewport({ width: 390, height: 800 });
  const phone = await rootSize();
  await page.setViewport({ width: 1920, height: 900 });
  const wide = await rootSize();
  await page.setViewport({ width: 800, height: 600 });
  assert.equal(phone, 16);
  assert.ok(wide >= 24, `root font size ${wide} on a 1920 px screen`);
});

test('players show up live and the Start button unlocks after the first one', { skip }, async () => {
  const code = new URL(page.url()).searchParams.get('code');
  await players(code, ['Anna']);
  await page.waitForFunction(() => /Anna/.test(document.getElementById('players').innerText), { timeout: 5000 });
  await page.waitForFunction(() => !document.getElementById('btn-main').disabled, { timeout: 5000 });
  assert.equal(await text('#players-count'), '(1)');
  await players(code, ['Ben', 'Clara']);
  await page.waitForFunction(() => document.querySelectorAll('#players li').length === 3, { timeout: 5000 });
});

test('a whole quiz from the admin screen', { skip }, async () => {
  const code = new URL(page.url()).searchParams.get('code');
  const session = client.manager.get(code);
  // players answer over their own connections
  const [anna, ben, clara] = sockets.slice(-3);

  await page.click('#btn-main'); // Start
  await waitPhase('Showing the question');
  assert.match(await text('.qv-question'), /Capital of France/);
  assert.equal(await page.$$eval('.qv-answer', (a) => a.length), 0, 'no answers during the intro');
  await waitPhase('Players are answering');
  assert.equal(await page.$$eval('.qv-answer', (a) => a.length), 2);
  assert.equal(await page.$$eval('.qv-answer.correct', (a) => a.length), 0, 'correct answers are not shown while answering');
  assert.match(await text('#timer-fact'), /\d+ s left/);
  assert.match(await text('#qv-timer'), /^\d+s$/);

  await call(anna, 'answer', { answerIds: ['a'] });
  await call(ben, 'answer', { answerIds: ['b'] });
  await page.waitForFunction(() => /2 of 3 answered/.test(document.getElementById('answered-fact').textContent), { timeout: 5000 });
  assert.equal(await page.$$eval('#players .tick', (t) => t.length), 2);

  await page.click('#btn-main'); // close the question early (Clara did not answer)
  await waitPhase('Answers revealed');
  assert.equal(await page.$$eval('.qv-answer.correct', (a) => a.length), 1);
  const counts = await page.$$eval('.qv-answer .qv-count-badge', (b) => b.map((x) => x.textContent));
  assert.deepEqual(counts, ['1', '1']);
  await page.waitForSelector('.lb-row');
  // after the movement animation the order is the final order: Anna first (10 points)
  await page.waitForFunction(() => document.querySelector('.lb-row .lb-name').textContent === 'Anna' && document.querySelectorAll('.lb-row.flip').length === 0, { timeout: 5000 });
  const names = await page.$$eval('.lb-row .lb-name', (n) => n.map((x) => x.textContent));
  assert.equal(names[0], 'Anna');
  assert.equal(names.length, 3);
  assert.match(await text('#btn-main'), /Next question/);

  // forward to question 2, back to question 1 (already revealed, so its result shows again), forward again
  assert.equal(await page.$eval('#btn-prev', (b) => b.disabled), true, 'nothing before the first question');
  await page.click('#btn-main');
  await waitPhase('Showing the question');
  await waitPhase('Players are answering');
  assert.match(await text('.qv-count'), /2/);
  await page.waitForFunction(() => !document.getElementById('btn-prev').disabled);
  await page.click('#btn-prev');
  await waitPhase('Answers revealed');
  assert.match(await text('.qv-count'), /1/);
  await page.click('#btn-main');
  await waitPhase('Showing the question');
  await waitPhase('Players are answering');
  assert.equal(session.players.size, 3);
  assert.equal(await page.$$eval('.qv-answers.tf .qv-answer', (a) => a.length), 2);
  assert.match(await text('.qv-answers'), /True[\s\S]*False/);
  await page.click('#btn-main');
  await waitPhase('Answers revealed');
  assert.match(await text('#btn-main'), /Finish quiz/);
  await page.click('#btn-main');
  await waitPhase('Quiz finished');
  assert.equal(await page.$('#saved-note'), null, 'no "result was saved" text on the page');
  assert.doesNotMatch(await text('main'), /saved as/i);
  assert.equal(await page.$eval('#btn-main', (b) => b.hidden), true);
  assert.equal(await page.$eval('#btn-end', (b) => b.hidden), true);
  const finalRows = await page.$$eval('.lb-row', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ')));
  assert.equal(finalRows.length, 3);
  assert.ok(/%/.test(finalRows[0]));
  assert.ok(await page.$('.lb-row.top1'));
  const saved = fs.readdirSync(files.DIRS.sessions).filter((f) => f.startsWith('Live Quiz_'));
  assert.equal(saved.length, 1);
});

test('closing a finished session leads to the session list, which shows it under previous sessions', { skip }, async () => {
  const code = new URL(page.url()).searchParams.get('code');
  await Promise.all([page.waitForNavigation(), page.click('#btn-close')]);
  assert.match(page.url(), /\/admin\/sessions\.html$/);
  assert.ok(!client.manager.get(code), 'session is gone');
  await page.waitForSelector('#history-rows tr');
  assert.match(await text('#history-rows'), /^Live Quiz\s+\d\d\/\d\d\/\d{4} - \d\d:\d\d/);
  await Promise.all([page.waitForNavigation(), page.click('#history-rows a')]);
  await page.waitForSelector('#ranking tr');
  assert.equal(await page.$$eval('#ranking tr', (r) => r.length), 3);
  assert.match(await text('#questions'), /Capital of France\?/);
  assert.equal(await page.$eval('#download', (a) => a.download.startsWith('Live Quiz_')), true);
});

test('the sessions page lists open sessions and can close them', { skip }, async () => {
  const { body } = await admin('POST', '/api/admin/sessions', { quiz: 'Live Quiz' });
  await page.goto(`${base}/admin/sessions.html`);
  await page.waitForSelector('#active-rows tr');
  assert.match(await text('#active-rows'), new RegExp(body.code));
  assert.match(await text('#active-rows'), /Waiting for players/);
  assert.match(await text('#active-rows'), /\d\d\/\d\d\/\d{4} - \d\d:\d\d/);
  await page.click('#active-rows button.danger');
  await page.waitForFunction(() => document.getElementById('active').hidden, { timeout: 5000 });
  assert.ok(!client.manager.get(body.code), 'session is gone');
});

test('End quiz now finishes with the running question counted; Close saves a running session', { skip }, async () => {
  const { body } = await admin('POST', '/api/admin/sessions', { quiz: 'Live Quiz' });
  const [p] = await players(body.code, ['Dora']);
  await page.goto(`${base}/admin/session.html?code=${body.code}`);
  await page.waitForFunction(() => !document.getElementById('btn-main').disabled);
  await page.click('#btn-main');
  await waitPhase('Players are answering');
  await call(p, 'answer', { answerIds: ['a'] });
  await page.click('#btn-end');
  await waitPhase('Quiz finished');
  assert.match(await text('.lb-row'), /Dora[\s\S]*50%/); // 10 of 20 points
  // a running session that is closed is still saved
  const second = (await admin('POST', '/api/admin/sessions', { quiz: 'Live Quiz' })).body;
  await players(second.code, ['Erik']);
  await page.goto(`${base}/admin/session.html?code=${second.code}`);
  await page.waitForFunction(() => !document.getElementById('btn-main').disabled);
  await page.click('#btn-main');
  await waitPhase('Showing the question');
  const before = (await admin('GET', '/api/admin/sessions/history')).body.sessions.length;
  await Promise.all([page.waitForNavigation(), page.click('#btn-close')]);
  assert.equal((await admin('GET', '/api/admin/sessions/history')).body.sessions.length, before + 1);
});

test('nothing is hidden behind the fixed buttons, and wide screens show answers and leaderboard together', { skip }, async () => {
  const { body } = await admin('POST', '/api/admin/sessions', { quiz: 'Live Quiz' });
  const [p] = await players(body.code, ['Mo']);
  await page.setViewport({ width: 1600, height: 700 });
  await page.goto(`${base}/admin/session.html?code=${body.code}`);
  assert.match(await text('#session-name'), /^Opened \d\d\/\d\d\/\d{4} - \d\d:\d\d$/);
  await page.waitForFunction(() => !document.getElementById('btn-main').disabled);
  await page.click('#btn-main');
  await waitPhase('Players are answering');
  await call(p, 'answer', { answerIds: ['a'] });
  await waitPhase('Answers revealed');
  await page.waitForSelector('.lb-row');
  const covered = async () =>
    page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const bar = document.getElementById('controls').getBoundingClientRect().top;
      const last = [...document.querySelectorAll('main.live > *:not([hidden])')].pop().getBoundingClientRect().bottom;
      return last > bar + 1; // true when content ends below the top of the button bar
    });
  assert.equal(await covered(), false, 'content is reachable above the buttons (reveal)');
  // side by side: the leaderboard starts at the same height as the question, not below the answers
  const layout = await page.evaluate(() => ({ qRight: document.querySelector('.qv-question').getBoundingClientRect().right, lbLeft: document.querySelector('.lb-wrap').getBoundingClientRect().left }));
  assert.ok(layout.lbLeft > layout.qRight - 5, `leaderboard is to the side of the question: ${JSON.stringify(layout)}`);
  await page.click('#btn-main');
  await waitPhase('Players are answering');
  await page.click('#btn-end');
  await waitPhase('Quiz finished');
  assert.equal(await covered(), false, 'content is reachable above the buttons (final)');
  await page.setViewport({ width: 1280, height: 800 });
  await Promise.all([page.waitForNavigation(), page.click('#btn-close')]);
});

test('the quiz background picture shows behind the live session page', { skip }, async () => {
  const dir = files.DIRS.backgrounds;
  const name = 'a1b2c3d4e5f6a1b2c3d4e5f6.png';
  fs.writeFileSync(path.join(dir, name), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  const q = quizBody('Pictured');
  q.background = name;
  const saved = await admin('POST', '/api/admin/templates', q);
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const { body } = await admin('POST', '/api/admin/sessions', { quiz: 'Pictured' });
  await page.goto(`${base}/admin/session.html?code=${body.code}`);
  await page.waitForSelector('.lb-wrap, .code-big');
  await page.waitForFunction((n) => getComputedStyle(document.getElementById('bg')).backgroundImage.includes(n), {}, name);
  await Promise.all([page.waitForNavigation(), page.click('#btn-close')]);
});

test('the question is shown in the quiz language, right-to-left for Arabic', { skip }, async () => {
  const { body } = await admin('POST', '/api/admin/sessions', { quiz: 'Arabic Live' });
  await players(body.code, ['سارة']);
  await page.goto(`${base}/admin/session.html?code=${body.code}`);
  await page.waitForFunction(() => !document.getElementById('btn-main').disabled);
  await page.click('#btn-main');
  await waitPhase('Players are answering');
  assert.equal(await page.$eval('.qv', (n) => n.getAttribute('dir')), 'rtl');
  assert.match(await text('.qv-count'), /السؤال/);
  await Promise.all([page.waitForNavigation(), page.click('#btn-close')]);
});

test('an unknown or closed session shows a clear message', { skip }, async () => {
  await page.goto(`${base}/admin/session.html?code=ZZZZZZ`);
  await page.waitForFunction(() => /does not exist/.test(document.getElementById('message').textContent));
  assert.equal(await page.$eval('#controls', (n) => n.hidden), true);
  await page.goto(`${base}/admin/session.html`);
  await page.waitForFunction(() => /No session code/.test(document.getElementById('message').textContent));
});

test('Start session shows the error when too many sessions are open', { skip }, async () => {
  const keep = client.manager.maxActive;
  client.manager.maxActive = client.manager.sessions.size;
  await page.goto(`${base}/admin/`);
  await page.waitForSelector('#rows tr');
  await (await page.$('#rows tr button')).click();
  await page.waitForFunction(() => /Too many open sessions/.test(document.getElementById('message').textContent), { timeout: 5000 });
  client.manager.maxActive = keep;
  for (const s of client.manager.list()) client.manager.close(s.code);
});

test('the session pages need the admin login', { skip }, async () => {
  const anon = await browser.createBrowserContext();
  const p = await anon.newPage();
  for (const url of ['/admin/session.html?code=ABC234', '/admin/sessions.html', '/admin/session-result.html?name=x']) {
    await p.goto(`${base}${url}`);
    assert.match(p.url(), /login\.html/, url);
  }
  await anon.close();
});

test('no unexpected errors in the admin pages', { skip }, async () => {
  assert.deepEqual(problems, []);
});
