// Keeps the live sessions in memory (fast, no disk traffic while people play) and saves the result when a quiz ends.
const EventEmitter = require('events');
const crypto = require('crypto');
const { Session } = require('./session');
const store = require('../quiz/store');
const files = require('../storage/files');
const db = require('../storage/db');
const { logError } = require('../logger');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, easy to read out loud
const CODE_LENGTH = 6;

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

const pad = (n) => String(n).padStart(2, '0');
// 2026-12-19_15-30-05 (server local time). Safe in file names.
function stamp(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

class SessionManager extends EventEmitter {
  constructor({ clock, introMs, maxPlayers = 150, maxActive = 10 } = {}) {
    super();
    this.clock = clock;
    this.introMs = introMs;
    this.maxPlayers = maxPlayers;
    this.maxActive = maxActive;
    this.sessions = new Map(); // code -> session
    this.lastActivity = new Map();
    this.sweeper = null;
  }

  #now() {
    return this.clock ? this.clock.now() : Date.now();
  }

  #newCode() {
    for (let tries = 0; tries < 50; tries++) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
      if (!this.sessions.has(code)) return code;
    }
    throw new Error('Could not create a free session code');
  }

  // <QuizName>_<date>, made unique against saved results and sessions that are still open.
  #newSessionName(title) {
    const base = `${files.sanitizeName(title, 100)}_${stamp(this.#now())}`;
    const taken = (name) => files.exists('sessions', `${name}.txt`) || [...this.sessions.values()].some((s) => s.sessionName === name);
    let name = base;
    for (let n = 2; taken(name); n++) name = `${base}-${n}`;
    return name;
  }

  create(templateName) {
    if (this.sessions.size >= this.maxActive) throw httpError(429, 'جلسات مفتوحة كثيرة. أغلق واحدة أولًا.', 'too_many_sessions');
    const template = store.get(templateName); // 404 when missing, 422 when damaged
    const code = this.#newCode();
    const session = new Session({
      code,
      sessionName: this.#newSessionName(template.title),
      template,
      clock: this.clock,
      introMs: this.introMs,
      maxPlayers: this.maxPlayers,
    });
    this.sessions.set(code, session);
    this.lastActivity.set(code, this.#now());
    session.on('change', () => this.lastActivity.set(code, this.#now()));
    session.on('finished', () => this.#saveResult(session));
    this.emit('created', session);
    return session;
  }

  get(code) {
    return this.sessions.get(String(code || '').trim().toUpperCase()) || null;
  }

  require(code) {
    const s = this.get(code);
    if (!s) throw httpError(404, 'لم يتم العثور على الجلسة.', 'no_session');
    return s;
  }

  list() {
    return [...this.sessions.values()].map((s) => s.summary()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  // Writes data/sessions/<name>.txt and one row in the session index. Safe to call again after a failure.
  #saveResult(session) {
    try {
      const fileName = `${session.sessionName}.txt`;
      if (!session.fileWritten) {
        files.writeText('sessions', fileName, JSON.stringify(session.result(), null, 2));
        session.fileWritten = true;
      }
      if (!session.indexed) {
        db.addSessionIndex({
          quizTitle: session.quiz.title,
          fileName,
          startedAt: new Date(session.startedAt).toISOString(),
          endedAt: new Date(session.endedAt).toISOString(),
          playerCount: session.players.size,
        });
        session.indexed = true;
      }
      session.resultSaved = true;
    } catch (err) {
      session.resultSaved = false;
      logError(err, 'session-result', { session: session.sessionName });
    }
    this.emit('saved', session);
  }

  // Admin closes the session. A quiz that was running is ended first, so its result is saved.
  close(code) {
    const session = this.require(code);
    if (session.phase !== 'lobby' && session.phase !== 'finished') session.end();
    if (session.phase === 'finished' && !session.resultSaved) this.#saveResult(session); // one more try
    this.sessions.delete(session.code);
    this.lastActivity.delete(session.code);
    this.emit('closed', session);
    session.dispose();
    return { saved: session.resultSaved, sessionName: session.sessionName };
  }

  // Removes forgotten sessions: finished ones after 2 hours, never-started ones after 6.
  sweep() {
    const now = this.#now();
    for (const [code, s] of [...this.sessions]) {
      const idle = now - (this.lastActivity.get(code) || now);
      if ((s.phase === 'finished' && idle > 2 * 3600e3) || (s.phase === 'lobby' && idle > 6 * 3600e3)) this.close(code);
    }
  }

  startSweeper() {
    if (this.sweeper) return;
    this.sweeper = setInterval(() => {
      try {
        this.sweep();
      } catch (err) {
        logError(err, 'session-sweep');
      }
    }, 60_000);
    this.sweeper.unref();
  }

  stopSweeper() {
    clearInterval(this.sweeper);
    this.sweeper = null;
  }

  // True for a session that is open now or was saved earlier (used to accept feedback only for real sessions).
  knowsSession(sessionName) {
    if (typeof sessionName !== 'string' || !sessionName) return false;
    if ([...this.sessions.values()].some((s) => s.sessionName === sessionName)) return true;
    try {
      return files.exists('sessions', `${sessionName}.txt`);
    } catch {
      return false;
    }
  }

  // ---------- history (saved sessions)

  history(limit = 100, offset = 0) {
    return db.listSessions(limit, offset).map((r) => ({
      id: r.id,
      quizTitle: r.quiz_title,
      sessionName: r.file_name.replace(/\.txt$/, ''),
      startedAt: r.started_at,
      endedAt: r.ended_at,
      playerCount: r.player_count,
    }));
  }

  readResult(sessionName) {
    const fileName = `${sessionName}.txt`;
    let text;
    try {
      text = files.readText('sessions', fileName);
    } catch (err) {
      if (err.code === 'ENOENT' || err.status === 400) throw httpError(404, 'لم يتم العثور على الجلسة المحفوظة.', 'no_result');
      throw err;
    }
    try {
      return JSON.parse(text);
    } catch {
      throw httpError(422, 'ملف هذه الجلسة تالف ولا يمكن قراءته.', 'damaged');
    }
  }
}

module.exports = { SessionManager, stamp, CODE_ALPHABET, CODE_LENGTH };
