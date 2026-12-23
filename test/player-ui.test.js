// The player page in a real browser: three phones play a whole quiz against the real server.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const client = require('../support/client');
const browserHelper = require('../support/browser');
const db = require('../server/storage/db');

const skip = browserHelper.findChrome() ? false : 'Chrome not found (set CHROME_PATH to run browser tests)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const IGNORED = /logo\.png|default-bg|favicon|status of 404/;

let base, browser, admin, problems;
const pages = [];

const quiz = (title, language) => ({
  title,
  language,
  background: null,
  questions: [
    { type: 'mcq', text: '<p>Capital of France?</p>', answers: [{ id: 'a', text: 'Paris', correct: true }, { id: 'b', text: 'Rome', correct: false }, { id: 'c', text: 'Oslo', correct: false }], timeLimitSec: 30, weight: 10 },
    { type: 'mcq', text: '<p>Primary colors?</p>', answers: [{ id: 'a', text: 'Red', correct: true }, { id: 'b', text: 'Green', correct: false }, { id: 'c', text: 'Blue', correct: true }], timeLimitSec: 30, weight: 20 },
    { type: 'tf', text: '<p>The sky is blue.</p>', answers: [{ id: 'true', correct: true }, { id: 'false', correct: false }], timeLimitSec: 30, weight: 10 },
  ],
});

before(async () => {
  if (skip) return;
  base = await client.start();
  admin = client.api(await client.login());
  client.manager.introMs = 300;
  client.manager.maxActive = 100;
  browser = await browserHelper.launch();
  problems = [];
  assert.equal((await admin('POST', '/api/admin/templates', quiz('Player Quiz', 'en'))).status, 201);
  assert.equal((await admin('POST', '/api/admin/templates', quiz('Arabic Quiz', 'ar'))).status, 201);
  assert.equal((await admin('POST', '/api/admin/templates', quiz('German Quiz', 'de'))).status, 201);
});
after(async () => {
  if (browser) await browser.close();
  if (!skip) client.stop();
});

async function phone(url, name = 'phone') {
  // every phone gets its own storage, like real phones (they share nothing)
  const ctx = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser);
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true });
  page.on('pageerror', (e) => problems.push(`${name}: pageerror ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !IGNORED.test(m.text())) problems.push(`${name}: console ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && !IGNORED.test(r.url()) && !(r.status() === 404 && /\/api\/session\/[A-Z0-9]{6}$/.test(r.url()))) problems.push(`${name}: http ${r.status()} ${r.url()}`);
  });
  pages.push(page);
  await page.goto(url);
  return page;
}
const front = async (page) => {
  await page.bringToFront();
  return page;
};
const text = (page, sel = 'body') => page.$eval(sel, (n) => n.innerText);
const newSession = async (quizName) => (await admin('POST', '/api/admin/sessions', { quiz: quizName })).body;
const control = (code, action) => admin('POST', `/api/admin/sessions/${code}/${action}`);

async function joinAs(page, name, { chip } = {}) {
  await front(page);
  await page.waitForSelector('form.join-card input');
  await page.type('form.join-card input', name);
  if (chip !== undefined) await (await page.$$('.chips .chip'))[chip].click();
  await page.click('form.join-card button[type=submit]');
  await page.waitForSelector('#lobby-count');
}
async function waitPhase(page, phase) {
  await front(page);
  await page.waitForSelector(`.qv[data-phase="${phase}"]`, { timeout: 8000 });
}
async function answer(page, ...ids) {
  await front(page);
  await page.waitForSelector('.qv[data-phase="answering"] .qv-answer:not(:disabled)');
  for (const id of ids) await page.click(`.qv-answer[data-id="${id}"]`);
  if (ids.length > 1 || (await page.$('.qv-submit:not([hidden])'))) await page.click('.qv-submit');
}

test('no code in the link shows a field for the code; an unknown code says not found', { skip }, async () => {
  const p = await phone(`${base}/play/`);
  await p.waitForSelector('form.join-card input');
  assert.match(await text(p), /اكتب رمز الاختبار/);
  await p.type('form.join-card input', 'abc234');
  await Promise.all([p.waitForNavigation(), p.click('button[type=submit]')]);
  assert.match(p.url(), /\?s=ABC234$/);
  await p.waitForFunction(() => /لم يتم العثور على هذا الاختبار/.test(document.body.innerText));
  assert.equal(await p.$('form.join-card'), null);
});

test('three players play a whole quiz', { skip }, async () => {
  const { code, sessionName } = await newSession('Player Quiz');
  const url = `${base}/play/?s=${code}`;
  const anna = await phone(url, 'anna');
  const ben = await phone(url, 'ben');
  const clara = await phone(url, 'clara');

  // join page: quiz title, picker, validation
  await front(anna);
  await anna.waitForSelector('form.join-card input');
  assert.match(await text(anna, 'h1'), /Player Quiz/);
  assert.ok((await anna.$$('.chips .chip')).length >= 10);
  const before = await anna.$eval('.avatar-preview', (n) => n.innerHTML);
  await (await anna.$$('.chips .chip'))[3].click();
  await anna.waitForFunction((old) => document.querySelector('.avatar-preview').innerHTML !== old, { timeout: 3000 }, before).catch(() => {});
  assert.notEqual(await anna.$eval('.avatar-preview', (n) => n.innerHTML), before, 'choosing a hat changes the preview');

  await joinAs(anna, 'Anna');
  await joinAs(ben, 'Ben');
  // a taken name is refused with a message and the form stays usable
  await front(clara);
  await clara.waitForSelector('form.join-card input');
  await clara.type('form.join-card input', 'anna');
  await clara.click('form.join-card button[type=submit]');
  await clara.waitForFunction(() => /هذا الاسم مستخدم بالفعل/.test(document.querySelector('.join-card .error').textContent));
  await clara.$eval('form.join-card input', (i) => (i.value = ''));
  await joinAs(clara, 'Clara');

  // lobby
  await front(anna);
  await anna.waitForFunction(() => /اللاعبون: 3/.test(document.getElementById('lobby-count').textContent));
  assert.match(await text(anna), /في انتظار المضيف/);
  assert.equal(await anna.$eval('#btn-exit', (b) => b.hidden), false);
  assert.equal(await anna.$eval('#btn-feedback', (b) => b.hidden), false);

  // question 1: the big question comes first, without answers
  assert.equal((await control(code, 'start')).status, 200);
  await waitPhase(anna, 'intro');
  assert.equal(await anna.$$eval('.qv-answer', (a) => a.length), 0);
  assert.match(await text(anna, '.qv-question'), /Capital of France/);
  await waitPhase(anna, 'answering');
  assert.equal(await anna.$$eval('.qv-answer', (a) => a.length), 3);
  assert.match(await text(anna, '.qv-timer'), /^(2\d|30) ث$/);

  // the countdown really counts down (number and bar), also before and after answering
  const left1 = await anna.$eval('.qv-timer', (n) => parseInt(n.textContent, 10));
  const bar1 = await anna.$eval('.qv-timebar-fill', (n) => parseFloat(n.style.width));
  await sleep(2200);
  const left2 = await anna.$eval('.qv-timer', (n) => parseInt(n.textContent, 10));
  const bar2 = await anna.$eval('.qv-timebar-fill', (n) => parseFloat(n.style.width));
  assert.ok(left2 <= left1 - 2, `timer ${left1} -> ${left2}`);
  assert.ok(bar2 < bar1, `bar ${bar1} -> ${bar2}`);
  await answer(anna, 'a');
  await anna.waitForFunction(() => /تم إرسال إجابتك/.test(document.body.innerText));
  assert.equal(await anna.$$eval('.qv-answer:disabled', (a) => a.length), 3, 'cannot answer twice');
  const sent1 = await anna.$eval('.qv-timer', (n) => parseInt(n.textContent, 10));
  await sleep(1300);
  assert.ok((await anna.$eval('.qv-timer', (n) => parseInt(n.textContent, 10))) < sent1, 'the countdown keeps running after answering');
  await answer(ben, 'b');
  await answer(clara, 'a');

  // reveal: result banner, marks, leaderboard
  await waitPhase(anna, 'reveal');
  assert.match(await text(anna, '.result-banner'), /إجابة صحيحة!\s*\+10 نقطة/);
  assert.equal(await anna.$$eval('.qv-answer.correct', (a) => a.length), 1);
  await waitPhase(ben, 'reveal');
  assert.match(await text(ben, '.result-banner'), /إجابة خاطئة/);
  assert.equal(await ben.$$eval('.qv-answer.wrong', (a) => a.length), 1);
  const rows = await ben.$$eval('.lb-row', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ')));
  assert.equal(rows.length, 3);
  assert.ok(rows.some((r) => /Ben \(أنت\)/.test(r)));
  // the movement animation ends with the rows in rank order and the final rank numbers
  await ben.waitForFunction(() => document.querySelectorAll('.lb-row.flip').length === 0 && document.querySelector('.lb-row.me .lb-rank').textContent.trim().startsWith('3'), { timeout: 5000 });
  const order = await ben.$$eval('.lb-row .lb-name', (n) => n.map((x) => x.textContent.replace(' (أنت)', '')));
  assert.equal(order[2], 'Ben');

  // question 2: select all that apply, submit button, partial credit
  await control(code, 'next');
  await waitPhase(anna, 'answering');
  assert.match(await text(anna), /اختر كل الإجابات الصحيحة/);
  assert.equal(await anna.$eval('.qv-submit', (b) => b.disabled), true);
  await answer(anna, 'a'); // only one of the two right answers... but anna must press submit
  await answer(ben, 'a', 'c');
  await answer(clara, 'b');
  await waitPhase(anna, 'reveal');
  assert.match(await text(anna, '.result-banner'), /صحيحة جزئيًا\s*\+10 نقطة/);
  await waitPhase(ben, 'reveal');
  assert.match(await text(ben, '.result-banner'), /إجابة صحيحة!\s*\+20 نقطة/);

  // question 3 (true/false) and the end
  await control(code, 'next');
  await waitPhase(anna, 'answering');
  assert.match(await text(anna, '.qv-answers'), /صح[\s\S]*خطأ/);
  await answer(anna, 'true');
  await answer(ben, 'true');
  await answer(clara, 'true');
  await waitPhase(anna, 'reveal');
  await control(code, 'next'); // finish

  await front(ben);
  await ben.waitForSelector('.final-card');
  assert.match(await text(ben, '.final-card'), /النتائج النهائية[\s\S]*Ben[\s\S]*75%/);
  assert.match(await text(ben, '.final-card'), /ترتيبك 1/);
  await front(anna);
  await anna.waitForSelector('.final-card');
  assert.match(await text(anna, '.final-card'), /Anna[\s\S]*75%/); // 10 + 10 + 10 of 40
  assert.equal(await anna.$eval('#btn-feedback', (b) => b.hidden), true, 'the small feedback button moves down');
  assert.ok(await anna.$('.feedback-big'));

  // the PDF button is enabled once the report arrived, and downloads a real PDF
  await anna.waitForFunction(() => !document.querySelector('.final-actions .btn.large').disabled);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
  const cdp = await anna.createCDPSession();
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  await anna.click('.final-actions .btn.large');
  let pdf;
  for (let i = 0; i < 100 && !pdf; i++) {
    await sleep(100);
    pdf = fs.readdirSync(dir).find((f) => f.endsWith('.pdf'));
  }
  assert.equal(pdf, 'Player Quiz_Anna.pdf');
  assert.equal(fs.readFileSync(path.join(dir, pdf)).subarray(0, 5).toString(), '%PDF-');
  // the text in it is real text
  const pdfText = require('node:child_process').spawnSync('pdftotext', [path.join(dir, pdf), '-'], { encoding: 'utf8' });
  if (pdfText.status === 0) for (const word of ['Anna', 'Player Quiz', 'Capital of France?', '75%']) assert.ok(pdfText.stdout.includes(word), `PDF text lacks ${word}`);

  // feedback from the big button reaches the database with name and session name
  await anna.click('.feedback-big');
  await anna.type('#fb-text', 'Loved it');
  await anna.click('#fb-send');
  await anna.waitForFunction(() => !document.getElementById('fb-ok').hidden);
  const row = db.listFeedback(20).find((r) => r.message === 'Loved it');
  assert.deepEqual([row.player_name, row.session_name], ['Anna', sessionName]);

  // the saved result file has all three players
  const saved = JSON.parse(fs.readFileSync(path.join(client.manager.constructor === Object ? '' : require('../server/storage/files').DIRS.sessions, `${sessionName}.txt`), 'utf8'));
  assert.deepEqual(saved.players.map((p) => p.name).sort(), ['Anna', 'Ben', 'Clara']);

  // after the admin closed the session, the finished player still has PDF and feedback
  await admin('DELETE', `/api/admin/sessions/${code}`);
  await anna.waitForFunction(() => /أغلق المضيف هذا الاختبار/.test(document.body.innerText));
  await anna.reload();
  await anna.waitForFunction(() => /أغلق المضيف هذا الاختبار/.test(document.body.innerText));
  assert.ok((await anna.$$('.final-actions .btn')).length >= 2, 'PDF and feedback buttons are still there');
});

test('the header on the player page lets the quiz background show through', { skip }, async () => {
  const { code } = await newSession('Player Quiz');
  const p = await phone(`${base}/play/?s=${code}`, 'header');
  await joinAs(p, 'Hdr');
  const bg = await p.$eval('#header', (n) => getComputedStyle(n).backgroundColor);
  assert.match(bg, /rgba\(0, 0, 0, 0\)|transparent/);
  await control(code, 'end');
});

test('a reloaded page resumes the same player; Exit removes the player', { skip }, async () => {
  const { code } = await newSession('Player Quiz');
  const url = `${base}/play/?s=${code}`;
  const a = await phone(url, 'resume-a');
  const b = await phone(url, 'resume-b');
  await joinAs(a, 'Resumer');
  await joinAs(b, 'Quitter');
  const session = client.manager.get(code);
  await control(code, 'start');
  await waitPhase(a, 'answering');
  await answer(a, 'a');
  await a.waitForFunction(() => /تم إرسال إجابتك/.test(document.body.innerText));

  await a.reload();
  await a.waitForFunction(() => /تم إرسال إجابتك/.test(document.body.innerText), { timeout: 8000 });
  assert.equal(await a.$('form.join-card'), null, 'no second join form');
  assert.equal([...session.players.values()].filter((p) => p.name === 'Resumer').length, 1);

  await front(b);
  await b.click('#btn-exit');
  await b.waitForSelector('#dlg-exit[open]');
  await b.click('#exit-confirm');
  await b.waitForSelector('form.join-card input');
  assert.deepEqual([...session.players.values()].map((p) => p.name), ['Resumer']);
  assert.equal(session.leftPlayers.length, 1);
  await control(code, 'end');
});

test('Arabic quizzes are right-to-left with Arabic text', { skip }, async () => {
  const { code } = await newSession('Arabic Quiz');
  const p = await phone(`${base}/play/?s=${code}`, 'arabic');
  await p.waitForSelector('form.join-card input');
  assert.deepEqual(await p.evaluate(() => [document.documentElement.dir, document.documentElement.lang]), ['rtl', 'ar']);
  assert.match(await text(p), /اسمك/);
  await joinAs(p, 'سارة');
  assert.match(await text(p), /في انتظار المضيف/);
  await control(code, 'start');
  await waitPhase(p, 'answering');
  await answer(p, 'a');
  await waitPhase(p, 'reveal');
  assert.match(await text(p, '.result-banner'), /إجابة صحيحة/);
  await control(code, 'next');
  await waitPhase(p, 'answering');
  await control(code, 'next');
  await waitPhase(p, 'reveal');
  await control(code, 'next');
  await waitPhase(p, 'answering');
  assert.match(await text(p, '.qv-answers'), /صح[\s\S]*خطأ/);
  await control(code, 'end');
  await p.waitForSelector('.final-card');
  assert.equal(await p.$eval('.final-card', (n) => getComputedStyle(n).direction), 'rtl');
});

test('German quizzes still show the Arabic, right-to-left player interface', { skip }, async () => {
  const { code } = await newSession('German Quiz');
  const p = await phone(`${base}/play/?s=${code}`, 'german');
  await p.waitForSelector('form.join-card input');
  assert.deepEqual(await p.evaluate(() => [document.documentElement.dir, document.documentElement.lang]), ['rtl', 'ar']);
  assert.match(await text(p), /اسمك[\s\S]*انضمام/);
  await joinAs(p, 'Jörg');
  assert.match(await text(p), /في انتظار المضيف/);
  await control(code, 'start');
  await waitPhase(p, 'answering');
  assert.match(await text(p, '.qv-count'), /السؤال 1 من 3/);
  await control(code, 'end');
});

test('a quiz that already ended cannot be joined', { skip }, async () => {
  const { code } = await newSession('Player Quiz');
  const s = client.manager.get(code);
  s.join({ name: 'Early' });
  await control(code, 'start');
  await control(code, 'end');
  const p = await phone(`${base}/play/?s=${code}`, 'late');
  await p.waitForFunction(() => /انتهى هذا الاختبار بالفعل/.test(document.body.innerText));
  assert.equal(await p.$('form.join-card'), null);
});

test('no unexpected errors happened on any phone', { skip }, async () => {
  assert.deepEqual(problems, []);
});
