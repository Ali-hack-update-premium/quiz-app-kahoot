require('../support/env');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../server/storage/db');

beforeEach(() => {
  store.db.exec('DELETE FROM error_log; DELETE FROM feedback; DELETE FROM session_index;');
});

test('creates the three tables', () => {
  const names = store.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  for (const t of ['error_log', 'feedback', 'session_index']) assert.ok(names.includes(t), t);
});

test('stores an error and returns every field', () => {
  store.addError({ message: 'boom', details: '{"a":1}', stack: 'at x', source: 'http' });
  const [row] = store.listErrors();
  assert.equal(row.message, 'boom');
  assert.equal(row.details, '{"a":1}');
  assert.equal(row.stack, 'at x');
  assert.equal(row.source, 'http');
  assert.ok(!Number.isNaN(Date.parse(row.created_at)));
});

test('errors are listed newest first and support limit and offset', async () => {
  for (const m of ['first', 'second', 'third']) {
    store.addError({ message: m });
    await new Promise((r) => setTimeout(r, 3));
  }
  assert.deepEqual(store.listErrors().map((r) => r.message), ['third', 'second', 'first']);
  assert.deepEqual(store.listErrors(2).map((r) => r.message), ['third', 'second']);
  assert.deepEqual(store.listErrors(2, 2).map((r) => r.message), ['first']);
});

test('error details and stack are optional', () => {
  store.addError({ message: 'plain' });
  const [row] = store.listErrors();
  assert.equal(row.details, null);
  assert.equal(row.stack, null);
});

test('stores feedback with player and session name, newest first', async () => {
  store.addFeedback({ playerName: 'Mona', sessionName: 'Math_2026-12-19', message: 'Fun!' });
  await new Promise((r) => setTimeout(r, 3));
  store.addFeedback({ playerName: 'Jonas', sessionName: 'Math_2026-12-19', message: 'Too fast' });
  const rows = store.listFeedback();
  assert.deepEqual(rows.map((r) => r.player_name), ['Jonas', 'Mona']);
  assert.equal(rows[1].session_name, 'Math_2026-12-19');
  assert.equal(rows[1].message, 'Fun!');
});

test('stores unicode feedback unchanged', () => {
  store.addFeedback({ playerName: 'علي', sessionName: 'Größe', message: 'ممتاز 👍' });
  const [row] = store.listFeedback();
  assert.equal(row.player_name, 'علي');
  assert.equal(row.message, 'ممتاز 👍');
});

test('session index lists newest session first', () => {
  store.addSessionIndex({ quizTitle: 'Old', fileName: 'Old_2026-12-01.txt', startedAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-01T10:30:00.000Z', playerCount: 5 });
  store.addSessionIndex({ quizTitle: 'New', fileName: 'New_2026-12-19.txt', startedAt: '2026-12-19T10:00:00.000Z', endedAt: null, playerCount: 12 });
  const rows = store.listSessions();
  assert.deepEqual(rows.map((r) => r.quiz_title), ['New', 'Old']);
  assert.equal(rows[0].ended_at, null);
  assert.equal(rows[0].player_count, 12);
});

test('session file names must be unique', () => {
  const s = { quizTitle: 'Q', fileName: 'Q_2026-12-19.txt', startedAt: '2026-12-19T10:00:00.000Z', endedAt: null, playerCount: 1 };
  store.addSessionIndex(s);
  assert.throws(() => store.addSessionIndex(s), /UNIQUE/);
});

test('values are bound as parameters, so SQL in text is stored as plain text', () => {
  store.addFeedback({ playerName: "x'); DROP TABLE feedback;--", sessionName: 's', message: 'm' });
  const [row] = store.listFeedback();
  assert.equal(row.player_name, "x'); DROP TABLE feedback;--");
});
