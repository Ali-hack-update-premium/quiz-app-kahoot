// The player page: join, lobby, questions, leaderboard, final results, feedback. The server decides everything
// (what is shown, when, and for how long); this page only draws the state it receives.
(function () {
  'use strict';

  const L = window.PlayLogic;
  const A = window.Avatar;
  const QK = window.QKinds;
  const I = window.I18n;
  const $ = (id) => document.getElementById(id);
  const screen = $('screen');
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const app = {
    code: null,
    info: null,
    lang: guessLanguage(),
    socket: null,
    joined: false,
    token: null,
    name: '',
    sessionName: null,
    avatar: randomAvatar(),
    state: null,
    offset: 0,
    picked: new Set(),
    pickedFor: -1,
    draft: null, // what the player has typed or arranged on the current question but not sent yet
    ticker: null,
    report: null,
    sending: false,
    leaving: false,
    pendingResume: false,
    lastKey: '',
  };
  const t = (key, vars) => I.t(app.lang, key, vars);

  // ---------- small helpers

  function h(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  // Avatar.svg only ever outputs whitelisted values, so this is safe.
  function avatarNode(avatar, size, label) {
    const box = document.createElement('span');
    box.innerHTML = A.svg(avatar, { size, label });
    return box.firstChild;
  }
  function guessLanguage() {
    const l = String(navigator.language || '').toLowerCase();
    return l.startsWith('de') ? 'de' : l.startsWith('ar') ? 'ar' : 'en';
  }
  function randomAvatar() {
    const pick = (list) => list[Math.floor(Math.random() * list.length)];
    const hats = A.HATS.filter((x) => x !== 'none');
    const color = pick(A.COLORS.slice(0, 8));
    return A.normalize({ hat: pick(hats), pattern: pick(A.PATTERNS), hatColor: color, hatColor2: pick(A.COLORS.filter((c) => c !== color)) });
  }
  const storage = (() => {
    try {
      return window.localStorage;
    } catch {
      return { getItem: () => null, setItem() {}, removeItem() {} };
    }
  })();

  function applyLanguage(lang) {
    app.lang = I.LANGUAGES.includes(lang) ? lang : 'en';
    document.documentElement.lang = app.lang;
    document.documentElement.dir = I.dirOf(app.lang);
    $('btn-feedback').textContent = t('feedback');
    $('btn-exit').textContent = t('exit');
    $('fb-title').textContent = t('feedbackTitle');
    $('fb-text').placeholder = t('feedbackPlaceholder');
    $('fb-send').textContent = t('send');
    $('fb-close').textContent = t('close');
    $('exit-text').textContent = t('exitConfirm');
    $('exit-cancel').textContent = t('cancel');
    $('exit-confirm').textContent = t('leave');
  }

  function setBackground(url) {
    const ok = typeof url === 'string' && /^\/backgrounds\/[0-9a-f]{24}\.(?:jpg|png|webp)$/.test(url);
    if (ok) $('bg').style.setProperty('--quiz-background', `url("${window.QUIZ_WORKER || ''}${url}")`);
    else $('bg').style.removeProperty('--quiz-background');
  }

  function setHeader({ feedback = false, exit = false } = {}) {
    const header = $('header');
    header.hidden = !(feedback || exit);
    $('btn-feedback').hidden = !feedback;
    $('btn-exit').hidden = !exit;
  }

  let bannerTimer = null;
  function banner(text, { error = false, sticky = false } = {}) {
    const el = $('banner');
    clearTimeout(bannerTimer);
    if (!text) {
      el.hidden = true;
      return;
    }
    el.textContent = text;
    el.classList.toggle('error-banner', error);
    el.hidden = false;
    if (!sticky) bannerTimer = setTimeout(() => (el.hidden = true), 4000);
  }

  function show(...nodes) {
    stopTicker();
    screen.classList.remove('center');
    screen.replaceChildren(...nodes);
    window.scrollTo(0, 0);
  }

  function messageScreen(textKey, { retry = false, extra = [] } = {}) {
    setHeader({ feedback: Boolean(app.sessionName && app.name), exit: false });
    const card = h('div', 'card center-text');
    card.append(h('p', '', t(textKey)));
    if (retry) {
      const b = h('button', 'btn', t('tryAgain'));
      b.type = 'button';
      b.onclick = () => location.reload();
      card.append(b);
    }
    extra.forEach((n) => card.append(n));
    show(card);
    screen.classList.add('center');
  }

  // ---------- avatar picker (join page and lobby)

  function capitalized(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function buildPicker(initial, onChange) {
    let value = A.normalize(initial);
    const root = h('div', 'picker');
    const preview = h('div', 'avatar-preview');

    function chipGroup(label, items, current, render, pick) {
      const group = h('div', 'picker-group');
      group.append(h('span', 'picker-label', label));
      const row = h('div', 'chips');
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', label);
      items.forEach((item) => {
        const b = h('button', 'chip');
        b.type = 'button';
        b.setAttribute('aria-pressed', String(item.id === current));
        b.setAttribute('aria-label', item.label);
        b.title = item.label;
        b.append(render(item));
        b.onclick = () => {
          value = A.normalize({ ...value, ...pick(item) });
          onChange(value);
          draw();
        };
        row.append(b);
      });
      group.append(row);
      return group;
    }
    function swatchGroup(label, key) {
      const group = h('div', 'picker-group');
      group.append(h('span', 'picker-label', label));
      const row = h('div', 'chips');
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', label);
      A.COLORS.forEach((c) => {
        const b = h('button', 'swatch');
        b.type = 'button';
        b.style.background = c;
        b.setAttribute('aria-label', c);
        b.setAttribute('aria-pressed', String(value[key] === c));
        b.onclick = () => {
          value = A.normalize({ ...value, [key]: c });
          onChange(value);
          draw();
        };
        row.append(b);
      });
      group.append(row);
      return group;
    }
    function draw() {
      preview.replaceChildren(avatarNode(value, 132, t('chooseHat')));
      const hats = A.HATS.map((id) => ({ id, label: t(`hat${capitalized(id)}`) }));
      const patterns = A.PATTERNS.map((id) => ({ id, label: t(`pat${capitalized(id)}`) }));
      root.replaceChildren(
        preview,
        chipGroup(t('chooseHat'), hats, value.hat, (it) => avatarNode({ ...value, hat: it.id }, 44), (it) => ({ hat: it.id })),
        chipGroup(t('pattern'), patterns, value.pattern, (it) => avatarNode({ ...value, hat: value.hat === 'none' ? 'cap' : value.hat, pattern: it.id }, 44), (it) => ({ pattern: it.id })),
        swatchGroup(t('hatColor'), 'hatColor'),
        swatchGroup(t('hatColor2'), 'hatColor2')
      );
    }
    draw();
    return { el: root, get: () => value };
  }

  // ---------- screens: code, join, lobby

  function showCodeEntry() {
    setHeader();
    const card = h('form', 'card join-card');
    const logo = h('img', 'brand-logo');
    logo.setAttribute('data-brand-logo', '');
    logo.hidden = true;
    logo.alt = '';
    const label = h('label', 'field');
    label.append(h('span', '', t('enterCode')));
    const input = h('input');
    input.maxLength = 6;
    input.autocomplete = 'off';
    input.autocapitalize = 'characters';
    input.placeholder = t('codePlaceholder');
    label.append(input);
    const go = h('button', 'btn', t('go'));
    go.type = 'submit';
    card.append(logo, label, go);
    card.onsubmit = (e) => {
      e.preventDefault();
      const code = L.parseCode(`?s=${input.value}`);
      if (code) location.search = `?s=${code}`;
      else input.focus();
    };
    show(card);
    screen.classList.add('center');
    window.brandReady && window.brandReady.then(() => {
      if (window.BRAND && window.BRAND.logo) {
        logo.addEventListener('load', () => (logo.hidden = false), { once: true });
        logo.src = window.BRAND.logo;
      }
    });
    input.focus();
  }

  function showJoin(message) {
    setHeader();
    const card = h('form', 'card join-card');
    const logo = h('img', 'brand-logo');
    logo.setAttribute('data-brand-logo', '');
    logo.hidden = true;
    logo.alt = '';
    card.append(logo, h('h1', '', app.info.title));

    const nameLabel = h('label', 'field');
    nameLabel.append(h('span', '', t('yourName')));
    const nameInput = h('input');
    nameInput.value = app.name;
    nameInput.maxLength = 20;
    nameInput.required = true;
    nameInput.autocomplete = 'nickname';
    nameInput.placeholder = t('namePlaceholder');
    nameLabel.append(nameInput);

    const picker = buildPicker(app.avatar, (v) => (app.avatar = v));
    const error = h('p', 'error', message || '');
    error.setAttribute('role', 'alert');
    const submit = h('button', 'btn large block', t('join'));
    submit.type = 'submit';
    card.append(nameLabel, picker.el, error, submit);

    card.onsubmit = (e) => {
      e.preventDefault();
      app.name = nameInput.value.trim();
      if (!app.name) {
        error.textContent = t('errInvalidName');
        return;
      }
      submit.disabled = true;
      submit.textContent = t('joining');
      error.textContent = '';
      join((msg) => {
        submit.disabled = false;
        submit.textContent = t('join');
        error.textContent = msg;
      });
    };
    show(card);
    window.brandReady && window.brandReady.then(() => {
      if (window.BRAND && window.BRAND.logo) {
        logo.addEventListener('load', () => (logo.hidden = false), { once: true });
        logo.src = window.BRAND.logo;
      }
    });
    nameInput.focus();
  }

  let avatarTimer = null;
  function showLobby(state) {
    setHeader({ feedback: true, exit: true });
    const card = h('div', 'card join-card');
    const who = h('div', 'lobby-player');
    who.append(h('div', 'name', app.name));
    const picker = buildPicker(app.avatar, (v) => {
      app.avatar = v;
      clearTimeout(avatarTimer);
      avatarTimer = setTimeout(() => app.socket.emit('avatar', { avatar: v }), 300);
    });
    const waiting = h('p', 'center-text pulse', t('waitingForHost'));
    const count = h('p', 'center-text muted');
    count.id = 'lobby-count';
    count.textContent = t('playersJoined', { n: state.playerCount });
    card.append(h('h1', '', state.quiz.title), who, picker.el, waiting);
    if (state.quiz.timeWeight) card.append(h('p', 'center-text muted', t('speedCounts')));
    card.append(count);
    show(card);
  }

  // ---------- question screens

  function stopTicker() {
    clearInterval(app.ticker);
    app.ticker = null;
  }

  function answerButton(a, i, isTf) {
    const colorIndex = isTf ? (a.id === 'true' ? 2 : 1) : (i % 4) + 1;
    const b = h('button', 'qv-answer');
    b.type = 'button';
    b.dataset.id = a.id;
    b.style.setProperty('--c', `var(--answer-${colorIndex})`);
    const shape = h('span', 'qv-shape', ['▲', '◆', '●', '■', '★', '⬟'][i % 6]);
    shape.setAttribute('aria-hidden', 'true');
    b.append(shape, QK.labelNode(a, isTf, t), h('span', 'qv-mark'));
    return b;
  }

  const HINTS = { poll: 'pollHint', order: 'orderHint', match: 'matchHint', fill: 'fillHint' };

  // An information slide: nothing to answer, the host moves on.
  function infoNode(state) {
    const q = state.question;
    const root = h('div', 'qv play-qv');
    root.dataset.phase = 'info';
    root.append(h('h2', 'qv-question', q.text));
    const img = QK.imageNode(q, t);
    if (img) root.append(img);
    const video = QK.videoNode(q, t);
    if (video) root.append(video);
    root.append(h('p', 'qv-info-note', t('infoWait')));
    return root;
  }

  function questionNode(state) {
    const q = state.question;
    const phase = state.phase;
    const root = h('div', 'qv play-qv');
    root.dataset.phase = phase;
    const top = h('div', 'qv-top');
    top.append(h('span', 'qv-count', t('questionOf', { n: q.index + 1, total: state.quiz.questionCount })), h('span', 'qv-timer', t('seconds', { n: q.timeLimitSec })));
    const bar = h('div', 'qv-timebar');
    bar.append(h('div', 'qv-timebar-fill'));
    const hintKey = q.multiple ? 'selectAll' : HINTS[q.type];
    const hint = h('p', 'qv-hint', hintKey ? t(hintKey) : '');
    hint.hidden = !hintKey || phase === 'reveal';
    const isTf = q.type === 'tf';
    const typed = QK.isInput(q.type);
    const hasImages = (q.answers || []).some((a) => a.image);
    const answers = h('div', `qv-answers${isTf ? ' tf' : ''}${hasImages ? ' has-images' : ''}`);
    const status = h('p', 'qv-status');
    status.setAttribute('role', 'status');
    const submit = h('button', 'btn qv-submit', t('submit'));
    submit.type = 'button';
    submit.hidden = true;
    const questionEl = h('h2', 'qv-question', QK.questionText(q));
    const img = QK.imageNode(q, t);
    const video = QK.videoNode(q, t);
    root.append(top, bar, questionEl, ...(img ? [img] : []), ...(video ? [video] : []), hint, answers, submit, status);

    if (!q.answers) return root; // intro: only the question

    const mine = state.myAnswer ? state.myAnswer.selected : null;

    // ----- typed text, numbers, order, matching, blanks
    if (typed) {
      if (phase === 'reveal' && state.reveal) {
        const box = QK.solution(q, state.reveal.detail, { t, mine: true });
        answers.replaceWith(box);
        return root;
      }
      return typedAnswering(state, { root, questionEl, answers, submit, status, mine });
    }

    // ----- buttons
    const buttons = q.answers.map((a, i) => answerButton(a, i, isTf));
    answers.append(...buttons);

    if (phase === 'reveal' && state.reveal) {
      const correct = new Set(state.reveal.correctIds);
      const picked = new Set(state.reveal.mySelected || []);
      const poll = q.type === 'poll';
      buttons.forEach((b, i) => {
        const a = q.answers[i];
        b.disabled = true;
        if (poll) {
          // no right answer: show what everybody chose
          b.append(h('span', 'qv-count-badge', String(state.reveal.counts[a.id] ?? 0)));
          b.classList.add(picked.has(a.id) ? 'selected' : 'dim');
        } else if (correct.has(a.id)) {
          b.classList.add('correct');
          b.querySelector('.qv-mark').textContent = '✓';
        } else if (picked.has(a.id)) {
          b.classList.add('wrong');
          b.querySelector('.qv-mark').textContent = '✗';
        } else b.classList.add('dim');
      });
      return root;
    }

    // answering
    const choice = mine ? new Set(mine) : null;
    if (choice) {
      buttons.forEach((b, i) => {
        b.disabled = true;
        if (choice.has(q.answers[i].id)) b.classList.add('selected');
        else b.classList.add('dim');
      });
      status.textContent = t('answerSent');
      status.classList.add('sent');
      startTicker(state, root, { buttons: [], submit: {}, status: {} }); // the countdown keeps running, read only
      return root;
    }
    if (app.pickedFor !== q.index) {
      app.picked = new Set();
      app.pickedFor = q.index;
    }
    const lockAll = () => {
      buttons.forEach((b) => (b.disabled = true));
      submit.disabled = true;
    };
    const send = (ids) => {
      lockAll();
      sendAnswer({ answerIds: ids }, () => {
        // refused: let the player try again if the question is still open
        buttons.forEach((b) => (b.disabled = false));
        submit.disabled = app.picked.size === 0;
      });
    };
    buttons.forEach((b, i) => {
      const a = q.answers[i];
      b.addEventListener('click', () => {
        if (q.multiple) {
          if (app.picked.has(a.id)) app.picked.delete(a.id);
          else app.picked.add(a.id);
          b.classList.toggle('selected', app.picked.has(a.id));
          b.setAttribute('aria-pressed', String(app.picked.has(a.id)));
          submit.disabled = app.picked.size === 0;
        } else {
          b.classList.add('selected');
          send([a.id]);
        }
      });
      if (app.picked.has(a.id)) {
        b.classList.add('selected');
        b.setAttribute('aria-pressed', 'true');
      }
    });
    if (q.multiple) {
      submit.hidden = false;
      submit.disabled = app.picked.size === 0;
      submit.onclick = () => send([...app.picked]);
    }
    startTicker(state, root, { buttons, submit, status });
    return root;
  }

  // Typed text, a number, an order, matches or blanks: a widget and a Submit button.
  function typedAnswering(state, { root, questionEl, answers, submit, status, mine }) {
    const q = state.question;
    const widget = QK.build(q, { t, onChange: () => {
      submit.disabled = !widget.isComplete();
      app.draft = { index: q.index, value: widget.getValue() };
    } });
    if (widget.replacesQuestion) questionEl.replaceWith(widget.el);
    else {
      answers.className = 'qv-inputs';
      answers.append(widget.el);
    }
    submit.hidden = false;
    if (mine !== null && mine !== undefined) {
      widget.setValue(mine);
      widget.disable();
      submit.disabled = true;
      status.textContent = t('answerSent');
      status.classList.add('sent');
      startTicker(state, root, { buttons: [], submit: {}, status: {}, widget: null });
      return root;
    }
    if (app.draft && app.draft.index === q.index) widget.setValue(app.draft.value); // a redraw (for example after a reconnect) keeps what was typed
    submit.disabled = !widget.isComplete();
    const send = () => {
      if (!widget.isComplete()) return;
      const value = widget.getValue();
      widget.disable();
      submit.disabled = true;
      // refused: draw the question again (what was typed is kept) so the player can try again while it is still open
      sendAnswer({ answer: value }, () => app.state && show(questionNode(app.state)));
    };
    submit.onclick = send;
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('input[type="text"]')) {
        e.preventDefault();
        send();
      }
    });
    startTicker(state, root, { buttons: [], submit, status, widget });
    return root;
  }

  // The screen is built first and put on the page right after (show() stops any running countdown),
  // so the countdown starts one tick later; otherwise it would be stopped before it ever ran.
  function startTicker(state, root, ui) {
    stopTicker();
    setTimeout(() => {
      if (!root.isConnected) return; // another screen replaced this one in the meantime
      stopTicker();
      const timer = root.querySelector('.qv-timer');
      const fill = root.querySelector('.qv-timebar-fill');
      const total = state.question.timeLimitSec * 1000;
      const endsAt = state.timing.endsAt;
      const tick = () => {
        const left = L.remainingMs(endsAt, app.offset, Date.now());
        timer.textContent = t('seconds', { n: Math.ceil(left / 1000) });
        fill.style.width = `${Math.min(100, (left / total) * 100)}%`;
        if (left <= 0) {
          stopTicker();
          ui.buttons.forEach((b) => (b.disabled = true));
          if (ui.widget) ui.widget.disable();
          ui.submit.disabled = true;
          ui.status.textContent = t('timeUp');
        }
      };
      app.ticker = setInterval(tick, 100);
      tick();
    }, 0);
  }

  function sendAnswer(payload, onRefused) {
    app.socket.emit('answer', payload, (res) => {
      if (res && res.ok) return onState(res.state);
      const code = res && res.error;
      if (code === 'already_answered') return;
      banner(t(L.errorKey(code)), { error: true });
      if (code !== 'too_late' && code !== 'not_accepting') onRefused();
    });
  }

  // ---------- leaderboard

  function leaderboardRow(row, { initialRank } = {}) {
    const li = h('li', `lb-row${row.isMe ? ' me' : ''}`);
    li.append(h('span', 'lb-rank', String(initialRank ?? row.rank)), (() => {
      const box = h('span', 'lb-avatar');
      box.append(avatarNode(row.avatar, 40));
      return box;
    })(), h('span', 'lb-name', row.isMe ? `${row.name} (${t('you')})` : row.name), h('span', 'lb-points', t('pointsShort', { n: row.points })));
    return li;
  }

  function leaderboardNode(state, { animate = false } = {}) {
    const lb = state.leaderboard;
    const wrap = h('div', 'lb-wrap');
    wrap.style.width = '100%';
    wrap.append(h('h2', 'lb-title', t('leaderboard')));
    const list = h('ol', 'lb');
    wrap.append(list);
    const items = L.leaderboardItems(lb);
    const moved = lb.top.some((r) => r.prevRank != null && r.prevRank !== r.rank);
    const doAnimate = animate && moved && !reducedMotion;
    const els = new Map(lb.top.map((r) => [r, leaderboardRow(r, { initialRank: doAnimate ? r.prevRank ?? r.rank : r.rank })]));
    (doAnimate ? L.previousOrder(lb.top) : lb.top).forEach((r) => list.append(els.get(r)));
    const extras = [];
    items.slice(lb.top.length).forEach((it) => {
      const el = it.kind === 'gap' ? h('li', 'lb-gap', '⋮') : leaderboardRow(it.row);
      extras.push(el);
      list.append(el);
    });

    const arrows = () => {
      lb.top.forEach((r) => {
        const change = r.prevRank == null ? 0 : r.prevRank - r.rank;
        if (!change) return;
        els.get(r).querySelector('.lb-rank').append(h('small', `lb-move ${change > 0 ? 'up' : 'down'}`, ` ${change > 0 ? '▲' : '▼'}`));
      });
    };
    if (!doAnimate) {
      if (animate) arrows();
      return wrap;
    }
    setTimeout(() => {
      if (!list.isConnected) return;
      const first = new Map(lb.top.map((r) => [r, els.get(r).getBoundingClientRect().top]));
      const anchor = extras[0] || null;
      lb.top.forEach((r) => {
        list.insertBefore(els.get(r), anchor);
        els.get(r).querySelector('.lb-rank').textContent = String(r.rank);
      });
      lb.top.forEach((r) => {
        const el = els.get(r);
        const dy = first.get(r) - el.getBoundingClientRect().top;
        if (!dy) return;
        el.style.transform = `translateY(${dy}px)`;
        el.getBoundingClientRect(); // restart the transition from the old position
        el.classList.add('flip');
        el.style.transform = '';
        el.addEventListener('transitionend', () => el.classList.remove('flip'), { once: true });
      });
      arrows();
    }, 1100);
    return wrap;
  }

  // ---------- reveal and final

  function revealScreen(state) {
    setHeader({ feedback: true, exit: true });
    const kind = L.resultKind(state.reveal);
    const result = h('div', `result-banner ${kind}`);
    result.append(h('div', 'big', t(L.RESULT_KEYS[kind])));
    if (kind === 'correct' || kind === 'partial') result.append(h('div', '', t('pointsEarned', { n: state.reveal.myPoints })));
    const change = L.rankChange(state.me);
    const arrow = change.dir === 'up' ? ' ▲' : change.dir === 'down' ? ' ▼' : '';
    result.append(h('div', 'sub', t('youAreRank', { n: state.me.rank }) + arrow));
    show(result, questionNode(state), leaderboardNode(state, { animate: true }));
  }

  function finalScreen(state) {
    setHeader({ feedback: false, exit: true });
    const card = h('div', 'card final-card');
    card.append(h('h1', '', t('finalResults')), avatarNode(state.me.avatar, 96), h('div', 'name-big', state.me.name));
    card.append(h('div', 'muted', t('yourScore')), h('div', 'score', `${state.me.percent}%`), h('div', 'muted', `${t('pointsShort', { n: state.me.points })} · ${t('youAreRank', { n: state.me.rank })}`));
    const actions = h('div', 'final-actions');
    const pdf = h('button', 'btn large block', t('downloadPdf'));
    pdf.type = 'button';
    pdf.disabled = !app.report;
    pdf.onclick = () => downloadPdf(pdf);
    const feedback = h('button', 'btn secondary large block feedback-big', t('feedback'));
    feedback.type = 'button';
    feedback.onclick = openFeedback;
    actions.append(pdf, feedback);
    show(card, leaderboardNode(state), actions);
    if (!app.report) ensureReport(() => (pdf.disabled = !app.report));
  }

  function closedScreen() {
    setHeader({ feedback: Boolean(app.sessionName && app.name), exit: false });
    const card = h('div', 'card center-text');
    card.append(h('p', '', t('sessionClosed')));
    const actions = h('div', 'final-actions');
    if (app.report) {
      const pdf = h('button', 'btn large block', t('downloadPdf'));
      pdf.type = 'button';
      pdf.onclick = () => downloadPdf(pdf);
      actions.append(pdf);
    }
    const feedback = h('button', 'btn secondary large block', t('feedback'));
    feedback.type = 'button';
    feedback.onclick = openFeedback;
    actions.append(feedback);
    card.append(actions);
    show(card);
    screen.classList.add('center');
  }

  // ---------- report / PDF

  // The report and the server's signature are kept on the phone, so the download works after the session was closed.
  function loadCachedReport() {
    try {
      const raw = storage.getItem(L.reportKey(app.sessionName));
      const saved = raw ? JSON.parse(raw) : null;
      app.report = saved && saved.report && saved.sig ? saved : null;
    } catch {
      app.report = null;
    }
  }
  function ensureReport(done) {
    if (!app.socket || !app.socket.connected) return;
    app.socket.emit('report', {}, (res) => {
      if (res && res.ok) {
        app.report = { report: res.report, sig: res.sig };
        try {
          storage.setItem(L.reportKey(app.sessionName), JSON.stringify(app.report));
        } catch {
          /* storage full or blocked: the report is still kept in memory */
        }
      }
      if (done) done();
    });
  }
  async function downloadPdf(button) {
    if (!app.report) return banner(t('reportUnavailable'), { error: true });
    const label = button.textContent;
    button.disabled = true;
    button.textContent = t('preparingPdf');
    try {
      let blob;
      let name = 'report.pdf';
      if (window.QuizPdf) {
        // cloud version: the PDF is made right here in the browser
        const made = await window.QuizPdf.make(app.report.report || app.report, { base: window.QUIZ_CLOUD.base, brand: { appName: (window.BRAND && window.BRAND.appName) || 'Quiz', logo: window.BRAND && window.BRAND.logo, accent: window.BRAND && window.BRAND.accent } });
        blob = made.blob;
        name = made.fileName;
      } else {
        const res = await fetch('/api/report/pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(app.report) });
        if (!res.ok) throw new Error(`PDF request failed (${res.status})`);
        blob = await res.blob();
        const match = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('Content-Disposition') || '');
        if (match) name = decodeURIComponent(match[1]);
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    } catch (err) {
      reportClientError(err);
      banner(t('pdfFailed'), { error: true });
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }

  function reportClientError(err) {
    try {
      fetch('/api/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: String(err && err.message), stack: String(err && err.stack) }) });
    } catch {
      /* nothing more to do */
    }
  }

  // ---------- feedback and exit dialogs

  function openFeedback() {
    $('fb-error').textContent = '';
    $('fb-ok').hidden = true;
    $('fb-text').value = '';
    $('fb-text').disabled = false;
    $('fb-send').disabled = false;
    $('dlg-feedback').showModal();
    $('fb-text').focus();
  }
  $('btn-feedback').onclick = openFeedback;
  $('fb-close').onclick = () => $('dlg-feedback').close();
  $('form-feedback').onsubmit = async (e) => {
    e.preventDefault();
    const message = $('fb-text').value.trim();
    if (!message || app.sending) return;
    app.sending = true;
    $('fb-send').disabled = true;
    $('fb-send').textContent = t('sending');
    $('fb-error').textContent = '';
    try {
      const res = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionName: app.sessionName, name: app.name, message }) });
      if (!res.ok) throw Object.assign(new Error('feedback failed'), { status: res.status });
      $('fb-ok').textContent = t('thanks');
      $('fb-ok').hidden = false;
      $('fb-text').disabled = true;
      setTimeout(() => $('dlg-feedback').open && $('dlg-feedback').close(), 1500);
    } catch (err) {
      $('fb-error').textContent = t(err.status === 429 ? 'errRateLimited' : 'errGeneric');
      $('fb-send').disabled = false;
    } finally {
      app.sending = false;
      $('fb-send').textContent = t('send');
    }
  };

  $('btn-exit').onclick = () => $('dlg-exit').showModal();
  $('exit-cancel').onclick = () => $('dlg-exit').close();
  $('exit-confirm').onclick = () => {
    $('dlg-exit').close();
    app.leaving = true;
    app.socket.emit('leave', {}, () => {
      L.clearSaved(storage, app.code);
      app.joined = false;
      app.token = null;
      app.state = null;
      app.leaving = false;
      app.lastKey = '';
      showJoin();
    });
  };

  // ---------- connection

  function connect() {
    if (app.socket) return app.socket;
    const socket = window.io('/quiz-app/play', { reconnectionDelayMax: 3000 });
    app.socket = socket;
    socket.on('connect', () => {
      banner('');
      if (app.pendingResume) {
        app.pendingResume = false;
        resume(true); // first connection of a returning player
      } else if (app.joined) resume(false); // the connection dropped and came back
    });
    socket.on('disconnect', () => {
      if (app.joined && !app.leaving) banner(t('reconnecting'), { sticky: true });
    });
    socket.on('state', onState);
    socket.on('closed', () => {
      app.joined = false;
      L.clearSaved(storage, app.code);
      L.save(storage, app.code, { token: 'closed', name: app.name, sessionName: app.sessionName });
      closedScreen();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !socket.connected) socket.connect();
    });
    return socket;
  }

  function join(onFail) {
    connect().emit('join', { code: app.code, name: app.name, avatar: app.avatar }, (res) => {
      if (res && res.ok) {
        app.joined = true;
        app.token = res.token;
        L.save(storage, app.code, { token: res.token, name: app.name, avatar: app.avatar, sessionName: res.state.sessionName });
        onState(res.state);
      } else onFail(t(L.errorKey(res && res.error)));
    });
  }

  function resume() {
    app.socket.emit('resume', { code: app.code, token: app.token }, (res) => {
      if (res && res.ok) {
        app.joined = true;
        banner('');
        return onState(res.state);
      }
      // The server does not know this place any more (it restarted, or the session was closed): start fresh.
      L.clearSaved(storage, app.code);
      app.joined = false;
      app.token = null;
      banner('');
      if (res && res.error === 'no_session') messageScreen('sessionClosed');
      else showJoin();
    });
  }

  function onState(state) {
    app.state = state;
    app.offset = L.clockOffset(state.serverNow, Date.now());
    app.sessionName = state.sessionName;
    app.name = state.me.name;
    applyLanguage(state.quiz.language);
    const key = `${state.phase}:${state.question ? state.question.index : ''}:${state.myAnswer ? 'a' : ''}:${state.question && state.question.answers ? 'v' : ''}`;
    if (state.phase === 'lobby' && app.lastKey === 'lobby') {
      const count = $('lobby-count');
      if (count) count.textContent = t('playersJoined', { n: state.playerCount });
      return;
    }
    app.lastKey = state.phase === 'lobby' ? 'lobby' : key;
    if (state.phase === 'lobby') return showLobby(state);
    if (state.phase === 'intro' || state.phase === 'answering') {
      setHeader({ feedback: true, exit: true });
      return show(questionNode(state));
    }
    if (state.phase === 'info') {
      setHeader({ feedback: true, exit: true });
      return show(infoNode(state));
    }
    if (state.phase === 'reveal') return revealScreen(state);
    if (state.phase === 'finished') {
      loadCachedReport();
      return finalScreen(state);
    }
  }

  // ---------- start

  async function init() {
    applyLanguage(app.lang);
    app.code = L.parseCode(location.search);
    if (!app.code) return showCodeEntry();
    let info = null;
    try {
      const res = await fetch(`/api/session/${app.code}`, { cache: 'no-store' });
      if (res.status === 429) return messageScreen('errRateLimited', { retry: true });
      if (res.ok) info = await res.json();
    } catch {
      return messageScreen('errGeneric', { retry: true });
    }
    const saved = L.loadSaved(storage, app.code);
    if (saved) {
      app.name = saved.name || '';
      app.sessionName = saved.sessionName || null;
      if (saved.avatar) app.avatar = A.normalize(saved.avatar);
    }
    if (!info) {
      // The session is gone. A player who finished may still want the PDF and to leave feedback.
      if (saved && saved.sessionName) {
        loadCachedReport();
        return closedScreen();
      }
      return messageScreen('quizNotFound');
    }
    app.info = info;
    applyLanguage(info.language);
    setBackground(info.background);
    document.title = info.title;
    if (saved && saved.token && saved.token !== 'closed') {
      app.token = saved.token;
      app.pendingResume = true;
      connect();
      return;
    }
    if (!info.joinable) return messageScreen('quizEnded');
    showJoin();
  }

  init().catch((err) => {
    reportClientError(err);
    messageScreen('errGeneric', { retry: true });
  });
})();
