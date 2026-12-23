const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateTemplate, assertValidTemplate, LIMITS } = require('../server/quiz/validate');

const mcq = (over = {}) => ({
  type: 'mcq',
  text: '<p>Capital of France?</p>',
  answers: [
    { id: 'a1', text: '<p>Paris</p>', correct: true },
    { id: 'a2', text: '<p>Rome</p>', correct: false },
  ],
  ...over,
});
const tf = (correctId = 'true', over = {}) => ({
  type: 'tf',
  text: '<p>The sky is blue.</p>',
  answers: [
    { id: 'true', correct: correctId === 'true' },
    { id: 'false', correct: correctId === 'false' },
  ],
  ...over,
});
const quiz = (over = {}) => ({ title: 'Geography', questions: [mcq()], ...over });

const ok = (input, options) => {
  const { template, errors } = validateTemplate(input, options);
  assert.deepEqual(errors, []);
  return template;
};
const problems = (input, options) => validateTemplate(input, options).errors;
const messages = (input, options) => problems(input, options).map((e) => e.message);

test('a minimal quiz is valid and gets the defaults: English, 20 seconds, weight 10', () => {
  const t = ok(quiz());
  assert.equal(t.version, 1);
  assert.equal(t.title, 'Geography');
  assert.equal(t.language, 'en');
  assert.equal(t.background, null);
  assert.equal(t.questions[0].timeLimitSec, 20);
  assert.equal(t.questions[0].weight, 10);
  assert.equal(t.questions[0].type, 'mcq');
});

test('the title is cleaned like a file name, and Arabic and German titles work', () => {
  assert.equal(ok(quiz({ title: '  Geo: Quiz?  ' })).title, 'Geo Quiz');
  assert.equal(ok(quiz({ title: 'اختبار الجغرافيا' })).title, 'اختبار الجغرافيا');
  assert.equal(ok(quiz({ title: 'Größe & Übung' })).title, 'Größe & Übung');
});

test('a missing or unusable title is an error', () => {
  for (const title of [undefined, '', '   ', '...', '///', 'CON', 5]) {
    assert.ok(problems(quiz({ title })).some((e) => e.field === 'title'), String(title));
  }
});

test('language must be Arabic, German or English', () => {
  for (const language of ['en', 'de', 'ar']) assert.equal(ok(quiz({ language })).language, language);
  for (const language of ['fr', '', null, 5, 'EN']) assert.ok(problems(quiz({ language })).some((e) => e.field === 'language'), String(language));
});

test('background must be a file created by the upload route', () => {
  const name = 'a'.repeat(24) + '.png';
  assert.equal(ok(quiz({ background: name })).background, name);
  for (const empty of [undefined, null, '']) assert.equal(ok(quiz({ background: empty })).background, null);
  for (const bad of ['../x.png', 'x.png', 'a'.repeat(24) + '.svg', 'a'.repeat(24) + '.gif', 'A'.repeat(24) + '.png', 'https://evil.example/x.png', 5]) {
    assert.ok(problems(quiz({ background: bad })).some((e) => e.field === 'background'), String(bad));
  }
});

test('background must exist when a check is provided', () => {
  const name = 'b'.repeat(24) + '.jpg';
  assert.ok(problems(quiz({ background: name }), { backgroundExists: () => false }).some((e) => e.field === 'background'));
  assert.equal(ok(quiz({ background: name }), { backgroundExists: () => true }).background, name);
});

test('a quiz needs 1 to 100 questions', () => {
  assert.ok(problems(quiz({ questions: [] })).some((e) => e.field === 'questions'));
  assert.ok(problems(quiz({ questions: undefined })).some((e) => e.field === 'questions'));
  ok(quiz({ questions: Array.from({ length: LIMITS.questions.max }, () => mcq()) }));
  assert.match(messages(quiz({ questions: Array.from({ length: 101 }, () => mcq()) }))[0], /100 سؤال كحد أقصى/);
});

test('input that is not an object is rejected', () => {
  for (const input of [null, undefined, 'quiz', 5, []]) assert.equal(validateTemplate(input).errors.length, 1);
});

test('question text is required and is cleaned of scripts', () => {
  for (const text of ['', '<p><br></p>', '<p> </p>', undefined, null]) {
    assert.match(messages(quiz({ questions: [mcq({ text })] }))[0], /السؤال 1: اكتب نص السؤال\./);
  }
  const t = ok(quiz({ questions: [mcq({ text: '<p>Safe<script>alert(1)</script></p>' })] }));
  assert.equal(t.questions[0].text, '<p>Safe</p>');
});

test('question type must be one of the known types', () => {
  assert.match(messages(quiz({ questions: [mcq({ type: 'essay' })] }))[0], /السؤال 1: اختر نوعًا للسؤال\./);
});

test('multiple choice: 2 to 6 answers, each with text', () => {
  const one = [{ id: 'a', text: '<p>x</p>', correct: true }];
  assert.match(messages(quiz({ questions: [mcq({ answers: one })] }))[0], /السؤال 1: استخدم من 2 إلى 6 إجابات\./);
  const seven = Array.from({ length: 7 }, (_, i) => ({ id: `a${i}`, text: '<p>x</p>', correct: i === 0 }));
  assert.match(messages(quiz({ questions: [mcq({ answers: seven })] }))[0], /السؤال 1: استخدم من 2 إلى 6 إجابات\./);
  assert.equal(ok(quiz({ questions: [mcq({ answers: seven.slice(0, 6) })] })).questions[0].answers.length, 6);
  const blank = [{ id: 'a', text: '<p>x</p>', correct: true }, { id: 'b', text: '<p><br></p>', correct: false }];
  assert.match(messages(quiz({ questions: [mcq({ answers: blank })] }))[0], /السؤال 1، الإجابة 2: اكتب نص الإجابة أو أضف صورة\./);
});

test('multiple choice: at least one correct answer, several are allowed', () => {
  const none = [{ id: 'a', text: '<p>x</p>', correct: false }, { id: 'b', text: '<p>y</p>', correct: false }];
  assert.match(messages(quiz({ questions: [mcq({ answers: none })] }))[0], /السؤال 1: علّم إجابة واحدة على الأقل كصحيحة\./);
  const many = [{ id: 'a', text: '<p>x</p>', correct: true }, { id: 'b', text: '<p>y</p>', correct: true }, { id: 'c', text: '<p>z</p>', correct: false }];
  assert.equal(ok(quiz({ questions: [mcq({ answers: many })] })).questions[0].answers.filter((a) => a.correct).length, 2);
});

test('"correct" only counts when it is exactly true', () => {
  const sneaky = [{ id: 'a', text: '<p>x</p>', correct: 'true' }, { id: 'b', text: '<p>y</p>', correct: 1 }];
  assert.match(messages(quiz({ questions: [mcq({ answers: sneaky })] }))[0], /علّم إجابة واحدة على الأقل كصحيحة/);
});

test('answer text is cleaned of scripts', () => {
  const t = ok(quiz({ questions: [mcq({ answers: [{ id: 'a', text: '<p onclick="x()">Yes</p>', correct: true }, { id: 'b', text: '<p>No</p>', correct: false }] })] }));
  assert.equal(t.questions[0].answers[0].text, '<p>Yes</p>');
});

test('true/false: stored in a fixed shape with no text', () => {
  const t = ok(quiz({ questions: [tf('false', { answers: [{ id: 'true', text: '<p>junk</p>', correct: false }, { id: 'false', correct: true }, { id: 'extra', correct: true }] })] }));
  assert.deepEqual(t.questions[0].answers, [
    { id: 'true', text: '', correct: false },
    { id: 'false', text: '', correct: true },
  ]);
});

test('true/false: exactly one answer must be correct', () => {
  const both = tf('true', { answers: [{ id: 'true', correct: true }, { id: 'false', correct: true }] });
  const neither = tf('true', { answers: [{ id: 'true', correct: false }, { id: 'false', correct: false }] });
  for (const q of [both, neither, tf('true', { answers: undefined })]) {
    assert.match(messages(quiz({ questions: [q] }))[0], /حدّد ما إذا كانت الإجابة الصحيحة «صح» أم «خطأ»\./);
  }
});

test('time limit: whole seconds from 5 to 300, default 20', () => {
  for (const v of [5, 20, 300, '15']) assert.equal(ok(quiz({ questions: [mcq({ timeLimitSec: v })] })).questions[0].timeLimitSec, Number(v));
  for (const v of [4, 301, 0, -5, 10.5, 'abc', null, NaN, '1e2']) {
    assert.match(messages(quiz({ questions: [mcq({ timeLimitSec: v })] }))[0], /يجب أن يكون الحد الزمني عددًا صحيحًا من الثواني من 5 إلى 300\./, String(v));
  }
});

test('weight: whole number from 1 to 1000, default 10', () => {
  assert.equal(ok(quiz({ questions: [mcq({ weight: 1 })] })).questions[0].weight, 1);
  assert.equal(ok(quiz({ questions: [mcq({ weight: 1000 })] })).questions[0].weight, 1000);
  assert.equal(ok(quiz({ questions: [mcq({ weight: '25' })] })).questions[0].weight, 25);
  for (const v of [0, -1, 1001, 2.5, 'x', null]) {
    assert.match(messages(quiz({ questions: [mcq({ weight: v })] }))[0], /يجب أن يكون الوزن عددًا صحيحًا من 1 إلى 1000\./, String(v));
  }
});

test('ids are kept when valid and unique, and replaced otherwise', () => {
  const t = ok(quiz({
    questions: [
      mcq({ id: 'q-one', answers: [{ id: 'same', text: '<p>a</p>', correct: true }, { id: 'same', text: '<p>b</p>', correct: false }] }),
      mcq({ id: 'q-one' }),
      mcq({ id: 'bad id!' }),
    ],
  }));
  assert.equal(t.questions[0].id, 'q-one');
  assert.equal(new Set(t.questions.map((q) => q.id)).size, 3);
  assert.equal(new Set(t.questions[0].answers.map((a) => a.id)).size, 2);
  assert.match(t.questions[2].id, /^q_[a-f0-9]{12}$/);
});

test('all problems are reported together, and mention the question number', () => {
  const errors = problems({ title: '', language: 'xx', questions: [mcq({ text: '' }), mcq(), mcq({ weight: 0 })] });
  assert.ok(errors.length >= 4);
  assert.ok(errors.some((e) => e.field === 'title'));
  assert.ok(errors.some((e) => e.field === 'language'));
  assert.ok(errors.some((e) => e.question === 1 && /السؤال 1/.test(e.message)));
  assert.ok(errors.some((e) => e.question === 3 && /السؤال 3/.test(e.message)));
});

test('unknown fields are dropped', () => {
  const t = ok({ ...quiz(), admin: true, questions: [{ ...mcq(), secret: 'x', answers: [{ id: 'a', text: '<p>x</p>', correct: true, hint: 'y' }, { id: 'b', text: '<p>y</p>', correct: false }] }] });
  assert.equal('admin' in t, false);
  assert.equal('secret' in t.questions[0], false);
  assert.equal('hint' in t.questions[0].answers[0], false);
});

test('validating a result again gives the same result', () => {
  const first = ok(quiz({ title: 'X', language: 'ar', questions: [mcq({ weight: 30, timeLimitSec: 45 }), tf('false')] }));
  assert.deepEqual(ok(first), first);
});

test('createdAt is kept only when it is a valid date', () => {
  assert.equal(ok(quiz({ createdAt: '2026-12-01T10:00:00.000Z' })).createdAt, '2026-12-01T10:00:00.000Z');
  assert.equal('createdAt' in ok(quiz({ createdAt: 'yesterday' })), false);
});

test('assertValidTemplate throws a 400 error with the details', () => {
  assert.throws(
    () => assertValidTemplate({ title: '', questions: [] }),
    (err) => err.status === 400 && Array.isArray(err.details) && err.details.length === 2 && /يحتوي الاختبار على 2 مشكلات\./.test(err.message)
  );
  assert.throws(() => assertValidTemplate({ title: 'X', questions: [] }), (err) => /أضف سؤالًا واحدًا على الأقل\./.test(err.message));
  assert.equal(assertValidTemplate(quiz()).title, 'Geography');
});
