// System error log: one line per error, click to open the details and the stack trace.
(function () {
  'use strict';
  const { el, formatDate } = window.Admin;

  function render(e) {
    const body = el('div', { class: 'log-body' });
    if (e.details) body.append(el('h4', {}, 'Details'), el('pre', {}, e.details));
    if (e.stack) body.append(el('h4', {}, 'Stack trace'), el('pre', {}, e.stack));
    if (!e.details && !e.stack) body.append(el('p', { class: 'muted' }, 'No more details were recorded.'));
    return el(
      'li',
      {},
      el(
        'details',
        {},
        el('summary', {}, el('span', { class: 'log-time muted' }, formatDate(e.createdAt)), e.source ? el('span', { class: 'badge' }, e.source) : null, el('span', { class: 'log-msg', dir: 'auto' }, e.message)),
        body
      )
    );
  }

  window.LogView({ nav: 'errors', endpoint: '/api/admin/logs/errors', key: 'errors', render, emptyText: 'No errors have been logged. 🎉', noMatchText: 'No error matches your search.' });
})();
