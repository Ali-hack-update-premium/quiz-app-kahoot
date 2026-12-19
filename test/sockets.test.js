require('../support/env');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const client = require('../support/client');
const { connect, call, waitState } = require('../support/sockets');

let admin, base, cookie;
const quiz = {
  title: 'Socket Quiz',
  language: 'en',
  background: null,
  questions: [
    { type: 'mcq', text: '<p>Q1</p>', answers: [{ id: 'a', text: 'A', correct: true }, { id: 'b', text: 'B', correct: false }], timeLimitSec: 30, weight: 10 },
    { type: 'tf', text: '<p>Q2</p>', answers: [{ id: 'true', correct: true }, { id: 'false', correct: false }], timeLimitSec: 30, weight: 10 },
  ],
};
const open = [];
const player = async () => {
  const s = await connect(base, '/play');
  open.push(s);
  return s;
};
const newSession = async () => (await admin('POST', '/api/admin/sessions', { quiz: 'Socket Quiz' })).body;
const control = (code, action) => admin('POST', `/api/admin/sessions/${code}/${action}`);

before(async () => {
  base = await client.start();
  cookie = await client.login();
  admin = client.api(cookie);
  client.manager.introMs = 30;
  client.manager.maxActive = 1000; // these tests open many sessions
  assert.equal((await admin('POST', '/api/admin/templates', quiz)).status, 201);
});
after(() => {
  open.forEach((s) => s.close());
  client.stop();
});

test('a player joins with a name and gets the lobby state and a reconnect token', async () => {
  const { code } = await newSession();
  const p = await player();
  const res = await call(p, 'join', { code, name: 'Anna', avatar: { hat: 'cap', hatColor: '#ff0000' } });
  assert.equal(res.ok, true);
  assert.ok(res.token.length >= 20);
  assert.equal(res.state.phase, 'lobby');
  assert.equal(res.state.me.name, 'Anna');
  assert.equal(res.state.me.avatar.hat, 'cap');
  assert.equal(res.state.quiz.title, 'Socket Quiz');
  assert.equal(res.state.playerCount, 1);
});

test('join errors: unknown code, bad or taken name, bad payloads', async () => {
  const { code } = await newSession();
  const a = await player();
  assert.equal((await call(a, 'join', { code: 'ZZZZZZ', name: 'x' })).error, 'no_session');
  assert.equal((await call(a, 'join', { code, name: '   ' })).error, 'invalid_name');
  assert.equal((await call(a, 'join', { code, name: 'x'.repeat(21) })).error, 'invalid_name');
  for (const junk of [null, 'text', 42, [], { code: { a: 1 }, name: 'x' }, { code, name: { $ne: 1 } }]) {
    const r = await call(a, 'join', junk);
    assert.equal(r.ok, false, JSON.stringify(junk));
  }
  assert.equal((await call(a, 'join', { code, name: 'Anna' })).ok, true);
  assert.equal((await call(a, 'join', { code, name: 'Other' })).error, 'already_joined');
  const b = await player();
  assert.equal((await call(b, 'join', { code, name: 'anna' })).error, 'name_taken');
});

test('answers before joining are refused', async () => {
  const p = await player();
  assert.equal((await call(p, 'answer', { answerIds: ['a'] })).error, 'not_joined');
});

test('a whole quiz over sockets: no correct answers leak before the reveal', async () => {
  const { code } = await newSession();
  const a = await player();
  const b = await player();
  await call(a, 'join', { code, name: 'Anna' });
  await call(b, 'join', { code, name: 'Ben' });
  const watcher = await connect(base, '/admin', { extraHeaders: { Cookie: cookie } });
  open.push(watcher);
  const watched = await call(watcher, 'watch', { code });
  assert.equal(watched.ok, true);
  assert.equal(watched.state.players.length, 2);

  assert.equal((await control(code, 'start')).status, 200);
  const answering = await waitState(a, (s) => s.phase === 'answering');
  assert.equal(answering.question.text, 'Q1');
  assert.ok(answering.timing.endsAt > answering.serverNow);
  assert.ok(!JSON.stringify(a.states).includes('"correct"'), 'player messages never contain correct flags');
  assert.ok(!JSON.stringify(a.states.filter((s) => s.phase !== 'reveal')).includes('correctIds'));

  assert.equal((await call(a, 'answer', { answerIds: ['a'] })).ok, true);
  assert.equal((await call(a, 'answer', { answerIds: ['b'] })).error, 'already_answered');
  assert.equal((await call(b, 'answer', { answerIds: ['b'] })).ok, true); // everyone answered: reveal
  const reveal = await waitState(a, (s) => s.phase === 'reveal');
  assert.deepEqual(reveal.reveal.correctIds, ['a']);
  assert.equal(reveal.me.points, 10);
  assert.equal(reveal.me.rank, 1);
  const rb = await waitState(b, (s) => s.phase === 'reveal');
  assert.equal(rb.me.rank, 2);
  assert.equal(rb.me.prevRank, 1);

  await control(code, 'next');
  await waitState(a, (s) => s.phase === 'answering' && s.question.index === 1);
  await call(a, 'answer', { answerIds: ['true'] });
  await call(b, 'answer', { answerIds: ['true'] });
  await control(code, 'next'); // finish
  const final = await waitState(a, (s) => s.phase === 'finished');
  assert.equal(final.me.percent, 100);
  assert.equal(final.leaderboard.top[0].name, 'Anna');
  const adminFinal = await waitState(watcher, (s) => s.phase === 'finished' && s.resultSaved === true);
  assert.equal(adminFinal.players.length, 2);
});

test('a player can fetch their own report only after the quiz ended', async () => {
  const { code } = await newSession();
  const a = await player();
  await call(a, 'join', { code, name: 'Anna' });
  assert.equal((await call(a, 'report', {})).error, 'not_finished');
  await control(code, 'start');
  await waitState(a, (s) => s.phase === 'answering');
  await call(a, 'answer', { answerIds: ['a'] });
  await control(code, 'end');
  await waitState(a, (s) => s.phase === 'finished');
  const res = await call(a, 'report', {});
  assert.equal(res.ok, true);
  assert.equal(res.report.player.name, 'Anna');
  assert.equal(res.report.questions[0].answers.find((x) => x.id === 'a').selected, true);
  assert.equal(res.report.questions[0].answers.find((x) => x.id === 'a').correct, true);
  const stranger = await player();
  assert.equal((await call(stranger, 'report', {})).error, 'not_joined');
});

test('answers are refused during the intro and after the question closed', async () => {
  const { code } = await newSession();
  client.manager.introMs = 400;
  const a = await player();
  await call(a, 'join', { code, name: 'Anna' });
  await control(code, 'start');
  assert.equal((await call(a, 'answer', { answerIds: ['a'] })).error, 'not_accepting');
  client.manager.introMs = 30;
  await control(code, 'next');
  await control(code, 'next'); // close
  assert.equal((await call(a, 'answer', { answerIds: ['a'] })).error, 'not_accepting');
});

test('a player can come back with the token and keeps their score', async () => {
  const { code } = await newSession();
  const a = await player();
  const b = await player();
  const joined = await call(a, 'join', { code, name: 'Anna' });
  await call(b, 'join', { code, name: 'Ben' });
  await control(code, 'start');
  await waitState(a, (s) => s.phase === 'answering');
  await call(a, 'answer', { answerIds: ['a'] });
  const session = client.manager.get(code);
  a.close();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal([...session.players.values()].find((p) => p.name === 'Anna').connected, false);

  const again = await player();
  const bad = await call(again, 'resume', { code, token: 'wrong' });
  assert.equal(bad.error, 'unknown_player');
  const res = await call(again, 'resume', { code, token: joined.token });
  assert.equal(res.ok, true);
  assert.equal(res.state.me.name, 'Anna');
  assert.deepEqual(res.state.myAnswer.selected, ['a']);
  assert.equal([...session.players.values()].find((p) => p.name === 'Anna').connected, true);
});

test('a second connection with the same token replaces the first without marking the player offline', async () => {
  const { code } = await newSession();
  const a = await player();
  const joined = await call(a, 'join', { code, name: 'Anna' });
  const a2 = await player();
  assert.equal((await call(a2, 'resume', { code, token: joined.token })).ok, true);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(a.connected, false);
  assert.equal([...client.manager.get(code).players.values()][0].connected, true);
});

test('a player can change their hat in the lobby but not after the start', async () => {
  const { code } = await newSession();
  const a = await player();
  await call(a, 'join', { code, name: 'Anna', avatar: { hat: 'cap' } });
  const res = await call(a, 'avatar', { avatar: { hat: 'crown', pattern: 'dots', hatColor: '#112233', evil: '<x>' } });
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.me.avatar, { hat: 'crown', pattern: 'dots', hatColor: '#112233', hatColor2: null });
  await control(code, 'start');
  assert.equal((await call(a, 'avatar', { avatar: { hat: 'cap' } })).error, 'not_accepting');
  const stranger = await player();
  assert.equal((await call(stranger, 'avatar', { avatar: {} })).error, 'not_joined');
});

test('the exit button removes the player from the leaderboard', async () => {
  const { code } = await newSession();
  const a = await player();
  const b = await player();
  await call(a, 'join', { code, name: 'Anna' });
  await call(b, 'join', { code, name: 'Ben' });
  assert.equal((await call(b, 'leave', {})).ok, true);
  assert.deepEqual([...client.manager.get(code).players.values()].map((p) => p.name), ['Anna']);
  assert.equal((await call(b, 'answer', { answerIds: ['a'] })).error, 'not_joined');
  assert.equal(client.manager.get(code).leftPlayers.length, 1);
});

test('closing a session tells the players and disconnects them', async () => {
  const { code } = await newSession();
  const a = await player();
  await call(a, 'join', { code, name: 'Anna' });
  const closed = new Promise((resolve) => a.once('closed', resolve));
  await admin('DELETE', `/api/admin/sessions/${code}`);
  assert.deepEqual(await closed, { reason: 'closed' });
});

test('the admin socket needs the admin login', async () => {
  await assert.rejects(connect(base, '/admin'), /Not authorized/);
  await assert.rejects(connect(base, '/admin', { extraHeaders: { Cookie: 'admin_session=garbage' } }), /Not authorized/);
});

test('admin socket gets pushed updates when players join', async () => {
  const { code } = await newSession();
  const watcher = await connect(base, '/admin', { extraHeaders: { Cookie: cookie } });
  open.push(watcher);
  await call(watcher, 'watch', { code });
  const a = await player();
  await call(a, 'join', { code, name: 'Anna' });
  const s = await waitState(watcher, (x) => x.players.length === 1);
  assert.equal(s.canStart, true);
  assert.equal((await call(watcher, 'watch', { code: 'NOPE12' })).ok, false);
  assert.equal((await call(watcher, 'watch', null)).ok, false);
});

test('browsers on other websites cannot open sockets', async () => {
  const { io } = require('socket.io-client');
  const attempt = (origin) =>
    new Promise((resolve) => {
      const s = io(`${base}/play`, { transports: ['polling'], reconnection: false, forceNew: true, extraHeaders: { Origin: origin } });
      s.once('connect', () => {
        s.close();
        resolve('connected');
      });
      s.once('connect_error', () => {
        s.close();
        resolve('refused');
      });
    });
  assert.equal(await attempt('https://evil.example'), 'refused');
  assert.equal(await attempt(base), 'connected');
});

test('too many answer messages per second are refused', async () => {
  const { code } = await newSession();
  const a = await player();
  await call(a, 'join', { code, name: 'Anna' });
  let limited = 0;
  for (let i = 0; i < 15; i++) if ((await call(a, 'answer', { answerIds: ['a'] })).error === 'rate_limited') limited++;
  assert.ok(limited >= 4);
});

