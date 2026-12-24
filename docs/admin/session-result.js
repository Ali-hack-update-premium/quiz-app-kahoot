// A saved session: final ranking and how each question went. The full data is in the downloadable file.
(function () {
  'use strict';
  const { api, el, formatDate, displayPoints, renderHeader } = window.Admin;
  const $ = (id) => document.getElementById(id);
  const name = new URLSearchParams(location.search).get('name') || '';
  const KINDS = { mcq: 'اختيار من متعدد', tf: 'صح / خطأ', text: 'اكتب الإجابة', number: 'رقم', order: 'ترتيب', match: 'مطابقة', fill: 'فراغات', poll: 'استطلاع', info: 'شريحة معلومات' };

  function plain(html) {
    // DOMParser builds an inert document (nothing runs, nothing loads); only its text is used
    return new DOMParser().parseFromString(String(html), 'text/html').body.textContent || '';
  }

  async function init() {
    renderHeader('sessions');
    try {
      const r = await api('GET', `/api/admin/sessions/history/${encodeURIComponent(name)}`);
      $('title').textContent = r.quizTitle;
      $('subtitle').textContent = `${formatDate(r.startedAt)} → ${formatDate(r.endedAt)}`;
      $('ranking').replaceChildren(
        ...r.players.map((p) => el('tr', {}, el('td', {}, String(p.rank)), el('td', {}, p.name), el('td', {}, `${displayPoints(p.points)} / ${displayPoints(p.maxPoints)}`), el('td', {}, `${p.percent}%`)))
      );
      $('ranking-card').hidden = false;
      const questions = (r.quiz && r.quiz.questions) || [];
      $('questions').replaceChildren(
        ...questions.map((q, k) => {
          const answered = r.players.filter((p) => p.answers[k] && p.answers[k].answered).length;
          const full = r.players.filter((p) => p.answers[k] && p.answers[k].fraction === 1).length;
          const scored = q.type !== 'poll' && q.type !== 'info';
          const text = plain(q.text || '');
          return el('tr', {}, el('td', {}, String(k + 1)), el('td', { class: 'muted' }, KINDS[q.type] || q.type), el('td', {}, text.length > 90 ? `${text.slice(0, 90)}…` : text), el('td', {}, q.type === 'info' ? '—' : `${answered} / ${r.players.length}`), el('td', {}, scored ? `${full} / ${r.players.length}` : '—'));
        })
      );
      $('questions-card').hidden = questions.length === 0;
      if (r.leftPlayers && r.leftPlayers.length) {
        $('left').textContent = r.leftPlayers.map((p) => p.name).join(', ');
        $('left-card').hidden = false;
      }
      const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'text/plain' });
      const link = $('download');
      link.href = URL.createObjectURL(blob);
      link.download = `${r.sessionName}.txt`;
      link.hidden = false;
    } catch (err) {
      $('message').textContent = err.message;
      $('message').hidden = false;
    }
  }
  init();
})();
