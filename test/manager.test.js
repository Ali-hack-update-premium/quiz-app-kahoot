require('../support/env');
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { root } = require('../support/env');
const store = require('../server/quiz/store');
const db = require('../server/storage/db');
const { SessionManager, stamp, CODE_ALPHABET } = require('../server/game/manager');
const { createFakeClock } = require('../support/fake-clock');

const sessionsDir = path.join(root, 'data', 'sessions');
const quiz = (title) => ({
  title,
  language: 'en',
  background: null,
  questions: [
    { type: 'mcq', text: '<p>Q1</p>', answers: [{ id: 'a', text: 'A', correct: true }, { id: 'b', text: 'B', correct: false }], timeLimitSec: 10, weight: 10 },
    { type: 'tf', text: '<p>Q2</p>', answers: [{ id: 'true', correct: true }, { id: 'false', correct: false }], timeLimitSec: 10, weight: 10 },
  ],
});
before(() => {
  store.create(require('../server/quiz/validate').assertValidTemplate(quiz('Manager Quiz'), { backgroundExists: () => true }));
});
const make = (opts = {}) => {
  const clock = createFakeClock(new Date(2026, 11, 19, 15, 30, 5).getTime());
  return { m: new SessionManager({ clock, ...opts }), clock };
};
const throwsStatus = (fn) => {
  try {
    fn();
  } catch (e) {
    return e.status;
  }
  return null;
};

test('session codes are 6 readable characters and lookups ignore case and spaces', () => {
  const { m } = make();
  const s = m.create('Manager Quiz');
  assert.match(s.code, new RegExp(`^[${CODE_ALPHABET}]{6}$`));
  assert.equal(m.get(` ${s.code.toLowerCase()} `), s);
  assert.equal(m.get('NOPE'), null);
  assert.equal(throwsStatus(() => m.require('NOPE')), 404);
});
test('the session name is the quiz name plus the date and time', () => {
  const { m } = make();
  const s = m.create('Manager Quiz');
  assert.equal(s.sessionName, 'Manager Quiz_2026-12-19_15-30-05');
  assert.equal(stamp(new Date(2026, 0, 2, 3, 4, 5).getTime()), '2026-01-02_03-04-05');
});
test('two sessions started in the same second get different names', () => {
  const { m } = make();
  const a = m.create('Manager Quiz');
  const b = m.create('Manager Quiz');
  assert.notEqual(a.sessionName, b.sessionName);
  assert.notEqual(a.code, b.code);
});
test('an unknown quiz is a 404', () => {
  const { m } = make();
  assert.equal(throwsStatus(() => m.create('Does not exist')), 404);
});
test('the number of open sessions is limited', () => {
  const { m } = make({ maxActive: 2 });
  m.create('Manager Quiz');
  m.create('Manager Quiz');
  assert.equal(throwsStatus(() => m.create('Manager Quiz')), 429);
});

function playThrough(m, clock) {
  const s = m.create('Manager Quiz');
  const a = s.join({ name: 'Anna' });
  const b = s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  s.answer(b.id, ['b']);
  s.next();
  clock.advance(3000);
  s.answer(a.id, ['true']);
  s.answer(b.id, ['true']);
  s.next();
  return s;
}

test('finishing saves the result file and a row in the session index', () => {
  const { m, clock } = make();
  const s = playThrough(m, clock);
  assert.equal(s.phase, 'finished');
  assert.equal(s.resultSaved, true);
  const file = path.join(sessionsDir, `${s.sessionName}.txt`);
  assert.ok(fs.existsSync(file));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.players[0].name, 'Anna');
  assert.equal(saved.players[0].percent, 100);
  assert.equal(saved.players[1].percent, 50);
  assert.equal(saved.quiz.questions.length, 2);
  const row = db.listSessions(50).find((r) => r.file_name === `${s.sessionName}.txt`);
  assert.equal(row.quiz_title, 'Manager Quiz');
  assert.equal(row.player_count, 2);
  assert.ok(row.started_at < row.ended_at || row.started_at === row.ended_at);
});
test('history lists saved sessions and a saved session can be read back', () => {
  const { m, clock } = make();
  const s = playThrough(m, clock);
  const entry = m.history().find((h) => h.sessionName === s.sessionName);
  assert.equal(entry.quizTitle, 'Manager Quiz');
  assert.equal(entry.playerCount, 2);
  assert.equal(m.readResult(s.sessionName).players.length, 2);
});
test('reading a saved session refuses odd names and reports missing or damaged files', () => {
  const { m } = make();
  assert.equal(throwsStatus(() => m.readResult('../app.db')), 404);
  assert.equal(throwsStatus(() => m.readResult('nothing here')), 404);
  fs.writeFileSync(path.join(sessionsDir, 'broken.txt'), '{not json');
  assert.equal(throwsStatus(() => m.readResult('broken')), 422);
});
test('closing a running session ends it and saves a partial result', () => {
  const { m, clock } = make();
  const s = m.create('Manager Quiz');
  const a = s.join({ name: 'Anna' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  const out = m.close(s.code);
  assert.equal(out.saved, true);
  assert.ok(fs.existsSync(path.join(sessionsDir, `${s.sessionName}.txt`)));
  assert.equal(m.get(s.code), null);
});
test('closing a session nobody started saves nothing', () => {
  const { m } = make();
  const s = m.create('Manager Quiz');
  s.join({ name: 'Anna' });
  const out = m.close(s.code);
  assert.equal(out.saved, false);
  assert.ok(!fs.existsSync(path.join(sessionsDir, `${s.sessionName}.txt`)));
});
test('a failed save is reported, logged and retried when the session is closed', () => {
  const { m, clock } = make();
  const files = require('../server/storage/files');
  const original = files.writeText;
  files.writeText = () => {
    throw new Error('disk full');
  };
  let s;
  try {
    s = playThrough(m, clock);
  } finally {
    files.writeText = original;
  }
  assert.equal(s.resultSaved, false);
  assert.equal(s.adminState().resultSaved, false);
  assert.ok(db.listErrors(20).some((e) => e.source === 'session-result' && /disk full/.test(e.message)));
  const out = m.close(s.code); // disk works again
  assert.equal(out.saved, true);
  assert.ok(fs.existsSync(path.join(sessionsDir, `${s.sessionName}.txt`)));
});
test('the sweeper removes old finished and never-started sessions only', () => {
  const { m, clock } = make();
  const finished = playThrough(m, clock);
  const lobby = m.create('Manager Quiz');
  const running = m.create('Manager Quiz');
  running.join({ name: 'x' });
  running.start();
  clock.advance(3 * 3600e3);
  m.sweep();
  assert.equal(m.get(finished.code), null);
  assert.ok(m.get(lobby.code));
  assert.ok(m.get(running.code));
  clock.advance(4 * 3600e3);
  m.lastActivity.set(running.code, clock.now()); // still being used
  m.sweep();
  assert.equal(m.get(lobby.code), null);
  assert.ok(m.get(running.code));
});
test('closing emits an event so connected players can be told', () => {
  const { m } = make();
  const s = m.create('Manager Quiz');
  let closed = null;
  m.on('closed', (x) => (closed = x));
  m.close(s.code);
  assert.equal(closed, s);
});
