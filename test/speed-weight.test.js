// Optional "speed counts" setting: a share of every question's weight depends on how fast the answer came.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateTemplate } = require('../server/quiz/validate');
const scoring = require('../server/game/scoring');
const { Session } = require('../server/game/session');
const { createFakeClock } = require('../support/fake-clock');

const mcq = { type: 'mcq', text: '<p>Pick</p>', answers: [{ text: 'Right', correct: true }, { text: 'Wrong', correct: false }], timeLimitSec: 20, weight: 10 };
const tpl = (extra = {}) => {
  const { template, errors } = validateTemplate({ title: 'Speed', questions: [mcq, { ...mcq, text: '<p>Two</p>' }], ...extra });
  assert.deepEqual(errors, []);
  return template;
};

test('timeWeight is optional, 0 to 50, and only stored when on', () => {
  assert.equal('timeWeight' in tpl(), false);
  assert.equal('timeWeight' in tpl({ timeWeight: 0 }), false);
  assert.equal(tpl({ timeWeight: 30 }).timeWeight, 30);
  for (const bad of [-1, 51, 2.5, 'x']) {
    const r = validateTemplate({ title: 'Speed', timeWeight: bad, questions: [mcq] });
    assert.ok(r.errors.some((e) => e.field === 'timeWeight'), `rejects ${bad}`);
  }
});

test('timeFactor: instant keeps everything, the last second keeps 100 - share, linear between', () => {
  const q = { timeLimitSec: 20 };
  assert.equal(scoring.timeFactor(q, 0, 40), 1);
  assert.equal(scoring.timeFactor(q, 20000, 40), 0.6);
  assert.equal(scoring.timeFactor(q, 10000, 40), 0.8);
  assert.equal(scoring.timeFactor(q, 99999, 40), 0.6, 'never below the floor');
  assert.equal(scoring.timeFactor(q, -5, 40), 1);
  assert.equal(scoring.timeFactor(q, 10000, 0), 1, 'off');
  assert.equal(scoring.timeFactor(q, undefined, 40), 1, 'no timing known');
});

test('wrong answers stay at 0, partial credit is scaled too', () => {
  const q = { ...mcq, id: 'q', answers: [{ id: 'a', correct: true }, { id: 'b', correct: true }, { id: 'c', correct: false }], type: 'mcq', weight: 10, timeLimitSec: 10 };
  assert.equal(scoring.questionPoints(q, ['c'], 0, 50), 0);
  assert.equal(scoring.questionPoints(q, ['a'], 10000, 50), 2.5); // half credit * 10 * 0.5
  assert.equal(scoring.questionPoints(q, ['a', 'b'], 0, 50), 10);
});

function run(timeWeight) {
  const clock = createFakeClock();
  const s = new Session({ code: 'ABC234', sessionName: 'Speed_x', template: tpl(timeWeight ? { timeWeight } : {}), clock, introMs: 1000 });
  const fast = s.join({ name: 'Fast' });
  const slow = s.join({ name: 'Slow' });
  const wrong = s.join({ name: 'Wrong' });
  s.start();
  clock.advance(1001);
  const right = s.questions[0].answers.find((a) => a.correct).id;
  const bad = s.questions[0].answers.find((a) => !a.correct).id;
  clock.advance(2000); s.answer(fast.id, [right]);   // 2 s of 20
  clock.advance(8000); s.answer(slow.id, [right]);   // 10 s of 20
  clock.advance(1000); s.answer(wrong.id, [bad]);
  return { s, fast, slow, wrong };
}

test('off: the fast and the slow player get the same points', () => {
  const { s, fast, slow } = run(0);
  assert.equal(s.phase, 'reveal');
  assert.equal(s.playerState(fast.id).reveal.myPoints, 10);
  assert.equal(s.playerState(slow.id).reveal.myPoints, 10);
});

test('on: faster answers earn more, the wrong one earns nothing, percent stays within 100', () => {
  const { s, fast, slow, wrong } = run(40);
  const pts = (p) => s.playerState(p.id).reveal.myPoints;
  assert.equal(pts(fast), 9.6);  // 10 * (1 - 0.4 * 0.1)
  assert.equal(pts(slow), 8);    // 10 * (1 - 0.4 * 0.5)
  assert.equal(pts(wrong), 0);
  const board = s.adminState().leaderboard || s.adminState().ranking;
  assert.ok(pts(fast) > pts(slow));
  assert.equal(s.playerState(fast.id).quiz.timeWeight, 40);
  const rows = (board || []).map((r) => r.percent).filter((x) => x !== undefined);
  assert.ok(rows.every((x) => x <= 100));
});
