// Shared by every admin page: the header with navigation, and a small wrapper around fetch.
(function () {
  'use strict';

  const NAV = [
    { id: 'quizzes', label: 'Quizzes', href: '/quiz-app/admin/' },
    { id: 'sessions', label: 'Sessions', href: '/quiz-app/admin/sessions.html' },
    { id: 'feedback', label: 'Feedback', href: '/quiz-app/admin/feedback.html' },
    { id: 'errors', label: 'Error log', href: '/quiz-app/admin/errors.html' },
  ];

  const LANGUAGE_NAMES = { en: 'English', de: 'Deutsch', ar: 'العربية' };

  class ApiError extends Error {
    constructor(status, message, details, code) {
      super(message);
      this.status = status;
      this.details = details || null;
      this.code = code || null;
    }
  }

  // Sends JSON (or a FormData upload) and returns the parsed answer. Throws ApiError with a readable message.
  async function api(method, url, body) {
    const init = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
    if (body instanceof FormData) {
      init.body = body;
    } else if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url, init);
    } catch {
      throw new ApiError(0, 'Could not reach the server.');
    }
    if (res.status === 401) {
      location.href = '/quiz-app/admin/login.html';
      throw new ApiError(401, 'Please log in again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status}).`, data.details, data.code);
    return data;
  }

  // el('button', { class: 'btn', onclick: fn }, 'Text', childNode)  -- text is always inserted as text, never as HTML.
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
      else if (key === 'class') node.className = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children.flat()) {
      if (child === undefined || child === null || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  // dd/mm/yyyy - hh:mm everywhere (see shared/datetime.js)
  const formatDate = (iso) => window.DateTime.format(iso);

  function renderHeader(active) {
    const header = document.getElementById('app-header');
    if (!header) return;
    header.className = 'app-header';
    header.replaceChildren(
      el('img', { class: 'brand-logo small', 'data-brand-logo': true, alt: '', hidden: true }),
      el('strong', { class: 'app-title' }, el('span', { 'data-brand-name': true }, 'Quiz'), ' Admin'),
      el(
        'nav',
        { 'aria-label': 'Admin' },
        NAV.map((item) => el('a', { href: item.href, class: item.id === active ? 'active' : null, 'aria-current': item.id === active ? 'page' : null }, item.label))
      ),
      el(
        'button',
        {
          class: 'btn secondary',
          type: 'button',
          onclick: async () => {
            await fetch('/api/admin/logout', { method: 'POST' });
            location.href = '/quiz-app/admin/login.html';
          },
        },
        'Log out'
      )
    );
  }

  window.Admin = { api, ApiError, el, formatDate, renderHeader, LANGUAGE_NAMES };
})();
