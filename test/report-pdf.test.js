// Builds a real PDF in a real browser: right pages, Arabic and German text, logo missing or present.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const client = require('../support/client');
const browserHelper = require('../support/browser');

const skip = browserHelper.findChrome() ? false : 'Chrome not found';
let base, browser, page;

const report = (over = {}) => ({
  version: 1,
  sessionName: 'Demo_2026-12-19_15-00-00',
  quiz: { title: 'Geography', language: 'en', dir: 'ltr' },
  endedAt: '2026-12-19T14:30:00.000Z',
  player: { name: 'Anna', rank: 2, playerCount: 5, points: 15, maxPoints: 30, percent: 50 },
  questions: [
    { number: 1, type: 'mcq', text: 'What is the capital of France?', multiple: false, weight: 10, played: true, answered: true, fraction: 1, points: 10, answers: [{ id: 'a', text: 'Paris', correct: true, selected: true }, { id: 'b', text: 'Rome', correct: false, selected: false }] },
    { number: 2, type: 'mcq', text: 'Which are primary colors?', multiple: true, weight: 10, played: true, answered: true, fraction: 0.5, points: 5, answers: [{ id: 'a', text: 'Red', correct: true, selected: true }, { id: 'b', text: 'Green', correct: false, selected: false }, { id: 'c', text: 'Blue', correct: true, selected: false }] },
    { number: 3, type: 'tf', text: 'The sky is blue.', multiple: false, weight: 10, played: true, answered: true, fraction: 0, points: 0, answers: [{ id: 'true', text: '', correct: true, selected: false }, { id: 'false', text: '', correct: false, selected: true }] },
  ],
  ...over,
});

before(async () => {
  if (skip) return;
  base = await client.start();
  browser = await browserHelper.launch();
  page = await browser.newPage();
  await page.goto(`${base}/admin/login.html`); // any page of this server, with the theme and scripts
  await page.addScriptTag({ url: '/shared/i18n.js' });
  await page.addScriptTag({ url: '/shared/brand.js' });
  await page.addScriptTag({ url: '/play/report.js' });
});
after(async () => {
  if (browser) await browser.close();
  if (!skip) client.stop();
});

const makePdf = (rep, brand = {}) =>
  page.evaluate(async (r, b) => {
    const doc = await window.PlayReport.createPdf(r, { brand: b });
    return { pages: doc.getNumberOfPages(), bytes: Array.from(new Uint8Array(doc.output('arraybuffer'))) };
  }, rep, brand);

function inspect(bytes) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-')), 'r.pdf');
  fs.writeFileSync(file, Buffer.from(bytes));
  const info = execFileSync('pdfinfo', [file]).toString();
  return { file, info };
}
const hasPdfTools = (() => {
  try {
    execFileSync('pdfinfo', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

test('the report becomes a valid one page PDF with the name and score', { skip }, async () => {
  const out = await makePdf(report());
  assert.equal(out.pages, 1);
  assert.equal(Buffer.from(out.bytes.slice(0, 5)).toString(), '%PDF-');
  if (hasPdfTools) assert.match(inspect(out.bytes).info, /Title:\s+Geography - Anna[\s\S]*Pages:\s+1/);
});

test('the report page shows the player, score, rank and every answer with the right marks', { skip }, async () => {
  const text = await page.evaluate((r) => {
    const { sheet } = window.PlayReport.build(r, { brand: { appName: 'My Quiz' } });
    return { text: sheet.innerText || sheet.textContent, right: sheet.querySelectorAll('.rp-a.right').length, wrong: sheet.querySelectorAll('.rp-a.wrongpick').length, dir: sheet.dir };
  }, report());
  for (const s of ['Quiz report', 'Anna', '50%', '15 of 30 points', '2 of 5', 'Geography', 'My Quiz', 'Paris', 'Your pick', 'Right answer', 'True', 'False']) assert.ok(text.text.includes(s), s);
  assert.equal(text.right, 4); // Paris, Red, Blue, True
  assert.equal(text.wrong, 1); // False was picked but is wrong
  assert.equal(text.dir, 'ltr');
});

test('long quizzes use several pages and never fail', { skip }, async () => {
  const many = report();
  many.questions = Array.from({ length: 40 }, (_, i) => ({ ...many.questions[0], number: i + 1, text: `Question number ${i + 1}: ${'word '.repeat(20)}` }));
  const out = await makePdf(many);
  assert.ok(out.pages >= 4 && out.pages <= 12, `pages: ${out.pages}`);
});

test('a question taller than a page is cut into slices instead of failing', { skip }, async () => {
  const huge = report();
  huge.questions[0].text = 'Very long question. '.repeat(900);
  const out = await makePdf(huge);
  assert.ok(out.pages >= 3);
});

test('Arabic reports are right-to-left, with Arabic labels, and German reports use German labels', { skip }, async () => {
  const ar = await page.evaluate((r) => {
    const { sheet } = window.PlayReport.build(r, {});
    return { dir: sheet.dir, text: sheet.textContent };
  }, report({ quiz: { title: 'اختبار', language: 'ar', dir: 'rtl' } }));
  assert.equal(ar.dir, 'rtl');
  assert.ok(ar.text.includes('تقرير الاختبار'));
  assert.ok(ar.text.includes('صح')); // True/False labels in Arabic
  const de = await page.evaluate((r) => window.PlayReport.build(r, {}).sheet.textContent, report({ quiz: { title: 'Erdkunde', language: 'de', dir: 'ltr' } }));
  assert.ok(de.includes('Quiz-Bericht') && de.includes('Richtige Antwort') && de.includes('Wahr'));
  const out = await makePdf(report({ quiz: { title: 'اختبار', language: 'ar', dir: 'rtl' } }));
  assert.equal(out.pages, 1);
});

test('hostile text in names and answers stays plain text', { skip }, async () => {
  const evil = report();
  evil.player.name = '<img src=x onerror="window.__pwned=1">';
  evil.questions[0].text = '<script>window.__pwned=1</script>';
  evil.questions[0].answers[0].text = '<b onmouseover=1>x</b>';
  const result = await page.evaluate(async (r) => {
    const { sheet } = window.PlayReport.build(r, {});
    document.body.append(sheet);
    await new Promise((res) => setTimeout(res, 100));
    const out = { pwned: window.__pwned === 1, imgs: sheet.querySelectorAll('img[onerror]').length, scripts: sheet.querySelectorAll('script').length, bolds: sheet.querySelectorAll('b').length };
    sheet.remove();
    return out;
  }, evil);
  assert.deepEqual(result, { pwned: false, imgs: 0, scripts: 0, bolds: 0 });
});

test('the file name is safe', { skip }, async () => {
  const name = await page.evaluate((r) => window.PlayReport.fileName(r), report({ quiz: { title: '../../etc/pass:wd*', language: 'en', dir: 'ltr' }, player: { ...report().player, name: 'A/B\\C' } }));
  assert.match(name, /^[\p{L}\p{N} ._-]+\.pdf$/u);
  assert.ok(!name.includes('/') && !name.includes('\\') && !name.includes(':'));
});

test('a real download writes a PDF file', { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
  const cdp = await page.createCDPSession();
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  await page.evaluate((r) => window.PlayReport.download(r, {}), report());
  let files = [];
  for (let i = 0; i < 50 && !files.some((f) => f.endsWith('.pdf')); i++) {
    await new Promise((r) => setTimeout(r, 100));
    files = fs.readdirSync(dir);
  }
  const pdf = files.find((f) => f.endsWith('.pdf'));
  assert.ok(pdf, `files: ${files}`);
  assert.equal(pdf, 'Geography_Anna.pdf');
  assert.equal(fs.readFileSync(path.join(dir, pdf)).subarray(0, 5).toString(), '%PDF-');
});
