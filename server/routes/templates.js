const express = require('express');
const store = require('../quiz/store');
const backgrounds = require('../quiz/backgrounds');
const { assertValidTemplate } = require('../quiz/validate');
const { toPlayerQuiz } = require('../quiz/playerView');

const router = express.Router();
router.use(express.json({ limit: '2mb' }));

const validate = (body) => assertValidTemplate(body, { backgroundExists: backgrounds.exists });

// A damaged file has no readable background to clean up.
function backgroundOf(name) {
  try {
    return store.get(name).background || null;
  } catch {
    return null;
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
  const before = backgroundOf(req.params.name);
  const saved = store.save(req.params.name, validate(req.body));
  if (before && before !== saved.background) backgrounds.removeIfUnused(before);
  res.json(saved);
});

router.delete('/:name', (req, res) => {
  const removed = store.remove(req.params.name);
  if (removed && removed.background) backgrounds.removeIfUnused(removed.background);
  res.json({ ok: true });
});

router.post('/:name/duplicate', (req, res) => {
  res.status(201).json(store.duplicate(req.params.name));
});

// The quiz as a player sees it (plain text), including which answers are correct. For the admin preview.
router.get('/:name/player-view', (req, res) => {
  res.json(toPlayerQuiz(store.get(req.params.name), { includeCorrect: true }));
});

module.exports = router;
