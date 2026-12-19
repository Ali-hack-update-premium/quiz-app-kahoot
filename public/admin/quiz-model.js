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
  };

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

  function newQuestion(type = 'mcq') {
    const answers = type === 'tf' ? trueFalseAnswers() : [newAnswer(), newAnswer(), newAnswer(), newAnswer()];
    return { id: uid('q'), type, text: '', answers, timeLimitSec: LIMITS.timeLimitSec.default, weight: LIMITS.weight.default };
  }

  function newQuiz() {
    return { title: '', language: 'en', background: null, questions: [newQuestion()] };
  }

  // Switching type keeps the text, time limit and weight. Answers start fresh for the new type.
  function changeType(q, type) {
    if (q.type === type) return clone(q);
    return { ...clone(q), type, answers: type === 'tf' ? trueFalseAnswers() : [newAnswer(), newAnswer(), newAnswer(), newAnswer()] };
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
    if (copy.type === 'mcq' && copy.answers.length < LIMITS.answers.max) copy.answers.push(newAnswer());
    return copy;
  }

  function removeAnswer(q, answerId) {
    const copy = clone(q);
    if (copy.type === 'mcq' && copy.answers.length > LIMITS.answers.min) copy.answers = copy.answers.filter((a) => a.id !== answerId);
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
    if (copy.type === 'mcq') copy.answers = copy.answers.map((a) => ({ ...a, id: uid('a') }));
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
  const totalWeight = (quiz) => quiz.questions.reduce((sum, q) => sum + (Number(q.weight) || 0), 0);

  // Quick hints shown on each question card. The server is still the one that decides what is valid.
  function questionProblems(q) {
    const problems = [];
    if (htmlIsEmpty(q.text)) problems.push('Enter the question text.');
    if (q.type === 'mcq') {
      if (q.answers.some((a) => htmlIsEmpty(a.text))) problems.push('Fill in every answer.');
      if (correctCount(q) === 0) problems.push('Mark at least one correct answer.');
    } else if (q.type === 'tf') {
      if (correctCount(q) !== 1) problems.push('Choose True or False.');
    }
    const t = Number(q.timeLimitSec);
    if (!Number.isInteger(t) || t < LIMITS.timeLimitSec.min || t > LIMITS.timeLimitSec.max) {
      problems.push(`Time limit must be ${LIMITS.timeLimitSec.min} to ${LIMITS.timeLimitSec.max} seconds.`);
    }
    const w = Number(q.weight);
    if (!Number.isInteger(w) || w < LIMITS.weight.min || w > LIMITS.weight.max) {
      problems.push(`Weight must be ${LIMITS.weight.min} to ${LIMITS.weight.max}.`);
    }
    return problems;
  }

  return {
    LIMITS,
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
