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
        location.href = `/quiz-app-kahoot/admin/session.html?code=${enc(session.code)}`;
      } catch (err) {
        button.disabled = false;
        throw err;
      }
    });
  }

  // The cloud site makes PDFs in the browser. The code for it is big, so it is only loaded when it is needed.
  let pdfCode = null;
  function loadPdfCode() {
    if (window.QuizPdf) return Promise.resolve();
    if (!pdfCode) {
      pdfCode = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = `${window.QUIZ_CLOUD.base}/shared/pdf.js`;
        script.onload = resolve;
        script.onerror = () => {
          pdfCode = null;
          script.remove();
          reject(new Error('تعذّر إنشاء ملف PDF. تحقق من اتصالك وحاول مرة أخرى.'));
        };
        document.head.append(script);
      });
    }
    return pdfCode;
  }

  function saveFile(url, name) {
    const link = el('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
  }

  // The questions with their correct answers as a PDF, straight from the quiz: no session needed.
  function downloadAnswers(quiz, button) {
    return run(async () => {
      if (!window.QUIZ_CLOUD) return saveFile(`${BASE}/${enc(quiz.name)}/answers.pdf`, '');
      const label = button.textContent;
      button.disabled = true;
      button.textContent = 'جارٍ تجهيز ملف PDF…';
      try {
        const [solved, brand] = await Promise.all([api('GET', `${BASE}/${enc(quiz.name)}/player-view`), window.brandReady, loadPdfCode()]);
        const { blob, fileName } = await window.QuizPdf.make(window.QuizPdf.answerKey(solved), { base: window.QUIZ_CLOUD.base, brand: brand || {} });
        const url = URL.createObjectURL(blob);
        saveFile(url, fileName);
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      } finally {
        button.disabled = false;
        button.textContent = label;
      }
    });
  }

  function row(quiz) {
    const damaged = quiz.error === 'damaged';
    const actions = [];
    if (!damaged) {
      actions.push(
        el('button', { class: 'btn small', type: 'button', title: 'افتح جلسة مباشرة بهذا الاختبار', onclick: (event) => startSession(quiz, event.currentTarget) }, '▶ بدء الجلسة'),
        el('a', { class: 'btn secondary small', href: `/quiz-app-kahoot/admin/designer.html?name=${enc(quiz.name)}` }, 'تعديل'),
        el('a', { class: 'btn secondary small', href: `/quiz-app-kahoot/preview/?quiz=${enc(quiz.name)}`, target: '_blank', rel: 'noopener' }, 'معاينة'),
        el('button', { class: 'btn secondary small', type: 'button', title: 'تنزيل الأسئلة مع الإجابات الصحيحة', onclick: (event) => downloadAnswers(quiz, event.currentTarget) }, 'PDF الإجابات'),
        el('button', { class: 'btn secondary small', type: 'button', onclick: () => run(async () => { await api('POST', `${BASE}/${enc(quiz.name)}/duplicate`); await load(); }) }, 'نسخ')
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
              if (!confirm(`هل تريد حذف اختبار «${quiz.name}»؟ لا يمكن التراجع عن ذلك.`)) return;
              await api('DELETE', `${BASE}/${enc(quiz.name)}`);
              await load();
            }),
        },
        'حذف'
      )
    );

    return el(
      'tr',
      {},
      el('td', {}, damaged ? el('span', {}, quiz.name, ' ', el('span', { class: 'badge bad', title: 'تعذّر قراءة الملف' }, 'ملف تالف')) : el('a', { href: `/quiz-app-kahoot/admin/designer.html?name=${enc(quiz.name)}` }, quiz.name)),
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
