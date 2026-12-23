// The live quiz on top of Supabase. The Worker forgets everything between requests, so every request loads the
// session from the database, lets the shared game engine (server/game/session.js) do the work, and saves what changed.
//
//   sessions   one row per open session: the quiz copy, the phase / question number / timestamps ("state") and "rev",
//              a random text that changes whenever players need a fresh picture (phase changes, joins in the lobby)
//   players    one row per player; seen_at is the last time their phone asked for news (that is "connected")
//   answers    one row per player and question; inserted once, so 150 phones answering at the same time do not collide
//   results    the finished sessions
const db = require('./supabase');
const templates = require('./templates');
const { Session, SessionError } = require('../../server/game/session');
const { sanitizeName } = require('../../server/storage/names');
const { settings, HttpError, randomHex, randomCode, stamp } = require('./util');

const PRESENCE_MS = 20_000; // a phone that asked for news within this time counts as connected
const PING_EVERY_MS = 4_000; // ...and the presence is refreshed at most this often per player
const MAX_ACTIVE = 10;

const clock = { now: () => Date.now(), setTimeout: () => 0, clearTimeout: () => {} }; // timers do not survive between requests; Session.tick() replaces them
const eq = (v) => `eq.${v}`;
const maxPlayers = () => settings().MAX_PLAYERS || 150;

// ---------- rows <-> Session

function playerFrom(row, answers = {}) {
  return {
    id: row.id,
    token: row.token,
    name: row.name,
    avatar: row.avatar || {},
    connected: !row.left_quiz && Date.now() - row.seen_at < PRESENCE_MS,
    joinedAt: Number(row.joined_at),
    answers,
  };
}

function buildSession(row, { players = [], left = [], noEarlyClose = false } = {}) {
  const session = new Session({ code: row.code, sessionName: row.session_name, template: row.template, clock, seed: row.seed, maxPlayers: maxPlayers(), noEarlyClose });
  session.loadState(row.state, players, left);
  return session;
}

async function getRow(code, select) {
  const rows = await db.select('sessions', { code: eq(String(code || '').trim().toUpperCase()), ...(select ? { select } : {}) });
  if (!rows.length) throw new HttpError(404, 'Session not found.', 'no_session');
  return rows[0];
}

// Everything: the session, every player, every answer.
async function loadFull(code) {
  const row = await getRow(code);
  const [playerRows, answerRows] = await Promise.all([db.selectAll('players', { code: eq(row.code), order: 'joined_at.asc' }), db.selectAll('answers', { code: eq(row.code) })]);
  const byPlayer = new Map();
  for (const a of answerRows) {
    if (!byPlayer.has(a.player_id)) byPlayer.set(a.player_id, {});
    byPlayer.get(a.player_id)[a.qidx] = { selected: a.value, at: Number(a.at), ms: a.ms };
  }
  const make = (r) => playerFrom(r, byPlayer.get(r.id) || {});
  const session = buildSession(row, { players: playerRows.filter((r) => !r.left_quiz).map(make), left: playerRows.filter((r) => r.left_quiz).map(make) });
  return { row, session };
}

// ---------- saving what changed

const newRev = () => randomHex(6);
const stateOf = (session) => JSON.stringify(session.snapshot());

// "<player>:<question>" of every stored answer. Players who left are included: leaving moves a player to
// session.leftPlayers, and that must not look like their answers were dropped.
const everyone = (session) => [...session.players.values(), ...session.leftPlayers];
const answerKeys = (session) => new Set(everyone(session).flatMap((p) => [...p.answers.keys()].map((q) => `${p.id}:${q}`)));

// Remember how things looked, run the action, then write the differences.
function track(row, session) {
  return {
    state: stateOf(session),
    rev: row.rev,
    players: new Map([...session.players.values()].map((p) => [p.id, JSON.stringify(p.avatar)])),
    left: new Set(session.leftPlayers.map((p) => p.id)),
    answers: answerKeys(session),
  };
}

async function persist(row, session, before, { bump = false } = {}) {
  const code = row.code;
  let changed = bump;
  // answers: new ones are inserted, ones dropped by "start this question again" are deleted
  const now = answerKeys(session);
  const inserts = [];
  for (const p of session.players.values()) {
    for (const [q, a] of p.answers) {
      const k = `${p.id}:${q}`;
      if (!before.answers.has(k)) inserts.push({ code, player_id: p.id, qidx: q, value: a.selected, at: a.at, ms: a.ms });
    }
  }
  if (inserts.length) await db.insert('answers', inserts, { ignoreDuplicates: true, onConflict: 'code,player_id,qidx' });
  const dropped = new Set([...before.answers].filter((k) => !now.has(k)).map((k) => Number(k.split(':')[1])));
  for (const q of dropped) await db.remove('answers', { code: eq(code), qidx: eq(q) });

  // players: new ones, changed hats, those who left
  for (const p of session.players.values()) {
    if (!before.players.has(p.id)) {
      await db.insert('players', [{ id: p.id, code, token: p.token, name: p.name, name_key: p.name.toLocaleLowerCase(), avatar: p.avatar, joined_at: p.joinedAt, seen_at: Date.now(), left_quiz: false }]);
      changed = true;
    } else if (before.players.get(p.id) !== JSON.stringify(p.avatar)) {
      await db.update('players', { id: eq(p.id) }, { avatar: p.avatar });
      changed = true;
    }
  }
  for (const p of session.leftPlayers) {
    if (!before.left.has(p.id)) {
      await db.update('players', { id: eq(p.id) }, { left_quiz: true });
      changed = true;
    }
  }

  const stateNow = stateOf(session);
  if (stateNow !== before.state) changed = true;
  if (!changed) return row;
  // The state is replaced only if nobody changed it meanwhile (two phones asking at the same moment).
  const rev = newRev();
  const updated = await db.update('sessions', { code: eq(code), rev: eq(before.rev) }, { state: JSON.parse(stateNow), rev });
  if (!updated.length) throw new HttpError(409, 'The quiz changed at the same time. Try again.', 'conflict');
  return updated[0];
}

// Time-driven steps (intro over, time limit over) that are due. Saved right away.
async function advance(code) {
  const { row, session } = await loadFull(code);
  const before = track(row, session);
  session.tick();
  const saved = await persist(row, session, before).catch((err) => {
    if (err.code === 'conflict') return null; // somebody else did the same step: fine
    throw err;
  });
  if (!saved) return loadFull(code);
  await finishIfNeeded(saved, session);
  return { row: saved, session };
}

const isDue = (state, now = Date.now()) => (state.phase === 'intro' && state.introEndsAt !== null && now >= state.introEndsAt) || (state.phase === 'answering' && now >= state.endsAt);

// ---------- results of finished sessions

async function finishIfNeeded(row, session) {
  if (session.phase !== 'finished' || session.resultSaved) return;
  const result = session.result();
  try {
    await db.upsert('results', [{ name: session.sessionName, quiz_title: session.quiz.title, started_at: result.startedAt, ended_at: result.endedAt, player_count: session.players.size, data: result }], { onConflict: 'name' });
    session.resultSaved = true;
    await db.update('sessions', { code: eq(row.code) }, { state: session.snapshot() });
  } catch (err) {
    await logError(err, 'session-result', { session: session.sessionName });
  }
}

async function logError(err, source = 'worker', extra) {
  try {
    await db.insert('error_log', [{ source, message: String((err && err.message) || err), details: extra === undefined ? null : typeof extra === 'string' ? extra : JSON.stringify(extra), stack: (err && err.stack) || null }]);
  } catch {
    console.error('could not write the error log', err && err.message);
  }
}

// ---------- sessions (admin)

async function newSessionName(title) {
  const base = `${sanitizeName(title, 100)}_${stamp(Date.now())}`;
  const taken = async (name) => (await db.count('results', { name: eq(name) })) + (await db.count('sessions', { session_name: eq(name) })) > 0;
  let name = base;
  for (let n = 2; await taken(name); n++) name = `${base}-${n}`;
  return name;
}

async function createSession(templateName) {
  const template = await templates.get(templateName);
  await sweepOld();
  if ((await db.count('sessions')) >= MAX_ACTIVE) throw new HttpError(429, 'Too many open sessions. Close one first.', 'too_many_sessions');
  const sessionName = await newSessionName(template.title);
  for (let tries = 0; tries < 20; tries++) {
    const code = randomCode(6);
    const probe = new Session({ code, sessionName, template, clock, maxPlayers: maxPlayers() });
    const rows = await db
      .insert('sessions', [{ code, session_name: sessionName, template, seed: probe.seed, state: probe.snapshot(), rev: newRev() }])
      .catch((err) => (err.pg === '23505' ? [] : Promise.reject(err)));
    if (rows.length) return rows[0];
  }
  throw new HttpError(500, 'Could not create a free session code');
}

// Sessions nobody touched for a day (the Node version closes idle ones too).
async function sweepOld() {
  const cutoff = new Date(Date.now() - 24 * 3600e3).toISOString();
  const old = await db.select('sessions', { created_at: `lt.${cutoff}`, select: 'code' });
  for (const { code } of old) await dropSession(code);
}

async function dropSession(code) {
  await db.remove('answers', { code: eq(code) });
  await db.remove('players', { code: eq(code) });
  await db.remove('sessions', { code: eq(code) });
}

async function listSessions(joinUrlOf) {
  const [rows, players] = await Promise.all([db.selectAll('sessions', { select: 'code,session_name,template,state,created_at', order: 'created_at.desc' }), db.selectAll('players', { select: 'code,left_quiz' })]);
  const counts = new Map();
  for (const p of players) if (!p.left_quiz) counts.set(p.code, (counts.get(p.code) || 0) + 1);
  return rows.map((r) => ({ code: r.code, sessionName: r.session_name, quizTitle: r.template.title, phase: r.state.phase, playerCount: counts.get(r.code) || 0, createdAt: new Date(r.created_at).toISOString(), joinUrl: joinUrlOf(r.code) }));
}

async function adminView(code, joinUrlOf) {
  const { session } = await advance(code);
  return { ...session.adminState(), joinUrl: joinUrlOf(session.code) };
}

async function adminAction(code, action, joinUrlOf) {
  if (!['start', 'next', 'previous', 'end'].includes(action)) throw new HttpError(404, 'Unknown action.');
  const { row, session } = await advance(code);
  const before = track(row, session);
  session[action]();
  const saved = await persist(row, session, before, { bump: true });
  await finishIfNeeded(saved, session);
  return { ...session.adminState(), joinUrl: joinUrlOf(session.code) };
}

async function closeSession(code) {
  const { row, session } = await advance(code);
  if (session.phase !== 'lobby' && session.phase !== 'finished') session.end();
  await finishIfNeeded(row, session);
  const out = { saved: session.phase === 'lobby' ? false : session.resultSaved, sessionName: session.sessionName };
  await dropSession(row.code);
  return out;
}

async function history(limit, offset) {
  const rows = await db.select('results', { select: 'name,quiz_title,started_at,ended_at,player_count', order: 'started_at.desc', limit, offset });
  return rows.map((r, i) => ({ id: offset + i + 1, quizTitle: r.quiz_title, sessionName: r.name, startedAt: r.started_at, endedAt: r.ended_at, playerCount: r.player_count }));
}

async function readResult(name) {
  const rows = await db.select('results', { name: eq(name), select: 'data' });
  if (!rows.length) throw new HttpError(404, 'Saved session not found.', 'no_result');
  return rows[0].data;
}

async function knowsSession(sessionName) {
  if (typeof sessionName !== 'string' || !sessionName) return false;
  return (await db.count('sessions', { session_name: eq(sessionName) })) + (await db.count('results', { name: eq(sessionName) })) > 0;
}

// ---------- players

// The state may have been built a few seconds ago (shared by many phones); the clock in it must be now.
const fresh = (state) => ({ ...state, serverNow: Date.now() });

const publicInfo = async (code) => {
  const { session } = await advance(code).catch((err) => {
    throw err;
  });
  return { code: session.code, title: session.quiz.title, language: session.quiz.language, dir: session.quiz.dir, background: session.quiz.background, joinable: session.phase !== 'finished', phase: session.phase };
};

async function findPlayer(code, token) {
  const rows = await db.select('players', { code: eq(code), token: eq(token) });
  if (!rows.length || rows[0].left_quiz) throw new SessionError('unknown_player', 'Your place in this quiz could not be found.');
  return rows[0];
}

async function join(code, { name, avatar }) {
  const { row, session } = await advance(code);
  const before = track(row, session);
  let player;
  try {
    player = session.join({ name, avatar });
  } catch (err) {
    throw err;
  }
  let saved;
  try {
    saved = await persist(row, session, before, { bump: session.phase === 'lobby' });
  } catch (err) {
    if (err.pg === '23505') throw new SessionError('name_taken', 'This name is already taken.'); // two phones chose the same name at once
    throw err;
  }
  return { token: player.token, rev: saved.rev, state: fresh(session.playerState(player.id)) };
}

async function resume(code, token) {
  const { session } = await advance(code);
  const p = await findPlayer(session.code, token);
  await db.update('players', { id: eq(p.id) }, { seen_at: Date.now() });
  const full = await loadFull(code);
  return { token, rev: full.row.rev, state: fresh(full.session.playerState(p.id)) };
}

// A phone sends its answer: only the session row and this one player are needed. Everyone else is counted in the database.
async function answer(code, token, value) {
  const row0 = await getRow(code);
  if (isDue(row0.state)) await advance(code);
  const row = isDue(row0.state) ? await getRow(code) : row0;
  const p = await findPlayer(row.code, token);
  const session = buildSession(row, { players: [playerFrom(p)], noEarlyClose: true });
  session.answer(p.id, value); // throws SessionError: not_accepting, too_late, empty_selection, ...
  const index = session.index;
  const a = session.players.get(p.id).answers.get(index);
  const inserted = await db.insert('answers', [{ code: row.code, player_id: p.id, qidx: index, value: a.selected, at: a.at, ms: a.ms }], { ignoreDuplicates: true, onConflict: 'code,player_id,qidx' });
  if (!inserted.length) throw new SessionError('already_answered', 'You already answered.');
  await closeIfEveryoneAnswered(row.code, index);
  return { myAnswer: { selected: a.selected } };
}

// Everybody who is connected has answered: show the results now instead of waiting for the time to run out.
async function closeIfEveryoneAnswered(code, index) {
  const present = await db.count('players', { code: eq(code), left_quiz: 'eq.false', seen_at: `gte.${Date.now() - PRESENCE_MS}` });
  const answered = await db.count('answers', { code: eq(code), qidx: eq(index) });
  if (present === 0 || answered < present) return;
  const [presentRows, answerRows] = await Promise.all([
    db.selectAll('players', { code: eq(code), left_quiz: 'eq.false', seen_at: `gte.${Date.now() - PRESENCE_MS}`, select: 'id' }),
    db.selectAll('answers', { code: eq(code), qidx: eq(index), select: 'player_id' }),
  ]);
  const done = new Set(answerRows.map((r) => r.player_id));
  if (!presentRows.every((r) => done.has(r.id))) return;
  const { row, session } = await loadFull(code);
  if (session.phase !== 'answering' || session.index !== index) return;
  const before = track(row, session);
  session.next(); // answering -> reveal
  await persist(row, session, before, { bump: true }).catch((err) => {
    if (err.code !== 'conflict') throw err;
  });
}

async function setAvatar(code, token, avatar) {
  const { row, session } = await advance(code);
  const p = await findPlayer(row.code, token);
  const full = (await loadFull(code)).session;
  const before = track(row, full);
  full.setAvatar(p.id, avatar);
  await persist(row, full, before);
  return { state: fresh(full.playerState(p.id)) };
}

async function leave(code, token) {
  const { row, session } = await loadFull(code);
  const p = session.byToken.get(token);
  if (!p) return;
  const before = track(row, session);
  session.leave(p.id);
  const saved = await persist(row, session, before, { bump: true });
  await finishIfNeeded(saved, session);
}

async function report(code, token) {
  const { session } = await loadFull(code);
  const p = session.byToken.get(token);
  if (!p) throw new SessionError('unknown_player', 'Your place in this quiz could not be found.');
  return session.playerReport(p.id);
}

// ---------- the phones asking for news

const cache = new Map(); // "code|rev" -> { at, session }   (shared by all the phones asking in the same moment)
async function sessionFor(code, rev) {
  const key = `${code}|${rev}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 4000) return hit.session;
  const { session } = await loadFull(code);
  cache.set(key, { at: Date.now(), session });
  for (const [k, v] of cache) if (Date.now() - v.at > 15000) cache.delete(k);
  return session;
}

// { changed: false } when nothing new, { changed: true, rev, state } otherwise, { closed: true } when the session is gone.
async function pollPlayer(code, token, clientRev, ping) {
  let rows = await db.select('sessions', { code: eq(String(code).toUpperCase()), select: 'code,rev,state' });
  if (!rows.length) return { closed: true };
  if (isDue(rows[0].state)) {
    await advance(rows[0].code);
    rows = await db.select('sessions', { code: eq(rows[0].code), select: 'code,rev,state' });
    if (!rows.length) return { closed: true };
  }
  const { rev } = rows[0];
  if (ping) {
    const seen = await db.update('players', { token: eq(token), left_quiz: 'eq.false', seen_at: `lt.${Date.now() - PING_EVERY_MS}` }, { seen_at: Date.now() });
    if (!seen.length && !(await db.count('players', { token: eq(token), left_quiz: 'eq.false' }))) return { closed: true, reason: 'removed' };
  }
  if (rev === clientRev) return { changed: false, serverNow: Date.now() };
  let session = await sessionFor(rows[0].code, rev);
  let p = session.byToken.get(token);
  if (!p) {
    cache.delete(`${rows[0].code}|${rev}`);
    session = await sessionFor(rows[0].code, rev);
    p = session.byToken.get(token);
    if (!p) return { closed: true, reason: 'removed' };
  }
  return { changed: true, rev, state: fresh(session.playerState(p.id)) };
}

async function pollAdmin(code, joinUrlOf) {
  return adminView(code, joinUrlOf);
}

module.exports = {
  createSession, listSessions, adminView, adminAction, closeSession, history, readResult, knowsSession, publicInfo,
  join, resume, answer, setAvatar, leave, report, pollPlayer, pollAdmin, logError, PRESENCE_MS, SessionError,
};
