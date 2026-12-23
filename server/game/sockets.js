// Real-time layer. Players use the /play namespace, the admin screen uses /admin (already protected in index.js).
//
// Player events (client -> server), each answered through the acknowledgement callback:
//   join   { code, name, avatar }   -> { ok, token, state } | { ok:false, error, message }
//   resume { code, token }          -> same; used after a dropped connection or page reload
//   answer { answerIds: [..] }      -> { ok, state } | { ok:false, error }   (choice questions)
//   answer { answer: <value> }      -> same, for typed text, a number, an order (list of ids), matches (object) or blanks (list of texts)
//   avatar { avatar }               -> { ok, state }  (lobby only)
//   report {}                       -> { ok, report, sig } | { ok:false, error:'not_finished' }   (own questions, answers, right answers, score; for the PDF)
//   leave  {}                       -> { ok }          (the Exit button: removes the player from the leaderboard)
// Server -> player: 'state' (the whole player view whenever something changed for them), 'closed' (admin closed the session).
// Admin: 'watch' { code } -> { ok, state }; server pushes 'state' (admin view) and 'sessions' (list).
const { SessionError } = require('./session');
const { createLimiter } = require('../ratelimit');
const { clientIp } = require('../network');
const { logError } = require('../logger');
const { sign } = require('../report/sign');

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Whatever arrives is cut down to a sane size before the session looks at it (the session checks the content).
function limitAnswer(answer) {
  if (typeof answer === 'string') return answer.slice(0, 1000);
  if (Array.isArray(answer)) return answer.slice(0, 20).map((x) => (typeof x === 'string' ? x.slice(0, 1000) : x));
  if (isPlainObject(answer)) return Object.fromEntries(Object.entries(answer).slice(0, 20).map(([k, v]) => [k.slice(0, 60), typeof v === 'string' ? v.slice(0, 60) : v]));
  return answer;
}
const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : '');

function attachSockets({ io, manager, throttleMs = 150, joinLimit = 300 }) {
  const play = io.of('/play');
  const admin = io.of('/admin');
  const joinLimiter = createLimiter({ max: joinLimit, windowMs: 60_000 }); // join/resume attempts per address; phones may share one
  const sockets = new Map(); // `${code}:${playerId}` -> socket
  const pending = new Map(); // throttled broadcasts

  const keyOf = (code, playerId) => `${code}:${playerId}`;
  const adminRoom = (code) => `admin:${code}`;

  function throttled(key, fn) {
    if (pending.has(key)) return;
    pending.set(
      key,
      setTimeout(() => {
        pending.delete(key);
        try {
          fn();
        } catch (err) {
          logError(err, 'socket:broadcast');
        }
      }, throttleMs)
    );
  }

  function pushToPlayers(session) {
    for (const player of session.players.values()) {
      const sock = sockets.get(keyOf(session.code, player.id));
      if (sock) sock.emit('state', session.playerState(player.id));
    }
  }
  function pushToAdmins(session) {
    admin.to(adminRoom(session.code)).emit('state', { ...session.adminState() });
  }

  const watched = new WeakSet();
  function watch(session) {
    if (watched.has(session)) return;
    watched.add(session);
    session.on('change', (kind) => {
      if (kind === 'phase') {
        pushToPlayers(session);
        pushToAdmins(session);
      } else if (kind === 'players') {
        throttled(`admin:${session.code}`, () => pushToAdmins(session));
        if (session.phase === 'lobby') throttled(`players:${session.code}`, () => pushToPlayers(session));
      } else if (kind === 'answers') {
        throttled(`admin:${session.code}`, () => pushToAdmins(session));
      }
    });
  }
  manager.on('created', (s) => {
    watch(s);
    admin.emit('sessions', manager.list());
  });
  manager.on('saved', (s) => admin.to(adminRoom(s.code)).emit('state', s.adminState()));
  manager.on('closed', (s) => {
    for (const player of [...s.players.values(), ...s.leftPlayers]) {
      const sock = sockets.get(keyOf(s.code, player.id));
      if (sock) {
        sock.emit('closed', { reason: 'closed' });
        sock.data.detached = true;
        sock.disconnect(true);
        sockets.delete(keyOf(s.code, player.id));
      }
    }
    admin.to(adminRoom(s.code)).emit('closed', { code: s.code });
    admin.emit('sessions', manager.list());
  });

  // ---------- players

  play.on('connection', (socket) => {
    socket.data = { session: null, playerId: null, detached: false, burst: { t: 0, n: 0 } };
    const ip = clientIp(socket.request);

    const fail = (ack, err) => {
      if (typeof ack !== 'function') return;
      if (err instanceof SessionError) ack({ ok: false, error: err.code, message: err.message });
      else {
        logError(err, 'socket:play');
        ack({ ok: false, error: 'server_error', message: 'حدث خطأ ما.' });
      }
    };
    const guard = (ack) => {
      const v = joinLimiter.hit(ip);
      if (!v.ok) {
        if (typeof ack === 'function') ack({ ok: false, error: 'rate_limited', message: 'محاولات كثيرة. حاول مرة أخرى بعد قليل.', retryAfterMs: v.retryAfterMs });
        return false;
      }
      return true;
    };

    function attach(session, player) {
      const key = keyOf(session.code, player.id);
      const old = sockets.get(key);
      if (old && old !== socket) {
        old.data.detached = true; // the new connection replaces the old one, and the old one dropping must not mark the player offline
        old.disconnect(true);
      }
      sockets.set(key, socket);
      socket.data.session = session;
      socket.data.playerId = player.id;
    }

    socket.on('join', (payload, ack) => {
      try {
        if (!guard(ack)) return;
        if (socket.data.session) throw new SessionError('already_joined', 'لقد انضممت بالفعل.');
        if (!isPlainObject(payload)) throw new SessionError('bad_request', 'طلب غير صالح.');
        const session = manager.get(str(payload.code, 20));
        if (!session) throw new SessionError('no_session', 'لم يتم العثور على هذا الاختبار.');
        const player = session.join({ name: payload.name, avatar: payload.avatar });
        attach(session, player);
        if (typeof ack === 'function') ack({ ok: true, token: player.token, state: session.playerState(player.id) });
      } catch (err) {
        fail(ack, err);
      }
    });

    socket.on('resume', (payload, ack) => {
      try {
        if (!guard(ack)) return;
        if (socket.data.session) throw new SessionError('already_joined', 'لقد انضممت بالفعل.');
        if (!isPlainObject(payload)) throw new SessionError('bad_request', 'طلب غير صالح.');
        const session = manager.get(str(payload.code, 20));
        if (!session) throw new SessionError('no_session', 'لم يتم العثور على هذا الاختبار.');
        const player = session.resume(str(payload.token, 100));
        attach(session, player);
        if (typeof ack === 'function') ack({ ok: true, token: player.token, state: session.playerState(player.id) });
      } catch (err) {
        fail(ack, err);
      }
    });

    socket.on('answer', (payload, ack) => {
      try {
        const { session, playerId } = socket.data;
        if (!session) throw new SessionError('not_joined', 'انضم إلى الاختبار أولًا.');
        // a misbehaving client cannot flood the server: at most 10 answer messages per second
        const now = Date.now();
        const b = socket.data.burst;
        if (now - b.t > 1000) {
          b.t = now;
          b.n = 0;
        }
        if (++b.n > 10) throw new SessionError('rate_limited', 'تمهّل قليلًا.');
        // Choice questions send { answerIds: [...] }; the other kinds send { answer: <text | number | list | object> }.
        const body = isPlainObject(payload) ? payload : {};
        const answer = body.answer !== undefined ? body.answer : body.answerIds;
        session.answer(playerId, limitAnswer(answer));
        if (typeof ack === 'function') ack({ ok: true, state: session.playerState(playerId) });
      } catch (err) {
        fail(ack, err);
      }
    });

    // Hat changes in the lobby.
    socket.on('avatar', (payload, ack) => {
      try {
        const { session, playerId } = socket.data;
        if (!session) throw new SessionError('not_joined', 'انضم إلى الاختبار أولًا.');
        session.setAvatar(playerId, isPlainObject(payload) ? payload.avatar : null);
        if (typeof ack === 'function') ack({ ok: true, state: session.playerState(playerId) });
      } catch (err) {
        fail(ack, err);
      }
    });

    // After the quiz: the player's own report (for the PDF download). No payload.
    socket.on('report', (payload, ack) => {
      try {
        const { session, playerId } = socket.data;
        if (!session) throw new SessionError('not_joined', 'انضم إلى الاختبار أولًا.');
        const report = session.playerReport(playerId);
        if (typeof ack === 'function') ack({ ok: true, report, sig: sign(report) });
      } catch (err) {
        fail(ack, err);
      }
    });

    socket.on('leave', (payload, ack) => {
      try {
        const { session, playerId } = socket.data;
        if (session) {
          sockets.delete(keyOf(session.code, playerId));
          socket.data.detached = true;
          session.leave(playerId);
          socket.data.session = null;
        }
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        fail(ack, err);
      }
    });

    socket.on('disconnect', () => {
      const { session, playerId, detached } = socket.data;
      if (!session || detached) return;
      const key = keyOf(session.code, playerId);
      if (sockets.get(key) === socket) sockets.delete(key);
      try {
        session.setConnected(playerId, false);
      } catch (err) {
        logError(err, 'socket:disconnect');
      }
    });
  });

  // ---------- admin

  admin.on('connection', (socket) => {
    socket.emit('sessions', manager.list());
    socket.on('watch', (payload, ack) => {
      try {
        const session = isPlainObject(payload) ? manager.get(str(payload.code, 20)) : null;
        if (!session) return typeof ack === 'function' && ack({ ok: false, error: 'no_session' });
        socket.join(adminRoom(session.code));
        if (typeof ack === 'function') ack({ ok: true, state: session.adminState() });
      } catch (err) {
        logError(err, 'socket:admin');
        if (typeof ack === 'function') ack({ ok: false, error: 'server_error' });
      }
    });
    socket.on('unwatch', (payload) => {
      if (isPlainObject(payload)) socket.leave(adminRoom(str(payload.code, 20).toUpperCase()));
    });
  });

  return {
    close() {
      for (const t of pending.values()) clearTimeout(t);
      pending.clear();
    },
  };
}

module.exports = { attachSockets };
