// Public: what the join page needs before the player connects (quiz name, language, background).
const express = require('express');
const { createLimiter } = require('../ratelimit');
const { clientIp } = require('../network');

function createPlayRouter({ manager }) {
  const router = express.Router();
  const limiter = createLimiter({ max: 600, windowMs: 60_000 }); // many phones may share one address

  router.get('/:code', (req, res) => {
    const verdict = limiter.hit(clientIp(req));
    if (!verdict.ok) {
      res.set('Retry-After', String(Math.ceil(verdict.retryAfterMs / 1000)));
      return res.status(429).json({ error: 'طلبات كثيرة جدًا. حاول مرة أخرى بعد قليل.' });
    }
    const s = manager.get(req.params.code);
    if (!s) return res.status(404).json({ error: 'لم يتم العثور على هذا الاختبار. تحقق من الرابط أو امسح رمز QR مرة أخرى.', code: 'no_session' });
    res.set('Cache-Control', 'no-store');
    res.json({
      code: s.code,
      title: s.quiz.title,
      language: s.quiz.language,
      dir: s.quiz.dir,
      background: s.quiz.background,
      joinable: s.phase !== 'finished',
      phase: s.phase,
    });
  });

  return router;
}

module.exports = { createPlayRouter };
