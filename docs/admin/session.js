// The live session page: QR code and joined players, then the controls while the quiz runs, then the final leaderboard.
// The server decides everything; this page draws the admin state it receives (over the admin socket) and sends button presses.
(function () {
  'use strict';
  const { api, el, renderHeader } = window.Admin;
  const I = window.I18n;
  const A = window.Avatar;
  const $ = (id) => document.getElementById(id);
  const code = (new URLSearchParams(location.search).get('code') || '').toUpperCase();
  const SHAPES = ['▲', '◆', '●', '■', '★', '⬟'];
  const QK = window.QKinds;
  const reducedMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const PHASE_LABEL = { lobby: 'Waiting for players', intro: 'Showing the question', answering: 'Players are answering', reveal: 'Answers revealed', info: 'Showing an information slide', finished: 'Quiz finished' };

  const app = { state: null, joinUrl: '', offset: 0, key: null, ticker: null, socket: null };
  const t = (key, vars) => I.t(app.state ? app.state.quiz.language : 'en', key, vars);

  function message(text) {
    $('message').textContent = text || '';
    $('message').hidden = !text;
  }
  function avatarNode(avatar, size) {
    const box = document.createElement('span');
    box.innerHTML = A.svg(avatar, { size, label: '' });
    return box.firstChild;
  }

  // ---------- drawing

  function drawPlayers(state) {
    const inQuestion = state.phase === 'answering' || state.phase === 'reveal';
    $('players-count').textContent = `(${state.players.length})`;
    $('players-empty').hidden = state.players.length > 0;
    const list = [...state.players].sort((a, b) => (state.phase === 'lobby' ? 0 : a.rank - b.rank));
    $('players').replaceChildren(
      ...list.map((p) =>
        el('li', { class: p.connected ? null : 'offline', title: p.connected ? null : 'Connection lost' }, el('span', { class: 'av' }, avatarNode(p.avatar, 28)), el('span', { class: 'nm' }, p.name), inQuestion && p.answered ? el('span', { class: 'tick', title: 'Answered' }, '✓') : null)
      )
    );
  }

  function lobbyNode(state) {
    const url = app.joinUrl;
    const copy = el('button', { class: 'btn secondary small', type: 'button' }, 'Copy link');
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(url);
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Select and copy the link';
      }
      setTimeout(() => (copy.textContent = 'Copy link'), 2000);
    });
    return el(
      'div',
      { class: 'card lobby-card' },
      el('img', { class: 'qr', src: `${window.QUIZ_WORKER}/api/admin/sessions/${encodeURIComponent(code)}/qr.svg`, alt: `QR code to join the quiz ${state.quiz.title}`, title: 'Click to show full screen', tabindex: '0', role: 'button', onclick: () => showQrFullscreen(code) }),
      el(
        'div',
        { style: 'display:grid;gap:12px;' },
        el('div', { class: 'muted' }, 'Scan the code with a phone, or open the link and enter the code'),
        el('div', { class: 'code-big', 'aria-label': 'Quiz code' }, state.code),
        el('div', { class: 'join-link' }, el('code', {}, url), copy),
        el('p', { class: 'muted hint-line' }, state.playerCount ? 'Start the quiz when everybody is in.' : 'The Start button works as soon as the first player has joined.')
      )
    );
  }

  const HINTS = { poll: 'pollHint', order: 'orderHint', match: 'matchHint', fill: 'fillHint', text: 'typeAnswer' };

  // How everybody did, for the kinds of questions that have no per-answer counts. Only the admin sees this.
  function statsNode(state) {
    const st = state.reveal && state.reveal.stats;
    if (!st) return null;
    const q = state.question;
    const lines = [];
    if (q.type === 'text') {
      lines.push(`${st.correct} right, ${st.wrong} wrong`);
      if (st.top && st.top.length) lines.push(`Most typed: ${st.top.map((x) => `“${x.text}” ×${x.count}`).join('   ')}`);
    } else if (q.type === 'number') {
      lines.push(`${st.correct} right, ${st.wrong} wrong`);
      if (st.average !== null && st.average !== undefined) lines.push(`Average answer: ${st.average}`);
    } else {
      lines.push(`${st.perfect} of ${st.answered} got everything right`);
      if (st.averagePercent !== null && st.averagePercent !== undefined) lines.push(`Average: ${st.averagePercent}% right`);
    }
    return el('div', { class: 'live-stats' }, lines.map((x) => el('div', {}, x)));
  }

  // While players answer, the big screen shows what they see (without any way to answer).
  function overviewNode(q) {
    const d = q.data || {};
    if (q.type === 'number') return el('p', { class: 'qv-hint' }, `${d.number.min}  –  ${d.number.max}`);
    if (q.type === 'order') return el('ul', { class: 'qv-chips' }, d.items.map((i) => el('li', {}, i.text)));
    if (q.type === 'match') {
      return el('div', { class: 'qv-two-cols' }, el('ul', { class: 'qv-chips' }, d.left.map((i) => el('li', {}, i.text))), el('ul', { class: 'qv-chips' }, d.right.map((i) => el('li', {}, i.text))));
    }
    if (q.type === 'fill' && d.bank) return el('ul', { class: 'qv-chips' }, d.bank.map((w) => el('li', {}, w)));
    return null;
  }

  function questionNode(state) {
    const lang = state.quiz.language;
    const q = state.question;
    const root = el('div', { class: 'qv' });
    root.dataset.phase = state.phase;
    root.setAttribute('dir', I.dirOf(lang));
    root.setAttribute('lang', lang);
    const info = state.phase === 'info';
    const fill = el('div', { class: 'qv-timebar-fill', id: 'bar-fill' });
    if (!info) {
      root.append(
        el('div', { class: 'qv-top' }, el('span', { class: 'qv-count' }, t('questionOf', { n: q.index + 1, total: state.quiz.questionCount })), el('span', { class: 'qv-timer', id: 'qv-timer' }, t('seconds', { n: q.timeLimitSec }))),
        el('div', { class: 'qv-timebar' }, fill)
      );
    }
    root.append(el('h2', { class: 'qv-question' }, QK.questionText(q)));
    const img = QK.imageNode(q, t);
    if (img) root.append(img);
    const video = QK.videoNode(q, t);
    if (video) root.append(video);
    const hintKey = q.multiple ? 'selectAll' : HINTS[q.type];
    if (hintKey && !info && state.phase !== 'reveal') root.append(el('p', { class: 'qv-hint' }, t(hintKey)));
    if (info || state.phase === 'intro') return root;

    const reveal = state.phase === 'reveal' ? state.reveal : null;
    if (QK.isInput(q.type)) {
      if (reveal) {
        root.append(QK.solution(q, reveal.detail || q.detail, { t, mine: false }));
        const stats = statsNode(state);
        if (stats) root.append(stats);
      } else {
        const overview = overviewNode(q);
        if (overview) root.append(overview);
      }
      return root;
    }

    const isTf = q.type === 'tf';
    const poll = q.type === 'poll';
    const correct = new Set(reveal ? reveal.correctIds : []);
    const answers = el('div', { class: `qv-answers${isTf ? ' tf' : ''}${(q.answers || []).some((a) => a.image) ? ' has-images' : ''}` });
    (q.answers || []).forEach((a, i) => {
      const colorIndex = isTf ? (a.id === 'true' ? 2 : 1) : (i % 4) + 1;
      const classes = ['qv-answer'];
      if (reveal && !poll) classes.push(correct.has(a.id) ? 'correct' : 'dim');
      const b = el('div', { class: classes.join(' '), style: `--c: var(--answer-${colorIndex})` }, el('span', { class: 'qv-shape', 'aria-hidden': 'true' }, SHAPES[i % SHAPES.length]), QK.labelNode(a, isTf, t));
      if (reveal) b.append(el('span', { class: 'qv-count-badge', title: 'Players who chose this' }, String(reveal.counts[a.id] ?? 0)), el('span', { class: 'qv-mark' }, !poll && correct.has(a.id) ? '✓' : ''));
      answers.append(b);
    });
    root.append(answers);
    return root;
  }

  // The leaderboard. After a question the rows first show the old order and then slide into the new one.
  function leaderboardNode(state, { animate, limit }) {
    const rows = [...state.players].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).slice(0, limit || 1000);
    const wrap = el('div', { class: 'lb-wrap' }, el('h2', { class: 'lb-title' }, state.phase === 'finished' ? t('finalResults') : t('leaderboard')));
    const list = el('ol', { class: 'lb' });
    wrap.append(list);
    const moved = rows.some((r) => r.prevRank != null && r.prevRank !== r.rank);
    const doAnimate = animate && moved && !reducedMotion;
    const final = state.phase === 'finished';
    const nodes = new Map(
      rows.map((r) => {
        const li = el('li', { class: `lb-row${final && r.rank <= 3 ? ` top${r.rank}` : ''}` }, el('span', { class: 'lb-rank' }, String(doAnimate ? r.prevRank ?? r.rank : r.rank)), el('span', { class: 'lb-avatar' }, avatarNode(r.avatar, 40)), el('span', { class: 'lb-name' }, r.name), el('span', { class: 'lb-points' }, final ? `${r.percent}% · ${t('pointsShort', { n: r.points })}` : t('pointsShort', { n: r.points })));
        return [r, li];
      })
    );
    const oldOrder = doAnimate ? [...rows].sort((a, b) => (a.prevRank ?? Infinity) - (b.prevRank ?? Infinity)) : rows;
    oldOrder.forEach((r) => list.append(nodes.get(r)));
    const arrows = () =>
      rows.forEach((r) => {
        const change = r.prevRank == null ? 0 : r.prevRank - r.rank;
        if (change) nodes.get(r).querySelector('.lb-rank').append(el('small', { class: `lb-move ${change > 0 ? 'up' : 'down'}` }, ` ${change > 0 ? '▲' : '▼'}`));
      });
    if (!doAnimate) {
      if (animate) arrows();
      return wrap;
    }
    setTimeout(() => {
      if (!list.isConnected) return;
      const first = new Map(rows.map((r) => [r, nodes.get(r).getBoundingClientRect().top]));
      rows.forEach((r) => {
        list.append(nodes.get(r));
        nodes.get(r).querySelector('.lb-rank').textContent = String(r.rank);
      });
      rows.forEach((r) => {
        const node = nodes.get(r);
        const dy = first.get(r) - node.getBoundingClientRect().top;
        if (!dy) return;
        node.style.transform = `translateY(${dy}px)`;
        node.getBoundingClientRect();
        node.classList.add('flip');
        node.style.transform = '';
        node.addEventListener('transitionend', () => node.classList.remove('flip'), { once: true });
      });
      arrows();
    }, 1100);
    return wrap;
  }

  function finishedNode(state) {
    const dirWrap = el('div', { class: 'stage-final' });
    dirWrap.setAttribute('dir', I.dirOf(state.quiz.language));
    dirWrap.setAttribute('lang', state.quiz.language);
    dirWrap.append(leaderboardNode(state, { animate: false }));
    return dirWrap;
  }

  function drawStage(state) {
    const key = `${state.phase}:${state.question ? state.question.index : ''}`;
    if (key === app.key) return;
    app.key = key;
    const parts = [];
    if (state.phase === 'lobby') parts.push(lobbyNode(state));
    else if (state.phase === 'finished') parts.push(finishedNode(state));
    else {
      parts.push(questionNode(state));
      if (state.phase === 'reveal') {
        const wrap = el('div', {});
        wrap.setAttribute('dir', I.dirOf(state.quiz.language));
        wrap.setAttribute('lang', state.quiz.language);
        wrap.append(leaderboardNode(state, { animate: true, limit: 10 }));
        parts.push(wrap);
      }
    }
    $('stage').classList.toggle('split', state.phase === 'reveal'); // wide screens: question and leaderboard side by side
    $('stage').replaceChildren(...parts);
  }

  // The quiz background (or the default one from branding.json) shows behind the page, like on the players' phones.
  function setBackground(url) {
    const ok = typeof url === 'string' && /^\/backgrounds\/[0-9a-f]{24}\.(?:jpg|png|webp)$/.test(url);
    if (ok) $('bg').style.setProperty('--quiz-background', `url("${window.QUIZ_WORKER || ''}${url}")`);
    else $('bg').style.removeProperty('--quiz-background');
  }

  function drawFacts(state) {
    setBackground(state.quiz.background);
    $('quiz-title').textContent = state.quiz.title;
    $('session-name').textContent = `Opened ${window.DateTime.format(state.createdAt)}`;
    const badge = $('phase-badge');
    badge.textContent = PHASE_LABEL[state.phase];
    const inQuestion = state.phase === 'answering' || state.phase === 'reveal';
    $('answered-fact').hidden = !inQuestion;
    $('answered-fact').textContent = `${state.answeredCount} of ${state.playerCount} answered`;
    document.title = `${state.quiz.title} · Live session`;
  }

  function nextLabel(state) {
    if (state.phase === 'intro') return 'Skip intro ▶';
    if (state.phase === 'answering') return 'Close question ▶';
    return state.isLast ? 'Finish quiz ▶' : 'Next question ▶';
  }

  function drawControls(state) {
    $('controls').hidden = false;
    const main = $('btn-main');
    const running = ['intro', 'answering', 'reveal', 'info'].includes(state.phase);
    $('btn-prev').hidden = state.phase === 'lobby';
    $('btn-prev').disabled = !state.canPrevious;
    $('btn-end').hidden = !running;
    main.hidden = state.phase === 'finished';
    if (state.phase === 'lobby') {
      main.textContent = 'Start quiz';
      main.disabled = !state.canStart;
      main.title = state.canStart ? '' : 'Waiting for the first player to join';
    } else {
      main.textContent = nextLabel(state);
      main.disabled = !state.canNext;
      main.title = '';
    }
  }

  function draw() {
    const state = app.state;
    if (!state) return;
    $('top').hidden = false;
    $('grid').hidden = false;
    drawFacts(state);
    drawStage(state);
    drawPlayers(state);
    drawControls(state);
    startTicker();
  }

  // ---------- countdown

  function startTicker() {
    clearInterval(app.ticker);
    app.ticker = null;
    const state = app.state;
    const target = state.phase === 'answering' ? state.timing.endsAt : state.phase === 'intro' ? state.timing.introEndsAt : null;
    const factEl = $('timer-fact');
    if (!target) {
      factEl.hidden = true;
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, target - (Date.now() + app.offset));
      factEl.hidden = false;
      factEl.textContent = state.phase === 'intro' ? `Starting in ${Math.ceil(remaining / 1000)} s` : `${Math.ceil(remaining / 1000)} s left`;
      const timer = $('qv-timer');
      const fill = $('bar-fill');
      if (state.phase === 'answering') {
        if (timer) timer.textContent = t('seconds', { n: Math.ceil(remaining / 1000) });
        if (fill) fill.style.width = `${Math.min(100, (remaining / (state.question.timeLimitSec * 1000)) * 100)}%`;
      }
      if (remaining <= 0) {
        clearInterval(app.ticker);
        app.ticker = null;
      }
    };
    tick();
    app.ticker = setInterval(tick, 200);
  }

  // ---------- state from the server

  function onState(state) {
    app.offset = state.serverNow - Date.now();
    app.state = state;
    draw();
  }

  async function press(path, confirmText) {
    if (confirmText && !confirm(confirmText)) return;
    message('');
    setBusy(true);
    try {
      const next = await api('POST', `/api/admin/sessions/${encodeURIComponent(code)}/${path}`);
      onState(next);
    } catch (err) {
      message(err.message);
    } finally {
      setBusy(false);
    }
  }
  // While a button press is on its way, all buttons wait, so a double click cannot skip two steps.
  function setBusy(busy) {
    for (const id of ['btn-prev', 'btn-main', 'btn-end', 'btn-close']) $(id).disabled = busy;
    if (!busy) draw();
  }

  function sessionGone(text) {
    clearInterval(app.ticker);
    $('controls').hidden = true;
    $('grid').hidden = true;
    $('top').hidden = true;
    message(text);
    $('message').append(' ', el('a', { href: '/quiz-app/admin/sessions.html' }, 'Back to sessions'));
  }

  async function init() {
    renderHeader('sessions');
    if (!/^[A-Z0-9]{4,10}$/.test(code)) return sessionGone('No session code in the link.');
    let first;
    try {
      first = await api('GET', `/api/admin/sessions/${encodeURIComponent(code)}`);
    } catch (err) {
      return sessionGone(err.status === 404 ? 'This session does not exist (any more). It may have been closed.' : err.message);
    }
    app.joinUrl = first.joinUrl;
    onState(first);

    $('btn-main').addEventListener('click', () => {
      const s = app.state;
      press(s.phase === 'lobby' ? 'start' : 'next', (s.phase === 'reveal' || s.phase === 'info') && s.isLast ? 'Finish the quiz and show the final leaderboard?' : null);
    });
    $('btn-prev').addEventListener('click', () => press('previous', app.state.phase === 'answering' ? 'Go back? The answers to this question are cleared and it starts again.' : null));
    $('btn-end').addEventListener('click', () => press('end', 'End the quiz now? The question that is running still counts.'));
    $('btn-close').addEventListener('click', async () => {
      const s = app.state;
      const running = s.phase !== 'finished' && s.phase !== 'lobby';
      if (!confirm(running ? 'Close the session now? The quiz is still running, players are sent away and the result so far is saved.' : s.phase === 'lobby' ? 'Close the session? Players who joined are sent away.' : 'Close the session? Players are sent away. Their leaderboard and feedback buttons stay on their phones.')) return;
      try {
        await api('DELETE', `/api/admin/sessions/${encodeURIComponent(code)}`);
        location.href = '/quiz-app/admin/sessions.html';
      } catch (err) {
        message(err.message);
      }
    });

    const socket = window.io('/quiz-app/admin', { reconnectionDelayMax: 3000 });
    app.socket = socket;
    const watch = () =>
      socket.emit('watch', { code }, (res) => {
        if (res && res.ok) {
          message('');
          onState(res.state);
        } else if (res && res.error === 'no_session') sessionGone('This session was closed.');
      });
    socket.on('connect', watch);
    socket.on('disconnect', () => message('Connection to the server lost. Reconnecting…'));
    socket.on('state', (s) => {
      if (s.code === code) onState(s);
    });
    socket.on('closed', (c) => {
      if (c.code === code) sessionGone('This session was closed.');
    });
  }

  init();

  // Click the QR code to show it as big as the screen allows; click or Esc to close.
  function showQrFullscreen(code) {
    const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const overlay = document.createElement('div');
    overlay.className = 'qr-full';
    const img = document.createElement('img');
    img.src = `${window.QUIZ_WORKER}/api/admin/sessions/${encodeURIComponent(code)}/qr.svg`;
    img.alt = 'QR code';
    const x = document.createElement('span');
    x.textContent = '\u00d7';
    overlay.append(img, x);
    overlay.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    document.body.append(overlay);
  }
})();
