// The designer's editing rules, kept free of any page code so they can be tested on their own.
// Every function returns a NEW object and never changes its input. The server re-checks everything on save.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QuizModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Keep in step with server/quiz/validate.js
  const LIMITS = {
    questions: 100,
    answers: { min: 2, max: 6 },
    timeLimitSec: { min: 5, max: 300, default: 20 },
    weight: { min: 1, max: 1000, default: 10 },
    accepted: 10,
    items: { min: 2, max: 6 }, // order items and match pairs
    blanks: 6,
  };

  // The kinds of questions, in the order the designer offers them.
  const TYPES = [
    ['mcq', 'Multiple choice'],
    ['tf', 'True / False'],
    ['text', 'Type the answer'],
    ['number', 'Number (slider)'],
    ['order', 'Put in order'],
    ['match', 'Match pairs'],
    ['fill', 'Fill in the blanks'],
    ['poll', 'Poll (no score)'],
    ['info', 'Information slide'],
  ];
  const TYPE_LABELS = Object.fromEntries(TYPES);
  const UNSCORED = ['poll', 'info']; // weight is always 0
  const BLANK_RE = /\[\[(\d{1,2})\]\]/g;

  const uid = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
  const clone = (x) => JSON.parse(JSON.stringify(x));

  function newAnswer(correct = false) {
    return { id: uid('a'), text: '', correct };
  }

  function trueFalseAnswers(correctId = 'true') {
    return [
      { id: 'true', text: '', correct: correctId === 'true' },
      { id: 'false', text: '', correct: correctId === 'false' },
    ];
  }

  const blankAnswers = (n) => Array.from({ length: n }, () => newAnswer());

  // The extra fields each kind of question starts with.
  function kindDefaults(type) {
    if (type === 'tf') return { answers: trueFalseAnswers() };
    if (type === 'mcq' || type === 'poll') return { answers: blankAnswers(4) };
    if (type === 'text') return { answers: [], accepted: [''] };
    if (type === 'number') return { answers: [], number: { min: 0, max: 100, step: 1, correct: 50, tolerance: 0 } };
    if (type === 'order') return { answers: [], items: [uid('i'), uid('i'), uid('i')].map((id) => ({ id, text: '' })) };
    if (type === 'match') return { answers: [], pairs: [uid('i'), uid('i'), uid('i')].map((id) => ({ id, left: '', right: '' })) };
    if (type === 'fill') return { answers: [], blanks: [{ id: uid('b'), accepted: [''] }], wordBank: false };
    return { answers: [] }; // info
  }

  function newQuestion(type = 'mcq') {
    return { id: uid('q'), type, text: '', image: null, ...kindDefaults(type), timeLimitSec: LIMITS.timeLimitSec.default, weight: UNSCORED.includes(type) ? 0 : LIMITS.weight.default };
  }

  function newQuiz() {
    return { title: '', language: 'en', background: null, questions: [newQuestion()] };
  }

  // Switching type keeps the text, picture, time limit and weight. A poll keeps its answers when it turns into multiple choice and back.
  function changeType(q, type) {
    if (q.type === type) return clone(q);
    const base = { id: q.id, type, text: q.text, image: q.image || null, ...(q.video ? { video: q.video } : {}), timeLimitSec: q.timeLimitSec, weight: UNSCORED.includes(type) ? 0 : UNSCORED.includes(q.type) ? LIMITS.weight.default : q.weight };
    const fresh = kindDefaults(type);
    if ((q.type === 'mcq' && type === 'poll') || (q.type === 'poll' && type === 'mcq')) fresh.answers = clone(q.answers).map((a) => ({ ...a, correct: type === 'mcq' ? a.correct : false }));
    return { ...base, ...fresh };
  }

  function setTfCorrect(q, id) {
    if (q.type !== 'tf') return clone(q);
    return { ...clone(q), answers: trueFalseAnswers(id === 'false' ? 'false' : 'true') };
  }

  function toggleCorrect(q, answerId) {
    const copy = clone(q);
    if (copy.type !== 'mcq') return copy;
    copy.answers = copy.answers.map((a) => (a.id === answerId ? { ...a, correct: !a.correct } : a));
    return copy;
  }

  function addAnswer(q) {
    const copy = clone(q);
    if ((copy.type === 'mcq' || copy.type === 'poll') && copy.answers.length < LIMITS.answers.max) copy.answers.push(newAnswer());
    return copy;
  }

  function removeAnswer(q, answerId) {
    const copy = clone(q);
    if ((copy.type === 'mcq' || copy.type === 'poll') && copy.answers.length > LIMITS.answers.min) copy.answers = copy.answers.filter((a) => a.id !== answerId);
    return copy;
  }

  // Moves an item from one position to another. Out-of-range moves change nothing.
  function moveItem(list, from, to) {
    const copy = list.slice();
    if (from < 0 || from >= copy.length || to < 0 || to >= copy.length || from === to) return copy;
    const [item] = copy.splice(from, 1);
    copy.splice(to, 0, item);
    return copy;
  }

  function duplicateQuestion(q) {
    const copy = clone(q);
    copy.id = uid('q');
    if (copy.type === 'mcq' || copy.type === 'poll') copy.answers = copy.answers.map((a) => ({ ...a, id: uid('a') }));
    return copy;
  }

  // Number inputs: keep whole numbers inside the allowed range, or use the fallback when nothing usable was typed.
  function clampInt(value, min, max, fallback) {
    const n = typeof value === 'number' ? value : parseInt(String(value).trim(), 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  function htmlIsEmpty(html) {
    return String(html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;|\s/g, '').length === 0;
  }

  const correctCount = (q) => q.answers.filter((a) => a.correct).length;
  const totalWeight = (quiz) => quiz.questions.reduce((sum, q) => sum + (UNSCORED.includes(q.type) ? 0 : Number(q.weight) || 0), 0);

  // The blank numbers used in a text: "The [[1]] is [[2]]" -> [1, 2]
  function blankMarkers(html) {
    const plain = String(html || '').replace(/<[^>]*>/g, ' ');
    return [...plain.matchAll(BLANK_RE)].map((m) => parseInt(m[1], 10));
  }

  // Keeps the list of blanks in step with the [[n]] markers in the text (the answers typed for blank 1 stay with blank 1).
  function syncBlanks(q) {
    if (q.type !== 'fill') return q;
    const count = Math.min(LIMITS.blanks, Math.max(1, blankMarkers(q.text).length));
    const blanks = Array.from({ length: count }, (_, k) => (q.blanks && q.blanks[k]) || { id: uid('b'), accepted: [''] });
    return { ...q, blanks };
  }

  // The next free blank number for the "Insert blank" button.
  const nextBlankNumber = (q) => Math.max(0, ...blankMarkers(q.text)) + 1;

  const filled = (list) => list.map((x) => String(x || '').trim()).filter(Boolean);
  const hasDuplicates = (list) => new Set(list.map((x) => x.toLowerCase())).size !== list.length;

  // Quick hints shown on each question card. The server is still the one that decides what is valid.
  function questionProblems(q) {
    const problems = [];
    if (htmlIsEmpty(q.text)) problems.push('Enter the question text.');
    if (q.type === 'mcq' || q.type === 'poll') {
      if (q.answers.some((a) => htmlIsEmpty(a.text) && !a.image)) problems.push('Fill in every answer.');
      if (q.type === 'mcq' && correctCount(q) === 0) problems.push('Mark at least one correct answer.');
    } else if (q.type === 'tf') {
      if (correctCount(q) !== 1) problems.push('Choose True or False.');
    } else if (q.type === 'text') {
      if (filled(q.accepted || []).length === 0) problems.push('Enter at least one accepted answer.');
    } else if (q.type === 'number') {
      const n = q.number || {};
      const v = ['min', 'max', 'step', 'correct', 'tolerance'].map((k) => Number(n[k]));
      if (v.some((x) => !Number.isFinite(x))) problems.push('Fill in all the number fields.');
      else if (!(v[0] < v[1])) problems.push('The largest number must be bigger than the smallest.');
      else if (!(v[2] > 0)) problems.push('The step must be bigger than 0.');
      else if (v[3] < v[0] || v[3] > v[1]) problems.push('The correct number must be between the smallest and the largest.');
      else if (v[4] < 0 || v[4] > v[1] - v[0]) problems.push('The tolerance cannot be negative or bigger than the range.');
    } else if (q.type === 'order') {
      const texts = (q.items || []).map((i) => String(i.text || '').trim());
      if (texts.some((x) => !x)) problems.push('Fill in every item.');
      else if (hasDuplicates(texts)) problems.push('Every item needs different text.');
    } else if (q.type === 'match') {
      const pairs = q.pairs || [];
      if (pairs.some((p) => !String(p.left || '').trim() || !String(p.right || '').trim())) problems.push('Fill in both sides of every pair.');
      else if (hasDuplicates(pairs.map((p) => String(p.left).trim())) || hasDuplicates(pairs.map((p) => String(p.right).trim()))) problems.push('No two items on the same side may be equal.');
    } else if (q.type === 'fill') {
      const markers = blankMarkers(q.text);
      const sorted = [...markers].sort((a, b) => a - b);
      if (markers.length === 0) problems.push('Put at least one blank in the text with the "Insert blank" button.');
      else if (markers.length > LIMITS.blanks || sorted.some((v, k) => v !== k + 1)) problems.push('The blanks must be numbered [[1]], [[2]], ... and each used once.');
      else if ((q.blanks || []).some((b) => filled(b.accepted).length === 0)) problems.push('Enter an accepted answer for every blank.');
    }
    if (q.type !== 'info') {
      const t = Number(q.timeLimitSec);
      if (!Number.isInteger(t) || t < LIMITS.timeLimitSec.min || t > LIMITS.timeLimitSec.max) {
        problems.push(`Time limit must be ${LIMITS.timeLimitSec.min} to ${LIMITS.timeLimitSec.max} seconds.`);
      }
    }
    if (!UNSCORED.includes(q.type)) {
      const w = Number(q.weight);
      if (!Number.isInteger(w) || w < LIMITS.weight.min || w > LIMITS.weight.max) {
        problems.push(`Weight must be ${LIMITS.weight.min} to ${LIMITS.weight.max}.`);
      }
    }
    return problems;
  }

  return {
    LIMITS,
    TYPES,
    TYPE_LABELS,
    UNSCORED,
    blankMarkers,
    syncBlanks,
    nextBlankNumber,
    newAnswer,
    newQuestion,
    newQuiz,
    changeType,
    setTfCorrect,
    toggleCorrect,
    addAnswer,
    removeAnswer,
    moveItem,
    duplicateQuestion,
    clampInt,
    htmlIsEmpty,
    correctCount,
    totalWeight,
    questionProblems,
  };
});
