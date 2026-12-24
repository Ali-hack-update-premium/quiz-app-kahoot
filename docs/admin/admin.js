// Shared by every admin page: the header with navigation, and a small wrapper around fetch.
(function () {
  'use strict';

  const NAV = [
    { id: 'quizzes', label: 'الاختبارات', href: '/quiz-app-kahoot/admin/' },
    { id: 'sessions', label: 'الجلسات', href: '/quiz-app-kahoot/admin/sessions.html' },
    { id: 'feedback', label: 'الملاحظات', href: '/quiz-app-kahoot/admin/feedback.html' },
    { id: 'errors', label: 'سجل الأخطاء', href: '/quiz-app-kahoot/admin/errors.html' },
  ];

  const LANGUAGE_NAMES = { en: 'الإنجليزية', de: 'الألمانية', ar: 'العربية' };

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
      throw new ApiError(0, 'تعذّر الوصول إلى الخادم.');
    }
    if (res.status === 401) {
      location.href = '/quiz-app-kahoot/admin/login.html';
      throw new ApiError(401, 'يرجى تسجيل الدخول مرة أخرى.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.error || `فشل الطلب (${res.status}).`, data.details, data.code);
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

  // Point values are enlarged in the UI only; scoring and stored data stay unchanged.
  const displayPoints = (value) => Math.round((Number(value) || 0) * 1000);

  // dd/mm/yyyy - hh:mm everywhere (see shared/datetime.js)
  const formatDate = (iso) => window.DateTime.format(iso);

  function renderHeader(active) {
    const header = document.getElementById('app-header');
    if (!header) return;
    header.className = 'app-header';
    header.replaceChildren(
      el('img', { class: 'brand-logo small', 'data-brand-logo': true, alt: '', hidden: true }),
      el('strong', { class: 'app-title' }, el('span', { 'data-brand-name': true }, 'اختبار'), ' · الإدارة'),
      el(
        'nav',
        { 'aria-label': 'الإدارة' },
        NAV.map((item) => el('a', { href: item.href, class: item.id === active ? 'active' : null, 'aria-current': item.id === active ? 'page' : null }, item.label))
      ),
      el(
        'button',
        {
          class: 'btn secondary',
          type: 'button',
          onclick: async () => {
            await fetch('/api/admin/logout', { method: 'POST' });
            location.href = '/quiz-app-kahoot/admin/login.html';
          },
        },
        'تسجيل الخروج'
      )
    );
  }

  window.Admin = { api, ApiError, el, formatDate, displayPoints, renderHeader, LANGUAGE_NAMES };
})();
