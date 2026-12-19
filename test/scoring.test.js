const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../server/game/scoring');

const mcq = (correct, all = ['a', 'b', 'c', 'd'], weight = 10) => ({
  type: 'mcq',
  weight,
  answers: all.map((id) => ({ id, correct: correct.includes(id) })),
});
const tf = (correctId, weight = 10) => ({ type: 'tf', weight, answers: [{ id: 'true', correct: correctId === 'true' }, { id: 'false', correct: correctId === 'false' }] });

test('single correct answer: all or nothing', () => {
  const q = mcq(['b']);
  assert.equal(S.fractionCorrect(q, ['b']), 1);
  assert.equal(S.fractionCorrect(q, ['a']), 0);
  assert.equal(S.fractionCorrect(q, []), 0);
});

test('true/false works like a single answer question', () => {
  assert.equal(S.fractionCorrect(tf('true'), ['true']), 1);
  assert.equal(S.fractionCorrect(tf('true'), ['false']), 0);
});

test('several correct answers give partial credit', () => {
  const q = mcq(['a', 'b', 'c', 'd'].slice(0, 2)); // a and b are correct
  assert.equal(S.fractionCorrect(q, ['a']), 0.5);
  assert.equal(S.fractionCorrect(q, ['a', 'b']), 1);
});

test('wrong picks subtract, and the fraction never goes below 0', () => {
  const q = mcq(['a', 'b']);
  assert.equal(S.fractionCorrect(q, ['a', 'c']), 0); // 1 right, 1 wrong
  assert.equal(S.fractionCorrect(q, ['a', 'b', 'c']), 0.5);
  assert.equal(S.fractionCorrect(q, ['c', 'd']), 0);
  assert.equal(S.fractionCorrect(q, ['a', 'c', 'd']), 0);
});

test('selecting every answer of a multi-answer question does not score full', () => {
  const q = mcq(['a', 'b']);
  assert.equal(S.fractionCorrect(q, ['a', 'b', 'c', 'd']), 0);
});

test('unknown ids, duplicates and bad input are ignored', () => {
  const q = mcq(['a']);
  assert.deepEqual(S.cleanSelection(q, ['a', 'a', 'zzz', 5, null, '__proto__']), ['a']);
  assert.equal(S.fractionCorrect(q, ['a', 'a']), 1);
  assert.equal(S.fractionCorrect(q, 'a'), 0);
  assert.equal(S.fractionCorrect(q, undefined), 0);
});

test('question without any correct answer scores 0', () => {
  assert.equal(S.fractionCorrect(mcq([]), ['a']), 0);
});

test('points are fraction times weight', () => {
  assert.equal(S.questionPoints(mcq(['a', 'b'], undefined, 20), ['a']), 10);
  assert.equal(S.questionPoints(mcq(['a'], undefined, 7), ['a']), 7);
});

test('summary uses the sum of ALL weights', () => {
  const qs = [mcq(['a'], undefined, 10), mcq(['a'], undefined, 30)];
  assert.deepEqual(S.summarize(10, qs), { points: 10, maxPoints: 40, percent: 25 });
  assert.deepEqual(S.summarize(0, qs), { points: 0, maxPoints: 40, percent: 0 });
  assert.deepEqual(S.summarize(40, qs), { points: 40, maxPoints: 40, percent: 100 });
});

test('summary rounds to two decimals and survives an empty quiz', () => {
  assert.equal(S.summarize(1, [mcq(['a'], undefined, 3)]).percent, 33.33);
  assert.deepEqual(S.summarize(0, []), { points: 0, maxPoints: 0, percent: 0 });
});

test('equal points share a rank and the next rank is skipped', () => {
  const ranks = S.rankPlayers([
    { id: 'a', points: 10 },
    { id: 'b', points: 30 },
    { id: 'c', points: 30 },
    { id: 'd', points: 0 },
  ]);
  assert.equal(ranks.get('b'), 1);
  assert.equal(ranks.get('c'), 1);
  assert.equal(ranks.get('a'), 3);
  assert.equal(ranks.get('d'), 4);
});

test('ranking nobody gives an empty map', () => {
  assert.equal(S.rankPlayers([]).size, 0);
});
