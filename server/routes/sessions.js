// Admin API for live sessions: open one from a quiz, show the QR code, control it, close it, and browse saved sessions.
const express = require('express');
const QRCode = require('qrcode');

function createSessionsRouter({ manager, getPublicBaseUrl }) {
  const router = express.Router();
  router.use(express.json({ limit: '10kb' }));

  const joinUrl = (code) => `${getPublicBaseUrl()}/play/?s=${encodeURIComponent(code)}`;
  const withJoin = (obj) => ({ ...obj, joinUrl: joinUrl(obj.code) });
  const adminView = (session) => withJoin(session.adminState());

  router.get('/', (req, res) => {
    res.json({ sessions: manager.list().map(withJoin) });
  });

  router.post('/', (req, res) => {
    const quiz = req.body && req.body.quiz;
    if (typeof quiz !== 'string' || !quiz.trim()) {
      const err = new Error('Choose a quiz.');
      err.status = 400;
      throw err;
    }
    const session = manager.create(quiz);
    res.status(201).json(adminView(session));
  });

  // Saved sessions (before the :code routes so "history" is never taken for a code).
  router.get('/history', (req, res) => {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    res.json({ sessions: manager.history(limit, offset) });
  });
  router.get('/history/:name', (req, res) => {
    res.json(manager.readResult(req.params.name));
  });

  router.get('/:code', (req, res) => {
    res.json(adminView(manager.require(req.params.code)));
  });

  // The QR code contains the join link. Black on white, with a quiet border, so phone cameras read it easily.
  router.get('/:code/qr.svg', async (req, res) => {
    const session = manager.require(req.params.code);
    const svg = await QRCode.toString(joinUrl(session.code), { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    res.set('Content-Type', 'image/svg+xml');
    res.set('Cache-Control', 'no-store');
    res.send(svg);
  });

  for (const action of ['start', 'next', 'previous', 'end']) {
    router.post(`/:code/${action}`, (req, res) => {
      const session = manager.require(req.params.code);
      session[action]();
      res.json(adminView(session));
    });
  }

  router.delete('/:code', (req, res) => {
    res.json(manager.close(req.params.code));
  });

  return router;
}

module.exports = { createSessionsRouter };
