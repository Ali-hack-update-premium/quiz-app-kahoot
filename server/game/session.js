// One live quiz session. Pure logic: no sockets, no files. It keeps everything in memory, uses an injectable clock
// (so tests can run a whole quiz instantly) and tells the outside world about changes through events:
//   'change' (kind)  kind is 'phase' | 'players' | 'answers'
//   'finished'       once, when the quiz ends (the manager saves the result file then)
//
// Flow:   lobby -> start -> [ intro (3 s, question only) -> answering (time limit) -> reveal (correct answers + leaderboard) ] per question -> finished
//         An information slide has no answers: it is just shown ('info') until the admin moves on.
// The admin moves on with next(), goes back with previous(). Server timers are the only authority on time.
const EventEmitter = require('events');
const crypto = require('crypto');
const scoring = require('./scoring');
const { toPlayerQuiz } = require('../quiz/playerView');

class SessionError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
    this.status = 400;
  }
}

const DEFAULTS = { introMs: 3000, maxPlayers: 150, topCount: 10 };
const BIDI_CONTROLS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c]/g; // could be used to disguise names
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const NAME_MAX = 20;

function cleanName(input) {
  if (typeof input !== 'string') return null;
  const name = input.normalize('NFC').replace(BIDI_CONTROLS, '').replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
  const length = Array.from(name).length;
  if (length < 1 || length > NAME_MAX) return null;
  return name;
}

// Only simple, known-safe fields are kept: a hat id, a pattern id and up to two colors.
function cleanAvatar(input) {
  const a = input && typeof input === 'object' ? input : {};
  const hex = (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null);
  return {
    hat: typeof a.hat === 'string' && /^[a-z0-9_-]{1,24}$/.test(a.hat) ? a.hat : 'none',
    pattern: typeof a.pattern === 'string' && /^[a-z0-9_-]{1,24}$/.test(a.pattern) ? a.pattern : 'plain',
    hatColor: hex(a.hatColor),
    hatColor2: hex(a.hatColor2),
  };
}

const randomId = (bytes = 8) => crypto.randomBytes(bytes).toString('hex');

class Session extends EventEmitter {
  // seed: the shuffle of the players' items; saved by the cloud version so every request builds the same order.
  // noEarlyClose: the cloud version loads only the acting player and counts everyone else itself.
  constructor({ code, sessionName, template, clock, introMs = DEFAULTS.introMs, maxPlayers = DEFAULTS.maxPlayers, seed, noEarlyClose = false }) {
    super();
    this.code = code;
    this.sessionName = sessionName;
    this.template = JSON.parse(JSON.stringify(template)); // snapshot: later edits of the quiz do not change a running session
    this.quiz = toPlayerQuiz(this.template, { includeCorrect: true });
    this.seed = seed || crypto.randomBytes(6).toString('hex');
    this.noEarlyClose = noEarlyClose;
    this.playerQuiz = toPlayerQuiz(this.template, { seed: this.seed }); // what players get: no solutions, items shuffled (the same for the whole session)
    this.clock = clock || { now: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) };
    this.introMs = introMs;
    this.maxPlayers = maxPlayers;

    this.phase = 'lobby';
    this.index = -1;
    this.players = new Map(); // id -> player
    this.byToken = new Map();
    this.leftPlayers = [];
    this.revealed = new Set(); // question numbers whose answers have been counted
    this.createdAt = this.clock.now();
    this.startedAt = null;
    this.endedAt = null;
    this.introEndsAt = null;
    this.answerStartedAt = null;
    this.endsAt = null;
    this.introTimer = null;
    this.answerTimer = null;
    this.finishedAnnounced = false;
    this.resultSaved = false; // set by the manager once the result file is on disk
  }

  get questions() {
    return this.quiz.questions;
  }
  get currentQuestion() {
    return this.index >= 0 ? this.questions[this.index] : null;
  }

  // ---------- players

  join({ name, avatar }) {
    if (this.phase === 'finished') throw new SessionError('finished', 'This quiz has ended.');
    const clean = cleanName(name);
    if (!clean) throw new SessionError('invalid_name', `Please enter a name with 1 to ${NAME_MAX} characters.`);
    if (this.players.size >= this.maxPlayers) throw new SessionError('full', 'This quiz is full.');
    const lower = clean.toLocaleLowerCase();
    for (const p of this.players.values()) {
      if (p.name.toLocaleLowerCase() === lower) throw new SessionError('name_taken', 'This name is already taken.');
    }
    const player = {
      id: randomId(8),
      token: crypto.randomBytes(18).toString('base64url'),
      name: clean,
      avatar: cleanAvatar(avatar),
      connected: true,
      joinedAt: this.clock.now(),
      answers: new Map(), // question number -> { selected, at, ms }
    };
    this.players.set(player.id, player);
    this.byToken.set(player.token, player);
    this.emit('change', 'players');
    return player;
  }

  // A player whose connection dropped (phone locked, Wi-Fi hiccup) comes back with the secret token from join.
  resume(token) {
    const player = typeof token === 'string' ? this.byToken.get(token) : null;
    if (!player) throw new SessionError('unknown_player', 'Your place in this quiz could not be found.');
    player.connected = true;
    this.emit('change', 'players');
    return player;
  }

  setConnected(playerId, connected) {
    const p = this.players.get(playerId);
    if (!p || p.connected === connected) return;
    p.connected = connected;
    this.emit('change', 'players');
    if (!connected) this.#closeEarlyIfEveryoneAnswered();
  }

  // Players may change their hat while waiting in the lobby.
  setAvatar(playerId, avatar) {
    const p = this.players.get(playerId);
    if (!p) throw new SessionError('unknown_player', 'Your place in this quiz could not be found.');
    if (this.phase !== 'lobby') throw new SessionError('not_accepting', 'The hat can only be changed before the quiz starts.');
    p.avatar = cleanAvatar(avatar);
    this.emit('change', 'players');
  }

  // Exit button: the player disappears from the leaderboard.
  leave(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    this.players.delete(playerId);
    this.byToken.delete(p.token);
    p.connected = false;
    this.leftPlayers.push(p);
    this.emit('change', 'players');
    this.#closeEarlyIfEveryoneAnswered();
  }

  // ---------- admin controls

  start() {
    if (this.phase !== 'lobby') throw new SessionError('bad_state', 'The quiz has already started.');
    if (this.players.size < 1) throw new SessionError('no_players', 'At least one player must join first.');
    if (this.questions.length < 1) throw new SessionError('no_questions', 'This quiz has no questions.');
    this.startedAt = this.clock.now();
    this.#goTo(0);
  }

  // One step forward: intro -> answering -> reveal -> next question -> ... -> finished.
  next() {
    switch (this.phase) {
      case 'intro':
        this.#startAnswering();
        break;
      case 'answering':
        this.#closeAnswering();
        break;
      case 'reveal':
      case 'info':
        if (this.index + 1 < this.questions.length) this.#goTo(this.index + 1);
        else this.#finish();
        break;
      default:
        throw new SessionError('bad_state', 'Nothing to go forward to.');
    }
  }

  // One question back, showing that question's results. A question that was left unfinished starts again later.
  previous() {
    if (this.phase === 'lobby') throw new SessionError('bad_state', 'Nothing to go back to.');
    if (this.phase === 'finished') {
      const last = Math.max(-1, ...this.revealed);
      if (last < 0) throw new SessionError('bad_state', 'Nothing to go back to.');
      this.#goTo(last);
      return;
    }
    if (this.index === 0) throw new SessionError('at_first', 'This is the first question.');
    this.#goTo(this.index - 1);
  }

  // Ends the quiz now. A question that is being answered still counts.
  end() {
    if (this.phase === 'lobby') throw new SessionError('bad_state', 'The quiz has not started.');
    if (this.phase === 'finished') return;
    if (this.phase === 'answering') this.#closeAnswering();
    this.#finish();
  }

  // Applies the time-driven steps that are due. The cloud version has no timers that survive between requests,
  // so every request calls this first: intro -> answering at introEndsAt, answering -> reveal at endsAt.
  tick() {
    const now = this.clock.now();
    if (this.phase === 'intro' && this.introEndsAt !== null && now >= this.introEndsAt) this.#startAnswering(this.introEndsAt);
    if (this.phase === 'answering' && now >= this.endsAt) this.#closeAnswering();
  }

  // Plain data of everything that is not a player (players and their answers are stored one by one).
  snapshot() {
    return {
      phase: this.phase,
      index: this.index,
      revealed: [...this.revealed].sort((a, b) => a - b),
      createdAt: this.createdAt,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      introEndsAt: this.introEndsAt,
      answerStartedAt: this.answerStartedAt,
      endsAt: this.endsAt,
      finishedAnnounced: this.finishedAnnounced,
      resultSaved: this.resultSaved,
    };
  }

  // The reverse of snapshot(), plus the players: [{ id, token, name, avatar, connected, joinedAt, answers: { "<question>": { selected, at, ms } } }].
  loadState(snap, players = [], leftPlayers = []) {
    this.phase = snap.phase;
    this.index = snap.index;
    this.revealed = new Set(snap.revealed || []);
    this.createdAt = snap.createdAt;
    this.startedAt = snap.startedAt ?? null;
    this.endedAt = snap.endedAt ?? null;
    this.introEndsAt = snap.introEndsAt ?? null;
    this.answerStartedAt = snap.answerStartedAt ?? null;
    this.endsAt = snap.endsAt ?? null;
    this.finishedAnnounced = Boolean(snap.finishedAnnounced);
    this.resultSaved = Boolean(snap.resultSaved);
    const make = (p) => ({ ...p, answers: new Map(Object.entries(p.answers || {}).map(([k, v]) => [Number(k), v])) });
    this.players = new Map(players.map((p) => [p.id, make(p)]));
    this.byToken = new Map([...this.players.values()].map((p) => [p.token, p]));
    this.leftPlayers = leftPlayers.map(make);
  }

  // Stops all timers (used when the session is thrown away).
  dispose() {
    this.#clearTimers();
    this.removeAllListeners();
  }

  // ---------- player actions

  answer(playerId, answerInput) {
    const p = this.players.get(playerId);
    if (!p) throw new SessionError('unknown_player', 'Your place in this quiz could not be found.');
    if (this.phase !== 'answering') throw new SessionError('not_accepting', 'Answers are not open right now.');
    const now = this.clock.now();
    if (now >= this.endsAt) throw new SessionError('too_late', 'Time is up.');
    if (p.answers.has(this.index)) throw new SessionError('already_answered', 'You already answered.');
    const q = this.currentQuestion;
    const checked = scoring.normalizeAnswer(q, answerInput);
    if (checked.error) throw new SessionError(checked.error, checked.message);
    p.answers.set(this.index, { selected: checked.value, at: now, ms: now - this.answerStartedAt }); // "selected" holds the value of any kind of answer (see scoring.js)
    this.emit('change', 'answers');
    this.#closeEarlyIfEveryoneAnswered();
  }

  // ---------- internals

  #clearTimers() {
    if (this.introTimer) this.clock.clearTimeout(this.introTimer);
    if (this.answerTimer) this.clock.clearTimeout(this.answerTimer);
    this.introTimer = null;
    this.answerTimer = null;
  }

  #goTo(i) {
    this.#clearTimers();
    this.index = i;
    this.endsAt = null;
    if (this.questions[i].type === 'info') {
      this.phase = 'info'; // nothing to answer: shown until the admin moves on
      this.revealed.add(i);
    } else if (this.revealed.has(i)) {
      this.phase = 'reveal';
    } else {
      for (const p of this.players.values()) p.answers.delete(i); // starting (again) from scratch
      this.phase = 'intro';
      this.introEndsAt = this.clock.now() + this.introMs;
      this.introTimer = this.clock.setTimeout(() => this.#startAnswering(), this.introMs);
    }
    this.emit('change', 'phase');
  }

  #startAnswering(at) {
    if (this.phase !== 'intro') return;
    this.#clearTimers();
    const limitMs = this.currentQuestion.timeLimitSec * 1000;
    this.phase = 'answering';
    this.answerStartedAt = at === undefined ? this.clock.now() : at;
    this.endsAt = this.answerStartedAt + limitMs;
    this.answerTimer = this.clock.setTimeout(() => this.#closeAnswering(), limitMs);
    this.emit('change', 'phase');
  }

  #closeAnswering() {
    if (this.phase !== 'answering') return;
    this.#clearTimers();
    this.revealed.add(this.index);
    this.phase = 'reveal';
    this.emit('change', 'phase');
  }

  #closeEarlyIfEveryoneAnswered() {
    if (this.phase !== 'answering' || this.noEarlyClose) return;
    const present = [...this.players.values()].filter((p) => p.connected);
    if (present.length > 0 && present.every((p) => p.answers.has(this.index))) this.#closeAnswering();
  }

  #finish() {
    this.#clearTimers();
    this.phase = 'finished';
    if (!this.endedAt) this.endedAt = this.clock.now();
    this.emit('change', 'phase');
    if (!this.finishedAnnounced) {
      this.finishedAnnounced = true;
      this.emit('finished');
    }
  }

  // Points of one answer, including the speed part of the weight when the quiz uses it.
  #points(q, answer) {
    return scoring.questionPoints(q, answer.selected, answer.ms, this.template.timeWeight || 0);
  }

  // ---------- standings

  // Points of every player counting only questions that were revealed, up to and including question `through`.
  #pointsThrough(through) {
    const out = new Map();
    for (const p of this.players.values()) {
      let sum = 0;
      for (const k of this.revealed) {
        if (k > through) continue;
        const a = p.answers.get(k);
        if (a) sum += this.#points(this.questions[k], a);
      }
      out.set(p.id, sum);
    }
    return out;
  }

  #standingIndex() {
    if (this.phase === 'finished') return Infinity;
    if (this.phase === 'reveal' || this.phase === 'info') return this.index;
    if (this.phase === 'intro' || this.phase === 'answering') return this.index - 1;
    return -1;
  }

  // Everyone, best first. prevRank is the rank before the question that was just revealed (for the movement animation).
  #ranking() {
    const through = this.#standingIndex();
    const points = this.#pointsThrough(through);
    const ranks = scoring.rankPlayers([...points].map(([id, pts]) => ({ id, points: pts })));
    let prevRanks = null;
    if (this.phase === 'reveal') {
      const before = this.#pointsThrough(this.index - 1);
      prevRanks = scoring.rankPlayers([...before].map(([id, pts]) => ({ id, points: pts })));
    }
    return [...this.players.values()]
      .map((p) => ({
        p,
        rank: ranks.get(p.id),
        prevRank: prevRanks ? prevRanks.get(p.id) : null,
        ...scoring.summarize(points.get(p.id), this.questions),
      }))
      .sort((a, b) => a.rank - b.rank || a.p.joinedAt - b.p.joinedAt);
  }

  #row(r, { forAdmin = false, meId = null } = {}) {
    return {
      ...(forAdmin ? { id: r.p.id } : {}),
      rank: r.rank,
      prevRank: r.prevRank,
      name: r.p.name,
      avatar: r.p.avatar,
      points: r.points,
      percent: r.percent,
      connected: r.p.connected,
      ...(forAdmin ? {} : { isMe: r.p.id === meId }),
    };
  }

  // ---------- views

  #common() {
    const n = this.questions.length;
    return {
      code: this.code,
      sessionName: this.sessionName,
      phase: this.phase,
      serverNow: this.clock.now(),
      quiz: { title: this.quiz.title, language: this.quiz.language, dir: this.quiz.dir, background: this.quiz.background, questionCount: n, timeWeight: this.template.timeWeight || 0 },
      playerCount: this.players.size,
      timing: { introEndsAt: this.phase === 'intro' ? this.introEndsAt : null, endsAt: this.phase === 'answering' ? this.endsAt : null },
    };
  }

  #questionView(forAdmin) {
    const q = this.currentQuestion;
    if (!q || this.phase === 'lobby' || this.phase === 'finished') return null;
    const shown = this.playerQuiz.questions[this.index]; // shuffled, no solutions: what players see, and what the big screen shows too
    const src = forAdmin ? q : shown;
    const showContent = this.phase !== 'intro' || forAdmin;
    const data = {};
    for (const key of ['number', 'items', 'left', 'right', 'parts', 'blankCount', 'bank']) if (shown[key] !== undefined) data[key] = shown[key];
    return {
      index: this.index,
      id: q.id,
      type: q.type,
      text: q.text,
      image: q.image,
      video: q.video,
      multiple: q.multiple,
      timeLimitSec: q.timeLimitSec,
      weight: q.weight,
      answers: showContent ? src.answers.map((a) => ({ id: a.id, text: a.text, ...(a.image ? { image: a.image } : {}), ...(forAdmin ? { correct: a.correct } : {}) })) : null,
      data: showContent ? data : null,
      ...(forAdmin ? { detail: this.#reportDetail(q, null) } : {}),
    };
  }

  // Numbers about how everybody answered (the admin also sees the most common typed answers).
  #stats(q, forAdmin) {
    const all = [...this.players.values()].map((p) => p.answers.get(this.index)).filter(Boolean);
    const fractions = all.map((a) => scoring.fractionCorrect(q, a.selected));
    const perfect = fractions.filter((f) => f >= 1).length;
    if (q.type === 'text') {
      const stats = { correct: perfect, wrong: all.length - perfect };
      if (forAdmin) {
        const seen = new Map();
        for (const a of all) {
          const k = scoring.normText(a.selected);
          const e = seen.get(k) || { text: a.selected, count: 0 };
          e.count += 1;
          seen.set(k, e);
        }
        stats.top = [...seen.values()].sort((x, y) => y.count - x.count).slice(0, 5);
      }
      return stats;
    }
    if (q.type === 'number') {
      const values = all.map((a) => a.selected);
      return { correct: perfect, wrong: all.length - perfect, average: values.length ? Math.round((values.reduce((x, y) => x + y, 0) / values.length) * 100) / 100 : null };
    }
    if (q.type === 'order' || q.type === 'match' || q.type === 'fill') {
      return { perfect, answered: all.length, averagePercent: all.length ? Math.round((fractions.reduce((x, y) => x + y, 0) / all.length) * 100) : null };
    }
    return null;
  }

  #revealView(player, forAdmin = !player) {
    if (this.phase !== 'reveal') return null;
    const q = this.currentQuestion;
    const choice = scoring.isChoice(q);
    const counts = Object.fromEntries(q.answers.map((a) => [a.id, 0]));
    let answered = 0;
    for (const p of this.players.values()) {
      const a = p.answers.get(this.index);
      if (!a) continue;
      answered += 1;
      if (choice) a.selected.forEach((id) => (counts[id] += 1));
    }
    const view = { correctIds: q.answers.filter((a) => a.correct).map((a) => a.id), counts, answered, detail: this.#reportDetail(q, player ? (player.answers.get(this.index) || {}).selected ?? null : null), stats: this.#stats(q, forAdmin) };
    if (player) {
      const mine = player.answers.get(this.index);
      view.myAnswered = Boolean(mine);
      view.mySelected = mine ? mine.selected : choice ? [] : null; // for choice questions: answer ids; otherwise what the player typed, picked or arranged
      view.myFraction = mine ? scoring.fractionCorrect(q, mine.selected) : 0;
      view.myPoints = mine ? Math.round(this.#points(q, mine) * 100) / 100 : 0;
    }
    return view;
  }

  playerState(playerId) {
    const player = this.players.get(playerId);
    if (!player) throw new SessionError('unknown_player', 'Your place in this quiz could not be found.');
    const rows = this.#ranking();
    const mine = rows.find((r) => r.p.id === playerId);
    const myAnswer = this.phase === 'answering' || this.phase === 'reveal' ? player.answers.get(this.index) : null;
    return {
      ...this.#common(),
      me: { name: player.name, avatar: player.avatar, rank: mine.rank, prevRank: mine.prevRank, points: mine.points, percent: mine.percent },
      question: this.#questionView(false),
      myAnswer: myAnswer ? { selected: myAnswer.selected } : null,
      reveal: this.#revealView(player),
      leaderboard: {
        top: rows.slice(0, DEFAULTS.topCount).map((r) => this.#row(r, { meId: playerId })),
        me: this.#row(mine, { meId: playerId }),
        total: rows.length,
      },
    };
  }

  // The player's own take-home report: every question, what they picked, the right answers and their score.
  // Only available once the quiz has finished, so it cannot be used to peek at answers during play.
  playerReport(playerId) {
    const player = this.players.get(playerId);
    if (!player) throw new SessionError('unknown_player', 'Your place in this quiz could not be found.');
    if (this.phase !== 'finished') throw new SessionError('not_finished', 'The report is available when the quiz has ended.');
    const mine = this.#ranking().find((r) => r.p.id === playerId);
    return {
      version: 1,
      sessionName: this.sessionName,
      quiz: { title: this.quiz.title, language: this.quiz.language, dir: this.quiz.dir },
      endedAt: new Date(this.endedAt).toISOString(),
      player: { name: player.name, rank: mine.rank, playerCount: this.players.size, points: mine.points, maxPoints: mine.maxPoints, percent: mine.percent },
      questions: this.questions.map((q, k) => {
        const a = player.answers.get(k);
        const played = this.revealed.has(k);
        const value = a ? a.selected : null;
        const selected = a && scoring.isChoice(q) ? a.selected : [];
        return {
          number: k + 1,
          type: q.type,
          text: q.type === 'fill' ? q.text.replace(/\[\[\d{1,2}\]\]/g, '_____') : q.text,
          multiple: q.multiple,
          hasVideo: Boolean(q.video),
          weight: q.weight,
          played,
          answered: Boolean(a),
          fraction: a && played ? scoring.fractionCorrect(q, value) : 0,
          points: a && played ? Math.round(this.#points(q, a) * 100) / 100 : 0,
          detail: this.#reportDetail(q, value),
          answers: q.answers.map((x) => ({ id: x.id, text: x.text, correct: x.correct, selected: selected.includes(x.id) })),
        };
      }),
    };
  }

  #reportDetail(q, value) {
    return scoring.detail(q, value);
  }

  adminState() {
    const rows = this.#ranking();
    const answered = [...this.players.values()].filter((p) => p.answers.has(this.index)).length;
    return {
      ...this.#common(),
      players: rows.map((r) => ({ ...this.#row(r, { forAdmin: true }), answered: this.phase === 'answering' || this.phase === 'reveal' ? r.p.answers.has(this.index) : false })),
      answeredCount: this.phase === 'answering' || this.phase === 'reveal' ? answered : 0,
      question: this.#questionView(true),
      reveal: this.#revealView(null),
      createdAt: new Date(this.createdAt).toISOString(),
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      canStart: this.phase === 'lobby' && this.players.size >= 1,
      canNext: ['intro', 'answering', 'reveal', 'info'].includes(this.phase),
      canPrevious: (this.phase === 'finished' && this.revealed.size > 0) || (['intro', 'answering', 'reveal', 'info'].includes(this.phase) && this.index > 0),
      isLast: this.index === this.questions.length - 1,
      resultSaved: this.resultSaved,
    };
  }

  summary() {
    return {
      code: this.code,
      sessionName: this.sessionName,
      quizTitle: this.quiz.title,
      phase: this.phase,
      playerCount: this.players.size,
      createdAt: new Date(this.createdAt).toISOString(),
    };
  }

  // Everything that is saved to the result file when the quiz ends.
  result() {
    const rows = this.#ranking();
    const playerRecord = (p, ranking) => ({
      name: p.name,
      avatar: p.avatar,
      ...(ranking ? { rank: ranking.rank, points: ranking.points, maxPoints: ranking.maxPoints, percent: ranking.percent } : {}),
      answers: this.questions.map((q, k) => {
        const a = p.answers.get(k);
        const counted = this.revealed.has(k);
        return {
          questionId: q.id,
          answered: Boolean(a),
          selected: a ? a.selected : [],
          counted,
          fraction: a && counted ? scoring.fractionCorrect(q, a.selected) : 0,
          points: a && counted ? Math.round(this.#points(q, a) * 100) / 100 : 0,
          timeMs: a ? a.ms : null,
        };
      }),
    });
    return {
      version: 1,
      sessionName: this.sessionName,
      quizTitle: this.quiz.title,
      language: this.quiz.language,
      startedAt: this.startedAt ? new Date(this.startedAt).toISOString() : null,
      endedAt: this.endedAt ? new Date(this.endedAt).toISOString() : null,
      quiz: this.template,
      players: rows.map((r) => playerRecord(r.p, r)),
      leftPlayers: this.leftPlayers.map((p) => playerRecord(p, null)),
    };
  }
}

module.exports = { Session, SessionError, cleanName, cleanAvatar, DEFAULTS };
