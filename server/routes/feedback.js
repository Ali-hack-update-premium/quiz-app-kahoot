// Players send feedback during or after the quiz (also after the session was closed).
// It is stored with the player's name and the session name, and shown to the admin in the Feedback view.
const express = require('express');
const db = require('../storage/db');
const { createLimiter } = require('../ratelimit');
const { clientIp } = require('../network');
const { cleanName } = require('../game/session');

const MESSAGE_MAX = 1000;

function createFeedbackRouter({ manager }) {
  const router = express.Router();
  const limiter = createLimiter({ max: 20, windowMs: 60_000 });
  router.use(express.json({ limit: '8kb' }));

  router.post('/', (req, res) => {
    const verdict = limiter.hit(clientIp(req));
    if (!verdict.ok) {
      res.set('Retry-After', String(Math.ceil(verdict.retryAfterMs / 1000)));
      return res.status(429).json({ error: 'Too many requests. Try again in a moment.', code: 'rate_limited' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const name = cleanName(body.name);
    const message = typeof body.message === 'string' ? body.message.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
    const sessionName = typeof body.sessionName === 'string' ? body.sessionName : '';
    if (!name) return res.status(400).json({ error: 'A name is needed.', code: 'invalid_name' });
    if (!message || Array.from(message).length > MESSAGE_MAX) return res.status(400).json({ error: `Write a message of up to ${MESSAGE_MAX} characters.`, code: 'invalid_message' });
    if (!manager.knowsSession(sessionName)) return res.status(404).json({ error: 'This quiz was not found.', code: 'no_session' });
    db.addFeedback({ playerName: name, sessionName, message });
    res.status(201).json({ ok: true });
  });

  return router;
}

module.exports = { createFeedbackRouter };
