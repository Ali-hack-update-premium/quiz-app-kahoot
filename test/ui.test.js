// Real-browser tests of the admin pages. They skip themselves when no Chrome is installed (set CHROME_PATH to point at one).
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TEST_PASSWORD, root } = require('../support/env');
const DATA_DIR = path.join(root, 'data');
const client = require('../support/client');
const browserHelper = require('../support/browser');

const chrome = browserHelper.findChrome();
const skip = chrome ? false : 'Chrome not found (set CHROME_PATH to run browser tests)';
const IGNORED = /logo\.png|default-bg/;

let base, browser, page, problems, call;
const expected400 = new Set(); // urls where a 400 is the point of the test

// 1x1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (skip) return;
  base = await client.start();
  call = client.api(await client.login());
  browser = await browserHelper.launch();
  page = await browser.newPage();
  page.on('dialog', (d) => d.accept()); // the designer warns about unsaved changes when leaving
  problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !IGNORED.test(m.text()) && !/status of (404|400)/.test(m.text())) problems.push(`console: ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && !IGNORED.test(r.url()) && !expected400.has(r.url())) problems.push(`http ${r.status()}: ${r.url()}`);
  });
});

after(async () => {
  if (browser) await browser.close();
  if (!skip) client.stop();
});

async function typeInEditor(selector, text) {
  await page.click(selector);
  await page.keyboard.type(text);
}

test('log in through the real login page', { skip }, async () => {
  await page.goto(`${base}/admin/login.html`);
  await page.type('#password', TEST_PASSWORD);
  await Promise.all([page.waitForNavigation(), page.click('#submit')]);
  await page.waitForSelector('#rows, .empty, #list');
  assert.match(page.url(), /\/admin\/?$/);
});

test('designer shows validation errors for an empty quiz', { skip }, async () => {
  await page.goto(`${base}/admin/designer.html`);
  await page.waitForSelector('.q-body .ql-editor');
  expected400.add(`${base}/api/admin/templates`);
  await page.click('#save');
  await page.waitForSelector('#errors:not([hidden])');
  await sleep(200);
  expected400.clear();
  const count = await page.$$eval('#errors-list li', (l) => l.length);
  assert.ok(count >= 1);
});

test('designer editors are laid out as full-width boxes (toolbar above editor)', { skip }, async () => {
  await page.goto(`${base}/admin/designer.html`);
  await page.waitForSelector('.answer-row .ql-editor');
  const boxes = await page.$$eval('.answer-row', (rows) =>
    rows.map((r) => {
      const tb = r.querySelector('.ql-toolbar').getBoundingClientRect();
      const ed = r.querySelector('.ql-container').getBoundingClientRect();
      return { tbBottom: tb.bottom, edTop: ed.top, width: ed.width, sameLeft: Math.abs(tb.left - ed.left) < 2 };
    })
  );
  for (const b of boxes) {
    assert.ok(b.width > 250, `answer editor too narrow: ${b.width}`);
    assert.ok(b.edTop >= b.tbBottom - 2, 'toolbar must sit above the editor');
    assert.ok(b.sameLeft);
  }
  const q = await page.$eval('.q-body > div:has(.ql-toolbar)', (n) => n.getBoundingClientRect().bottom).catch(() => 0);
  const answersTop = await page.$eval('.answers', (n) => n.getBoundingClientRect().top);
  assert.ok(q <= answersTop + 1, 'question editor must not overlap the answers');
});

test('create a quiz in the designer and find it on disk', { skip }, async () => {
  await page.goto(`${base}/admin/designer.html`);
  await page.waitForSelector('.q-body .ql-editor');
  await page.type('#title', 'UI Quiz');
  await typeInEditor('.q-body .ql-editor', 'What is 2 + 2?');
  const answerInputs = await page.$$('.q-body .answer-row .ql-editor');
  assert.ok(answerInputs.length >= 2, 'a new multiple choice question starts with answers');
  await answerInputs[0].click();
  await page.keyboard.type('4');
  for (let k = 1; k < answerInputs.length; k++) {
    await answerInputs[k].click();
    await page.keyboard.type(String(4 + k));
  }
  await page.click('.q-body .answer-row input[type=checkbox], .q-body .answer-row input[type=radio]');
  await page.click('#save');
  await page.waitForFunction(() => /saved at/i.test(document.querySelector('#status').textContent) || !document.querySelector('#errors').hidden, { timeout: 5000 });
  const errs = await page.$$eval('#errors-list li', (l) => l.map((x) => x.textContent));
  assert.deepEqual(errs, []);
  const res = await call('GET', '/api/admin/templates/UI%20Quiz');
  assert.equal(res.status, 200);
  assert.equal(res.body.questions[0].answers.filter((a) => a.correct).length, 1);
  const files = fs.readdirSync(path.join(DATA_DIR, 'templates'));
  assert.ok(files.some((f) => f.startsWith('UI Quiz') && f.endsWith('.txt')));
});

test('switching to Arabic makes editors right-to-left', { skip }, async () => {
  await page.goto(`${base}/admin/designer.html?name=UI%20Quiz`);
  await page.waitForSelector('.q-body .ql-editor');
  await page.select('#language', 'ar');
  await page.waitForFunction(() => document.querySelector('.q-body .ql-editor').getAttribute('dir') === 'rtl' || getComputedStyle(document.querySelector('.q-body .ql-editor')).direction === 'rtl');
});

test('background upload accepts a valid PNG', { skip }, async () => {
  await page.goto(`${base}/admin/designer.html?name=UI%20Quiz`);
  await page.waitForSelector('#bg-file', { hidden: false }).catch(() => {});
  const input = await page.$('#bg-file');
  const tmp = path.join(DATA_DIR, 'tiny.png');
  fs.writeFileSync(tmp, PNG);
  await input.uploadFile(tmp);
  await page.waitForFunction(() => /url\(/.test(document.querySelector('#bg-preview').style.backgroundImage), { timeout: 5000 });
  const files = fs.readdirSync(path.join(DATA_DIR, 'backgrounds'));
  assert.ok(files.some((f) => f.endsWith('.png')));
});

test('preview hides answers during the 3 second intro, then shows them', { skip }, async () => {
  await call('POST', '/api/admin/templates', {
    title: 'Preview Quiz', language: 'en',
    questions: [
      { type: 'mcq', text: '<p>Capital of France?</p>', answers: [{ id: 'a', text: '<p>Paris</p>', correct: true }, { id: 'b', text: '<p>Rome</p>', correct: false }], timeLimitSec: 10, weight: 10 },
      { type: 'tf', text: '<p>The sky is blue.</p>', answers: [{ id: 'true', correct: true }, { id: 'false', correct: false }] },
    ],
  });
  await page.goto(`${base}/preview/?quiz=Preview%20Quiz`);
  await page.waitForSelector('.qv');
  await sleep(500);
  assert.equal(await page.$$eval('.qv-answer', (a) => a.filter((x) => getComputedStyle(x).visibility !== 'hidden' && getComputedStyle(x.parentElement).visibility !== 'hidden').length), 0);
  await page.waitForSelector('.qv-answer', { visible: true, timeout: 6000 });
  await page.click('.qv-answer');
  await sleep(300);
  assert.ok((await page.$$('.qv-answer.correct, .qv-answer.is-correct')).length >= 1);
});

test('preview in Arabic is right-to-left with Arabic true/false', { skip }, async () => {
  await call('POST', '/api/admin/templates', {
    title: 'Arabic Quiz', language: 'ar',
    questions: [{ type: 'tf', text: '<p>القاهرة عاصمة مصر.</p>', answers: [{ id: 'true', correct: true }, { id: 'false', correct: false }] }],
  });
  await page.goto(`${base}/preview/?quiz=${encodeURIComponent('Arabic Quiz')}`);
  await page.waitForSelector('.qv-answer', { visible: true, timeout: 6000 });
  const text = await page.$$eval('.qv-answer', (a) => a.map((x) => x.textContent));
  assert.ok(text.some((t) => t.includes('صح')));
  assert.ok(text.some((t) => t.includes('خطأ')));
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.qv')).direction), 'rtl');
});

test('no unexpected console or network errors happened', { skip }, async () => {
  assert.deepEqual(problems, []);
});
