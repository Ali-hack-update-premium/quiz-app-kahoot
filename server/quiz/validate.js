// Checks and cleans a quiz template before it is saved. Never trusts the browser:
// rich text is sanitised, numbers are range-checked, True/False questions are rebuilt in a fixed shape.
const crypto = require('crypto');
const { sanitizeName } = require('../storage/files');
const { sanitizeRich, isEmptyRich, toPlainText } = require('./richtext');

const LANGUAGES = ['en', 'de', 'ar'];
const LIMITS = {
  questions: { min: 1, max: 100 },
  answers: { min: 2, max: 6 },
  timeLimitSec: { min: 5, max: 300, default: 20 },
  weight: { min: 1, max: 1000, default: 10 },
  richTextLength: 5000,
  plainLength: 120, // order items, match pairs, accepted answers
  accepted: { max: 10 },
  items: { min: 2, max: 6 }, // order items and match pairs
  blanks: { max: 6 },
  numberLimit: 1e9,
  numberSteps: 100000, // (max - min) / step
};
// Kinds of questions. Choice questions have answers with ids; the others carry their own data.
const TYPES = ['mcq', 'tf', 'text', 'number', 'poll', 'order', 'match', 'fill', 'info'];
const CHOICE_TYPES = ['mcq', 'tf', 'poll'];
const UNSCORED_TYPES = ['poll', 'info']; // weight is always 0: they do not count towards the score
const BLANK_RE = /\[\[(\d{1,2})\]\]/g;
// Background files are created by our own upload route, which names them like this.
const BACKGROUND_RE = /^[a-f0-9]{24}\.(?:jpg|png|webp)$/;
const VIDEO_RE = /^[a-f0-9]{24}\.(?:mp4|webm)$/; // question videos live next to the pictures
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const TF_IDS = ['true', 'false'];

// Short plain text (no formatting): control and direction characters removed, spaces collapsed.
function cleanPlain(value, max = LIMITS.plainLength) {
  if (typeof value !== 'string') return '';
  const text = value.normalize('NFC').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c]/g, '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, max).join('');
}

const toNumber = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(',', '.')) : NaN);

const newId = (prefix) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;

function toInt(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  if (typeof value === 'string' && /^\d{1,6}$/.test(value.trim())) return parseInt(value, 10);
  return null;
}

// Accepted answers: a list of short texts, empty ones dropped, duplicates (ignoring case) dropped.
function cleanList(value, max) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(value) ? value.slice(0, 50) : []) {
    const text = cleanPlain(typeof raw === 'string' ? raw : '');
    const k = text.toLocaleLowerCase();
    if (text && !seen.has(k)) {
      seen.add(k);
      out.push(text);
    }
    if (out.length >= max) break;
  }
  return out;
}

const hasDuplicates = (list) => new Set(list.map((x) => x.toLocaleLowerCase())).size !== list.length;

// Keeps the ids the browser sent when they are fine and unique, makes new ones otherwise.
function idsFor(list, count) {
  const used = new Set();
  return Array.from({ length: count }, (_, k) => {
    const id = Array.isArray(list) && list[k] && typeof list[k].id === 'string' && ID_RE.test(list[k].id) && !used.has(list[k].id) ? list[k].id : newId('i');
    used.add(id);
    return id;
  });
}

// null when the picture is fine, otherwise a sentence for the admin.
function checkImage(file, backgroundExists) {
  if (typeof file !== 'string' || !BACKGROUND_RE.test(file)) return 'the picture is not valid. Upload it again.';
  if (backgroundExists && !backgroundExists(file)) return 'the picture file was not found. Upload it again.';
  return null;
}

// null when the video is fine, otherwise a sentence for the admin.
function checkVideo(file, backgroundExists) {
  if (typeof file !== 'string' || !VIDEO_RE.test(file)) return 'the video is not valid. Upload it again.';
  if (backgroundExists && !backgroundExists(file)) return 'the video file was not found. Upload it again.';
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
      const unscored = UNSCORED_TYPES.includes(type);
      if (!TYPES.includes(type)) add(`${where}.type`, `Question ${n}: choose a question type.`, n);

      const text = sanitizeRich(q.text);
      if (isEmptyRich(text)) add(`${where}.text`, `Question ${n}: enter the question text.`, n);
      else if (text.length > LIMITS.richTextLength) add(`${where}.text`, `Question ${n}: the question text is too long.`, n);

      let image = null;
      if (q.image !== undefined && q.image !== null && q.image !== '') {
        const imageError = checkImage(q.image, backgroundExists);
        if (imageError) add(`${where}.image`, `Question ${n}: ${imageError}`, n);
        else image = q.image;
      }

      let video = null;
      if (q.video !== undefined && q.video !== null && q.video !== '') {
        const videoError = checkVideo(q.video, backgroundExists);
        if (videoError) add(`${where}.video`, `Question ${n}: ${videoError}`, n);
        else video = q.video;
      }

      let answers = [];
      const extra = {};
      const given = Array.isArray(q.answers) ? q.answers : [];
      if (type === 'tf') {
        const flags = TF_IDS.map((tid) => given.some((a) => a && a.id === tid && a.correct === true));
        if (flags.filter(Boolean).length !== 1) add(`${where}.answers`, `Question ${n}: choose whether the correct answer is True or False.`, n);
        // True/False answers carry no text; players see "True" and "False" in the quiz language.
        answers = TF_IDS.map((tid, k) => ({ id: tid, text: '', correct: flags[k] }));
      } else if (type === 'mcq' || type === 'poll') {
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
            let aimage = null;
            if (a.image !== undefined && a.image !== null && a.image !== '') {
              const imageError = checkImage(a.image, backgroundExists);
              if (imageError) add(`${where}.answers.${j}.image`, `Question ${n}, answer ${m}: ${imageError}`, n);
              else aimage = a.image;
            }
            if (isEmptyRich(atext) && !aimage) add(`${where}.answers.${j}.text`, `Question ${n}, answer ${m}: enter the answer text or add a picture.`, n);
            else if (atext.length > LIMITS.richTextLength) add(`${where}.answers.${j}.text`, `Question ${n}, answer ${m}: the answer text is too long.`, n);
            answers.push({ id: aid, text: atext, ...(aimage ? { image: aimage } : {}), correct: type === 'mcq' && a.correct === true });
          });
          if (type === 'mcq' && !answers.some((a) => a.correct)) add(`${where}.answers`, `Question ${n}: mark at least one answer as correct.`, n);
        }
      } else if (type === 'text') {
        extra.accepted = cleanList(q.accepted, LIMITS.accepted.max);
        if (extra.accepted.length === 0) add(`${where}.accepted`, `Question ${n}: enter at least one accepted answer.`, n);
      } else if (type === 'number') {
        const src = q.number && typeof q.number === 'object' ? q.number : {};
        const min = toNumber(src.min);
        const max = toNumber(src.max);
        const step = src.step === undefined || src.step === '' ? 1 : toNumber(src.step);
        const correct = toNumber(src.correct);
        const tolerance = src.tolerance === undefined || src.tolerance === '' ? 0 : toNumber(src.tolerance);
        const finite = [min, max, step, correct, tolerance].every((v) => Number.isFinite(v) && Math.abs(v) <= LIMITS.numberLimit);
        if (!finite) add(`${where}.number`, `Question ${n}: enter the smallest and largest number, the step, the correct number and the tolerance as numbers.`, n);
        else if (!(min < max)) add(`${where}.number`, `Question ${n}: the largest number must be bigger than the smallest.`, n);
        else if (!(step > 0) || (max - min) / step > LIMITS.numberSteps) add(`${where}.number`, `Question ${n}: the step must be bigger than 0 and not tiny compared to the range.`, n);
        else if (correct < min || correct > max) add(`${where}.number`, `Question ${n}: the correct number must be between the smallest and the largest number.`, n);
        else if (tolerance < 0 || tolerance > max - min) add(`${where}.number`, `Question ${n}: the tolerance cannot be negative or bigger than the range.`, n);
        extra.number = { min, max, step, correct, tolerance };
      } else if (type === 'order') {
        const items = (Array.isArray(q.items) ? q.items : []).slice(0, 50).map((it) => cleanPlain(it && typeof it === 'object' ? it.text : ''));
        if (items.length < LIMITS.items.min || items.length > LIMITS.items.max) add(`${where}.items`, `Question ${n}: use between ${LIMITS.items.min} and ${LIMITS.items.max} items to put in order.`, n);
        else if (items.some((x) => x === '')) add(`${where}.items`, `Question ${n}: fill in every item.`, n);
        else if (hasDuplicates(items)) add(`${where}.items`, `Question ${n}: every item needs different text.`, n);
        const ids = idsFor(q.items, items.length);
        extra.items = items.map((text, k) => ({ id: ids[k], text }));
      } else if (type === 'match') {
        const src = (Array.isArray(q.pairs) ? q.pairs : []).slice(0, 50);
        const lefts = src.map((p2) => cleanPlain(p2 && typeof p2 === 'object' ? p2.left : ''));
        const rights = src.map((p2) => cleanPlain(p2 && typeof p2 === 'object' ? p2.right : ''));
        if (src.length < LIMITS.items.min || src.length > LIMITS.items.max) add(`${where}.pairs`, `Question ${n}: use between ${LIMITS.items.min} and ${LIMITS.items.max} pairs.`, n);
        else if (lefts.some((x) => x === '') || rights.some((x) => x === '')) add(`${where}.pairs`, `Question ${n}: fill in both sides of every pair.`, n);
        else if (hasDuplicates(lefts) || hasDuplicates(rights)) add(`${where}.pairs`, `Question ${n}: no two items on the same side may be equal.`, n);
        const ids = idsFor(src, src.length);
        extra.pairs = src.map((_, k) => ({ id: ids[k], left: lefts[k], right: rights[k] }));
      } else if (type === 'fill') {
        const plain = toPlainText(text);
        const markers = [...plain.matchAll(BLANK_RE)].map((m) => parseInt(m[1], 10));
        const count = markers.length;
        const sorted = [...markers].sort((x, y) => x - y);
        if (count < 1 || count > LIMITS.blanks.max) add(`${where}.text`, `Question ${n}: put between 1 and ${LIMITS.blanks.max} blanks in the text, written [[1]], [[2]], ...`, n);
        else if (sorted.some((v, k) => v !== k + 1)) add(`${where}.text`, `Question ${n}: the blanks must be numbered [[1]], [[2]], ... and each used once.`, n);
        const srcBlanks = Array.isArray(q.blanks) ? q.blanks : [];
        extra.blanks = [];
        for (let k = 0; k < Math.min(count, LIMITS.blanks.max); k++) {
          const accepted = cleanList(srcBlanks[k] && typeof srcBlanks[k] === 'object' ? srcBlanks[k].accepted : [], LIMITS.accepted.max);
          if (accepted.length === 0) add(`${where}.blanks.${k}`, `Question ${n}: enter at least one accepted answer for blank ${k + 1}.`, n);
          const bid = srcBlanks[k] && typeof srcBlanks[k].id === 'string' && ID_RE.test(srcBlanks[k].id) ? srcBlanks[k].id : newId('b');
          extra.blanks.push({ id: bid, accepted });
        }
        extra.wordBank = q.wordBank === true;
      }

      let timeLimitSec = LIMITS.timeLimitSec.default;
      if (q.timeLimitSec !== undefined) {
        timeLimitSec = toInt(q.timeLimitSec);
        const { min, max } = LIMITS.timeLimitSec;
        if (timeLimitSec === null || timeLimitSec < min || timeLimitSec > max) {
          add(`${where}.timeLimitSec`, `Question ${n}: the time limit must be a whole number of seconds from ${min} to ${max}.`, n);
        }
      }

      let weight = unscored ? 0 : LIMITS.weight.default; // polls and information slides never count towards the score
      if (q.weight !== undefined && !unscored) {
        weight = toInt(q.weight);
        const { min, max } = LIMITS.weight;
        if (weight === null || weight < min || weight > max) {
          add(`${where}.weight`, `Question ${n}: the weight must be a whole number from ${min} to ${max}.`, n);
        }
      }

      questions.push({ id, type, text, image, ...(video ? { video } : {}), answers, ...extra, timeLimitSec, weight });
    });
  }

  // Optional: the share (0 to 50 %) of every question's weight that depends on how fast the player answers. 0 = off.
  let timeWeight = 0;
  if (input.timeWeight !== undefined && input.timeWeight !== null) {
    timeWeight = Number(input.timeWeight);
    if (!Number.isInteger(timeWeight) || timeWeight < 0 || timeWeight > 50) {
      add('timeWeight', 'The speed share must be a whole number from 0 to 50 percent.');
      timeWeight = 0;
    }
  }

  const validIso = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s)) ? s : undefined;
  const template = { version: 1, title, language, background, questions };
  if (timeWeight > 0) template.timeWeight = timeWeight;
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

module.exports = { validateTemplate, assertValidTemplate, LANGUAGES, LIMITS, BACKGROUND_RE, VIDEO_RE, TYPES, CHOICE_TYPES, UNSCORED_TYPES, BLANK_RE, cleanPlain };
