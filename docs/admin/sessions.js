// Open sessions (live, updated over the admin socket) and the list of saved sessions.
(function () {
  'use strict';
  const { api, el, formatDate, renderHeader } = window.Admin;
  const enc = encodeURIComponent;
  const $ = (id) => document.getElementById(id);
  const PHASES = { lobby: 'بانتظار اللاعبين', intro: 'جارية', answering: 'جارية', reveal: 'جارية', finished: 'منتهية' };

  function message(text) {
    $('message').textContent = text || '';
    $('message').hidden = !text;
  }

  function drawActive(sessions) {
    $('active').hidden = sessions.length === 0;
    $('active-empty').hidden = sessions.length !== 0;
    $('active-rows').replaceChildren(
      ...sessions.map((s) =>
        el(
          'tr',
          {},
          el('td', {}, el('a', { href: `/quiz-app-kahoot/admin/session.html?code=${enc(s.code)}` }, s.quizTitle)),
          el('td', {}, el('strong', {}, s.code)),
          el('td', { class: 'muted' }, formatDate(s.createdAt)),
          el('td', {}, el('span', { class: `badge${s.phase === 'finished' ? '' : ' live-badge'}` }, PHASES[s.phase] || s.phase)),
          el('td', {}, String(s.playerCount)),
          el(
            'td',
            {},
            el(
              'div',
              { class: 'row-actions' },
              el('a', { class: 'btn small', href: `/quiz-app-kahoot/admin/session.html?code=${enc(s.code)}` }, 'فتح'),
              el(
                'button',
                {
                  class: 'btn secondary small danger',
                  type: 'button',
                  onclick: async () => {
                    if (!confirm(`هل تريد إغلاق جلسة «${s.quizTitle}» (${s.code})؟ سيتم إنهاء جلسة اللاعبين.`)) return;
                    try {
                      await api('DELETE', `/api/admin/sessions/${enc(s.code)}`);
                      await load();
                    } catch (err) {
                      message(err.message);
                    }
                  },
                },
                'إغلاق'
              )
            )
          )
        )
      )
    );
  }

  function drawHistory(sessions) {
    $('history').hidden = sessions.length === 0;
    $('history-empty').hidden = sessions.length !== 0;
    $('history-rows').replaceChildren(
      ...sessions.map((s) =>
        el(
          'tr',
          {},
          el('td', {}, el('a', { href: `/quiz-app-kahoot/admin/session-result.html?name=${enc(s.sessionName)}` }, s.quizTitle)),
          el('td', { class: 'muted' }, formatDate(s.startedAt)),
          el('td', { class: 'hide-narrow muted' }, formatDate(s.endedAt)),
          el('td', {}, String(s.playerCount)),
          el('td', {}, el('div', { class: 'row-actions' }, el('a', { class: 'btn secondary small', href: `/quiz-app-kahoot/admin/session-result.html?name=${enc(s.sessionName)}` }, 'النتائج')))
        )
      )
    );
  }

  async function load() {
    const [active, history] = await Promise.all([api('GET', '/api/admin/sessions'), api('GET', '/api/admin/sessions/history')]);
    $('loading').hidden = true;
    drawActive(active.sessions);
    drawHistory(history.sessions);
  }

  renderHeader('sessions');
  load().catch((err) => {
    $('loading').hidden = true;
    message(err.message);
  });
  // The list of open sessions follows the server, and the saved list is refreshed when a session was saved or closed.
  const socket = window.io('/quiz-app-kahoot/admin');
  socket.on('sessions', (list) => {
    drawActive(list.map((s) => ({ ...s })));
    api('GET', '/api/admin/sessions/history').then((h) => drawHistory(h.sessions)).catch(() => {});
  });
})();
