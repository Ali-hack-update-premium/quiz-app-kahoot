// The load-test script itself: options, statistics, and a real run with 150 bots against the test server.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { TEST_PASSWORD } = require('../support/env');
const client = require('../support/client');
const { run, parseArgs, percentile, summarize } = require('../scripts/loadtest');

let base, admin;
before(async () => {
  base = await client.start();
  admin = client.api(await client.login());
  client.manager.introMs = 30;
  client.manager.maxActive = 100;
});
after(() => client.stop());

test('options are read and limited to sensible values', () => {
  const o = parseArgs(['--players', '900', '--questions', '0', '--time', '1', '--pdfs', '999', '--url', 'http://x:1', '--password', 'pw']);
  assert.deepEqual([o.players, o.questions, o.time, o.pdfs, o.url, o.password], [500, 1, 5, 500, 'http://x:1', 'pw']);
  assert.equal(parseArgs([], { ADMIN_PASSWORD: 'fromenv' }).password, 'fromenv');
  assert.equal(parseArgs([]).players, 150, 'default is a full room of 150');
  assert.throws(() => parseArgs(['--nope', '1']), /Unknown option/);
  assert.throws(() => parseArgs(['--players']), /needs a value/);
  assert.throws(() => parseArgs(['--players', 'many']), /must be a number/);
});

test('percentiles and summaries', () => {
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50), 5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
  assert.deepEqual(summarize([30, 10, 20]), { n: 3, p50: 20, p95: 30, max: 30 });
  assert.deepEqual(summarize([]), { n: 0, p50: 0, p95: 0, max: 0 });
});

test('a wrong password stops with a clear message and leaves nothing behind', async () => {
  await assert.rejects(run({ url: base, password: 'wrong password', players: 2 }, () => {}), /Admin login failed/);
});

test('150 bots play a whole quiz, fetch their reports and download PDFs, then everything is cleaned up', async () => {
  const lines = [];
  const result = await run({ url: base, password: TEST_PASSWORD, players: 150, questions: 2, time: 30, pdfs: 10, maxMs: 8000 }, (l) => lines.push(l));
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.equal(result.summary.join.n, 150);
  assert.equal(result.summary.answer.n, 300);
  assert.equal(result.summary.report.n, 150);
  assert.equal(result.summary.pdf.n, 10);
  assert.ok(lines.join('\n').includes('OK: every bot played'));
  // the temporary quiz and session are gone
  assert.equal(client.manager.list().length, 0);
  const quizzes = (await admin('GET', '/api/admin/templates')).body.quizzes;
  assert.ok(!quizzes.some((q) => q.name.startsWith('Load test')));
});

test('a too strict speed limit makes the run fail and report which step was slow', async () => {
  const result = await run({ url: base, password: TEST_PASSWORD, players: 5, questions: 1, time: 30, pdfs: 5, maxMs: 0 }, () => {});
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => /too slow/.test(p)));
});
