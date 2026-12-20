// The new kinds of questions in real browsers: one phone plays them against a live session while the admin screen watches,
// then the designer builds each kind and the preview plays it.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { TEST_PASSWORD } = require('../support/env');
const client = require('../support/client');
const browserHelper = require('../support/browser');

const skip = browserHelper.findChrome() ? false : 'Chrome not found (set CHROME_PATH to run browser tests)';
const IGNORED = /logo\.png|default-bg|favicon|status of (404|400)/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let base, browser, admin, adminPage, problems;

const QUIZ = {
  title: 'All Kinds',
  language: 'en',
  background: null,
  questions: [
    { type: 'info', text: '<p>Welcome to the round</p>' },
    { type: 'text', text: '<p>Capital of France?</p>', accepted: ['Paris'], timeLimitSec: 30, weight: 10 },
    { type: 'number', text: '<p>Year of the moon landing?</p>', number: { min: 1900, max: 2100, step: 1, correct: 1969, tolerance: 2 }, timeLimitSec: 30, weight: 10 },
    { type: 'order', text: '<p>Smallest first</p>', items: [{ text: 'Mouse' }, { text: 'Cat' }, { text: 'Horse' }], timeLimitSec: 30, weight: 10 },
    { type: 'match', text: '<p>Capitals</p>', pairs: [{ left: 'France', right: 'Paris' }, { left: 'Italy', right: 'Rome' }, { left: 'Spain', right: 'Madrid' }], timeLimitSec: 30, weight: 10 },
    { type: 'fill', text: '<p>The [[1]] is [[2]].</p>', blanks: [{ accepted: ['sky'] }, { accepted: ['blue'] }], timeLimitSec: 30, weight: 10 },
    { type: 'poll', text: '<p>Tea or coffee?</p>', answers: [{ text: 'Tea' }, { text: 'Coffee' }], timeLimitSec: 30 },
  ],
};

before(async () => {
  if (skip) return;
  base = await client.start();
  admin = client.api(await client.login());
  client.manager.introMs = 300;
  browser = await browserHelper.launch();
  problems = [];
  const created = await admin('POST', '/api/admin/templates', QUIZ);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  adminPage = await browser.newPage();
  const watch = (page, name) => {
    page.on('pageerror', (e) => problems.push(`${name}: pageerror ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' && !IGNORED.test(m.text())) problems.push(`${name}: console ${m.text()}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 400 && !IGNORED.test(r.url())) problems.push(`${name}: http ${r.status()} ${r.url()}`);
    });
  };
  watch(adminPage, 'admin');
  before.watch = watch;
  await adminPage.goto(`${base}/admin/login.html`);
  await adminPage.type('#password', TEST_PASSWORD);
  await Promise.all([adminPage.waitForNavigation(), adminPage.click('#submit')]);
});
after(async () => {
  if (browser) await browser.close();
  if (!skip) client.stop();
});

const text = (page, sel = 'body') => page.$eval(sel, (n) => n.innerText);

// Moves the order items into the wanted order by clicking the arrow buttons, like a finger would.
async function arrange(page, wanted) {
  for (let guard = 0; guard < 20; guard++) {
    const texts = await page.$$eval('.qv-order-item .qv-order-text', (n) => n.map((x) => x.textContent));
    const k = wanted.findIndex((w, idx) => texts[idx] !== w);
    if (k === -1) return texts;
    const j = texts.indexOf(wanted[k]);
    await (await page.$$('.qv-order-item'))[j].$eval('[data-dir="up"]', (b) => b.click());
  }
  throw new Error('could not arrange');
}

test('one phone plays every new kind of question; the big screen follows', { skip }, async () => {
  const { code } = (await admin('POST', '/api/admin/sessions', { quiz: 'All Kinds' })).body;
  const control = (action) => admin('POST', `/api/admin/sessions/${code}/${action}`);

  const ctx = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser);
  const phone = await ctx.newPage();
  before.watch(phone, 'phone');
  await phone.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true });
  await phone.goto(`${base}/play/?s=${code}`);
  await phone.waitForSelector('form.join-card input');
  await phone.type('form.join-card input', 'Anna');
  await phone.click('form.join-card button[type=submit]');
  await phone.waitForSelector('#lobby-count');

  await adminPage.bringToFront();
  await adminPage.goto(`${base}/admin/session.html?code=${code}`);
  await adminPage.waitForSelector('.qr');
  await phone.bringToFront();
  assert.equal((await control('start')).status, 200);

  // 1. information slide
  await phone.waitForSelector('.qv[data-phase="info"]');
  assert.match(await text(phone), /Welcome to the round/);
  assert.equal(await phone.$('.qv-answers .qv-answer'), null);
  await adminPage.bringToFront();
  await adminPage.waitForSelector('.qv[data-phase="info"]');
  assert.match(await text(adminPage, '#phase-badge'), /information slide/i);
  assert.equal(await adminPage.$eval('#btn-main', (b) => b.textContent.includes('Next')), true);
  await control('next');

  // 2. typed text
  await phone.bringToFront();
  await phone.waitForSelector('.qv[data-phase="answering"] .qv-input:not(:disabled)');
  assert.equal(await phone.$eval('.qv-submit', (b) => b.disabled), true, 'nothing typed yet');
  await phone.type('.qv-input', 'paris');
  await phone.click('.qv-submit');
  await phone.waitForSelector('.qv[data-phase="reveal"] .qv-solution');
  assert.match(await text(phone, '.qv-solution'), /Paris/);
  assert.match(await text(phone, '.result-banner'), /Correct/);
  await adminPage.bringToFront();
  await adminPage.waitForSelector('.qv[data-phase="reveal"] .qv-solution');
  assert.match(await text(adminPage, '.live-stats'), /1 right, 0 wrong/);
  assert.match(await text(adminPage, '.live-stats'), /“paris” ×1/);
  await control('next');

  // 3. number
  await phone.bringToFront();
  await phone.waitForSelector('.qv[data-phase="answering"] .qv-number');
  await phone.$eval('.qv-number-input', (input) => {
    input.value = '1970';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.equal(await text(phone, '.qv-number-value'), '1970');
  await phone.click('.qv-submit');
  await phone.waitForSelector('.qv[data-phase="reveal"] .qv-solution');
  assert.match(await text(phone, '.qv-solution'), /1969/);
  assert.match(await text(phone, '.result-banner'), /Correct/);
  await control('next');

  // 4. put in order
  await phone.waitForSelector('.qv[data-phase="answering"] .qv-order');
  const first = await phone.$$eval('.qv-order-item .qv-order-text', (n) => n.map((x) => x.textContent));
  assert.notDeepEqual(first, ['Mouse', 'Cat', 'Horse'], 'items arrive mixed up');
  await arrange(phone, ['Mouse', 'Cat', 'Horse']);
  await phone.click('.qv-submit');
  await phone.waitForSelector('.qv[data-phase="reveal"] .qv-solution');
  assert.match(await text(phone, '.result-banner'), /Correct/);
  await control('next');

  // 5. matching
  await phone.waitForSelector('.qv[data-phase="answering"] .qv-match');
  assert.equal(await phone.$eval('.qv-submit', (b) => b.disabled), true);
  for (const [left, right] of [['France', 'Paris'], ['Italy', 'Rome'], ['Spain', 'Madrid']]) {
    await phone.$$eval('.qv-match-row', (rows, l, r) => {
      const row = rows.find((x) => x.querySelector('.qv-match-left').textContent === l);
      const select = row.querySelector('select');
      select.value = [...select.options].find((o) => o.textContent === r).value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, left, right);
  }
  await phone.click('.qv-submit');
  await phone.waitForSelector('.qv[data-phase="reveal"] .qv-solution');
  assert.match(await text(phone, '.result-banner'), /Correct/);
  await control('next');

  // 6. fill in the blanks (one right, one wrong -> partly correct)
  await phone.waitForSelector('.qv[data-phase="answering"] .qv-fill .qv-blank');
  const blanks = await phone.$$('.qv-fill .qv-blank');
  assert.equal(blanks.length, 2);
  await blanks[0].type('Sky');
  await blanks[1].type('green');
  await phone.keyboard.press('Enter');
  await phone.waitForSelector('.qv[data-phase="reveal"] .qv-solution');
  assert.match(await text(phone, '.result-banner'), /Partly correct/);
  assert.match(await text(phone, '.qv-solution'), /blue/);
  await control('next');

  // 7. poll: counts, no right answer
  await phone.waitForSelector('.qv[data-phase="answering"] .qv-answer:not(:disabled)');
  assert.match(await text(phone, '.qv-hint'), /no right answer/);
  await (await phone.$$('.qv-answer'))[1].click();
  await phone.waitForSelector('.qv[data-phase="reveal"] .qv-count-badge');
  assert.equal(await phone.$('.qv-answer.correct'), null);
  assert.equal(await phone.$('.qv-answer.wrong'), null);
  assert.deepEqual(await phone.$$eval('.qv-count-badge', (n) => n.map((x) => x.textContent)), ['0', '1']);
  await control('next'); // finish

  await phone.waitForFunction(() => /Final results/.test(document.body.innerText));
  // 10 + 10 + 10 + 10 + 5 of 50
  assert.match(await text(phone, '.score'), /90%/);
  assert.deepEqual(problems, []);
  await ctx.close();
});

test('the designer builds every kind, inserts blanks and saves', { skip }, async () => {
  const page = await browser.newPage();
  before.watch(page, 'designer');
  await page.goto(`${base}/admin/designer.html`);
  await page.waitForSelector('.q-body .ql-editor');
  await page.type('#title', 'Built In Designer');

  const select = (n) => page.$$eval('.q-card.open select[aria-label="Question type"]', (s, type) => {
    s[0].value = type;
    s[0].dispatchEvent(new Event('change', { bubbles: true }));
  }, n);
  const editor = () => page.$('.q-card.open .q-body .ql-editor');
  const addQuestion = async () => {
    await page.click('#add-question');
    await page.waitForSelector('.q-card.open .q-body .ql-editor');
  };

  // question 1: text
  await select('text');
  await page.waitForSelector('.q-card.open .list-editor input');
  await (await editor()).type('Capital of Germany?');
  await page.type('.q-card.open .list-editor input', 'Berlin');
  // question 2: fill with blanks
  await addQuestion();
  await select('fill');
  await page.waitForSelector('.q-card.open .blank-box');
  await (await editor()).type('The ');
  await page.click('.q-card.open .q-body .btn.secondary.small:not([disabled])'); // "Insert blank" is the first small button in the question box
  await page.waitForFunction(() => /\[\[1\]\]/.test(document.querySelector('.q-card.open .q-body .ql-editor').textContent));
  await (await editor()).type(' is blue.');
  await page.type('.q-card.open .blank-box input', 'sky');
  // question 3: number
  await addQuestion();
  await select('number');
  await page.waitForSelector('.q-card.open input[aria-label="Correct number"]');
  await (await editor()).type('Boiling point of water in Celsius?');
  await page.$eval('.q-card.open input[aria-label="Correct number"]', (i) => { i.value = '100'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  // question 4: order
  await addQuestion();
  await select('order');
  await page.waitForSelector('.q-card.open input[aria-label="Item 1"]');
  await (await editor()).type('Smallest first');
  for (const [n, v] of [[1, 'Ant'], [2, 'Cat'], [3, 'Whale']]) await page.type(`.q-card.open input[aria-label="Item ${n}"]`, v);
  // question 5: match
  await addQuestion();
  await select('match');
  await page.waitForSelector('.q-card.open input[aria-label="Pair 1 left"]');
  await (await editor()).type('Match them');
  for (const [n, l, r] of [[1, 'a', '1'], [2, 'b', '2'], [3, 'c', '3']]) {
    await page.type(`.q-card.open input[aria-label="Pair ${n} left"]`, l);
    await page.type(`.q-card.open input[aria-label="Pair ${n} right"]`, r);
  }
  // question 6: info
  await addQuestion();
  await select('info');
  await (await editor()).type('Break time');
  // question 7: poll
  await addQuestion();
  await select('poll');
  await page.waitForSelector('.q-card.open .answer-row.poll');
  await (await editor()).type('Favorite?');
  const answerEditors = await page.$$('.q-card.open .answer-row .ql-editor');
  await answerEditors[0].type('Tea');
  await answerEditors[1].type('Coffee');
  await answerEditors[2].type('Water');
  await answerEditors[3].type('Juice');

  await page.click('#save');
  await page.waitForFunction(() => /Saved at/.test(document.querySelector('#status').textContent), { timeout: 8000 });
  const saved = (await admin('GET', '/api/admin/templates/Built%20In%20Designer')).body;
  assert.deepEqual(saved.questions.map((q) => q.type), ['text', 'fill', 'number', 'order', 'match', 'info', 'poll']);
  assert.deepEqual(saved.questions[0].accepted, ['Berlin']);
  assert.equal(saved.questions[1].blanks[0].accepted[0], 'sky');
  assert.match(saved.questions[1].text, /\[\[1\]\]/);
  assert.equal(saved.questions[2].number.correct, 100);
  assert.deepEqual(saved.questions[3].items.map((i) => i.text), ['Ant', 'Cat', 'Whale']);
  assert.deepEqual(saved.questions[4].pairs.map((p) => p.right), ['1', '2', '3']);
  assert.deepEqual([saved.questions[5].weight, saved.questions[6].weight], [0, 0]);
  assert.match(await page.$eval('#weight-total', (n) => n.textContent), /Total weight: 50/);
  assert.deepEqual(problems, []);
  await page.close();
});

test('the preview plays the new kinds and shows the solutions', { skip }, async () => {
  const page = await browser.newPage();
  before.watch(page, 'preview');
  await page.goto(`${base}/preview/?quiz=${encodeURIComponent('All Kinds')}`);
  await page.waitForSelector('.qv[data-phase="info"]');
  await page.click('#pv-next');
  await page.waitForSelector('.qv[data-phase="answering"] .qv-input');
  await page.type('.qv-input', 'Paris');
  await page.click('.qv-submit');
  await page.waitForSelector('.qv[data-phase="reveal"] .qv-solution');
  assert.match(await text(page, '.qv-solution'), /Paris/);
  await page.click('#pv-next');
  await page.waitForSelector('.qv[data-phase="answering"] .qv-number');
  await page.click('.qv-submit');
  await page.waitForSelector('.qv[data-phase="reveal"] .qv-solution');
  assert.match(await text(page, '.qv-solution'), /1969/);
  await page.click('#pv-next');
  await page.waitForSelector('.qv[data-phase="answering"] .qv-order');
  await page.click('.qv-submit');
  await page.waitForSelector('.qv[data-phase="reveal"] .qv-solution');
  assert.match(await text(page, '.qv-solution'), /Mouse[\s\S]*Cat[\s\S]*Horse/);
  assert.deepEqual(problems, []);
  await page.close();
});
