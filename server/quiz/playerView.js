// The version of a quiz that players (and the preview) see: formatting removed, plain text only.
// Solutions (correct answers, accepted texts, the right order ...) are left out unless explicitly requested
// (the admin preview and the admin screen ask for them, players never get them).
//
// Shape of a question (all texts plain):
//   common   id, type, text, image (url or null), video (url or null), multiple, timeLimitSec, weight, answers
//   choice   mcq / tf / poll: answers [{id, text, image?, correct?}]
//   text     accepted (solution only)
//   number   number {min, max, step, correct?, tolerance?}
//   order    items [{id, text}]   solution order when solutions are included, otherwise shuffled
//   match    left [{id, text}], right [{id, text}]   right[i] belongs to left[i] when solutions are included, otherwise shuffled
//   fill     parts [text before blank 1, between, ... after the last], blankCount, bank (words to choose from, or null), blanks [{id, accepted}] (solution only)
const { toPlainText } = require('./richtext');
const { BLANK_RE } = require('./validate');
const scoring = require('../game/scoring');

const RTL_LANGUAGES = ['ar'];
const directionFor = (language) => (RTL_LANGUAGES.includes(language) ? 'rtl' : 'ltr');

// The cloud version serves pictures from the Worker, not from the page's own address.
let assetBase = '';
const setAssetBase = (base) => { assetBase = String(base || '').replace(/\/+$/, ''); };
const imageUrl = (file) => (file ? `${assetBase}/backgrounds/${file}` : null);

// A small deterministic random generator, so a player sees the same order after a reload.
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Shuffles with a seed text; never returns the original order (a puzzle that is already solved is no puzzle).
function seededShuffle(list, seedText) {
  const out = list.slice();
  if (out.length < 2) return out;
  const rnd = mulberry(hashString(seedText));
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  if (out.every((x, i) => x === list[i])) out.push(out.shift());
  return out;
}

// Splits "A [[1]] B [[2]] C" into ["A ", " B ", " C"].
function fillParts(plain) {
  return plain.split(BLANK_RE).filter((_, i) => i % 2 === 0);
}

function toPlayerQuiz(template, { includeCorrect = false, seed = null } = {}) {
  const shuffle = (list, key) => (seed === null ? list : seededShuffle(list, `${seed}:${key}`));
  return {
    title: template.title,
    language: template.language,
    dir: directionFor(template.language),
    background: template.background ? `/backgrounds/${template.background}` : null, // null means "use the default background"
    questions: template.questions.map((q) => {
      const base = {
        id: q.id,
        type: q.type,
        text: toPlainText(q.text),
        image: imageUrl(q.image),
        video: imageUrl(q.video), // same folder as the pictures
        multiple: q.type === 'mcq' && q.answers.filter((a) => a.correct).length > 1, // "select all that apply"
        answers: (q.answers || []).map((a) => ({
          id: a.id,
          text: q.type === 'tf' ? '' : toPlainText(a.text), // True/False labels come from the language files
          ...(a.image ? { image: imageUrl(a.image) } : {}),
          ...(includeCorrect ? { correct: a.correct } : {}),
        })),
        timeLimitSec: q.timeLimitSec,
        weight: q.weight,
      };
      const solved = { ...base };
      if (q.type === 'text' && includeCorrect) base.accepted = q.accepted.slice();
      if (q.type === 'number') {
        base.number = { min: q.number.min, max: q.number.max, step: q.number.step, ...(includeCorrect ? { correct: q.number.correct, tolerance: q.number.tolerance } : {}) };
      }
      const items = q.type === 'order' ? q.items.map((i) => ({ id: i.id, text: i.text })) : null;
      const left = q.type === 'match' ? q.pairs.map((p) => ({ id: p.id, text: p.left })) : null;
      const right = q.type === 'match' ? q.pairs.map((p) => ({ id: p.id, text: p.right })) : null;
      if (items) base.items = shuffle(items, q.id);
      if (left) {
        base.left = left;
        base.right = shuffle(right, q.id);
      }
      if (q.type === 'fill') {
        base.parts = fillParts(base.text);
        base.blankCount = q.blanks.length;
        const words = [];
        for (const b of q.blanks) if (!words.some((w) => w.toLocaleLowerCase() === b.accepted[0].toLocaleLowerCase())) words.push(b.accepted[0]);
        base.bank = q.wordBank ? shuffle(words, q.id) : null;
        if (includeCorrect) base.blanks = q.blanks.map((b) => ({ id: b.id, accepted: b.accepted.slice() }));
      }
      if (includeCorrect && scoring.isInputKind(q.type)) {
        // the solved version, whatever order the question is shown in
        const flat = { ...base, items: items || undefined, left: left || undefined, right: right || undefined, number: q.number, accepted: q.accepted, blanks: base.blanks };
        base.detail = scoring.detail(flat, null);
      }
      return base;
    }),
  };
}

module.exports = { setAssetBase, toPlayerQuiz, directionFor, seededShuffle, fillParts };
