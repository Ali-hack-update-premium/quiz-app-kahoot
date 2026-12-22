// The quiz with its correct answers as a PDF, without a session.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const client = require('../support/client');
const { toPlayerQuiz } = require('../server/quiz/playerView');
const { answerKey } = require('../server/report/answerkey');
const { buildPdf, fileName } = require('../server/report/pdf');

const skip = spawnSync('which', ['pdftotext']).status === 0 ? false : 'pdftotext (poppler) not installed';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'key-'));
const textOf = (buf) => {
  const f = path.join(dir, 'k.pdf');
  fs.writeFileSync(f, buf);
  return execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' });
};

const base = { timeLimitSec: 20, weight: 10 };
const quiz = {
  title: 'Every kind', language: 'en',
  questions: [
    { ...base, id: 'q1', type: 'mcq', text: '<p>Capital of France?</p>', answers: [{ id: 'a', text: 'Paris', correct: true }, { id: 'b', text: 'Rome', correct: false }] },
    { ...base, id: 'q2', type: 'tf', text: 'The sky is blue.', answers: [{ id: 'true', correct: true }, { id: 'false', correct: false }] },
    { ...base, id: 'q3', type: 'text', text: 'Biggest planet?', accepted: ['Jupiter', 'Zeus'] },
    { ...base, id: 'q4', type: 'number', text: 'Days in a year?', number: { min: 300, max: 400, step: 1, correct: 365, tolerance: 1 } },
    { ...base, id: 'q5', type: 'poll', weight: 0, text: 'Tea or coffee?', answers: [{ id: 'x', text: 'Tea', correct: false }, { id: 'y', text: 'Coffee', correct: false }] },
    { ...base, id: 'q6', type: 'order', text: 'Smallest first', items: [{ id: 'i', text: 'Mouse' }, { id: 'j', text: 'Dog' }] },
    { ...base, id: 'q7', type: 'match', text: 'Capitals', pairs: [{ id: 'p', left: 'Egypt', right: 'Cairo' }, { id: 'q', left: 'Germany', right: 'Berlin' }] },
    { ...base, id: 'q8', type: 'fill', text: 'Water is [[1]].', blanks: [{ id: 'b1', accepted: ['hydrogen', 'H'] }], wordBank: false },
    { ...base, id: 'q9', type: 'info', weight: 0, text: 'Thank you', answers: [] },
  ],
};

let admin;
before(async () => {
  await client.start();
  admin = await client.login();
});
after(() => client.stop());

test('every kind of question is printed with its solution and nothing about a player', { skip }, async () => {
  const key = answerKey(toPlayerQuiz(quiz, { includeCorrect: true, seed: 'preview' })); // the browser gets the shuffled preview version
  assert.equal(fileName(key), 'Every kind_answers.pdf');
  const text = textOf(await buildPdf(key, { appName: 'Quiz' }));
  assert.match(text, /Paris\s+Right answer/);
  assert.doesNotMatch(text, /Rome\s+Right answer/);
  assert.match(text, /True\s+Right answer/);
  for (const s of ['Quiz with answers', 'Accepted answers: Jupiter / Zeus', 'Correct number: 365', '1. Mouse', '2. Dog', 'Egypt – Cairo', 'Germany – Berlin', 'Water is _____.', 'Blank 1: hydrogen / H', 'Poll (no points)', 'Information slide']) assert.ok(text.replace(/ +/g, ' ').includes(s), `missing: ${s}`);
  assert.match(text.replace(/ +/g, ' '), /Every kind 8\n/); // 8 questions, the information slide does not count
  assert.match(text, /\b70\b/); // total points
  assert.doesNotMatch(text, /Player|Rank|Score|Your answer|Your pick|Not answered|no answer/);
});

test('the server gives the PDF to admins only', { skip }, async () => {
  const call = client.api(admin);
  const made = await call('POST', '/api/admin/templates', { title: 'Key Quiz', language: 'en', questions: [{ type: 'mcq', text: 'Capital of France?', answers: [{ id: 'a', text: 'Paris', correct: true }, { id: 'b', text: 'Rome', correct: false }], timeLimitSec: 20, weight: 10 }] });
  assert.equal(made.status, 201);
  const url = `${client.url()}/api/admin/templates/Key%20Quiz/answers.pdf`;
  assert.equal((await fetch(url, { headers: { Accept: 'application/json' } })).status, 401);
  const visitor = await fetch(url, { redirect: 'manual' }); // a browser without a login is sent to the login page
  assert.equal(visitor.status, 302);
  assert.equal(visitor.headers.get('location'), '/admin/login.html');
  const res = await fetch(url, { headers: { cookie: admin } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.match(res.headers.get('content-disposition'), /Key%20Quiz_answers\.pdf/);
  assert.match(textOf(Buffer.from(await res.arrayBuffer())), /Paris\s+Right answer/);
  assert.equal((await fetch(url.replace('Key', 'No'), { headers: { cookie: admin } })).status, 404);
});
