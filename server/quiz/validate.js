// Checks and cleans a quiz template before it is saved. Never trusts the browser:
// rich text is sanitised, numbers are range-checked, True/False questions are rebuilt in a fixed shape.
const crypto = require('crypto');
const { sanitizeName } = require('../storage/names');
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
  if (typeof file !== 'string' || !BACKGROUND_RE.test(file)) return 'الصورة غير صالحة. ارفعها مرة أخرى.';
  if (backgroundExists && !backgroundExists(file)) return 'لم يتم العثور على ملف الصورة. ارفعه مرة أخرى.';
  return null;
}

// null when the video is fine, otherwise a sentence for the admin.
function checkVideo(file, backgroundExists) {
  if (typeof file !== 'string' || !VIDEO_RE.test(file)) return 'الفيديو غير صالح. ارفعه مرة أخرى.';
  if (backgroundExists && !backgroundExists(file)) return 'لم يتم العثور على ملف الفيديو. ارفعه مرة أخرى.';
  return null;
}

// Returns { template, errors }. `template` is only meaningful when `errors` is empty.
// Each error is { field, question?, message } and the message is written for the admin to read.
function validateTemplate(input, { backgroundExists } = {}) {
  const errors = [];
  const add = (field, message, question) => errors.push(question ? { field, question, message } : { field, message });

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { template: null, errors: [{ field: 'template', message: 'بيانات الاختبار مفقودة أو ليست كائنًا.' }] };
  }

  let title = null;
  try {
    if (typeof input.title !== 'string') throw new Error('title must be text');
    title = sanitizeName(input.title);
  } catch {
    add('title', 'اكتب عنوانًا للاختبار. الرموز مثل / \\ : * ? " < > | غير مسموحة في العناوين.');
  }

  const language = input.language === undefined ? 'en' : input.language;
  if (!LANGUAGES.includes(language)) add('language', 'اختر العربية أو الألمانية أو الإنجليزية كلغة للاختبار.');

  let background = null;
  if (input.background !== undefined && input.background !== null && input.background !== '') {
    if (typeof input.background !== 'string' || !BACKGROUND_RE.test(input.background)) {
      add('background', 'صورة الخلفية غير صالحة. ارفعها مرة أخرى.');
    } else if (backgroundExists && !backgroundExists(input.background)) {
      add('background', 'لم يتم العثور على ملف صورة الخلفية. ارفعه مرة أخرى.');
    } else {
      background = input.background;
    }
  }

  const questions = [];
  if (!Array.isArray(input.questions) || input.questions.length < LIMITS.questions.min) {
    add('questions', 'أضف سؤالًا واحدًا على الأقل.');
  } else if (input.questions.length > LIMITS.questions.max) {
    add('questions', `يمكن أن يحتوي الاختبار على ${LIMITS.questions.max} سؤال كحد أقصى.`);
  } else {
    const usedQuestionIds = new Set();
    input.questions.forEach((q, i) => {
      const n = i + 1;
      const where = `questions.${i}`;
      if (!q || typeof q !== 'object') return add(where, `السؤال ${n} غير صالح.`, n);

      let id = typeof q.id === 'string' && ID_RE.test(q.id) && !usedQuestionIds.has(q.id) ? q.id : newId('q');
      usedQuestionIds.add(id);

      const type = q.type;
      const unscored = UNSCORED_TYPES.includes(type);
      if (!TYPES.includes(type)) add(`${where}.type`, `السؤال ${n}: اختر نوعًا للسؤال.`, n);

      const text = sanitizeRich(q.text);
      if (isEmptyRich(text)) add(`${where}.text`, `السؤال ${n}: اكتب نص السؤال.`, n);
      else if (text.length > LIMITS.richTextLength) add(`${where}.text`, `السؤال ${n}: نص السؤال طويل جدًا.`, n);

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
        if (flags.filter(Boolean).length !== 1) add(`${where}.answers`, `السؤال ${n}: حدّد ما إذا كانت الإجابة الصحيحة «صح» أم «خطأ».`, n);
        // True/False answers carry no text; players see "True" and "False" in the quiz language.
        answers = TF_IDS.map((tid, k) => ({ id: tid, text: '', correct: flags[k] }));
      } else if (type === 'mcq' || type === 'poll') {
        if (given.length < LIMITS.answers.min || given.length > LIMITS.answers.max) {
          add(`${where}.answers`, `السؤال ${n}: استخدم من ${LIMITS.answers.min} إلى ${LIMITS.answers.max} إجابات.`, n);
        } else {
          const usedAnswerIds = new Set();
          given.forEach((a, j) => {
            const m = j + 1;
            if (!a || typeof a !== 'object') return add(`${where}.answers.${j}`, `السؤال ${n}، الإجابة ${m} غير صالحة.`, n);
            const aid = typeof a.id === 'string' && ID_RE.test(a.id) && !usedAnswerIds.has(a.id) ? a.id : newId('a');
            usedAnswerIds.add(aid);
            const atext = sanitizeRich(a.text);
            let aimage = null;
            if (a.image !== undefined && a.image !== null && a.image !== '') {
              const imageError = checkImage(a.image, backgroundExists);
              if (imageError) add(`${where}.answers.${j}.image`, `Question ${n}, answer ${m}: ${imageError}`, n);
              else aimage = a.image;
            }
            if (isEmptyRich(atext) && !aimage) add(`${where}.answers.${j}.text`, `السؤال ${n}، الإجابة ${m}: اكتب نص الإجابة أو أضف صورة.`, n);
            else if (atext.length > LIMITS.richTextLength) add(`${where}.answers.${j}.text`, `السؤال ${n}، الإجابة ${m}: نص الإجابة طويل جدًا.`, n);
            answers.push({ id: aid, text: atext, ...(aimage ? { image: aimage } : {}), correct: type === 'mcq' && a.correct === true });
          });
          if (type === 'mcq' && !answers.some((a) => a.correct)) add(`${where}.answers`, `السؤال ${n}: علّم إجابة واحدة على الأقل كصحيحة.`, n);
        }
      } else if (type === 'text') {
        extra.accepted = cleanList(q.accepted, LIMITS.accepted.max);
        if (extra.accepted.length === 0) add(`${where}.accepted`, `السؤال ${n}: اكتب إجابة مقبولة واحدة على الأقل.`, n);
      } else if (type === 'number') {
        const src = q.number && typeof q.number === 'object' ? q.number : {};
        const min = toNumber(src.min);
        const max = toNumber(src.max);
        const step = src.step === undefined || src.step === '' ? 1 : toNumber(src.step);
        const correct = toNumber(src.correct);
        const tolerance = src.tolerance === undefined || src.tolerance === '' ? 0 : toNumber(src.tolerance);
        const finite = [min, max, step, correct, tolerance].every((v) => Number.isFinite(v) && Math.abs(v) <= LIMITS.numberLimit);
        if (!finite) add(`${where}.number`, `السؤال ${n}: أدخل أصغر رقم وأكبر رقم والخطوة والرقم الصحيح وهامش التسامح كأرقام.`, n);
        else if (!(min < max)) add(`${where}.number`, `السؤال ${n}: يجب أن يكون أكبر رقم أكبر من أصغر رقم.`, n);
        else if (!(step > 0) || (max - min) / step > LIMITS.numberSteps) add(`${where}.number`, `السؤال ${n}: يجب أن تكون الخطوة أكبر من 0 وألا تكون صغيرة جدًا مقارنة بالمدى.`, n);
        else if (correct < min || correct > max) add(`${where}.number`, `السؤال ${n}: يجب أن يكون الرقم الصحيح بين أصغر رقم وأكبر رقم.`, n);
        else if (tolerance < 0 || tolerance > max - min) add(`${where}.number`, `السؤال ${n}: لا يمكن أن يكون هامش التسامح سالبًا أو أكبر من المدى.`, n);
        extra.number = { min, max, step, correct, tolerance };
      } else if (type === 'order') {
        const items = (Array.isArray(q.items) ? q.items : []).slice(0, 50).map((it) => cleanPlain(it && typeof it === 'object' ? it.text : ''));
        if (items.length < LIMITS.items.min || items.length > LIMITS.items.max) add(`${where}.items`, `السؤال ${n}: استخدم من ${LIMITS.items.min} إلى ${LIMITS.items.max} عناصر للترتيب.`, n);
        else if (items.some((x) => x === '')) add(`${where}.items`, `السؤال ${n}: املأ جميع العناصر.`, n);
        else if (hasDuplicates(items)) add(`${where}.items`, `السؤال ${n}: يجب أن يختلف نص كل عنصر.`, n);
        const ids = idsFor(q.items, items.length);
        extra.items = items.map((text, k) => ({ id: ids[k], text }));
      } else if (type === 'match') {
        const src = (Array.isArray(q.pairs) ? q.pairs : []).slice(0, 50);
        const lefts = src.map((p2) => cleanPlain(p2 && typeof p2 === 'object' ? p2.left : ''));
        const rights = src.map((p2) => cleanPlain(p2 && typeof p2 === 'object' ? p2.right : ''));
        if (src.length < LIMITS.items.min || src.length > LIMITS.items.max) add(`${where}.pairs`, `السؤال ${n}: استخدم من ${LIMITS.items.min} إلى ${LIMITS.items.max} أزواج.`, n);
        else if (lefts.some((x) => x === '') || rights.some((x) => x === '')) add(`${where}.pairs`, `السؤال ${n}: املأ طرفي كل زوج.`, n);
        else if (hasDuplicates(lefts) || hasDuplicates(rights)) add(`${where}.pairs`, `السؤال ${n}: لا يجوز تكرار عنصرين في الجهة نفسها.`, n);
        const ids = idsFor(src, src.length);
        extra.pairs = src.map((_, k) => ({ id: ids[k], left: lefts[k], right: rights[k] }));
      } else if (type === 'fill') {
        const plain = toPlainText(text);
        const markers = [...plain.matchAll(BLANK_RE)].map((m) => parseInt(m[1], 10));
        const count = markers.length;
        const sorted = [...markers].sort((x, y) => x - y);
        if (count < 1 || count > LIMITS.blanks.max) add(`${where}.text`, `السؤال ${n}: ضع من 1 إلى ${LIMITS.blanks.max} فراغات في النص مكتوبة [[1]]، [[2]]، ...`, n);
        else if (sorted.some((v, k) => v !== k + 1)) add(`${where}.text`, `السؤال ${n}: يجب ترقيم الفراغات [[1]]، [[2]]، ... وأن يُستخدم كل رقم مرة واحدة.`, n);
        const srcBlanks = Array.isArray(q.blanks) ? q.blanks : [];
        extra.blanks = [];
        for (let k = 0; k < Math.min(count, LIMITS.blanks.max); k++) {
          const accepted = cleanList(srcBlanks[k] && typeof srcBlanks[k] === 'object' ? srcBlanks[k].accepted : [], LIMITS.accepted.max);
          if (accepted.length === 0) add(`${where}.blanks.${k}`, `السؤال ${n}: اكتب إجابة مقبولة واحدة على الأقل للفراغ ${k + 1}.`, n);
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
          add(`${where}.timeLimitSec`, `السؤال ${n}: يجب أن يكون الحد الزمني عددًا صحيحًا من الثواني من ${min} إلى ${max}.`, n);
        }
      }

      let weight = unscored ? 0 : LIMITS.weight.default; // polls and information slides never count towards the score
      if (q.weight !== undefined && !unscored) {
        weight = toInt(q.weight);
        const { min, max } = LIMITS.weight;
        if (weight === null || weight < min || weight > max) {
          add(`${where}.weight`, `السؤال ${n}: يجب أن يكون الوزن عددًا صحيحًا من ${min} إلى ${max}.`, n);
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
      add('timeWeight', 'يجب أن تكون حصة السرعة عددًا صحيحًا من 0 إلى 50 بالمئة.');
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
    const err = new Error(errors.length === 1 ? errors[0].message : `يحتوي الاختبار على ${errors.length} مشكلات.`);
    err.status = 400;
    err.details = errors;
    throw err;
  }
  return template;
}

module.exports = { validateTemplate, assertValidTemplate, LANGUAGES, LIMITS, BACKGROUND_RE, VIDEO_RE, TYPES, CHOICE_TYPES, UNSCORED_TYPES, BLANK_RE, cleanPlain };
