const express = require('express');
const store = require('../quiz/store');
const backgrounds = require('../quiz/backgrounds');
const { assertValidTemplate } = require('../quiz/validate');
const { toPlayerQuiz } = require('../quiz/playerView');

const router = express.Router();
router.use(express.json({ limit: '2mb' }));

const validate = (body) => assertValidTemplate(body, { backgroundExists: backgrounds.exists });

// All picture files a quiz uses: background, question pictures, answer pictures.
function picturesOf(template) {
  const out = new Set();
  if (!template) return out;
  if (template.background) out.add(template.background);
  for (const q of Array.isArray(template.questions) ? template.questions : []) {
    if (q && q.image) out.add(q.image);
    if (q && q.video) out.add(q.video);
    for (const a of Array.isArray(q && q.answers) ? q.answers : []) if (a && a.image) out.add(a.image);
  }
  return out;
}

// A damaged file has no readable pictures to clean up.
function picturesOfSaved(name) {
  try {
    return picturesOf(store.get(name));
  } catch {
    return new Set();
  }
}

router.get('/', (req, res) => {
  res.json({ quizzes: store.list() });
});

router.post('/', (req, res) => {
  const saved = store.create(validate(req.body));
  res.status(201).json(saved);
});

router.get('/:name', (req, res) => {
  res.json(store.get(req.params.name));
});

// Saves over an existing quiz; a different title renames it.
router.put('/:name', (req, res) => {
  const before = picturesOfSaved(req.params.name);
  const saved = store.save(req.params.name, validate(req.body));
  const after = picturesOf(saved);
  for (const file of before) if (!after.has(file)) backgrounds.removeIfUnused(file);
  res.json(saved);
});

router.delete('/:name', (req, res) => {
  const removed = store.remove(req.params.name);
  for (const file of picturesOf(removed)) backgrounds.removeIfUnused(file);
  res.json({ ok: true });
});

router.post('/:name/duplicate', (req, res) => {
  res.status(201).json(store.duplicate(req.params.name));
});

// The quiz as a player sees it (plain text), including which answers are correct. For the admin preview.
router.get('/:name/player-view', (req, res) => {
  res.json(toPlayerQuiz(store.get(req.params.name), { includeCorrect: true, seed: 'preview' })); // items are shuffled like for players; the solutions come as `detail`
});

module.exports = router;
