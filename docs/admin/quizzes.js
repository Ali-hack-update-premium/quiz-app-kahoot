// The quiz list: open, preview, duplicate and delete quizzes.
(function () {
  'use strict';
  const { api, el, formatDate, renderHeader, LANGUAGE_NAMES } = window.Admin;
  const BASE = '/api/admin/templates';
  const enc = encodeURIComponent;

  const rows = document.getElementById('rows');
  const table = document.getElementById('list');
  const empty = document.getElementById('empty');
  const loading = document.getElementById('loading');
  const message = document.getElementById('message');

  function showMessage(text) {
    message.textContent = text || '';
    message.hidden = !text;
  }

  async function run(action) {
    showMessage('');
    try {
      await action();
    } catch (err) {
      showMessage(err.message);
    }
  }

  // Opens a new session for the quiz and goes straight to its page (QR code, joined players, controls).
  function startSession(quiz, button) {
    return run(async () => {
      button.disabled = true;
      try {
        const session = await api('POST', '/api/admin/sessions', { quiz: quiz.name });
        location.href = `/quiz-app/admin/session.html?code=${enc(session.code)}`;
      } catch (err) {
        button.disabled = false;
        throw err;
      }
    });
  }

  function row(quiz) {
    const damaged = quiz.error === 'damaged';
    const actions = [];
    if (!damaged) {
      actions.push(
        el('button', { class: 'btn small', type: 'button', title: 'Open a live session with this quiz', onclick: (event) => startSession(quiz, event.currentTarget) }, '▶ Start session'),
        el('a', { class: 'btn secondary small', href: `/quiz-app/admin/designer.html?name=${enc(quiz.name)}` }, 'Edit'),
        el('a', { class: 'btn secondary small', href: `/quiz-app/preview/?quiz=${enc(quiz.name)}`, target: '_blank', rel: 'noopener' }, 'Preview'),
        el('button', { class: 'btn secondary small', type: 'button', onclick: () => run(async () => { await api('POST', `${BASE}/${enc(quiz.name)}/duplicate`); await load(); }) }, 'Duplicate')
      );
    }
    actions.push(
      el(
        'button',
        {
          class: 'btn secondary small danger',
          type: 'button',
          onclick: () =>
            run(async () => {
              if (!confirm(`Delete the quiz “${quiz.name}”? This cannot be undone.`)) return;
              await api('DELETE', `${BASE}/${enc(quiz.name)}`);
              await load();
            }),
        },
        'Delete'
      )
    );

    return el(
      'tr',
      {},
      el('td', {}, damaged ? el('span', {}, quiz.name, ' ', el('span', { class: 'badge bad', title: 'The file cannot be read' }, 'Damaged file')) : el('a', { href: `/quiz-app/admin/designer.html?name=${enc(quiz.name)}` }, quiz.name)),
      el('td', {}, damaged ? '' : LANGUAGE_NAMES[quiz.language] || quiz.language || ''),
      el('td', {}, damaged ? '' : String(quiz.questionCount)),
      el('td', { class: 'hide-narrow muted' }, formatDate(quiz.modifiedAt)),
      el('td', {}, el('div', { class: 'row-actions' }, actions))
    );
  }

  async function load() {
    const { quizzes } = await api('GET', BASE);
    loading.hidden = true;
    rows.replaceChildren(...quizzes.map(row));
    table.hidden = quizzes.length === 0;
    empty.hidden = quizzes.length !== 0;
  }

  renderHeader('quizzes');
  run(load).finally(() => {
    loading.hidden = true;
  });
})();
