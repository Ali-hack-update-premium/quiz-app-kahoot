const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Session, SessionError, cleanName, cleanAvatar } = require('../server/game/session');
const { createFakeClock } = require('../support/fake-clock');

const template = () => ({
  title: 'Demo',
  language: 'en',
  background: null,
  questions: [
    { id: 'q1', type: 'mcq', text: '<p>Capital of <b>France</b>?</p>', timeLimitSec: 10, weight: 10, answers: [{ id: 'a', text: '<p>Paris</p>', correct: true }, { id: 'b', text: 'Rome', correct: false }, { id: 'c', text: 'Oslo', correct: false }] },
    { id: 'q2', type: 'mcq', text: 'Primary colors?', timeLimitSec: 20, weight: 20, answers: [{ id: 'a', text: 'Red', correct: true }, { id: 'b', text: 'Green', correct: false }, { id: 'c', text: 'Blue', correct: true }] },
    { id: 'q3', type: 'tf', text: 'Sky is blue', timeLimitSec: 5, weight: 10, answers: [{ id: 'true', text: '', correct: true }, { id: 'false', text: '', correct: false }] },
  ],
});

function make(opts = {}) {
  const clock = createFakeClock();
  const s = new Session({ code: 'ABC234', sessionName: 'Demo_x', template: template(), clock, ...opts });
  return { s, clock };
}
const code = (fn) => {
  try {
    fn();
  } catch (e) {
    return e.code;
  }
  return null;
};

// ---------- names and avatars

test('names are cleaned: spaces collapsed, control and direction characters removed', () => {
  assert.equal(cleanName('  Anna   Lee '), 'Anna Lee');
  assert.equal(cleanName('A\u202eB\u0000C'), 'AB C');
  assert.equal(cleanName('محمد'), 'محمد');
});
test('names must be 1 to 20 characters and text', () => {
  assert.equal(cleanName(''), null);
  assert.equal(cleanName('   '), null);
  assert.equal(cleanName('x'.repeat(21)), null);
  assert.equal(cleanName('x'.repeat(20)), 'x'.repeat(20));
  assert.equal(cleanName(42), null);
  assert.equal(cleanName({ a: 1 }), null);
  assert.equal(cleanName('😀'.repeat(20)), '😀'.repeat(20)); // counted as characters, not code units
});
test('avatar keeps only a hat id and hex colors', () => {
  assert.deepEqual(cleanAvatar({ hat: 'party', hatColor: '#FF0000', hatColor2: 'red', evil: '<script>' }), { hat: 'party', pattern: 'plain', hatColor: '#ff0000', hatColor2: null });
  assert.deepEqual(cleanAvatar({ hat: '<img onerror>' }), { hat: 'none', pattern: 'plain', hatColor: null, hatColor2: null });
  assert.deepEqual(cleanAvatar(null), { hat: 'none', pattern: 'plain', hatColor: null, hatColor2: null });
});

// ---------- joining

test('players join in the lobby; names are unique ignoring case', () => {
  const { s } = make();
  s.join({ name: 'Anna' });
  assert.equal(code(() => s.join({ name: 'anna' })), 'name_taken');
  assert.equal(code(() => s.join({ name: '' })), 'invalid_name');
  assert.equal(s.players.size, 1);
});
test('the player limit is enforced', () => {
  const { s } = make({ maxPlayers: 2 });
  s.join({ name: 'a' });
  s.join({ name: 'b' });
  assert.equal(code(() => s.join({ name: 'c' })), 'full');
});
test('start needs at least one player', () => {
  const { s } = make();
  assert.equal(code(() => s.start()), 'no_players');
  assert.equal(s.adminState().canStart, false);
  s.join({ name: 'a' });
  assert.equal(s.adminState().canStart, true);
});
test('reconnecting with the token restores the same player', () => {
  const { s } = make();
  const p = s.join({ name: 'Anna' });
  s.setConnected(p.id, false);
  assert.equal(s.players.get(p.id).connected, false);
  assert.equal(s.resume(p.token).id, p.id);
  assert.equal(s.players.get(p.id).connected, true);
  assert.equal(code(() => s.resume('nope')), 'unknown_player');
  assert.equal(code(() => s.resume(undefined)), 'unknown_player');
});

// ---------- the question flow

test('intro lasts 3 seconds and shows the question without answers, then answers open', () => {
  const { s, clock } = make();
  const p = s.join({ name: 'Anna' });
  s.start();
  assert.equal(s.phase, 'intro');
  let view = s.playerState(p.id);
  assert.equal(view.question.text, 'Capital of France?'); // plain text
  assert.equal(view.question.answers, null);
  assert.equal(view.timing.introEndsAt - view.serverNow, 3000);
  clock.advance(2999);
  assert.equal(s.phase, 'intro');
  clock.advance(1);
  assert.equal(s.phase, 'answering');
  view = s.playerState(p.id);
  assert.equal(view.question.answers.length, 3);
  assert.equal(view.timing.endsAt - view.serverNow, 10000); // the time limit does not include the 3 s intro
});
test('players never receive correct flags before the reveal', () => {
  const { s, clock } = make();
  const p = s.join({ name: 'Anna' });
  s.start();
  clock.advance(3000);
  const text = JSON.stringify(s.playerState(p.id));
  assert.ok(!text.includes('"correct"'));
  assert.ok(!text.includes('correctIds'));
  assert.ok(JSON.stringify(s.adminState()).includes('"correct"')); // the admin sees them
});
test('time running out reveals the correct answers', () => {
  const { s, clock } = make();
  const p = s.join({ name: 'Anna' });
  s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(p.id, ['a']);
  clock.advance(10000);
  assert.equal(s.phase, 'reveal');
  const v = s.playerState(p.id);
  assert.deepEqual(v.reveal.correctIds, ['a']);
  assert.equal(v.reveal.myPoints, 10);
  assert.deepEqual(v.reveal.counts, { a: 1, b: 0, c: 0 });
});
test('when every connected player answered the question ends early', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  const b = s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  assert.equal(s.phase, 'answering');
  s.answer(b.id, ['b']);
  assert.equal(s.phase, 'reveal');
  assert.equal(clock.pending(), 0, 'no timer is left running');
});
test('a disconnected player does not hold the question up', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  const b = s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  s.setConnected(b.id, false);
  assert.equal(s.phase, 'reveal');
});
test('a player who exits disappears from the leaderboard', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  const b = s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  s.leave(b.id);
  assert.equal(s.phase, 'reveal');
  assert.deepEqual(s.adminState().players.map((p) => p.name), ['Anna']);
  assert.equal(s.leftPlayers.length, 1);
  assert.equal(code(() => s.playerState(b.id)), 'unknown_player');
});

// ---------- answer rules

test('answers are only accepted while answering, once, and with valid choices', () => {
  const { s, clock } = make();
  const p = s.join({ name: 'Anna' });
  s.start();
  assert.equal(code(() => s.answer(p.id, ['a'])), 'not_accepting'); // intro
  clock.advance(3000);
  assert.equal(code(() => s.answer(p.id, [])), 'empty_selection');
  assert.equal(code(() => s.answer(p.id, ['zzz'])), 'empty_selection');
  assert.equal(code(() => s.answer(p.id, ['a', 'b'])), 'too_many'); // single-answer question
  assert.equal(code(() => s.answer('unknown', ['a'])), 'unknown_player');
  s.join({ name: 'Ben' }); // keeps the question open after Anna answers
  s.answer(p.id, ['b']);
  assert.equal(code(() => s.answer(p.id, ['a'])), 'already_answered'); // no changing your mind
});
test('an answer at or after the deadline is refused', () => {
  const { s, clock } = make();
  const p = s.join({ name: 'Anna' });
  s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(s.players.values().next().value.id, ['a']);
  // freeze the timer to simulate a late message arriving before the timer callback ran
  s.endsAt = clock.now();
  assert.equal(code(() => s.answer(p.id, ['a'])), 'too_late');
});
test('multiple choice questions accept several answers and give partial credit', () => {
  const { s, clock } = make();
  const p = s.join({ name: 'Anna' });
  s.start();
  clock.advance(3000);
  s.next(); // reveal q1 (nobody answered)
  s.next(); // q2 intro
  clock.advance(3000);
  s.answer(p.id, ['a']); // one of two correct
  assert.equal(s.phase, 'reveal');
  assert.equal(s.playerState(p.id).reveal.myFraction, 0.5);
  assert.equal(s.playerState(p.id).reveal.myPoints, 10);
});

// ---------- leaderboard and scoring

function play(s, clock, picks) {
  // picks: [{player, answers:[...per question]}]
  s.start();
  for (let q = 0; q < s.questions.length; q++) {
    clock.advance(3000);
    for (const { player, answers } of picks) if (answers[q]) s.answer(player.id, answers[q]);
    if (s.phase === 'answering') s.next();
    if (q < s.questions.length - 1) s.next();
  }
  s.next(); // finish
}

test('final scores are sum of fraction x weight over the sum of all weights', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  const b = s.join({ name: 'Ben' });
  play(s, clock, [
    { player: a, answers: [['a'], ['a', 'c'], ['true']] }, // 10 + 20 + 10 = 40 of 40
    { player: b, answers: [['a'], ['a'], ['false']] }, // 10 + 10 + 0 = 20 of 40
  ]);
  assert.equal(s.phase, 'finished');
  const [first, second] = s.adminState().players;
  assert.deepEqual([first.name, first.rank, first.points, first.percent], ['Anna', 1, 40, 100]);
  assert.deepEqual([second.name, second.rank, second.points, second.percent], ['Ben', 2, 20, 50]);
});
test('the leaderboard shows only revealed questions, never the running one', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  assert.equal(s.phase, 'answering');
  assert.equal(s.playerState(a.id).me.points, 0);
});
test('rank changes are reported with the previous rank', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  const b = s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(b.id, ['a']);
  s.answer(a.id, ['b']);
  assert.equal(s.phase, 'reveal');
  const top = s.playerState(a.id).leaderboard.top;
  assert.deepEqual(top.map((r) => [r.name, r.rank, r.prevRank]), [['Ben', 1, 1], ['Anna', 2, 1]]);
});
test('ties share a rank', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  const b = s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  s.answer(b.id, ['a']);
  assert.deepEqual(s.adminState().players.map((p) => p.rank), [1, 1]);
});
test('a player always gets their own row, and the top list is limited to 10', () => {
  const { s, clock } = make({ maxPlayers: 100 });
  const ids = [];
  for (let i = 0; i < 25; i++) ids.push(s.join({ name: `P${i}` }));
  s.start();
  clock.advance(3000);
  ids.slice(0, 5).forEach((p) => s.answer(p.id, ['a']));
  s.next();
  const last = ids[24];
  const v = s.playerState(last.id);
  assert.equal(v.leaderboard.top.length, 10);
  assert.equal(v.leaderboard.total, 25);
  assert.equal(v.leaderboard.me.rank, 6);
  assert.equal(v.leaderboard.me.isMe, true);
  assert.equal(v.leaderboard.top.some((r) => r.isMe), false);
});
test('leaderboard rows never contain player ids or tokens', () => {
  const { s } = make();
  const p = s.join({ name: 'Anna' });
  const text = JSON.stringify(s.playerState(p.id));
  assert.ok(!text.includes(p.id));
  assert.ok(!text.includes(p.token));
});

// ---------- admin navigation

test('next skips the intro, ends answering, moves on and finishes after the last question', () => {
  const { s, clock } = make();
  s.join({ name: 'Anna' });
  s.start();
  s.next(); // skip intro
  assert.equal(s.phase, 'answering');
  s.next(); // close
  assert.equal(s.phase, 'reveal');
  s.next();
  assert.equal([s.phase, s.index].join(), 'intro,1');
  clock.advance(3000);
  s.next();
  s.next();
  assert.equal(s.index, 2);
  s.next();
  s.next();
  assert.equal(s.phase, 'reveal');
  s.next();
  assert.equal(s.phase, 'finished');
  assert.equal(code(() => s.next()), 'bad_state');
});
test('previous shows the earlier question results; going forward again does not replay it', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  s.next(); // q2 intro
  assert.equal(s.index, 1);
  assert.equal(code(() => s.previous()), null);
  assert.equal([s.phase, s.index].join(), 'reveal,0');
  assert.equal(s.playerState(a.id).reveal.myPoints, 10);
  s.next(); // q2 was never answered, so it starts again
  assert.equal([s.phase, s.index].join(), 'intro,1');
  s.previous();
  assert.equal(code(() => s.previous()), 'at_first');
});
test('going back over a question that was fully played returns to its results', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']); // q1 done
  s.next();
  clock.advance(3000);
  s.answer(a.id, ['a', 'c']); // q2 done
  s.previous();
  assert.equal([s.phase, s.index].join(), 'reveal,0');
  s.next();
  assert.equal([s.phase, s.index].join(), 'reveal,1'); // not replayed
  assert.equal(s.playerState(a.id).me.points, 30);
});
test('starting a question again clears answers given the first time', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.next(); // close q1
  s.next(); // q2 intro
  clock.advance(3000);
  s.answer(a.id, ['b']); // Ben has not answered, so q2 stays open
  assert.equal(s.players.get(a.id).answers.has(1), true);
  s.previous(); // back to q1 results, q2 was never finished
  s.next(); // q2 starts again
  assert.equal(s.phase, 'intro');
  assert.equal(s.players.get(a.id).answers.has(1), false);
});
test('end() counts a question that is being answered and finishes', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  s.end();
  assert.equal(s.phase, 'finished');
  assert.equal(s.adminState().players[0].points, 10);
  assert.equal(code(() => s.end()), null);
});
test('previous from the finished screen returns to the last played question', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  s.end();
  s.previous();
  assert.equal([s.phase, s.index].join(), 'reveal,0');
});
test('the finished event fires once, and nobody can join afterwards', () => {
  const { s } = make();
  let finished = 0;
  s.on('finished', () => finished++);
  const a = s.join({ name: 'Anna' });
  s.start();
  s.next();
  s.answer(a.id, ['a']); // one player answered, so the question closes
  s.end();
  s.previous();
  s.end();
  assert.equal(finished, 1);
  assert.equal(code(() => s.join({ name: 'Late' })), 'finished');
});
test('controls are refused in the wrong phase', () => {
  const { s } = make();
  s.join({ name: 'Anna' });
  assert.equal(code(() => s.next()), 'bad_state');
  assert.equal(code(() => s.previous()), 'bad_state');
  assert.equal(code(() => s.end()), 'bad_state');
  s.start();
  assert.equal(code(() => s.start()), 'bad_state');
});

// ---------- snapshot and result

test('later edits of the template do not change a running session', () => {
  const t = template();
  const clock = createFakeClock();
  const s = new Session({ code: 'X', sessionName: 'n', template: t, clock });
  t.questions[0].text = 'changed';
  assert.notEqual(s.quiz.questions[0].text, 'changed');
});
test('the result lists questions, every answer, scores and times', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna', avatar: { hat: 'cap' } });
  const b = s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  clock.advance(1500);
  s.answer(a.id, ['a']);
  s.leave(b.id);
  s.end();
  const r = s.result();
  assert.equal(r.quizTitle, 'Demo');
  assert.equal(r.quiz.questions.length, 3);
  assert.equal(r.quiz.questions[0].text, '<p>Capital of <b>France</b>?</p>'); // the original, with formatting
  assert.deepEqual([r.players[0].name, r.players[0].rank, r.players[0].points, r.players[0].percent], ['Anna', 1, 10, 25]);
  assert.equal(r.players[0].answers[0].timeMs, 1500);
  assert.deepEqual(r.players[0].answers[0].selected, ['a']);
  assert.equal(r.players[0].answers[1].answered, false);
  assert.ok(r.startedAt && r.endedAt);
  assert.equal(r.leftPlayers[0].name, 'Ben');
  assert.ok(!JSON.stringify(r).includes('token'));
});
test('timers are cleared when a session is disposed', () => {
  const { s, clock } = make();
  s.join({ name: 'Anna' });
  s.start();
  assert.equal(clock.pending(), 1);
  s.dispose();
  assert.equal(clock.pending(), 0);
});

// ---------- player report (for the PDF download)

function finishedGame() {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  const b = s.join({ name: 'Ben' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  s.answer(b.id, ['b']);
  s.next();
  clock.advance(3000);
  s.answer(a.id, ['a']); // one of two correct answers
  s.answer(b.id, ['a', 'c']);
  s.next(); // q3: nobody answers
  clock.advance(3000);
  s.next(); // close q3
  s.next(); // finish
  return { s, a, b };
}

test('the report is refused until the quiz has finished', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  assert.equal(code(() => s.playerReport(a.id)), 'not_finished');
  s.start();
  clock.advance(3000);
  assert.equal(code(() => s.playerReport(a.id)), 'not_finished');
  assert.equal(code(() => s.playerReport('nobody')), 'unknown_player');
});
test('the report has the player, score, every question, their picks and the right answers', () => {
  const { s, a } = finishedGame();
  assert.equal(s.phase, 'finished');
  const r = s.playerReport(a.id);
  assert.equal(r.quiz.title, 'Demo');
  assert.equal(r.player.name, 'Anna');
  assert.deepEqual([r.player.points, r.player.maxPoints, r.player.percent, r.player.rank, r.player.playerCount], [20, 40, 50, 1, 2]);
  assert.equal(r.questions.length, 3);
  const q1 = r.questions[0];
  assert.equal(q1.text, 'Capital of France?'); // plain text
  assert.deepEqual(q1.answers.map((x) => [x.id, x.text, x.correct, x.selected]), [['a', 'Paris', true, true], ['b', 'Rome', false, false], ['c', 'Oslo', false, false]]);
  assert.deepEqual([q1.fraction, q1.points, q1.answered, q1.played], [1, 10, true, true]);
  const q2 = r.questions[1];
  assert.deepEqual([q2.fraction, q2.points], [0.5, 10]);
  const q3 = r.questions[2];
  assert.deepEqual([q3.answered, q3.points], [false, 0]);
  assert.ok(r.endedAt);
});
test('the report contains only the player\'s own answers, never ids or tokens of other players', () => {
  const { s, a, b } = finishedGame();
  const text = JSON.stringify(s.playerReport(a.id));
  assert.ok(!text.includes('Ben'));
  assert.ok(!text.includes(a.token) && !text.includes(b.token) && !text.includes(a.id) && !text.includes(b.id));
});
test('questions that were never played count as 0 and are marked as not played', () => {
  const { s, clock } = make();
  const a = s.join({ name: 'Anna' });
  s.start();
  clock.advance(3000);
  s.answer(a.id, ['a']);
  s.end();
  const r = s.playerReport(a.id);
  assert.deepEqual(r.questions.map((q) => q.played), [true, false, false]);
  assert.equal(r.player.points, 10);
});
