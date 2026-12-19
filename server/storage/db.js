const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// QUIZ_DATA_DIR lets the tests use a throwaway folder instead of the real data.
const DATA_DIR = process.env.QUIZ_DATA_DIR || path.join(__dirname, '..', '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'app.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS error_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    message TEXT NOT NULL,
    details TEXT,
    stack TEXT,
    source TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_error_log_created ON error_log (created_at DESC);

  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    player_name TEXT NOT NULL,
    session_name TEXT NOT NULL,
    message TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback (created_at DESC);

  CREATE TABLE IF NOT EXISTS session_index (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    quiz_title TEXT NOT NULL,
    file_name TEXT NOT NULL UNIQUE,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    player_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_session_started ON session_index (started_at DESC);
`);

const stmts = {
  insertError: db.prepare(
    'INSERT INTO error_log (created_at, message, details, stack, source) VALUES (?, ?, ?, ?, ?)'
  ),
  listErrors: db.prepare('SELECT * FROM error_log ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?'),
  insertFeedback: db.prepare(
    'INSERT INTO feedback (created_at, player_name, session_name, message) VALUES (?, ?, ?, ?)'
  ),
  listFeedback: db.prepare('SELECT * FROM feedback ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?'),
  insertSession: db.prepare(
    'INSERT INTO session_index (quiz_title, file_name, started_at, ended_at, player_count) VALUES (?, ?, ?, ?, ?)'
  ),
  listSessions: db.prepare('SELECT * FROM session_index ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?'),
};

// Reads a page of a log table, newest first, optionally filtered by a text that must appear in one of the given columns.
const likeEscape = (text) => String(text).replace(/[\\%_]/g, (c) => `\\${c}`);
function page(table, columns, { limit = 100, offset = 0, q = '' } = {}) {
  const text = String(q || '').trim().slice(0, 100);
  const where = text ? `WHERE ${columns.map((c) => `${c} LIKE @like ESCAPE '\\'`).join(' OR ')}` : '';
  const params = text ? { like: `%${likeEscape(text)}%` } : {};
  const total = db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get(params).n;
  const rows = db.prepare(`SELECT * FROM ${table} ${where} ORDER BY created_at DESC, id DESC LIMIT @limit OFFSET @offset`).all({ ...params, limit, offset });
  return { rows, total };
}

module.exports = {
  db,
  DATA_DIR,
  pageErrors: (opts) => page('error_log', ['message', 'details', 'stack', 'source'], opts),
  pageFeedback: (opts) => page('feedback', ['player_name', 'session_name', 'message'], opts),
  addError({ message, details = null, stack = null, source = null }) {
    stmts.insertError.run(new Date().toISOString(), String(message), details, stack, source);
  },
  listErrors(limit = 100, offset = 0) {
    return stmts.listErrors.all(limit, offset);
  },
  addFeedback({ playerName, sessionName, message }) {
    stmts.insertFeedback.run(new Date().toISOString(), playerName, sessionName, message);
  },
  listFeedback(limit = 100, offset = 0) {
    return stmts.listFeedback.all(limit, offset);
  },
  addSessionIndex({ quizTitle, fileName, startedAt, endedAt, playerCount }) {
    stmts.insertSession.run(quizTitle, fileName, startedAt, endedAt, playerCount);
  },
  listSessions(limit = 100, offset = 0) {
    return stmts.listSessions.all(limit, offset);
  },
};
