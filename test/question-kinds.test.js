// The new kinds of questions: typed text, numbers, polls, ordering, matching, blanks and information slides.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateTemplate } = require('../server/quiz/validate');
const scoring = require('../server/game/scoring');
const { toPlayerQuiz, seededShuffle } = require('../server/quiz/playerView');
const { Session } = require('../server/game/session');
const { createFakeClock } = require('../support/fake-clock');

const quiz = (...questions) => ({ title: 'Kinds', questions });
const valid = (...questions) => {
  const { template, errors } = validateTemplate(quiz(...questions));
  assert.deepEqual(errors, []);
  return template;
};
const messages = (...questions) => validateTemplate(quiz(...questions)).errors.map((e) => e.message);

const textQ = { type: 'text', text: '<p>Capital of France?</p>', accepted: ['Paris', ' paris ', 'Ville Lumière'] };
const numberQ = { type: 'number', text: '<p>Year?</p>', number: { min: 1900, max: 2100, step: 1, correct: 1969, tolerance: 2 } };
const pollQ = { type: 'poll', text: '<p>Favorite?</p>', weight: 50, answers: [{ text: 'Tea' }, { text: 'Coffee', correct: true }] };
const orderQ = { type: 'order', text: '<p>Smallest first</p>', items: [{ text: 'Mouse' }, { text: 'Cat' }, { text: 'Dog' }, { text: 'Horse' }] };
const matchQ = { type: 'match', text: '<p>Capitals</p>', pairs: [{ left: 'France', right: 'Paris' }, { left: 'Italy', right: 'Rome' }, { left: 'Spain', right: 'Madrid' }] };
const fillQ = { type: 'fill', text: '<p>The [[1]] is [[2]].</p>', blanks: [{ accepted: ['sky'] }, { accepted: ['blue', 'azure'] }], wordBank: true };
const infoQ = { type: 'info', text: '<p>Round two starts now</p>', weight: 99 };

// ---------- validation

test('every new kind is valid in its simplest form', () => {
  const t = valid(textQ, numberQ, pollQ, orderQ, matchQ, fillQ, infoQ);
  assert.deepEqual(t.questions.map((q) => q.type), ['text', 'number', 'poll', 'order', 'match', 'fill', 'info']);
});

test('polls and information slides never carry weight, the others keep theirs', () => {
  const t = valid(pollQ, infoQ, textQ, { ...numberQ, weight: 30 });
  assert.deepEqual(t.questions.map((q) => q.weight), [0, 0, 10, 30]);
});

test('a poll has no correct answers, even when the browser sent some', () => {
  const t = valid(pollQ);
  assert.equal(t.questions[0].answers.some((a) => a.correct), false);
  assert.match(messages({ ...pollQ, answers: [{ text: 'only one' }] })[0], /between 2 and 6 answers/);
});

test('text: accepted answers are cleaned, duplicates dropped, at least one needed', () => {
  assert.deepEqual(valid(textQ).questions[0].accepted, ['Paris', 'Ville Lumière']);
  assert.match(messages({ ...textQ, accepted: ['  ', ''] })[0], /accepted answer/);
  assert.match(messages({ ...textQ, accepted: undefined })[0], /accepted answer/);
});

test('number: range, step, correct value and tolerance are checked', () => {
  const bad = (over) => messages({ ...numberQ, number: { ...numberQ.number, ...over } })[0];
  assert.match(bad({ min: 10, max: 10 }), /largest number must be bigger/);
  assert.match(bad({ correct: 5000 }), /between the smallest and the largest/);
  assert.match(bad({ step: 0 }), /step/);
  assert.match(bad({ step: 0.00001 }), /step/);
  assert.match(bad({ tolerance: -1 }), /tolerance/);
  assert.match(bad({ tolerance: 9999 }), /tolerance/);
  assert.match(bad({ correct: 'abc' }), /as numbers/);
  const t = valid({ ...numberQ, number: { min: '0', max: '1', step: '0,25', correct: '0,5', tolerance: '' } });
  assert.deepEqual(t.questions[0].number, { min: 0, max: 1, step: 0.25, correct: 0.5, tolerance: 0 });
});

test('order: 2 to 6 different items', () => {
  assert.match(messages({ ...orderQ, items: [{ text: 'one' }] })[0], /between 2 and 6 items/);
  assert.match(messages({ ...orderQ, items: [{ text: 'a' }, { text: 'A' }] })[0], /different text/);
  assert.match(messages({ ...orderQ, items: [{ text: 'a' }, { text: '' }] })[0], /every item/);
  const items = valid(orderQ).questions[0].items;
  assert.equal(new Set(items.map((i) => i.id)).size, 4, 'every item has its own id');
});

test('match: 2 to 6 pairs, both sides filled, no repeated item on a side', () => {
  assert.match(messages({ ...matchQ, pairs: [{ left: 'a', right: 'b' }] })[0], /between 2 and 6 pairs/);
  assert.match(messages({ ...matchQ, pairs: [{ left: 'a', right: 'b' }, { left: 'c', right: '' }] })[0], /both sides/);
  assert.match(messages({ ...matchQ, pairs: [{ left: 'a', right: 'b' }, { left: 'c', right: 'B' }] })[0], /no two items/);
});

test('fill in the blanks: blanks must be numbered 1..n and have accepted answers', () => {
  assert.match(messages({ ...fillQ, text: '<p>No blank here</p>' })[0], /blanks in the text/);
  assert.match(messages({ ...fillQ, text: '<p>[[1]] and [[3]]</p>' })[0], /numbered/);
  assert.match(messages({ ...fillQ, text: '<p>[[1]] and [[1]]</p>' })[0], /numbered/);
  assert.match(messages({ ...fillQ, blanks: [{ accepted: ['x'] }, { accepted: [] }] })[0], /blank 2/);
  const q = valid(fillQ).questions[0];
  assert.equal(q.blanks.length, 2);
  assert.equal(q.wordBank, true);
});

test('pictures: only files our upload made, and they must exist', () => {
  const file = 'a'.repeat(24) + '.png';
  const withImage = valid({ ...textQ, image: file });
  assert.equal(withImage.questions[0].image, file);
  assert.match(messages({ ...textQ, image: '../../etc/passwd' })[0], /picture is not valid/);
  const missing = validateTemplate(quiz({ ...textQ, image: file }), { backgroundExists: () => false });
  assert.match(missing.errors[0].message, /not found/);
  const mcqWithPictures = valid({ type: 'mcq', text: 'Which?', answers: [{ text: '', image: file, correct: true }, { text: 'No picture', correct: false }] });
  assert.equal(mcqWithPictures.questions[0].answers[0].image, file, 'an answer may be just a picture');
});

// ---------- what players may see

test('players never get the solutions, the admin does', () => {
  const t = valid(textQ, numberQ, orderQ, matchQ, fillQ);
  const player = toPlayerQuiz(t, { seed: 's1' }).questions;
  const admin = toPlayerQuiz(t, { includeCorrect: true }).questions;
  assert.equal(player[0].accepted, undefined);
  assert.deepEqual(admin[0].accepted, ['Paris', 'Ville Lumière']);
  assert.deepEqual(player[1].number, { min: 1900, max: 2100, step: 1 });
  assert.equal(admin[1].number.correct, 1969);
  assert.equal(player[4].blanks, undefined);
  assert.deepEqual(admin[4].blanks.map((b) => b.accepted), [['sky'], ['blue', 'azure']]);
  assert.equal(JSON.stringify(player).includes('Ville'), false);
});

test('order items and matching answers are shuffled for players, never in the solved order, and stable for one session', () => {
  const t = valid(orderQ, matchQ);
  const a = toPlayerQuiz(t, { seed: 'one' }).questions;
  const b = toPlayerQuiz(t, { seed: 'one' }).questions;
  const solved = toPlayerQuiz(t, { includeCorrect: true }).questions;
  assert.deepEqual(a, b);
  assert.notDeepEqual(a[0].items.map((i) => i.id), solved[0].items.map((i) => i.id));
  assert.notDeepEqual(a[1].right.map((i) => i.id), solved[1].right.map((i) => i.id));
  assert.deepEqual(a[1].left, solved[1].left, 'the left side keeps its order');
  assert.deepEqual([...a[0].items.map((i) => i.id)].sort(), [...solved[0].items.map((i) => i.id)].sort());
});

test('a shuffle of two items is never the original order', () => {
  for (let i = 0; i < 40; i++) assert.deepEqual(seededShuffle(['x', 'y'], `s${i}`), ['y', 'x']);
});

test('a fill question is split into text parts around the blanks and offers a word bank when asked', () => {
  const q = toPlayerQuiz(valid(fillQ), { seed: 'z' }).questions[0];
  assert.deepEqual(q.parts, ['The ', ' is ', '.']);
  assert.equal(q.blankCount, 2);
  assert.deepEqual([...q.bank].sort(), ['blue', 'sky']);
  assert.equal(toPlayerQuiz(valid({ ...fillQ, wordBank: false }), { seed: 'z' }).questions[0].bank, null);
});

// ---------- scoring

const plain = (q) => toPlayerQuiz(valid(q), { includeCorrect: true }).questions[0];

test('text answers ignore capitals, spaces, end punctuation, Arabic marks and Arabic digits', () => {
  const q = plain(textQ);
  for (const typed of ['paris', '  PARIS ', 'Paris.', '"Paris"', 'ville lumière']) assert.equal(scoring.fractionCorrect(q, typed), 1, typed);
  for (const typed of ['Pariss', 'Lyon', '']) assert.equal(scoring.fractionCorrect(q, typed), 0, typed);
  const ar = plain({ type: 'text', text: 'سؤال', accepted: ['القاهرة', '١٢٣'] });
  assert.equal(scoring.fractionCorrect(ar, 'القَاهِرَة'), 1);
  assert.equal(scoring.fractionCorrect(ar, '123'), 1);
  assert.equal(scoring.fractionCorrect(plain({ type: 'text', text: 'x', accepted: ['Ärger'] }), 'ärger'), 1);
});

test('number answers: full credit within the tolerance, then a straight fall to zero at three times the tolerance', () => {
  const q = plain(numberQ); // correct 1969, tolerance 2
  assert.equal(scoring.fractionCorrect(q, 1969), 1);
  assert.equal(scoring.fractionCorrect(q, 1971), 1);
  assert.equal(scoring.fractionCorrect(q, 1967), 1);
  assert.equal(scoring.fractionCorrect(q, 1973), 0.5);
  assert.equal(scoring.fractionCorrect(q, 1975), 0);
  assert.equal(scoring.fractionCorrect(q, 2000), 0);
  const exact = plain({ ...numberQ, number: { ...numberQ.number, tolerance: 0 } });
  assert.equal(scoring.fractionCorrect(exact, 1969), 1);
  assert.equal(scoring.fractionCorrect(exact, 1970), 0);
  const decimals = plain({ ...numberQ, number: { min: 0, max: 1, step: 0.1, correct: 0.3, tolerance: 0 } });
  assert.equal(scoring.fractionCorrect(decimals, 0.1 + 0.2), 1, 'floating point noise does not matter');
});

test('order: the share of items at the right place', () => {
  const q = plain(orderQ);
  const ids = q.items.map((i) => i.id);
  assert.equal(scoring.fractionCorrect(q, ids), 1);
  assert.equal(scoring.fractionCorrect(q, [ids[1], ids[0], ids[2], ids[3]]), 0.5);
  assert.equal(scoring.fractionCorrect(q, [ids[3], ids[2], ids[1], ids[0]]), 0);
});

test('match: the share of pairs that are right', () => {
  const q = plain(matchQ);
  const [a, b, c] = q.left.map((l) => l.id);
  assert.equal(scoring.fractionCorrect(q, { [a]: a, [b]: b, [c]: c }), 1);
  assert.equal(scoring.fractionCorrect(q, { [a]: a, [b]: c, [c]: b }), 1 / 3);
  assert.equal(scoring.fractionCorrect(q, { [a]: a }), 1 / 3);
});

test('fill in the blanks: the share of blanks that are right, each ignoring capitals and accepting alternatives', () => {
  const q = plain(fillQ);
  assert.equal(scoring.fractionCorrect(q, ['Sky', 'AZURE']), 1);
  assert.equal(scoring.fractionCorrect(q, ['sky', 'red']), 0.5);
  assert.equal(scoring.fractionCorrect(q, ['', '']), 0);
});

test('polls and information slides give no points, whatever is sent', () => {
  const poll = plain(pollQ);
  assert.equal(scoring.fractionCorrect(poll, [poll.answers[0].id]), 0);
  assert.equal(scoring.questionPoints(poll, [poll.answers[0].id]), 0);
  assert.equal(scoring.fractionCorrect(plain(infoQ), []), 0);
  assert.equal(scoring.totalWeight([poll, plain(infoQ), plain(textQ)]), 10, 'only scored questions add to the maximum');
});

test('answers are checked before they are stored', () => {
  const err = (q, raw) => scoring.normalizeAnswer(q, raw).error;
  const text = plain(textQ);
  assert.equal(err(text, 42), 'invalid_answer');
  assert.equal(err(text, '   '), 'empty_selection');
  assert.equal(scoring.normalizeAnswer(text, 'x'.repeat(500)).value.length, 200);
  const num = plain(numberQ);
  assert.equal(err(num, 'abc'), 'invalid_answer');
  assert.equal(err(num, 5000), 'invalid_answer');
  assert.equal(err(num, Infinity), 'invalid_answer');
  assert.equal(scoring.normalizeAnswer(num, '1969,0').value, 1969);
  const order = plain(orderQ);
  const ids = order.items.map((i) => i.id);
  assert.equal(err(order, ids.slice(1)), 'invalid_answer');
  assert.equal(err(order, [ids[0], ids[0], ids[1], ids[2]]), 'invalid_answer');
  assert.equal(err(order, [...ids.slice(1), 'zzz']), 'invalid_answer');
  const match = plain(matchQ);
  assert.equal(err(match, 'x'), 'invalid_answer');
  assert.equal(err(match, {}), 'empty_selection');
  assert.deepEqual(scoring.normalizeAnswer(match, { [match.left[0].id]: match.left[1].id, evil: 'x', [match.left[1].id]: 'nope' }).value, { [match.left[0].id]: match.left[1].id });
  const fill = plain(fillQ);
  assert.equal(err(fill, ['only one']), 'invalid_answer');
  assert.equal(err(fill, ['', '']), 'empty_selection');
  assert.equal(err(plain(infoQ), 'x'), 'not_accepting');
});

// ---------- in a session

function play(questions) {
  const clock = createFakeClock();
  const s = new Session({ code: 'ABC234', sessionName: 'Kinds_x', template: valid(...questions), clock, introMs: 1000 });
  const anna = s.join({ name: 'Anna' });
  const ben = s.join({ name: 'Ben' });
  return { s, clock, anna, ben };
}
const open = (s, clock) => {
  clock.advance(1001);
  assert.equal(s.phase, 'answering');
};

test('a typed answer is scored, revealed with the accepted answers and counted', () => {
  const { s, clock, anna, ben } = play([textQ, numberQ]);
  s.start();
  open(s, clock);
  s.answer(anna.id, 'PARIS');
  s.answer(ben.id, 'Lyon');
  assert.equal(s.phase, 'reveal', 'closes when everybody answered');
  const mine = s.playerState(anna.id).reveal;
  assert.equal(mine.myFraction, 1);
  assert.equal(mine.myPoints, 10);
  assert.equal(mine.mySelected, 'PARIS');
  assert.deepEqual(mine.detail, { yours: 'PARIS', accepted: ['Paris', 'Ville Lumière'], ok: true });
  assert.equal(mine.stats.top, undefined, 'players do not see what others typed');
  const admin = s.adminState().reveal;
  assert.deepEqual(admin.stats.top.map((x) => x.text).sort(), ['Lyon', 'PARIS']);
  assert.deepEqual([admin.stats.correct, admin.stats.wrong], [1, 1]);
  assert.equal(s.playerState(ben.id).reveal.myPoints, 0);
});

test('a player cannot answer twice, and a wrong kind of answer is refused', () => {
  const { s, clock, anna } = play([numberQ]);
  s.start();
  open(s, clock);
  assert.throws(() => s.answer(anna.id, ['x']), (e) => e.code === 'invalid_answer');
  s.answer(anna.id, 1970);
  assert.throws(() => s.answer(anna.id, 1970), (e) => e.code === 'already_answered');
});

test('the player screen gets shuffled items without solutions; the admin gets the solved order', () => {
  const { s, clock, anna } = play([orderQ, matchQ, fillQ]);
  s.start();
  const intro = s.playerState(anna.id).question;
  assert.equal(intro.answers, null);
  assert.equal(intro.data, null, 'nothing but the question during the introduction');
  open(s, clock);
  const q = s.playerState(anna.id).question;
  const solved = s.adminState().question.detail.correct;
  assert.deepEqual(solved, ['Mouse', 'Cat', 'Dog', 'Horse']);
  assert.notDeepEqual(q.data.items.map((i) => i.text), solved);
  assert.deepEqual(s.adminState().question.data.items, q.data.items, 'the big screen shows the same order as the phones');
  assert.equal(JSON.stringify(s.playerState(anna.id)).includes('"correct"'), false);
});

test('ordering, matching and blanks give partial credit and the reveal shows the solution', () => {
  const { s, clock, anna, ben } = play([orderQ, matchQ, fillQ]);
  s.start();
  open(s, clock);
  const items = s.questions[s.index].items.map((i) => i.id); // the right order
  s.answer(anna.id, items);
  s.answer(ben.id, [items[1], items[0], items[2], items[3]]);
  assert.equal(s.phase, 'reveal');
  assert.equal(s.playerState(anna.id).reveal.myPoints, 10);
  assert.equal(s.playerState(ben.id).reveal.myPoints, 5);
  assert.deepEqual(s.playerState(ben.id).reveal.detail.correct, ['Mouse', 'Cat', 'Dog', 'Horse']);
  assert.deepEqual(s.playerState(ben.id).reveal.detail.yours, ['Cat', 'Mouse', 'Dog', 'Horse']);
  assert.deepEqual(s.playerState(ben.id).reveal.detail.ok, [false, false, true, true]);
  assert.equal(s.adminState().reveal.detail.yours, null, 'the admin sees the solution, not a player');
  s.next();
  open(s, clock);
  const left = s.questions[s.index].left.map((l) => l.id);
  s.answer(anna.id, { [left[0]]: left[0], [left[1]]: left[1], [left[2]]: left[2] });
  s.answer(ben.id, { [left[0]]: left[0] });
  assert.deepEqual(s.playerState(anna.id).reveal.detail.rows.map((r) => [r.left, r.correct]), [['France', 'Paris'], ['Italy', 'Rome'], ['Spain', 'Madrid']]);
  assert.deepEqual(s.playerState(ben.id).reveal.detail.rows.map((r) => r.ok), [true, false, false]);
  assert.equal(s.playerState(ben.id).reveal.myFraction, 1 / 3);
  s.next();
  open(s, clock);
  s.answer(anna.id, ['sky', 'blue']);
  s.answer(ben.id, ['sky', 'green']);
  assert.deepEqual(s.playerState(anna.id).reveal.detail.blanks.map((b) => b.accepted), [['sky'], ['blue', 'azure']]);
  assert.deepEqual(s.playerState(ben.id).reveal.detail.blanks.map((b) => [b.yours, b.ok]), [['sky', true], ['green', false]]);
  assert.equal(s.adminState().reveal.stats.perfect, 1);
  s.next();
  assert.equal(s.phase, 'finished');
  // (10 + 10 + 10) of 30 for Anna, (5 + 3.33 + 5) of 30 for Ben
  const rows = s.adminState().players;
  assert.equal(rows[0].name, 'Anna');
  assert.equal(rows[0].percent, 100);
  assert.ok(Math.abs(rows[1].percent - 44.44) < 0.01);
});

test('a poll counts votes but gives nobody points, and does not change the maximum score', () => {
  const { s, clock, anna, ben } = play([pollQ, textQ]);
  s.start();
  open(s, clock);
  const [tea, coffee] = s.adminState().question.answers.map((a) => a.id);
  s.answer(anna.id, [tea]);
  s.answer(ben.id, [coffee]);
  const reveal = s.adminState().reveal;
  assert.deepEqual([reveal.counts[tea], reveal.counts[coffee]], [1, 1]);
  assert.deepEqual(reveal.correctIds, [], 'no answer is marked right in a poll');
  assert.equal(s.playerState(anna.id).reveal.myPoints, 0);
  s.next();
  open(s, clock);
  s.answer(anna.id, 'paris');
  s.answer(ben.id, 'paris');
  s.next();
  assert.equal(s.adminState().players[0].percent, 100, 'the poll is not part of the maximum');
});

test('an information slide is shown without timers and the admin moves on by hand', () => {
  const { s, clock, anna } = play([infoQ, textQ]);
  s.start();
  assert.equal(s.phase, 'info');
  clock.advance(60000);
  assert.equal(s.phase, 'info', 'no timer moves it on');
  const player = s.playerState(anna.id);
  assert.equal(player.question.type, 'info');
  assert.equal(player.question.text, 'Round two starts now');
  assert.equal(s.adminState().canNext, true);
  assert.throws(() => s.answer(anna.id, 'x'), (e) => e.code === 'not_accepting');
  s.next();
  assert.equal(s.phase, 'intro');
  s.previous();
  assert.equal(s.phase, 'info', 'going back shows the slide again');
  s.next();
  open(s, clock);
});

test('an information slide as the last item ends the quiz when the admin moves on', () => {
  const { s, clock, anna } = play([textQ, infoQ]);
  s.start();
  open(s, clock);
  s.answer(anna.id, 'paris');
  s.end();
  assert.equal(s.phase, 'finished');
});

test('the take-home report and the result file describe every kind', () => {
  const { s, clock, anna, ben } = play([textQ, numberQ, orderQ, matchQ, fillQ, pollQ, infoQ]);
  s.start();
  open(s, clock);
  s.answer(anna.id, 'paris');
  s.answer(ben.id, 'rome');
  s.next();
  open(s, clock);
  s.answer(anna.id, 1971);
  s.next(); // closes the question
  s.next();
  open(s, clock);
  s.end();
  const report = s.playerReport(anna.id);
  assert.deepEqual(report.questions.map((q) => q.type), ['text', 'number', 'order', 'match', 'fill', 'poll', 'info']);
  assert.deepEqual(report.questions[0].detail, { yours: 'paris', accepted: ['Paris', 'Ville Lumière'], ok: true });
  assert.equal(report.questions[0].points, 10);
  assert.deepEqual(report.questions[1].detail, { yours: 1971, correct: 1969, tolerance: 2, ok: true });
  assert.equal(report.questions[2].detail.yours, null, 'not answered');
  assert.deepEqual(report.questions[2].detail.correct, ['Mouse', 'Cat', 'Dog', 'Horse']);
  const benReport = s.playerReport(ben.id).questions[0];
  assert.equal(benReport.detail.yours, 'rome');
  assert.equal(benReport.points, 0);
  const result = s.result();
  assert.equal(result.players.find((p) => p.name === 'Anna').answers[0].selected, 'paris');
  assert.equal(result.players.find((p) => p.name === 'Anna').answers[1].selected, 1971);
});
