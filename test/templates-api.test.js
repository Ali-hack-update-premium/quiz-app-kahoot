require('../support/env');
const fs = require('fs');
const path = require('path');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const files = require('../server/storage/files');
const client = require('../support/client');

let call;
before(async () => {
  await client.start();
  call = client.api(await client.login());
});
after(() => client.stop());
beforeEach(() => {
  for (const f of fs.readdirSync(files.DIRS.templates)) fs.unlinkSync(path.join(files.DIRS.templates, f));
});

const quiz = (title = 'Geography', over = {}) => ({
  title,
  language: 'en',
  questions: [
    {
      type: 'mcq',
      text: '<p>Capital of <strong>France</strong>?</p>',
      answers: [
        { id: 'a', text: '<p>Paris</p>', correct: true },
        { id: 'b', text: '<p>Rome</p>', correct: false },
      ],
      timeLimitSec: 30,
      weight: 20,
    },
  ],
  ...over,
});
const tfQuestion = (correct = 'true') => ({
  type: 'tf',
  text: '<p>The sky is blue.</p>',
  answers: [{ id: 'true', correct: correct === 'true' }, { id: 'false', correct: correct === 'false' }],
});
const base = '/api/admin/templates';

test('every endpoint needs an admin session', async () => {
  const anon = client.api(null);
  for (const [method, url] of [['GET', base], ['POST', base], ['GET', `${base}/x`], ['PUT', `${base}/x`], ['DELETE', `${base}/x`], ['POST', `${base}/x/duplicate`], ['GET', `${base}/x/player-view`]]) {
    const res = await anon(method, url, method === 'GET' || method === 'DELETE' ? undefined : {});
    assert.equal(res.status, 401, `${method} ${url}`);
  }
});

test('the quiz API is hidden from internet visitors, even with a session', async () => {
  const res = await call('GET', base, undefined, { 'X-Forwarded-For': '203.0.113.9' });
  assert.equal(res.status, 404);
});

test('create saves the quiz as <Title>.txt and returns it with defaults filled in', async () => {
  const res = await call('POST', base, { title: 'Geography', questions: [{ type: 'mcq', text: '<p>Q</p>', answers: [{ id: 'a', text: '<p>A</p>', correct: true }, { id: 'b', text: '<p>B</p>', correct: false }] }] });
  assert.equal(res.status, 201);
  assert.equal(res.body.language, 'en');
  assert.equal(res.body.questions[0].weight, 10);
  assert.equal(res.body.questions[0].timeLimitSec, 20);
  assert.ok(fs.existsSync(path.join(files.DIRS.templates, 'Geography.txt')));
});

test('list and get return what was saved', async () => {
  await call('POST', base, quiz('One'));
  await call('POST', base, quiz('Two', { language: 'de' }));
  const list = await call('GET', base);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.quizzes.map((q) => q.name).sort(), ['One', 'Two']);
  const one = await call('GET', `${base}/One`);
  assert.equal(one.body.title, 'One');
  assert.equal(one.body.questions[0].answers.length, 2);
});

test('Arabic and German titles work in the URL and as file names', async () => {
  for (const title of ['اختبار الجغرافيا', 'Größe & Übung']) {
    assert.equal((await call('POST', base, quiz(title))).status, 201);
    const got = await call('GET', `${base}/${encodeURIComponent(title)}`);
    assert.equal(got.status, 200);
    assert.equal(got.body.title, title);
    assert.ok(fs.existsSync(path.join(files.DIRS.templates, `${title}.txt`)));
  }
});

test('invalid quizzes are rejected with a readable list of problems and nothing is saved', async () => {
  const res = await call('POST', base, { title: 'Bad', language: 'xx', questions: [{ type: 'mcq', text: '', answers: [] }] });
  assert.equal(res.status, 400);
  assert.ok(Array.isArray(res.body.details) && res.body.details.length >= 3);
  assert.ok(res.body.details.some((d) => /Question 1/.test(d.message)));
  assert.ok(res.body.details.every((d) => typeof d.field === 'string' && typeof d.message === 'string'));
  assert.deepEqual(fs.readdirSync(files.DIRS.templates), []);
});

test('rich text is cleaned before it is saved', async () => {
  const body = quiz('Clean');
  body.questions[0].text = '<p onclick="x()">Hi<script>alert(1)</script></p>';
  const res = await call('POST', base, body);
  assert.equal(res.status, 201);
  assert.equal(res.body.questions[0].text, '<p>Hi</p>');
  assert.doesNotMatch(fs.readFileSync(path.join(files.DIRS.templates, 'Clean.txt'), 'utf8'), /script|onclick/);
});

test('a title that already exists gives 409, ignoring capital letters', async () => {
  await call('POST', base, quiz('Geography'));
  for (const title of ['Geography', 'geography']) {
    const res = await call('POST', base, quiz(title));
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'exists');
    assert.match(res.body.error, /already exists/);
  }
});

test('put saves over a quiz, and a new title renames it', async () => {
  await call('POST', base, quiz('Old'));
  const changed = quiz('Old', { language: 'ar' });
  assert.equal((await call('PUT', `${base}/Old`, changed)).body.language, 'ar');

  const renamed = await call('PUT', `${base}/Old`, quiz('New Name'));
  assert.equal(renamed.status, 200);
  assert.deepEqual(fs.readdirSync(files.DIRS.templates), ['New Name.txt']);
  assert.equal((await call('GET', `${base}/Old`)).status, 404);
});

test('put keeps createdAt, and refuses to rename onto another quiz or to save a missing quiz', async () => {
  const created = (await call('POST', base, quiz('A'))).body;
  await call('POST', base, quiz('B'));
  assert.equal((await call('PUT', `${base}/A`, quiz('A'))).body.createdAt, created.createdAt);
  assert.equal((await call('PUT', `${base}/A`, quiz('B'))).status, 409);
  assert.equal((await call('PUT', `${base}/Missing`, quiz('Missing'))).status, 404);
  assert.deepEqual(fs.readdirSync(files.DIRS.templates).sort(), ['A.txt', 'B.txt']);
});

test('an invalid put leaves the saved quiz untouched', async () => {
  await call('POST', base, quiz('Keep'));
  const bad = await call('PUT', `${base}/Keep`, { title: 'Keep', questions: [] });
  assert.equal(bad.status, 400);
  assert.equal((await call('GET', `${base}/Keep`)).body.questions.length, 1);
});

test('duplicate creates "(copy)" and delete removes the file', async () => {
  await call('POST', base, quiz('Quiz'));
  const copy = await call('POST', `${base}/Quiz/duplicate`);
  assert.equal(copy.status, 201);
  assert.equal(copy.body.title, 'Quiz (copy)');
  assert.equal((await call('DELETE', `${base}/Quiz (copy)`)).status, 200);
  assert.deepEqual(fs.readdirSync(files.DIRS.templates), ['Quiz.txt']);
  assert.equal((await call('DELETE', `${base}/Quiz (copy)`)).status, 404);
});

test('names that try to leave the quiz folder are refused', async () => {
  for (const name of ['..%2Fapp.db', '..%2F..%2Fetc%2Fpasswd', '%2e%2e', 'a%5Cb%5C..%5C..']) {
    const res = await call('GET', `${base}/${name}`);
    assert.ok([400, 404].includes(res.status), `${name} -> ${res.status}`);
  }
  // The name is cleaned down to "x" (slashes removed), so it is simply a quiz that does not exist.
  assert.equal((await call('PUT', `${base}/..%2Fx`, quiz('x'))).status, 404);
  assert.equal((await call('DELETE', `${base}/..%2Fapp.db`)).status, 404);
  assert.ok(fs.existsSync(path.join(files.DIRS.templates, '..', 'app.db')), 'the database file is untouched');
  assert.deepEqual(fs.readdirSync(files.DIRS.templates), []);
});

test('the player view is plain text, keeps the order, and says which answers are correct', async () => {
  const body = quiz('View', { language: 'ar' });
  body.questions[0].text = '<p>ما هي <strong>عاصمة</strong> مصر؟</p><p>اختر واحدة</p>';
  body.questions[0].answers = [{ id: 'a', text: '<p><em>القاهرة</em></p>', correct: true }, { id: 'b', text: '<p>دبي</p>', correct: false }, { id: 'c', text: '<p>روما &amp; باريس</p>', correct: false }];
  body.questions.push(tfQuestion('false'), { ...tfQuestion('true'), answers: undefined, type: 'mcq', text: '<p>multi</p>', ...{ answers: [{ id: 'x', text: '<p>1</p>', correct: true }, { id: 'y', text: '<p>2</p>', correct: true }] } });
  assert.equal((await call('POST', base, body)).status, 201);

  const view = (await call('GET', `${base}/View/player-view`)).body;
  assert.equal(view.title, 'View');
  assert.equal(view.dir, 'rtl');
  assert.equal(view.background, null);
  assert.equal(view.questions[0].text, 'ما هي عاصمة مصر؟\nاختر واحدة');
  assert.deepEqual(view.questions[0].answers.map((a) => [a.text, a.correct]), [['القاهرة', true], ['دبي', false], ['روما & باريس', false]]);
  assert.equal(view.questions[0].multiple, false);
  assert.equal(view.questions[0].timeLimitSec, 30);
  assert.equal(view.questions[0].weight, 20);
  assert.equal(view.questions[1].type, 'tf');
  assert.deepEqual(view.questions[1].answers, [{ id: 'true', text: '', correct: false }, { id: 'false', text: '', correct: true }]);
  assert.equal(view.questions[2].multiple, true);
  assert.doesNotMatch(JSON.stringify(view), /<\/?(p|strong|em)>/);
});

test('the player view of an English quiz reads left to right', async () => {
  await call('POST', base, quiz('LTR'));
  assert.equal((await call('GET', `${base}/LTR/player-view`)).body.dir, 'ltr');
});

test('broken JSON and oversized bodies are refused with clear status codes', async () => {
  assert.equal((await call('POST', base, '{ not json')).status, 400);
  const huge = JSON.stringify({ title: 'Big', pad: 'x'.repeat(2.2 * 1024 * 1024) });
  assert.equal((await call('POST', base, huge)).status, 413);
});

test('the rich text editor library is served to admins only', async () => {
  const ok = await call('GET', '/admin/vendor/quill/quill.js');
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /javascript/);
  assert.equal((await call('GET', '/admin/vendor/quill/quill.snow.css')).status, 200);
  assert.equal((await client.api(null)('GET', '/admin/vendor/quill/quill.js')).status, 401);
});

test('responses tell browsers not to guess file types', async () => {
  const res = await call('GET', base);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});
