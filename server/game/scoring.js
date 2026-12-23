// Scoring rules (see README):
//   fraction of a question: see fractionCorrect below (for multiple choice: max(0, (correct answers picked - wrong answers picked) / number of correct answers))
//   points of a question   = fraction * weight
//   final score            = sum of points / sum of ALL weights   (so skipped or unanswered questions count as 0)
// There is no speed bonus.

const CHOICE = ['mcq', 'tf', 'poll'];
const isChoice = (q) => CHOICE.includes(q.type);
const takesAnswer = (q) => q.type !== 'info';
const isInputKind = (type) => ['text', 'number', 'order', 'match', 'fill'].includes(type);

// Keeps only answer ids that exist in the question, each once.
function cleanSelection(question, selectedIds) {
  const valid = new Set(question.answers.map((a) => a.id));
  const out = [];
  for (const id of Array.isArray(selectedIds) ? selectedIds : []) {
    if (typeof id === 'string' && valid.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

// Typed answers are compared without capital letters, accents on Arabic letters, extra spaces or punctuation at the ends.
// Arabic-Indic digits count as ordinary digits.
function normText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '') // Arabic marks and the stretching line
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627') // alef forms
    .replace(/\u0649/g, '\u064a') // alef maqsura -> yeh
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;:!?"'«»„“”‘’()\[\]-]+|[\s.,;:!?"'«»„“”‘’()\[\]-]+$/g, '')
    .trim();
}
const matchesAny = (typed, accepted) => {
  const t = normText(typed);
  return t !== '' && accepted.some((x) => normText(x) === t);
};

const MAX_TYPED = 200;
const bad = (error, message) => ({ error, message });

// Checks what a player sent and turns it into the value that is stored. Returns { value } or { error, message }.
// Choice questions: an array of answer ids. Text: a string. Number: a number. Order: all item ids in the player's order.
// Match: an object { leftId: rightId }. Fill in the blanks: an array of strings, one per blank.
function normalizeAnswer(q, raw) {
  if (!takesAnswer(q)) return bad('not_accepting', 'الإجابات غير متاحة الآن.');
  if (isChoice(q)) {
    const selected = cleanSelection(q, raw);
    if (selected.length === 0) return bad('empty_selection', 'اختر إجابة.');
    if (!q.multiple && selected.length > 1) return bad('too_many', 'اختر إجابة واحدة فقط.');
    return { value: selected };
  }
  if (q.type === 'text') {
    if (typeof raw !== 'string') return bad('invalid_answer', 'اكتب إجابة.');
    const value = raw.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (value === '') return bad('empty_selection', 'اكتب إجابة.');
    return { value: Array.from(value).slice(0, MAX_TYPED).join('') };
  }
  if (q.type === 'number') {
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw.replace(',', '.')) : NaN;
    const { min, max } = q.number;
    if (!Number.isFinite(n)) return bad('invalid_answer', 'Enter a number.');
    if (n < min || n > max) return bad('invalid_answer', `اكتب رقمًا من ${min} إلى ${max}.`);
    return { value: n };
  }
  if (q.type === 'order') {
    const ids = Array.isArray(raw) ? raw : null;
    const valid = new Set(q.items.map((i) => i.id));
    if (!ids || ids.length !== valid.size || new Set(ids).size !== ids.length || !ids.every((id) => valid.has(id))) return bad('invalid_answer', 'رتّب جميع العناصر.');
    return { value: ids };
  }
  if (q.type === 'match') {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('invalid_answer', 'طابق العناصر.');
    const valid = new Set(q.left.map((i) => i.id));
    const value = {};
    for (const [k, v] of Object.entries(raw)) {
      if (valid.has(k) && typeof v === 'string' && valid.has(v)) value[k] = v;
    }
    if (Object.keys(value).length === 0) return bad('empty_selection', 'طابق زوجًا واحدًا على الأقل.');
    return { value };
  }
  if (q.type === 'fill') {
    if (!Array.isArray(raw) || raw.length !== q.blanks.length) return bad('invalid_answer', 'املأ الفراغات.');
    const value = raw.map((x) => (typeof x === 'string' ? Array.from(x.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, MAX_TYPED).join('') : ''));
    if (value.every((x) => x === '')) return bad('empty_selection', 'املأ فراغًا واحدًا على الأقل.');
    return { value };
  }
  return bad('invalid_answer', 'هذه الإجابة غير صالحة.');
}

// How right an answer is, from 0 to 1. Polls and information slides have no right answer (always 0).
//   choice:  max(0, (right picks - wrong picks) / number of right answers)
//   text:    1 if it matches an accepted answer, else 0
//   number:  1 within the tolerance, then falling in a straight line to 0 at three times the tolerance (exact numbers only when tolerance is 0)
//   order:   share of items at the right place
//   match:   share of pairs that are right
//   fill:    share of blanks that are right
function fractionCorrect(q, value) {
  if (q.type === 'poll' || q.type === 'info') return 0;
  if (isChoice(q)) {
    const correct = new Set(q.answers.filter((a) => a.correct).map((a) => a.id));
    if (correct.size === 0) return 0;
    let right = 0;
    let wrong = 0;
    for (const id of cleanSelection(q, value)) {
      if (correct.has(id)) right += 1;
      else wrong += 1;
    }
    return Math.max(0, (right - wrong) / correct.size);
  }
  if (q.type === 'text') return typeof value === 'string' && matchesAny(value, q.accepted) ? 1 : 0;
  if (q.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
    const { correct, tolerance } = q.number;
    const d = Math.abs(value - correct);
    const eps = 1e-9 * Math.max(1, Math.abs(correct));
    if (d <= tolerance + eps) return 1;
    if (tolerance <= 0) return 0;
    return Math.max(0, 1 - (d - tolerance) / (2 * tolerance));
  }
  if (q.type === 'order') {
    if (!Array.isArray(value)) return 0;
    return q.items.filter((item, k) => value[k] === item.id).length / q.items.length;
  }
  if (q.type === 'match') {
    if (!value || typeof value !== 'object') return 0;
    return q.left.filter((l) => value[l.id] === l.id).length / q.left.length;
  }
  if (q.type === 'fill') {
    if (!Array.isArray(value)) return 0;
    return q.blanks.filter((b, k) => matchesAny(value[k], b.accepted)).length / q.blanks.length;
  }
  return 0;
}

// The right answer of a question that has no list of answers, together with what one player gave (value null: nobody in particular).
// Used by the take-home report and by every reveal screen, so they all show the same thing.
function detail(q, value) {
  const given = value !== null && value !== undefined;
  const ok = given && fractionCorrect(q, value) >= 1;
  if (q.type === 'text') return { yours: given ? value : null, accepted: q.accepted, ok };
  if (q.type === 'number') return { yours: given ? value : null, correct: q.number.correct, tolerance: q.number.tolerance, ok };
  if (q.type === 'order') {
    const text = (id) => (q.items.find((i) => i.id === id) || {}).text || '';
    return { yours: given ? value.map(text) : null, correct: q.items.map((i) => i.text), ok: q.items.map((item, k) => given && value[k] === item.id) };
  }
  if (q.type === 'match') {
    return {
      rows: q.left.map((l, k) => {
        const picked = given ? value[l.id] : null;
        const pickedItem = picked ? q.right.find((r) => r.id === picked) : null;
        return { left: l.text, yours: pickedItem ? pickedItem.text : null, correct: q.right[k].text, ok: picked === l.id };
      }),
    };
  }
  if (q.type === 'fill') {
    return { blanks: q.blanks.map((b, k) => ({ yours: given && value[k] ? value[k] : null, accepted: b.accepted, ok: given ? matchesAny(value[k], b.accepted) : false })) };
  }
  return null;
}

// Share of the weight a player keeps for answering this fast. timeWeight (0 to 50) is the percentage of the weight that
// depends on speed: an instant answer keeps all of it, an answer at the very end of the time limit keeps (100 - timeWeight)%.
// timeWeight 0 (or no timing known) means time does not matter.
function timeFactor(question, ms, timeWeight) {
  if (!timeWeight || !Number.isFinite(ms) || !(question.timeLimitSec > 0)) return 1;
  const used = Math.min(1, Math.max(0, ms / (question.timeLimitSec * 1000)));
  return 1 - (timeWeight / 100) * used;
}

function questionPoints(question, value, ms, timeWeight = 0) {
  return fractionCorrect(question, value) * question.weight * 1000 * timeFactor(question, ms, timeWeight);
}

function totalWeight(questions) {
  return questions.reduce((sum, q) => sum + q.weight * 1000, 0);
}

const round2 = (n) => Math.round(n * 100) / 100;

// points: sum of points so far; percent: share of the maximum possible (all weights), 0 to 100.
// The internal unit is 1/1000 of a weight point, so 10 becomes 10,000 and partial scores remain exact.
function summarize(points, questions) {
  const max = totalWeight(questions);
  return { points: round2(points), maxPoints: max, percent: max > 0 ? round2((points / max) * 100) : 0 };
}

// Players with equal points share a rank (1, 1, 3). Input: [{id, points}]. Returns Map id -> rank.
function rankPlayers(entries) {
  const sorted = [...entries].sort((a, b) => b.points - a.points);
  const ranks = new Map();
  let rank = 0;
  let last = null;
  sorted.forEach((e, i) => {
    if (last === null || e.points !== last) rank = i + 1;
    ranks.set(e.id, rank);
    last = e.points;
  });
  return ranks;
}

module.exports = { detail, cleanSelection, normText, matchesAny, normalizeAnswer, isChoice, isInputKind, takesAnswer, fractionCorrect, questionPoints, timeFactor, totalWeight, summarize, rankPlayers };
