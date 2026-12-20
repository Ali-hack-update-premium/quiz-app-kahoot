// A quick check that a full room of 150 players works: everyone joins, answers, and gets the right leaderboard.
require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const client = require('../support/client');
const { connect, call, waitState } = require('../support/sockets');

let base, admin;
const sockets = [];
before(async () => {
  base = await client.start();
  admin = client.api(await client.login());
  client.manager.introMs = 30;
  await admin('POST', '/api/admin/templates', {
    title: 'Big Quiz',
    language: 'en',
    background: null,
    questions: [{ type: 'mcq', text: '<p>Q</p>', answers: [{ id: 'a', text: 'A', correct: true }, { id: 'b', text: 'B', correct: false }], timeLimitSec: 30, weight: 10 }],
  });
});
after(() => {
  sockets.forEach((s) => s.close());
  client.stop();
});

test('150 players join, answer and see the leaderboard; the 151st is turned away', async () => {
  const { code } = (await admin('POST', '/api/admin/sessions', { quiz: 'Big Quiz' })).body;
  for (let i = 0; i < 150; i++) {
    const s = await connect(base, '/play');
    sockets.push(s);
    const r = await call(s, 'join', { code, name: `Player ${i}` });
    assert.equal(r.ok, true, `player ${i}: ${r.error}`);
  }
  const extra = await connect(base, '/play');
  sockets.push(extra);
  assert.equal((await call(extra, 'join', { code, name: 'One too many' })).error, 'full');

  assert.equal((await admin('POST', `/api/admin/sessions/${code}/start`)).status, 200);
  await Promise.all(sockets.slice(0, 150).map((s) => waitState(s, (x) => x.phase === 'answering', 5000)));
  const t0 = Date.now();
  await Promise.all(sockets.slice(0, 150).map((s, i) => call(s, 'answer', { answerIds: [i < 40 ? 'a' : 'b'] })));
  const states = await Promise.all(sockets.slice(0, 150).map((s) => waitState(s, (x) => x.phase === 'reveal', 5000)));
  assert.ok(Date.now() - t0 < 5000, 'everyone gets the reveal quickly');
  assert.equal(states[0].leaderboard.total, 150);
  assert.equal(states[0].leaderboard.top.length, 10);
  assert.equal(states.filter((s) => s.me.rank === 1).length, 40);
  assert.equal(states[149].me.rank, 41);
});
