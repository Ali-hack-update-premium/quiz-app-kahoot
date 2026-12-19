// Players' feedback: who wrote it, in which session, and what.
(function () {
  'use strict';
  const { el, formatDate } = window.Admin;

  // Session names look like "Quiz title_2026-12-19_16-53-52"; show them as "Quiz title · 19/12/2026 - 16:53".
  function sessionLabel(name) {
    const m = /^(.*)_(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-(\d\d)(?:_\d+)?$/.exec(name);
    return m ? `${m[1]} · ${m[4]}/${m[3]}/${m[2]} - ${m[5]}:${m[6]}` : name;
  }

  function render(f) {
    return el(
      'li',
      { class: 'fb' },
      el('div', { class: 'fb-head' }, el('strong', { dir: 'auto' }, f.playerName), el('span', { class: 'muted' }, 'in'), el('span', { class: 'badge', title: f.sessionName }, sessionLabel(f.sessionName)), el('span', { class: 'log-time muted' }, formatDate(f.createdAt))),
      el('p', { class: 'fb-text', dir: 'auto' }, f.message)
    );
  }

  window.LogView({ nav: 'feedback', endpoint: '/api/admin/logs/feedback', key: 'feedback', render, emptyText: 'No feedback yet.', noMatchText: 'No feedback matches your search.' });
})();
