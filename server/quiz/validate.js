// Checks and cleans a quiz template before it is saved. Never trusts the browser:
// rich text is sanitised, numbers are range-checked, True/False questions are rebuilt in a fixed shape.
const crypto = require('crypto');
const { sanitizeName } = require('../storage/files');
const { sanitizeRich, isEmptyRich } = require('./richtext');

const LANGUAGES = ['en', 'de', 'ar'];
const LIMITS = {
  questions: { min: 1, max: 100 },
  answers: { min: 2, max: 6 },
  timeLimitSec: { min: 5, max: 300, default: 20 },
  weight: { min: 1, max: 1000, default: 10 },
  richTextLength: 5000,
};
// Background files are created by our own upload route, which names them like this.
const BACKGROUND_RE = /^[a-f0-9]{24}\.(?:jpg|png|webp)$/;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const TF_IDS = ['true', 'false'];

const newId = (prefix) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;

function toInt(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  if (typeof value === 'string' && /^\d{1,6}$/.test(value.trim())) return parseInt(value, 10);
  return null;
}

// Returns { template, errors }. `template` is only meaningful when `errors` is empty.
// Each error is { field, question?, message } and the message is written for the admin to read.
function validateTemplate(input, { backgroundExists } = {}) {
  const errors = [];
  const add = (field, message, question) => errors.push(question ? { field, question, message } : { field, message });

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { template: null, errors: [{ field: 'template', message: 'The quiz data is missing or not an object.' }] };
  }

  let title = null;
  try {
    if (typeof input.title !== 'string') throw new Error('title must be text');
    title = sanitizeName(input.title);
  } catch {
    add('title', 'Enter a quiz title. Characters like / \\ : * ? " < > | are not allowed in titles.');
  }

  const language = input.language === undefined ? 'en' : input.language;
  if (!LANGUAGES.includes(language)) add('language', 'Choose Arabic, German or English as the quiz language.');

  let background = null;
  if (input.background !== undefined && input.background !== null && input.background !== '') {
    if (typeof input.background !== 'string' || !BACKGROUND_RE.test(input.background)) {
      add('background', 'The background image is not valid. Upload it again.');
    } else if (backgroundExists && !backgroundExists(input.background)) {
      add('background', 'The background image file was not found. Upload it again.');
    } else {
      background = input.background;
    }
  }

  const questions = [];
  if (!Array.isArray(input.questions) || input.questions.length < LIMITS.questions.min) {
    add('questions', 'Add at least one question.');
  } else if (input.questions.length > LIMITS.questions.max) {
    add('questions', `A quiz can have at most ${LIMITS.questions.max} questions.`);
  } else {
    const usedQuestionIds = new Set();
    input.questions.forEach((q, i) => {
      const n = i + 1;
      const where = `questions.${i}`;
      if (!q || typeof q !== 'object') return add(where, `Question ${n} is not valid.`, n);

      let id = typeof q.id === 'string' && ID_RE.test(q.id) && !usedQuestionIds.has(q.id) ? q.id : newId('q');
      usedQuestionIds.add(id);

      const type = q.type;
      if (type !== 'mcq' && type !== 'tf') add(`${where}.type`, `Question ${n}: choose Multiple Choice or True/False.`, n);

      const text = sanitizeRich(q.text);
      if (isEmptyRich(text)) add(`${where}.text`, `Question ${n}: enter the question text.`, n);
      else if (text.length > LIMITS.richTextLength) add(`${where}.text`, `Question ${n}: the question text is too long.`, n);

      let answers = [];
      if (type === 'tf') {
        const given = Array.isArray(q.answers) ? q.answers : [];
        const flags = TF_IDS.map((tid) => given.some((a) => a && a.id === tid && a.correct === true));
        if (flags.filter(Boolean).length !== 1) add(`${where}.answers`, `Question ${n}: choose whether the correct answer is True or False.`, n);
        // True/False answers carry no text; players see "True" and "False" in the quiz language.
        answers = TF_IDS.map((tid, k) => ({ id: tid, text: '', correct: flags[k] }));
      } else if (type === 'mcq') {
        const given = Array.isArray(q.answers) ? q.answers : [];
        if (given.length < LIMITS.answers.min || given.length > LIMITS.answers.max) {
          add(`${where}.answers`, `Question ${n}: use between ${LIMITS.answers.min} and ${LIMITS.answers.max} answers.`, n);
        } else {
          const usedAnswerIds = new Set();
          given.forEach((a, j) => {
            const m = j + 1;
            if (!a || typeof a !== 'object') return add(`${where}.answers.${j}`, `Question ${n}, answer ${m} is not valid.`, n);
            const aid = typeof a.id === 'string' && ID_RE.test(a.id) && !usedAnswerIds.has(a.id) ? a.id : newId('a');
            usedAnswerIds.add(aid);
            const atext = sanitizeRich(a.text);
            if (isEmptyRich(atext)) add(`${where}.answers.${j}.text`, `Question ${n}, answer ${m}: enter the answer text.`, n);
            else if (atext.length > LIMITS.richTextLength) add(`${where}.answers.${j}.text`, `Question ${n}, answer ${m}: the answer text is too long.`, n);
            answers.push({ id: aid, text: atext, correct: a.correct === true });
          });
          if (!answers.some((a) => a.correct)) add(`${where}.answers`, `Question ${n}: mark at least one answer as correct.`, n);
        }
      }

      let timeLimitSec = LIMITS.timeLimitSec.default;
      if (q.timeLimitSec !== undefined) {
        timeLimitSec = toInt(q.timeLimitSec);
        const { min, max } = LIMITS.timeLimitSec;
        if (timeLimitSec === null || timeLimitSec < min || timeLimitSec > max) {
          add(`${where}.timeLimitSec`, `Question ${n}: the time limit must be a whole number of seconds from ${min} to ${max}.`, n);
        }
      }

      let weight = LIMITS.weight.default;
      if (q.weight !== undefined) {
        weight = toInt(q.weight);
        const { min, max } = LIMITS.weight;
        if (weight === null || weight < min || weight > max) {
          add(`${where}.weight`, `Question ${n}: the weight must be a whole number from ${min} to ${max}.`, n);
        }
      }

      questions.push({ id, type, text, answers, timeLimitSec, weight });
    });
  }

  const validIso = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s)) ? s : undefined;
  const template = { version: 1, title, language, background, questions };
  const createdAt = validIso(input.createdAt);
  if (createdAt) template.createdAt = createdAt;
  return { template, errors };
}

// Same as validateTemplate, but throws an HTTP 400 error that carries the list of problems.
function assertValidTemplate(input, options) {
  const { template, errors } = validateTemplate(input, options);
  if (errors.length) {
    const err = new Error(errors.length === 1 ? errors[0].message : `The quiz has ${errors.length} problems.`);
    err.status = 400;
    err.details = errors;
    throw err;
  }
  return template;
}

module.exports = { validateTemplate, assertValidTemplate, LANGUAGES, LIMITS, BACKGROUND_RE };
