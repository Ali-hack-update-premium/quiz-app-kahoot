// Layout checks on small phones in all three languages: nothing sticks out of the screen, Arabic is mirrored,
// and the admin pages work on a narrow window too.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { TEST_PASSWORD } = require('../support/env');
const client = require('../support/client');
const browserHelper = require('../support/browser');
const { connect, call } = require('../support/sockets');

const skip = browserHelper.findChrome() ? false : 'Chrome not found (set CHROME_PATH to run browser tests)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let base, browser, admin;
const sockets = [];

const TEXTS = {
  en: { q: 'Which of these extraordinarily long-named places is the capital of the country in the question?', a: 'An answer that is quite long and has to wrap onto several lines on a small phone screen', name: 'Wolfeschlegelstein' },
  de: { q: 'Wie heißt die Donaudampfschifffahrtsgesellschaftskapitänsmütze im Volksmund wirklich?', a: 'Donaudampfschifffahrtsgesellschaftskapitän', name: 'Müller-Lüdenscheidt' },
  ar: { q: 'ما هي عاصمة الدولة التي تقع في شمال أفريقيا وتطل على البحر الأبيض المتوسط ولها تاريخ طويل جدا؟', a: 'إجابة طويلة جدا يجب أن تلتف على عدة أسطر في شاشة هاتف صغيرة الحجم', name: 'عبد الرحمن بن محمد' },
};
const quiz = (lang) => ({
  title: `Layout ${lang}`,
  language: lang,
  background: null,
  questions: [
    { type: 'mcq', text: `<p>${TEXTS[lang].q}</p>`, answers: [1, 2, 3, 4].map((n) => ({ id: `a${n}`, text: `${TEXTS[lang].a} ${n}`, correct: n === 1 })), timeLimitSec: 30, weight: 10 },
    { type: 'mcq', text: `<p>${TEXTS[lang].q}</p>`, answers: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `a${n}`, text: `${n} ${TEXTS[lang].a}`, correct: n <= 2 })), timeLimitSec: 30, weight: 10 },
    { type: 'tf', text: `<p>${TEXTS[lang].q}</p>`, answers: [{ id: 'true', correct: true }, { id: 'false', correct: false }], timeLimitSec: 30, weight: 10 },
  ],
});

before(async () => {
  if (skip) return;
  base = await client.start();
  admin = client.api(await client.login());
  client.manager.introMs = 200;
  client.manager.maxActive = 100;
  browser = await browserHelper.launch();
  for (const lang of Object.keys(TEXTS)) assert.equal((await admin('POST', '/api/admin/templates', quiz(lang))).status, 201);
});
after(async () => {
  sockets.forEach((s) => s.close());
  if (browser) await browser.close();
  if (!skip) client.stop();
});

// Everything on the page must be inside the screen width, and the page must not scroll sideways.
async function offenders(page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out = [];
    if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrolls sideways: ${document.documentElement.scrollWidth} > ${vw}`);
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('svg') && el.tagName !== 'svg') continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // text inside a box that scrolls by itself is fine
      let scrolled = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) scrolled = true;
      if (scrolled) continue;
      if (r.right > vw + 1 || r.left < -1) out.push(`${el.tagName.toLowerCase()}.${el.className} [${Math.round(r.left)}..${Math.round(r.right)}] of ${vw}`);
    }
    return out.slice(0, 6);
  });
}

async function walk(lang, viewport) {
  const rtl = lang === 'ar';
  const { code } = (await admin('POST', '/api/admin/sessions', { quiz: `Layout ${lang}` })).body;
  const others = [];
  for (let i = 0; i < 11; i++) {
    const s = await connect(base, '/play');
    sockets.push(s);
    assert.equal((await call(s, 'join', { code, name: i === 0 ? TEXTS[lang].name : `${TEXTS[lang].name.slice(0, 12)} ${i}` })).ok, true);
    others.push(s);
  }
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ ...viewport, isMobile: true, hasTouch: true });
  const issues = [];
  const check = async (label) => {
    for (const o of await offenders(page)) issues.push(`${lang} ${viewport.width}px ${label}: ${o}`);
  };
  const phase = (p) => page.waitForSelector(`.qv[data-phase="${p}"]`, { timeout: 8000 });
  const control = (action) => admin('POST', `/api/admin/sessions/${code}/${action}`);

  await page.goto(`${base}/play/?s=${code}`);
  await page.waitForSelector('form.join-card input');
  await check('join');
  assert.equal(await page.evaluate(() => document.documentElement.dir), rtl ? 'rtl' : 'ltr');
  await page.type('form.join-card input', 'Zed Zulu');
  await page.click('form.join-card button[type=submit]');
  await page.waitForSelector('#lobby-count');
  await check('lobby');

  await control('start');
  await phase('intro');
  await check('intro');
  await phase('answering');
  await check('answering');
  if (rtl) {
    // mirrored: the question counter is on the right, the timer on the left
    const pos = await page.evaluate(() => ({ count: document.querySelector('.qv-count').getBoundingClientRect().left, timer: document.querySelector('.qv-timer').getBoundingClientRect().left }));
    assert.ok(pos.count > pos.timer, `Arabic: counter right of timer ${JSON.stringify(pos)}`);
    assert.equal(await page.$eval('.qv-question', (n) => getComputedStyle(n).direction), 'rtl');
  } else {
    const pos = await page.evaluate(() => ({ count: document.querySelector('.qv-count').getBoundingClientRect().left, timer: document.querySelector('.qv-timer').getBoundingClientRect().left }));
    assert.ok(pos.count < pos.timer);
  }
  await page.click('.qv-answer');
  await page.waitForFunction(() => document.querySelector('.qv-status.sent, .qv-status') && document.querySelector('.qv-status').textContent.length > 0);
  await check('answer sent');
  await call(others[0], 'answer', { answerIds: ['a1'] });
  await control('next'); // close the question
  await phase('reveal');
  await page.waitForSelector('.lb-row');
  await sleep(1500); // the movement animation
  await check('reveal with leaderboard');
  if (rtl) {
    const pos = await page.evaluate(() => {
      const row = document.querySelector('.lb-row');
      return { rank: row.querySelector('.lb-rank').getBoundingClientRect().left, name: row.querySelector('.lb-name').getBoundingClientRect().left, points: row.querySelector('.lb-points').getBoundingClientRect().left };
    });
    assert.ok(pos.rank > pos.name && pos.name > pos.points, `Arabic leaderboard rows are mirrored ${JSON.stringify(pos)}`);
  }
  // question 2: select several answers, six answers
  await control('next');
  await phase('answering');
  await check('multiple choice, six answers');
  await page.click('.qv-answer');
  await check('multiple choice with a pick');
  await control('next');
  await phase('reveal');
  await control('next');
  await phase('answering');
  await check('true/false');
  await control('next');
  await phase('reveal');
  await control('next'); // finish
  await page.waitForSelector('.final-card');
  await check('final');
  await page.click('.feedback-big');
  await page.waitForSelector('#dlg-feedback[open]');
  await check('feedback dialog');
  await page.keyboard.press('Escape');
  await admin('DELETE', `/api/admin/sessions/${code}`);
  await page.waitForFunction(() => document.body.innerText.length > 0 && !document.querySelector('.final-card') || true);
  await ctx.close();
  return issues;
}

for (const [lang, width, height] of [['en', 320, 640], ['de', 320, 640], ['ar', 320, 640], ['ar', 390, 800]]) {
  test(`player screens on a ${width}px phone in ${lang}: nothing sticks out${lang === 'ar' ? ', everything is mirrored' : ''}`, { skip }, async () => {
    assert.deepEqual(await walk(lang, { width, height }), []);
  });
}

test('admin pages fit a narrow window', { skip }, async () => {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 360, height: 740, isMobile: true });
  await page.goto(`${base}/admin/login.html`);
  await page.type('#password', TEST_PASSWORD);
  await Promise.all([page.waitForNavigation(), page.click('#submit')]);
  const { code } = (await admin('POST', '/api/admin/sessions', { quiz: 'Layout de' })).body;
  const s = await connect(base, '/play');
  sockets.push(s);
  await call(s, 'join', { code, name: 'Narrow' });
  const issues = [];
  for (const [url, ready] of [
    ['/admin/', '#rows tr'],
    ['/admin/designer.html', '.q-body .ql-editor'],
    ['/admin/sessions.html', '#active-rows tr'],
    [`/admin/session.html?code=${code}`, '.code-big'],
    ['/admin/feedback.html', '#loading[hidden]'],
    ['/admin/errors.html', '#loading[hidden]'],
  ]) {
    await page.goto(`${base}${url}`);
    await page.waitForSelector(ready, { timeout: 8000 });
    await sleep(300);
    for (const o of await offenders(page)) issues.push(`${url}: ${o}`);
  }
  await admin('DELETE', `/api/admin/sessions/${code}`);
  await ctx.close();
  assert.deepEqual(issues, []);
});
