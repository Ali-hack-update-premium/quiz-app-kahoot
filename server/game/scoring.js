// Scoring rules (see README):
//   fraction of a question = max(0, (correct answers picked - wrong answers picked) / number of correct answers)
//   points of a question   = fraction * weight
//   final score            = sum of points / sum of ALL weights   (so skipped or unanswered questions count as 0)
// There is no speed bonus.

// Keeps only answer ids that exist in the question, each once.
function cleanSelection(question, selectedIds) {
  const valid = new Set(question.answers.map((a) => a.id));
  const out = [];
  for (const id of Array.isArray(selectedIds) ? selectedIds : []) {
    if (typeof id === 'string' && valid.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

function fractionCorrect(question, selectedIds) {
  const correct = new Set(question.answers.filter((a) => a.correct).map((a) => a.id));
  if (correct.size === 0) return 0;
  let right = 0;
  let wrong = 0;
  for (const id of cleanSelection(question, selectedIds)) {
    if (correct.has(id)) right += 1;
    else wrong += 1;
  }
  return Math.max(0, (right - wrong) / correct.size);
}

function questionPoints(question, selectedIds) {
  return fractionCorrect(question, selectedIds) * question.weight;
}

function totalWeight(questions) {
  return questions.reduce((sum, q) => sum + q.weight, 0);
}

const round2 = (n) => Math.round(n * 100) / 100;

// points: sum of points so far; percent: share of the maximum possible (all weights), 0 to 100.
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

module.exports = { cleanSelection, fractionCorrect, questionPoints, totalWeight, summarize, rankPlayers };
