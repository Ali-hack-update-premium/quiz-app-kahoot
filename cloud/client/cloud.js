/* The cloud site (GitHub Pages + Cloudflare Worker) has no socket server. This file gives the pages the same
   window.io(...) they already use, built on plain HTTP requests to the Worker (the phones ask for news every second or two).
   It also sends every /api/... request to the Worker and adds the admin's token. */
(function () {
  var C = window.QUIZ_CLOUD;
  var worker = C.worker.replace(/\/+$/, '');
  var TOKEN_KEY = 'quizAdminToken';
  window.QUIZ_WORKER = worker;

  var store = {
    get: function () { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } },
    set: function (v) { try { v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY); } catch (e) { /* private mode */ } },
  };

  // ---------- fetch: /api/... goes to the Worker
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : input && input.url;
    if (typeof url === 'string' && url.indexOf('/api/branding') === 0) return realFetch(C.base + '/branding.json', init);
    if (typeof url === 'string' && url.charAt(0) === '/' && url.indexOf('/api/') === 0) {
      var opts = Object.assign({}, init || {});
      var headers = new Headers(opts.headers || {});
      var t = store.get();
      if (t) headers.set('Authorization', 'Bearer ' + t);
      opts.headers = headers;
      return realFetch(worker + url, opts).then(function (res) {
        if (url.indexOf('/api/admin/login') === 0 && res.ok) res.clone().json().then(function (j) { if (j && j.token) store.set(j.token); }).catch(function () {});
        if (url.indexOf('/api/admin/logout') === 0) store.set('');
        return res;
      });
    }
    return realFetch(input, init);
  };

  function api(method, path, body) {
    var headers = { 'Content-Type': 'application/json' };
    var t = store.get();
    if (t) headers.Authorization = 'Bearer ' + t;
    return realFetch(worker + path, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' }).then(function (res) {
      return res.json().then(function (data) { return { status: res.status, data: data }; });
    });
  }

  // ---------- a small socket-like object
  function Socket() {
    var handlers = {};
    var s = {
      connected: false,
      on: function (ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return s; },
      off: function (ev, fn) { handlers[ev] = (handlers[ev] || []).filter(function (f) { return f !== fn; }); return s; },
      fire: function (ev, a) { (handlers[ev] || []).slice().forEach(function (f) { try { f(a); } catch (e) { console.error(e); } }); },
    };
    return s;
  }

  var FAILS_BEFORE_OFFLINE = 3;

  // ---------- players: /play
  function playSocket() {
    var s = Socket();
    var ctx = { code: null, token: null, rev: '', timer: null, fails: 0, stopped: false, last: null, closed: false, kick: null };

    function setOnline(on) {
      if (s.connected === on) return;
      s.connected = on;
      s.fire(on ? 'connect' : 'disconnect');
    }
    function schedule(ms) {
      clearTimeout(ctx.timer);
      if (ctx.stopped || !ctx.token) return;
      ctx.timer = setTimeout(poll, ms);
    }
    function poll() {
      if (ctx.stopped || !ctx.token || document.hidden && ctx.hiddenSkip) return;
      var q = '/api/rt/play/poll?code=' + encodeURIComponent(ctx.code) + '&token=' + encodeURIComponent(ctx.token) + '&rev=' + encodeURIComponent(ctx.rev);
      api('GET', q).then(function (r) {
        ctx.fails = 0;
        setOnline(true);
        var d = r.data || {};
        if (d.closed) { ctx.stopped = true; s.fire('closed', { reason: d.reason || 'closed' }); return; }
        if (d.changed) {
          ctx.rev = d.rev;
          ctx.last = d.state;
          s.fire('state', d.state);
          // the time of the next step is known: ask again right then
          var t = d.state.timing || {};
          var at = t.endsAt || t.introEndsAt;
          if (at) {
            var wait = at - Date.now() + 120 + Math.random() * 500;
            if (wait > 0 && wait < C.pollMs) { schedule(wait); return; }
          }
        }
        schedule(C.pollMs + Math.random() * 400);
      }).catch(function () {
        ctx.fails++;
        if (ctx.fails >= FAILS_BEFORE_OFFLINE) setOnline(false);
        schedule(Math.min(5000, C.pollMs * 2));
      });
    }
    function start(code, token, rev, state) {
      ctx.code = code; ctx.token = token; ctx.rev = rev || ''; ctx.last = state || null; ctx.stopped = false;
      schedule(C.pollMs);
    }
    function post(action, body, ack, after) {
      api('POST', '/api/rt/play/' + action, body).then(function (r) {
        var d = r.data || { ok: false, error: 'server_error' };
        if (r.status >= 500 || r.status === 0) d = { ok: false, error: 'server_error', message: 'Something went wrong.' };
        if (r.status === 429) d = { ok: false, error: 'rate_limited', message: 'Too many attempts. Try again in a moment.' };
        if (after) after(d);
        if (ack) ack(d);
      }).catch(function () { if (ack) ack({ ok: false, error: 'server_error', message: 'The server could not be reached.' }); });
    }

    s.emit = function (ev, payload, ack) {
      if (typeof payload === 'function') { ack = payload; payload = {}; }
      payload = payload || {};
      if (ev === 'join' || ev === 'resume') {
        post(ev, ev === 'join' ? { code: payload.code, name: payload.name, avatar: payload.avatar } : { code: payload.code, token: payload.token }, ack, function (d) {
          if (d.ok) start(payload.code, d.token || payload.token, d.rev, d.state);
        });
      } else if (ev === 'answer') {
        post('answer', { code: ctx.code, token: ctx.token, answer: payload.answer, answerIds: payload.answerIds }, ack, function (d) {
          if (d.ok && ctx.last) {
            var selected = payload.answer !== undefined ? payload.answer : payload.answerIds;
            ctx.last = Object.assign({}, ctx.last, { myAnswer: { selected: d.myAnswer ? d.myAnswer.selected : selected } });
            d.state = ctx.last;
          } else if (!d.ok) { ctx.rev = ''; schedule(50); } // we are out of date: fetch the real state
        });
      } else if (ev === 'avatar') {
        post('avatar', { code: ctx.code, token: ctx.token, avatar: payload.avatar }, ack, function (d) { if (d.ok && d.state) ctx.last = d.state; });
      } else if (ev === 'report') {
        post('report', { code: ctx.code, token: ctx.token }, ack, function (d) { if (d.ok) d.sig = 'cloud'; });
      } else if (ev === 'leave') {
        post('leave', { code: ctx.code, token: ctx.token }, ack, function () { ctx.stopped = true; clearTimeout(ctx.timer); });
      }
      return s;
    };
    s.connect = function () { ctx.stopped = !ctx.token; if (ctx.token) schedule(10); return s; };
    s.disconnect = function () { ctx.stopped = true; clearTimeout(ctx.timer); setOnline(false); return s; };
    // the page fires 'connect' on its own once the handlers are attached
    setTimeout(function () { setOnline(true); }, 0);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && ctx.token && !ctx.stopped) { ctx.rev = ctx.rev; schedule(50); } });
    return s;
  }

  // ---------- admin: /admin
  var strip = function (o) { var c = Object.assign({}, o); delete c.serverNow; return JSON.stringify(c); };
  function adminSocket() {
    var s = Socket();
    var listJson = null;
    var watched = null; // { code, json, timer }
    var listTimer = null;
    var fails = 0;

    function online(on) { if (s.connected !== on) { s.connected = on; s.fire(on ? 'connect' : 'disconnect'); } }
    function unauthorized(r) { if (r.status === 401) { location.href = C.base + '/admin/login.html'; return true; } return false; }

    function pollList() {
      api('GET', '/api/admin/sessions').then(function (r) {
        if (unauthorized(r)) return;
        fails = 0; online(true);
        var json = JSON.stringify((r.data.sessions || []).map(function (x) { return [x.code, x.phase, x.playerCount, x.sessionName]; }));
        if (json !== listJson) { listJson = json; s.fire('sessions', r.data.sessions || []); }
        listTimer = setTimeout(pollList, 3500);
      }).catch(function () { if (++fails >= 3) online(false); listTimer = setTimeout(pollList, 5000); });
    }
    function pollWatched() {
      if (!watched) return;
      var w = watched;
      api('GET', '/api/admin/sessions/' + encodeURIComponent(w.code)).then(function (r) {
        if (watched !== w) return;
        if (unauthorized(r)) return;
        if (r.status === 404) { s.fire('closed', { code: w.code }); watched = null; return; }
        if (r.status === 200) {
          var j = strip(r.data);
          if (j !== w.json) { w.json = j; s.fire('state', r.data); }
          fails = 0; online(true);
        }
        w.timer = setTimeout(pollWatched, 1500);
      }).catch(function () { if (++fails >= 3) online(false); if (watched === w) w.timer = setTimeout(pollWatched, 3000); });
    }

    s.emit = function (ev, payload, ack) {
      if (ev === 'watch') {
        var code = String(payload.code || '').toUpperCase();
        api('GET', '/api/admin/sessions/' + encodeURIComponent(code)).then(function (r) {
          if (unauthorized(r)) return;
          if (r.status !== 200) return ack && ack({ ok: false, error: 'no_session' });
          if (watched) clearTimeout(watched.timer);
          watched = { code: code, json: strip(r.data), timer: null };
          watched.timer = setTimeout(pollWatched, 1500);
          if (ack) ack({ ok: true, state: r.data });
        }).catch(function () { if (ack) ack({ ok: false, error: 'server_error' }); });
      } else if (ev === 'unwatch') {
        if (watched) clearTimeout(watched.timer);
        watched = null;
      }
      return s;
    };
    s.connect = function () { return s; };
    s.disconnect = function () { clearTimeout(listTimer); if (watched) clearTimeout(watched.timer); watched = null; online(false); return s; };
    // the list of open sessions is only fetched when somebody listens for it
    var plainOn = s.on;
    var listening = false;
    s.on = function (ev, fn) { plainOn(ev, fn); if (ev === 'sessions' && !listening) { listening = true; setTimeout(pollList, 0); } return s; };
    setTimeout(function () { online(true); }, 0);
    return s;
  }

  window.io = function (ns) {
    // the build puts the site's base path in front of the name: '/admin' becomes '/quiz-app/admin'
    return /\/admin$/.test(ns) ? adminSocket() : playSocket();
  };
})();
