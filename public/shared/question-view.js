// The question screen, used by the admin preview and by players.
//
//   const view = QuestionView.create(container, { lang: 'de', onSubmit(ids, info) {...} });
//   view.showQuestion(question, { index: 0, total: 10 });   // 3 s big question, then answers and the countdown
//   view.reveal();                                          // mark the correct answers (needs answer.correct)
//
// The 3 second introduction does not count towards the time limit: the countdown starts when the answers appear.
(function () {
  'use strict';

  const SHAPES = ['▲', '◆', '●', '■', '★', '⬟'];
  const INTRO_MS = 3000;
  const TICK_MS = 100;

  function h(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function create(root, options = {}) {
    const { lang = 'en', introMs = INTRO_MS, onSubmit = () => {}, onPhase = () => {} } = options;
    const t = (key, vars) => window.I18n.t(lang, key, vars);

    let phase = 'idle';
    let current = null;
    let selected = new Set();
    let locked = false;
    let endAt = 0;
    let introTimer = null;
    let tickTimer = null;
    let buttons = [];

    root.classList.add('qv');
    root.setAttribute('dir', window.I18n.dirOf(lang));
    root.setAttribute('lang', lang);

    const count = h('span', 'qv-count');
    const timer = h('span', 'qv-timer');
    const fill = h('div', 'qv-timebar-fill');
    const bar = h('div', 'qv-timebar');
    bar.append(fill);
    const question = h('h2', 'qv-question');
    const hint = h('p', 'qv-hint');
    const answers = h('div', 'qv-answers');
    const submit = h('button', 'btn qv-submit');
    submit.type = 'button';
    const status = h('p', 'qv-status');
    status.setAttribute('role', 'status');
    const top = h('div', 'qv-top');
    top.append(count, timer);
    root.replaceChildren(top, bar, question, hint, answers, submit, status);

    function setPhase(next) {
      phase = next;
      root.dataset.phase = next;
      onPhase(next);
    }

    function stopTimers() {
      clearTimeout(introTimer);
      clearInterval(tickTimer);
      introTimer = tickTimer = null;
    }

    function lock(ids, info) {
      if (locked) return;
      locked = true;
      buttons.forEach((b) => (b.disabled = true));
      submit.disabled = true;
      onSubmit(ids, info);
    }

    function tick() {
      const remaining = Math.max(0, endAt - performance.now());
      const total = current.timeLimitSec * 1000;
      timer.textContent = t('seconds', { n: Math.ceil(remaining / 1000) });
      fill.style.width = `${(remaining / total) * 100}%`;
      if (remaining <= 0) {
        clearInterval(tickTimer);
        tickTimer = null;
        if (!locked) {
          status.textContent = t('timeUp');
          lock([...selected], { timedOut: true });
        }
      }
    }

    function startAnswering() {
      introTimer = null;
      setPhase('answering');
      endAt = performance.now() + current.timeLimitSec * 1000; // the countdown starts now, after the introduction
      tickTimer = setInterval(tick, TICK_MS);
      tick();
    }

    function buildAnswer(a, i, isTf) {
      const colorIndex = isTf ? (a.id === 'true' ? 2 : 1) : (i % 4) + 1; // True is blue, False is red
      const button = h('button', 'qv-answer');
      button.type = 'button';
      button.dataset.id = a.id;
      button.style.setProperty('--c', `var(--answer-${colorIndex})`);
      const shape = h('span', 'qv-shape', SHAPES[i % SHAPES.length]);
      shape.setAttribute('aria-hidden', 'true');
      button.append(shape, h('span', 'qv-label', isTf ? t(a.id) : a.text), h('span', 'qv-mark'));
      button.addEventListener('click', () => {
        if (phase !== 'answering' || locked) return;
        if (current.multiple) {
          if (selected.has(a.id)) selected.delete(a.id);
          else selected.add(a.id);
          button.classList.toggle('selected', selected.has(a.id));
          button.setAttribute('aria-pressed', String(selected.has(a.id)));
          submit.disabled = selected.size === 0;
        } else {
          selected = new Set([a.id]);
          button.classList.add('selected');
          lock([a.id], { timedOut: false });
        }
      });
      return button;
    }

    function showQuestion(q, { index = 0, total = 1 } = {}) {
      stopTimers();
      current = q;
      selected = new Set();
      locked = false;
      const isTf = q.type === 'tf';
      count.textContent = t('questionOf', { n: index + 1, total });
      timer.textContent = t('seconds', { n: q.timeLimitSec });
      fill.style.width = '100%';
      question.textContent = q.text;
      hint.textContent = q.multiple ? t('selectAll') : '';
      hint.hidden = !q.multiple;
      status.textContent = '';
      buttons = q.answers.map((a, i) => buildAnswer(a, i, isTf));
      answers.className = `qv-answers${isTf ? ' tf' : ''}${!isTf && !q.multiple && q.answers.length > 4 ? '' : ''}`;
      answers.replaceChildren(...buttons);
      submit.textContent = t('submit');
      submit.disabled = true;
      submit.hidden = !q.multiple;
      submit.onclick = () => lock([...selected], { timedOut: false });
      setPhase('intro');
      introTimer = setTimeout(startAnswering, introMs);
    }

    // Marks the correct answers. Needs `correct` on each answer (the admin preview has it, players get it from the server later).
    function reveal() {
      if (!current) return;
      stopTimers();
      locked = true;
      buttons.forEach((button, i) => {
        const a = current.answers[i];
        button.disabled = true;
        const mark = button.querySelector('.qv-mark');
        button.classList.remove('selected');
        if (a.correct) {
          button.classList.add('correct');
          mark.textContent = '✓';
        } else if (selected.has(a.id)) {
          button.classList.add('wrong');
          mark.textContent = '✗';
        } else {
          button.classList.add('dim');
        }
      });
      submit.hidden = true;
      setPhase('reveal');
    }

    function skipIntro() {
      if (phase === 'intro') {
        clearTimeout(introTimer);
        startAnswering();
      }
    }

    function destroy() {
      stopTimers();
      root.replaceChildren();
    }

    return { showQuestion, reveal, skipIntro, destroy, getPhase: () => phase };
  }

  window.QuestionView = { create, INTRO_MS };
})();
