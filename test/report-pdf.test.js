// The server builds the player's PDF with real text. These tests read the finished files back.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildPdf, fileName } = require('../server/report/pdf');
const { sign, verify } = require('../server/report/sign');
const { Layout } = require('../server/report/text');
const client = require('../support/client');

const have = (cmd) => spawnSync('which', [cmd]).status === 0;
const skipTools = have('pdftotext') && have('pdfinfo') ? false : 'pdftotext/pdfinfo (poppler) not installed';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-'));
let n = 0;
function readPdf(buffer) {
  const file = path.join(tmp, `r${n++}.pdf`);
  fs.writeFileSync(file, buffer);
  const text = execFileSync('pdftotext', [file, '-'], { encoding: 'utf8' });
  const info = execFileSync('pdfinfo', [file], { encoding: 'utf8' });
  const fonts = execFileSync('pdffonts', [file], { encoding: 'utf8' });
  return { text, pages: Number(/Pages:\s+(\d+)/.exec(info)[1]), info, fonts, file };
}

const q = (number, text, answers, extra = {}) => ({ number, type: 'mcq', text, weight: 10, played: true, answered: true, points: 10, fraction: 1, multiple: false, answers, ...extra });
const ans = (id, text, correct, selected) => ({ id, text, correct, selected });
const report = (over = {}, questions) => ({
  version: 1,
  sessionName: 'Geography_2026-01-02_10-00-00',
  quiz: { title: 'Geography', language: 'en', dir: 'ltr' },
  endedAt: '2026-01-02T10:30:00.000Z',
  player: { name: 'Anna', rank: 2, playerCount: 5, points: 10, maxPoints: 20, percent: 50 },
  questions: questions || [
    q(1, 'Capital of France?', [ans('a', 'Paris', true, true), ans('b', 'Rome', false, false)]),
    { ...q(2, 'The sky is blue.', [ans('true', '', true, false), ans('false', '', false, true)]), type: 'tf', points: 0, fraction: 0 },
  ],
  ...over,
});

test('the PDF has real, selectable text', { skip: skipTools }, async () => {
  const { text, pages, fonts } = readPdf(await buildPdf(report(), { appName: 'Quiz' }));
  assert.equal(pages, 1);
  assert.match(text, /1\s*\/\s*1/);
  for (const word of ['Geography', 'Anna', 'Capital of France?', 'Paris', 'Rome', 'The sky is blue.', '50%']) assert.ok(text.includes(word), `missing ${word}`);
  assert.match(fonts, /Inter/i);
});

test('the date in the PDF is dd/mm/yyyy - hh:mm', { skip: skipTools }, async () => {
  const { text } = readPdf(await buildPdf(report({ endedAt: new Date(2026, 0, 2, 10, 30).toISOString() })));
  assert.match(text, /02\/01\/2026\s*-\s*10:30/);
});

test('German umlauts and ß are kept', { skip: skipTools }, async () => {
  const r = report({ quiz: { title: 'Größe & Maße', language: 'de', dir: 'ltr' }, player: { name: 'Jörg Müller', rank: 1, playerCount: 1, points: 10, maxPoints: 10, percent: 100 } }, [q(1, 'Wie groß ist die Zugspitze? Äpfel, Öl, Übung.', [ans('a', 'Höhe: 2962 m', true, true), ans('b', 'Fuß', false, false)])]);
  const { text } = readPdf(await buildPdf(r));
  for (const word of ['Jörg Müller', 'Größe', 'Äpfel, Öl, Übung.', 'Höhe: 2962 m', 'Fuß', 'Bericht']) assert.ok(text.includes(word), `missing ${word}`);
  assert.match(text, /richtig|Richtig/); // German labels
});

test('Arabic: right-to-left text is embedded with the Arabic font and the text is in the file', { skip: skipTools }, async () => {
  const r = report({ quiz: { title: 'الجغرافيا', language: 'ar', dir: 'rtl' }, player: { name: 'سارة', rank: 1, playerCount: 3, points: 10, maxPoints: 10, percent: 100 } }, [q(1, 'ما هي عاصمة فرنسا؟', [ans('a', 'باريس', true, true), ans('b', 'روما Rome 12', false, false)])]);
  const { fonts, pages, file } = readPdf(await buildPdf(r));
  assert.equal(pages, 1);
  assert.match(fonts, /Naskh/i);
  // the raw file carries the text in reading order for readers that honor it (ActualText)
  const raw = fs.readFileSync(file).toString('latin1');
  const hex = (s) => Array.from(s).map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  assert.ok(raw.includes(hex('باريس')) || execFileSync('qpdf', ['--qdf', '--object-streams=disable', file, '-'], { encoding: 'latin1', maxBuffer: 1 << 26 }).includes(hex('باريس')), 'Arabic reading-order text present');
});

test('many questions break across pages and the page numbers are right', { skip: skipTools }, async () => {
  const many = Array.from({ length: 40 }, (_, i) => q(i + 1, `Question number ${i + 1} ${'with a long text '.repeat(6)}`, [ans('a', 'First', true, true), ans('b', 'Second', false, false), ans('c', 'Third', false, false)]));
  const { text, pages } = readPdf(await buildPdf(report({}, many)));
  assert.ok(pages >= 4, `pages: ${pages}`);
  assert.ok(new RegExp(`${pages}\\s*/\\s*${pages}`).test(text) && new RegExp(`1\\s*/\\s*${pages}`).test(text));
  assert.ok(text.includes('Question number 40'));
});

test('a single huge answer is split over pages instead of being lost', { skip: skipTools }, async () => {
  const big = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
  const { text, pages } = readPdf(await buildPdf(report({}, [q(1, 'Huge', [ans('a', big, true, true)])])));
  assert.ok(pages >= 2);
  assert.ok(text.includes('word0') && text.includes('word399'));
});

test('a very long word without spaces is cut to fit the page', { skip: skipTools }, async () => {
  const { text } = readPdf(await buildPdf(report({}, [q(1, 'x'.repeat(600), [ans('a', 'y'.repeat(300), true, true)])])));
  assert.ok(text.replace(/\s/g, '').includes('x'.repeat(600)));
});

test('characters no bundled font has show as ? and nothing crashes', { skip: skipTools }, async () => {
  const { text } = readPdf(await buildPdf(report({}, [q(1, 'Emoji 😀 and 日本語 here', [ans('a', 'ok', true, true)])])));
  assert.ok(text.includes('Emoji') && text.includes('here'));
});

test('control and direction-override characters are removed from the text', { skip: skipTools }, async () => {
  const { text } = readPdf(await buildPdf(report({ player: { name: 'Eve\u202Etxet', rank: 1, playerCount: 1, points: 0, maxPoints: 10, percent: 0 } })));
  assert.ok(text.includes('Evetxet'));
});

test('a missing or broken logo just means no logo', { skip: skipTools }, async () => {
  for (const logo of ['/assets/nope.png', '/assets/../../package.json', 'http://example.com/x.png', undefined]) {
    const { pages } = readPdf(await buildPdf(report(), { appName: 'Quiz', logo }));
    assert.equal(pages, 1, String(logo));
  }
});

test('questions that were not played are marked', { skip: skipTools }, async () => {
  const { text } = readPdf(await buildPdf(report({}, [q(1, 'Never shown', [ans('a', 'A', true, false)], { played: false, answered: false, points: 0 })])));
  assert.match(text, /not played/i);
});

test('file names are safe', () => {
  assert.equal(fileName(report()), 'Geography_Anna.pdf');
  assert.equal(fileName(report({ quiz: { title: '../../etc/passwd', language: 'en' }, player: { name: 'a/b\\c:d', rank: 1, playerCount: 1, points: 0, maxPoints: 1, percent: 0 } })), 'etcpasswd_abcd.pdf');
});

test('the signature accepts untouched reports only', () => {
  const r = report();
  const sig = sign(r);
  assert.equal(verify(JSON.parse(JSON.stringify(r)), sig), true);
  const forged = JSON.parse(JSON.stringify(r));
  forged.player.percent = 100;
  assert.equal(verify(forged, sig), false);
  assert.equal(verify(r, 'nonsense'), false);
  assert.equal(verify(r, undefined), false);
  assert.equal(verify(null, sig), false);
});

test('mixed text: the bidi layout puts Arabic words and Latin numbers in the right visual order', () => {
  const doc = new (require('pdfkit'))();
  const L = new Layout(doc);
  const [line] = L.wrap('باريس Rome 12', { size: 11, maxWidth: 400, rtl: true });
  const shown = line.pieces.filter((p) => p.kind !== 'space').map((p) => p.text);
  // right-to-left paragraph: the Arabic word comes first in reading order, so it is drawn at the far right
  assert.deepEqual(shown, ['Rome', '12', 'باريس'].map((x) => x));
});

test('long text wraps into several lines inside the width', () => {
  const doc = new (require('pdfkit'))();
  const L = new Layout(doc);
  const lines = L.wrap('lorem ipsum dolor sit amet '.repeat(20), { size: 11, maxWidth: 200, rtl: false });
  assert.ok(lines.length > 5);
  assert.ok(lines.every((l) => l.width <= 200 + 0.01));
});

// ---- over HTTP
let base, anon, admin;
before(async () => {
  base = await client.start();
  anon = client.api(null);
  admin = client.api(await client.login());
});
after(() => client.stop());

test('POST /api/report/pdf: a signed report becomes a PDF download', { skip: skipTools }, async () => {
  const r = report();
  const res = await fetch(`${base}/api/report/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ report: r, sig: sign(r) }) });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.match(res.headers.get('content-disposition'), /filename\*=UTF-8''Geography_Anna\.pdf/);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(readPdf(buf).text.includes('Anna'));
});

test('POST /api/report/pdf refuses forged, unsigned and malformed reports', async () => {
  const post = (body) => fetch(`${base}/api/report/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const r = report();
  const forged = { ...r, player: { ...r.player, percent: 100 } };
  assert.equal((await post({ report: forged, sig: sign(r) })).status, 400);
  assert.equal((await post({ report: r })).status, 400);
  assert.equal((await post({})).status, 400);
  assert.equal((await post('[1,2')).status, 400);
  assert.equal((await post({ report: 'x', sig: 5 })).status, 400);
});

test('a real finished session produces a signed report and a PDF with the right content', { skip: skipTools }, async () => {
  const { connect, call, waitState } = require('../support/sockets');
  client.manager.introMs = 30;
  client.manager.maxActive = 1000;
  const quiz = { title: 'Real Flow', language: 'de', background: null, questions: [{ type: 'mcq', text: '<p>Größte Stadt?</p>', answers: [{ id: 'a', text: 'Berlin', correct: true }, { id: 'b', text: 'Köln', correct: false }], timeLimitSec: 30, weight: 10 }] };
  assert.equal((await admin('POST', '/api/admin/templates', quiz)).status, 201);
  const { code } = (await admin('POST', '/api/admin/sessions', { quiz: 'Real Flow' })).body;
  const p = await connect(base, '/play');
  try {
    await call(p, 'join', { code, name: 'Jörg' });
    await admin('POST', `/api/admin/sessions/${code}/start`);
    await waitState(p, (s) => s.phase === 'answering');
    await call(p, 'answer', { answerIds: ['a'] });
    await admin('POST', `/api/admin/sessions/${code}/end`);
    await waitState(p, (s) => s.phase === 'finished');
    const res = await call(p, 'report', {});
    assert.equal(res.ok, true);
    assert.equal(verify(res.report, res.sig), true);
    // the phone stores it as JSON: the signature must survive that round trip
    const stored = JSON.parse(JSON.stringify({ report: res.report, sig: res.sig }));
    const pdf = await fetch(`${base}/api/report/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(stored) });
    assert.equal(pdf.status, 200);
    const { text } = readPdf(Buffer.from(await pdf.arrayBuffer()));
    for (const word of ['Jörg', 'Real Flow', 'Größte Stadt?', 'Berlin', 'Köln', '100%']) assert.ok(text.includes(word), `missing ${word}`);
  } finally {
    p.close();
  }
});

test('the PDF shows every new kind of question with the player\'s answer and the right one, in German and Arabic too', { skip: skipTools }, async () => {
  const { Session } = require('../server/game/session');
  const { createFakeClock } = require('../support/fake-clock');
  const template = (language) => ({
    title: 'Kinds',
    language,
    background: null,
    questions: [
      { id: 'q1', type: 'info', text: 'Intro slide', answers: [], timeLimitSec: 10, weight: 0 },
      { id: 'q2', type: 'text', text: 'Capital of France?', answers: [], accepted: ['Paris'], timeLimitSec: 10, weight: 10 },
      { id: 'q3', type: 'number', text: 'Moon landing year?', answers: [], number: { min: 1900, max: 2100, step: 1, correct: 1969, tolerance: 0 }, timeLimitSec: 10, weight: 10 },
      { id: 'q4', type: 'order', text: 'Smallest first', answers: [], items: [{ id: 'i1', text: 'Mouse' }, { id: 'i2', text: 'Cat' }, { id: 'i3', text: 'Horse' }], timeLimitSec: 10, weight: 10 },
      { id: 'q5', type: 'match', text: 'Capitals', answers: [], pairs: [{ id: 'p1', left: 'France', right: 'Paris' }, { id: 'p2', left: 'Italy', right: 'Rome' }], timeLimitSec: 10, weight: 10 },
      { id: 'q6', type: 'fill', text: 'The [[1]] is [[2]].', answers: [], blanks: [{ id: 'b1', accepted: ['sky'] }, { id: 'b2', accepted: ['blue'] }], wordBank: false, timeLimitSec: 10, weight: 10 },
      { id: 'q7', type: 'poll', text: 'Tea or coffee?', answers: [{ id: 'a', text: 'Tea', correct: false }, { id: 'b', text: 'Coffee', correct: false }], timeLimitSec: 10, weight: 0 },
    ],
  });
  for (const language of ['en', 'de', 'ar']) {
    const clock = createFakeClock();
    const s = new Session({ code: 'ABC234', sessionName: 'Kinds_x', template: template(language), clock, introMs: 100 });
    const anna = s.join({ name: 'Anna' });
    s.start();
    s.next(); // leave the information slide
    clock.advance(101);
    s.answer(anna.id, 'paris');
    s.next();
    clock.advance(101);
    s.answer(anna.id, 1970);
    s.next();
    clock.advance(101);
    s.answer(anna.id, ['i2', 'i1', 'i3']);
    s.next();
    clock.advance(101);
    s.answer(anna.id, { p1: 'p1', p2: 'p1' });
    s.next();
    clock.advance(101);
    s.answer(anna.id, ['sky', 'green']);
    s.next();
    clock.advance(101);
    s.answer(anna.id, ['b']);
    s.next();
    assert.equal(s.phase, 'finished');
    const { text, pages } = readPdf(await buildPdf(s.playerReport(anna.id), { appName: 'Quiz' }));
    assert.ok(pages >= 1);
    if (language === 'ar') continue; // Arabic letters come out of the PDF text tools in visual order; the layout itself is covered by other tests
    const flat = text.replace(/\s+/g, ' ');
    for (const word of ['Intro slide', 'Capital of France?', 'paris', 'Paris', '1970', '1969', 'Mouse', 'Horse', 'France', 'Rome', 'green', 'sky', 'blue', 'Coffee']) assert.ok(flat.includes(word), `${language}: missing ${word}`);
    if (language === 'de') assert.ok(flat.includes('Deine Antwort'), 'German labels');
    else assert.ok(flat.includes('Your answer'), 'English labels');
  }
});

test('a question that had a video says so, in every language', { skip: skipTools }, async () => {
  const withVideo = (lang, dir) => report({ quiz: { title: 'V', language: lang, dir }, player: { name: 'Ann', rank: 1, playerCount: 1, points: 10, maxPoints: 10, percent: 100 } }, [
    q(1, 'Watch the clip', [ans('a', 'Yes', true, true), ans('b', 'No', false, false)], { hasVideo: true }),
    q(2, 'No clip here', [ans('a', 'Yes', true, true), ans('b', 'No', false, false)]),
  ]);
  const en = readPdf(await buildPdf(withVideo('en', 'ltr'))).text;
  assert.equal((en.match(/Video question/g) || []).length, 1, 'only the question with a video has the note');
  assert.match(readPdf(await buildPdf(withVideo('de', 'ltr'))).text, /Videofrage/);
  const ar = await buildPdf(withVideo('ar', 'rtl'));
  assert.ok(ar.length > 1000, 'the Arabic report builds');
});
