// Admin preview: plays a saved quiz the way a player sees it, without starting a session.
// The admin moves between questions by hand (Previous / Next), exactly like in a real session.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const name = params.get('quiz');

  let quiz = null;
  let index = 0;
  let view = null;

  function message(text) {
    $('pv-message').textContent = text;
    $('pv-message').hidden = !text;
  }

  function updateButtons() {
    const total = quiz ? quiz.questions.length : 0;
    $('pv-prev').disabled = !quiz || index <= 0;
    $('pv-next').disabled = !quiz || index >= total; // index === total is the end screen
    $('pv-replay').disabled = !quiz || index >= total;
  }

  function showEnd() {
    if (view) view.destroy();
    const lang = quiz.language;
    const box = document.createElement('div');
    box.className = 'pv-end';
    box.setAttribute('dir', window.I18n.dirOf(lang));
    box.setAttribute('lang', lang);
    const title = document.createElement('h2');
    title.textContent = window.I18n.t(lang, 'finished');
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'btn';
    again.textContent = window.I18n.t(lang, 'restart');
    again.addEventListener('click', () => show(0));
    box.append(title, again);
    $('pv-view').replaceChildren(box);
    updateButtons();
  }

  function show(i) {
    index = i;
    if (i >= quiz.questions.length) return showEnd();
    if (view) view.destroy();
    const host = document.createElement('div');
    $('pv-view').replaceChildren(host);
    view = window.QuestionView.create(host, {
      lang: quiz.language,
      // In a preview every answer counts as "everyone has answered", so the correct answers are shown right away.
      onSubmit: () => view.reveal(),
    });
    view.showQuestion(quiz.questions[i], { index: i, total: quiz.questions.length });
    updateButtons();
  }

  async function init() {
    $('pv-prev').addEventListener('click', () => show(index - 1));
    $('pv-next').addEventListener('click', () => show(index + 1));
    $('pv-replay').addEventListener('click', () => show(index));
    updateButtons();

    if (!name) return message('No quiz was chosen. Open the preview from the quiz list or the designer.');
    let res;
    try {
      res = await fetch(`/api/admin/templates/${encodeURIComponent(name)}/player-view`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    } catch {
      return message('Could not reach the server.');
    }
    if (res.status === 401) return void (location.href = '/quiz-app/admin/login.html');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return message(data.error || 'This quiz could not be opened.');

    quiz = data;
    document.title = `Preview: ${quiz.title}`;
    $('pv-title').textContent = quiz.title;
    document.documentElement.lang = 'en';
    // The quiz's own background, or the default one from the theme.
    if (quiz.background) $('stage').style.setProperty('--quiz-background', `url("${window.QUIZ_WORKER || ''}${quiz.background}")`);
    if (quiz.questions.length === 0) return message(window.I18n.t(quiz.language, 'noQuestions'));
    show(0);
  }

  init();
})();
