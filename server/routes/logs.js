// Admin API for the two logs: system errors and players' feedback. Newest first, paged, searchable.
const express = require('express');
const db = require('../storage/db');

function paging(req) {
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  return { limit, offset, q };
}

function createLogsRouter() {
  const router = express.Router();

  router.get('/errors', (req, res) => {
    const { rows, total } = db.pageErrors(paging(req));
    res.json({
      total,
      errors: rows.map((r) => ({ id: r.id, createdAt: r.created_at, source: r.source, message: r.message, details: r.details, stack: r.stack })),
    });
  });

  router.get('/feedback', (req, res) => {
    const { rows, total } = db.pageFeedback(paging(req));
    res.json({
      total,
      feedback: rows.map((r) => ({ id: r.id, createdAt: r.created_at, playerName: r.player_name, sessionName: r.session_name, message: r.message })),
    });
  });

  return router;
}

module.exports = { createLogsRouter };
