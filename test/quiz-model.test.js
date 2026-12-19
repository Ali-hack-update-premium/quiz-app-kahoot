const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../public/admin/quiz-model.js');
const { validateTemplate } = require('../server/quiz/validate');
const { LIMITS: SERVER_LIMITS } = require('../server/quiz/validate');

const filled = (q) => ({ ...q, text: '<p>Q</p>', answers: q.answers.map((a) => (q.type === 'mcq' ? { ...a, text: '<p>x</p>' } : a)) });

test('limits match the server rules', () => {
  assert.equal(M.LIMITS.questions, SERVER_LIMITS.questions.max);
  assert.deepEqual(M.LIMITS.answers, SERVER_LIMITS.answers);
  assert.deepEqual(M.LIMITS.timeLimitSec, SERVER_LIMITS.timeLimitSec);
  assert.deepEqual(M.LIMITS.weight, SERVER_LIMITS.weight);
});

test('a new multiple choice question has 4 empty answers, 20 seconds and weight 10', () => {
  const q = M.newQuestion();
  assert.equal(q.type, 'mcq');
  assert.equal(q.answers.length, 4);
  assert.ok(q.answers.every((a) => a.text === '' && a.correct === false));
  assert.equal(q.timeLimitSec, 20);
  assert.equal(q.weight, 10);
  assert.equal(new Set(q.answers.map((a) => a.id)).size, 4);
});

test('a new true/false question has the fixed True and False answers, with True selected', () => {
  const q = M.newQuestion('tf');
  assert.deepEqual(q.answers, [{ id: 'true', text: '', correct: true }, { id: 'false', text: '', correct: false }]);
});

test('a new quiz starts with one question, English and the default background', () => {
  const quiz = M.newQuiz();
  assert.equal(quiz.questions.length, 1);
  assert.equal(quiz.language, 'en');
  assert.equal(quiz.background, null);
  assert.equal(quiz.title, '');
});

test('ids are unique across questions', () => {
  const ids = Array.from({ length: 200 }, () => M.newQuestion().id);
  assert.equal(new Set(ids).size, 200);
});

test('changeType keeps text, time and weight, resets answers, and does not change the original', () => {
  const original = { ...M.newQuestion(), text: '<p>Hello</p>', timeLimitSec: 45, weight: 30 };
  const asTf = M.changeType(original, 'tf');
  assert.equal(asTf.type, 'tf');
  assert.equal(asTf.text, '<p>Hello</p>');
  assert.equal(asTf.timeLimitSec, 45);
  assert.equal(asTf.weight, 30);
  assert.deepEqual(asTf.answers.map((a) => a.id), ['true', 'false']);
  assert.equal(original.type, 'mcq');
  assert.equal(original.answers.length, 4);

  const back = M.changeType(asTf, 'mcq');
  assert.equal(back.type, 'mcq');
  assert.equal(back.answers.length, 4);
  assert.equal(back.text, '<p>Hello</p>');
});

test('changeType to the same type changes nothing', () => {
  const q = { ...M.newQuestion(), text: '<p>x</p>' };
  q.answers[0].text = '<p>keep</p>';
  assert.deepEqual(M.changeType(q, 'mcq'), q);
});

test('setTfCorrect picks exactly one of True and False', () => {
  const q = M.newQuestion('tf');
  assert.deepEqual(M.setTfCorrect(q, 'false').answers.map((a) => a.correct), [false, true]);
  assert.deepEqual(M.setTfCorrect(q, 'true').answers.map((a) => a.correct), [true, false]);
  assert.deepEqual(M.setTfCorrect(q, 'junk').answers.map((a) => a.correct), [true, false]);
  assert.deepEqual(M.setTfCorrect(M.newQuestion(), 'false').type, 'mcq'); // ignored for multiple choice
});

test('toggleCorrect allows several correct answers in multiple choice', () => {
  let q = M.newQuestion();
  q = M.toggleCorrect(q, q.answers[0].id);
  q = M.toggleCorrect(q, q.answers[2].id);
  assert.deepEqual(q.answers.map((a) => a.correct), [true, false, true, false]);
  assert.equal(M.correctCount(q), 2);
  q = M.toggleCorrect(q, q.answers[0].id);
  assert.equal(M.correctCount(q), 1);
});

test('addAnswer stops at 6 and removeAnswer stops at 2', () => {
  let q = M.newQuestion();
  q = M.addAnswer(M.addAnswer(q));
  assert.equal(q.answers.length, 6);
  assert.equal(M.addAnswer(q).answers.length, 6);
  while (q.answers.length > 2) q = M.removeAnswer(q, q.answers[q.answers.length - 1].id);
  assert.equal(q.answers.length, 2);
  assert.equal(M.removeAnswer(q, q.answers[0].id).answers.length, 2);
});

test('answers cannot be added or removed on true/false questions', () => {
  const q = M.newQuestion('tf');
  assert.equal(M.addAnswer(q).answers.length, 2);
  assert.equal(M.removeAnswer(q, 'true').answers.length, 2);
});

test('moveItem moves up and down, and ignores moves that fall off the ends', () => {
  const list = ['a', 'b', 'c', 'd'];
  assert.deepEqual(M.moveItem(list, 2, 1), ['a', 'c', 'b', 'd']);
  assert.deepEqual(M.moveItem(list, 1, 2), ['a', 'c', 'b', 'd']);
  assert.deepEqual(M.moveItem(list, 0, 3), ['b', 'c', 'd', 'a']);
  assert.deepEqual(M.moveItem(list, 0, -1), list);
  assert.deepEqual(M.moveItem(list, 3, 4), list);
  assert.deepEqual(M.moveItem(list, 2, 2), list);
  assert.deepEqual(list, ['a', 'b', 'c', 'd']); // original untouched
});

test('duplicateQuestion copies everything with new ids', () => {
  const q = { ...M.newQuestion(), text: '<p>Hi</p>', weight: 25 };
  q.answers[1].text = '<p>two</p>';
  const copy = M.duplicateQuestion(q);
  assert.notEqual(copy.id, q.id);
  assert.equal(copy.text, '<p>Hi</p>');
  assert.equal(copy.weight, 25);
  assert.equal(copy.answers[1].text, '<p>two</p>');
  assert.ok(copy.answers.every((a, i) => a.id !== q.answers[i].id));
  const tf = M.duplicateQuestion(M.newQuestion('tf'));
  assert.deepEqual(tf.answers.map((a) => a.id), ['true', 'false']); // True/False ids are fixed
});

test('clampInt keeps whole numbers in range and falls back for junk', () => {
  assert.equal(M.clampInt(30, 5, 300, 20), 30);
  assert.equal(M.clampInt('45', 5, 300, 20), 45);
  assert.equal(M.clampInt(2, 5, 300, 20), 5);
  assert.equal(M.clampInt(999, 5, 300, 20), 300);
  assert.equal(M.clampInt(12.6, 5, 300, 20), 13);
  for (const junk of ['', 'abc', null, undefined, NaN]) assert.equal(M.clampInt(junk, 5, 300, 20), 20);
});

test('htmlIsEmpty ignores tags, spaces and non-breaking spaces', () => {
  for (const html of ['', null, undefined, '<p><br></p>', '<p> </p>', '<p>&nbsp;</p>']) assert.equal(M.htmlIsEmpty(html), true, String(html));
  for (const html of ['<p>x</p>', 'x', '<p>0</p>']) assert.equal(M.htmlIsEmpty(html), false, html);
});

test('totalWeight adds the weights up', () => {
  const quiz = { questions: [{ weight: 10 }, { weight: 30 }, { weight: '5' }] };
  assert.equal(M.totalWeight(quiz), 45);
  assert.equal(M.totalWeight({ questions: [] }), 0);
});

test('questionProblems lists what is missing', () => {
  assert.deepEqual(M.questionProblems(M.newQuestion()), ['Enter the question text.', 'Fill in every answer.', 'Mark at least one correct answer.']);
  const q = M.toggleCorrect(filled(M.newQuestion()), M.newQuestion().answers[0].id); // wrong id: nothing becomes correct
  assert.ok(M.questionProblems(q).includes('Mark at least one correct answer.'));
  const ready = filled(M.newQuestion());
  ready.answers[0].correct = true;
  assert.deepEqual(M.questionProblems(ready), []);
  assert.deepEqual(M.questionProblems(filled(M.newQuestion('tf'))), []);
});

test('questionProblems checks time limit and weight', () => {
  const q = filled(M.newQuestion('tf'));
  assert.deepEqual(M.questionProblems({ ...q, timeLimitSec: 4 }), ['Time limit must be 5 to 300 seconds.']);
  assert.deepEqual(M.questionProblems({ ...q, timeLimitSec: 301 }), ['Time limit must be 5 to 300 seconds.']);
  assert.deepEqual(M.questionProblems({ ...q, weight: 0 }), ['Weight must be 1 to 1000.']);
  assert.deepEqual(M.questionProblems({ ...q, weight: 1.5 }), ['Weight must be 1 to 1000.']);
});

test('a quiz the model calls complete is accepted by the server', () => {
  const mcq = filled(M.newQuestion());
  mcq.answers[0].correct = true;
  mcq.answers[2].correct = true;
  const tf = M.setTfCorrect(filled(M.newQuestion('tf')), 'false');
  const quiz = { title: 'Model Quiz', language: 'de', background: null, questions: [mcq, tf] };
  assert.deepEqual(M.questionProblems(mcq), []);
  assert.deepEqual(M.questionProblems(tf), []);
  assert.deepEqual(validateTemplate(quiz).errors, []);
});

test('a quiz the model calls incomplete is also rejected by the server', () => {
  const quiz = { title: 'Empty', questions: [M.newQuestion()] };
  assert.ok(M.questionProblems(quiz.questions[0]).length > 0);
  assert.ok(validateTemplate(quiz).errors.length > 0);
});
