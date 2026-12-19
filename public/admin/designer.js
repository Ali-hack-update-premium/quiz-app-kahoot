// The Quiz Designer page: edit a quiz, with rich text editors for questions and answers.
(function () {
  'use strict';
  const { api, el, renderHeader } = window.Admin;
  const M = window.QuizModel;
  const I18n = window.I18n;
  const BASE = '/api/admin/templates';
  const enc = encodeURIComponent;
  const $ = (id) => document.getElementById(id);
  const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

  const QUESTION_TOOLBAR = [['bold', 'italic', 'underline', 'strike'], [{ list: 'ordered' }, { list: 'bullet' }], [{ color: [] }, { background: [] }], [{ direction: 'rtl' }, { align: [] }], ['clean']];
  const ANSWER_TOOLBAR = [['bold', 'italic', 'underline'], [{ direction: 'rtl' }], ['clean']];

  let quiz = M.newQuiz();
  let savedName = null; // the title the quiz has on disk; null until it was saved once
  let openIndex = 0; // which question card is expanded (-1: none)
  let dirty = false;
  let pendingEditors = []; // editors are created after their card is in the page
  let cards = [];

  // ---------- small helpers

  function markDirty() {
    dirty = true;
    const status = $('status');
    status.textContent = 'Unsaved changes';
    status.classList.add('unsaved');
  }

  function markSaved() {
    dirty = false;
    const status = $('status');
    status.textContent = `Saved at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    status.classList.remove('unsaved');
  }

  // Plain text of some HTML, without ever running it.
  function htmlToText(html) {
    return new DOMParser().parseFromString(html || '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
  }

  const editorHtml = (quill) => (quill.getText().trim() === '' ? '' : quill.getSemanticHTML());

  function showErrors(items, title) {
    const list = $('errors-list');
    list.replaceChildren(
      ...items.map((item) => {
        const message = typeof item === 'string' ? item : item.message;
        const question = typeof item === 'string' ? null : item.question;
        return el('li', {}, question ? el('button', { type: 'button', onclick: () => openQuestion(question - 1) }, message) : message);
      })
    );
    $('errors-title').textContent = title || 'Please fix the following:';
    $('errors').hidden = false;
    $('errors').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function clearErrors() {
    $('errors').hidden = true;
  }

  function openQuestion(index) {
    openIndex = index;
    renderQuestions();
    if (cards[index]) cards[index].scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // After a question moved from one position to another, keep the same card open.
  function followOpen(from, to) {
    if (openIndex === from) openIndex = to;
    else if (from < openIndex && to >= openIndex) openIndex -= 1;
    else if (from > openIndex && to <= openIndex) openIndex += 1;
  }

  // ---------- rich text editors

  function makeEditor(host, html, { toolbar, placeholder, onChange }) {
    // Quill puts its toolbar next to the host element, so give toolbar and editor their own box.
    const wrap = document.createElement('div');
    wrap.className = 'editor-wrap';
    host.replaceWith(wrap);
    wrap.appendChild(host);
    const quill = new Quill(host, { theme: 'snow', placeholder, modules: { toolbar } });
    if (html) quill.setContents(quill.clipboard.convert({ html }), 'silent');
    quill.root.setAttribute('dir', I18n.dirOf(quiz.language));
    quill.root.setAttribute('lang', quiz.language);
    quill.on('text-change', (delta, previous, source) => {
      if (source !== 'silent') onChange(editorHtml(quill));
    });
    return quill;
  }

  // ---------- question cards

  function buildHeader(q, i) {
    const isOpen = i === openIndex;
    const problems = M.questionProblems(q);
    const stop = (fn) => (event) => {
      event.stopPropagation();
      fn();
    };
    const tool = (label, title, fn, disabled) => el('button', { class: 'btn secondary small', type: 'button', 'aria-label': title, title, disabled, onclick: stop(fn) }, label);
    const last = quiz.questions.length - 1;

    return el(
      'div',
      {
        class: 'q-head',
        role: 'button',
        tabindex: '0',
        'aria-expanded': String(isOpen),
        onclick: () => {
          openIndex = isOpen ? -1 : i;
          renderQuestions();
        },
        onkeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.currentTarget.click();
          }
        },
      },
      el('span', { class: 'q-num' }, String(i + 1)),
      el('span', { class: 'badge' }, q.type === 'tf' ? 'True / False' : 'Multiple choice'),
      el('span', { class: 'q-summary' }, htmlToText(q.text) || 'New question'),
      problems.length ? el('span', { class: 'badge bad', title: problems.join('\n') }, 'Incomplete') : null,
      el('span', { class: 'q-meta' }, `${q.timeLimitSec}s · ${q.weight} pts`),
      el(
        'span',
        { class: 'q-tools' },
        tool('↑', 'Move up', () => moveQuestion(i, i - 1), i === 0),
        tool('↓', 'Move down', () => moveQuestion(i, i + 1), i === last),
        tool('⧉', 'Duplicate question', () => duplicateQuestion(i), quiz.questions.length >= M.LIMITS.questions),
        tool('✕', 'Delete question', () => deleteQuestion(i), quiz.questions.length <= 1)
      )
    );
  }

  function refreshHeader(i) {
    const card = cards[i];
    if (!card) return;
    card.querySelector('.q-head').replaceWith(buildHeader(quiz.questions[i], i));
    $('weight-total').textContent = `Total weight: ${M.totalWeight(quiz)}`;
  }

  function update(i, q, { rerender = true } = {}) {
    quiz.questions[i] = q;
    markDirty();
    if (rerender) renderQuestions();
    else refreshHeader(i);
  }

  function numberField(label, value, { min, max, fallback, onValue }) {
    const input = el('input', { type: 'number', min: String(min), max: String(max), step: '1', value: String(value) });
    input.addEventListener('input', () => onValue(input.value === '' ? NaN : Number(input.value)));
    input.addEventListener('change', () => {
      const fixed = M.clampInt(input.value, min, max, fallback);
      input.value = String(fixed);
      onValue(fixed);
    });
    return el('label', { class: 'field' }, label, input);
  }

  function answersSection(q, i) {
    if (q.type === 'tf') {
      const lang = quiz.language;
      const choose = (id) => update(i, M.setTfCorrect(q, id));
      const pressed = (id) => String(q.answers.find((a) => a.id === id).correct);
      return el(
        'div',
        {},
        el('span', { class: 'field-label' }, 'Correct answer (players see these words in the quiz language)'),
        el(
          'div',
          { class: 'tf-choice' },
          el('button', { type: 'button', 'aria-pressed': pressed('true'), onclick: () => choose('true') }, I18n.t(lang, 'true')),
          el('button', { type: 'button', 'aria-pressed': pressed('false'), onclick: () => choose('false') }, I18n.t(lang, 'false'))
        )
      );
    }

    return el(
      'div',
      { class: 'answers' },
      el('span', { class: 'field-label' }, 'Answers: tick every correct answer'),
      q.answers.map((a, j) => {
        const host = el('div', {});
        pendingEditors.push(() =>
          makeEditor(host, a.text, {
            toolbar: ANSWER_TOOLBAR,
            placeholder: `Answer ${j + 1}`,
            onChange: (html) => {
              quiz.questions[i].answers[j].text = html;
              markDirty();
              refreshHeader(i);
            },
          })
        );
        const row = el(
          'div',
          { class: `answer-row${a.correct ? ' correct' : ''}` },
          el('input', {
            type: 'checkbox',
            checked: a.correct,
            'aria-label': `Answer ${j + 1} is correct`,
            onchange: (e) => {
              row.classList.toggle('correct', e.target.checked);
              update(i, M.toggleCorrect(quiz.questions[i], a.id), { rerender: false });
            },
          }),
          host,
          el('button', { class: 'btn secondary small', type: 'button', 'aria-label': `Remove answer ${j + 1}`, title: 'Remove answer', disabled: q.answers.length <= M.LIMITS.answers.min, onclick: () => update(i, M.removeAnswer(quiz.questions[i], a.id)) }, '✕')
        );
        return row;
      }),
      el('div', {}, el('button', { class: 'btn secondary small', type: 'button', disabled: q.answers.length >= M.LIMITS.answers.max, onclick: () => update(i, M.addAnswer(quiz.questions[i])) }, '+ Add answer'))
    );
  }

  function questionBody(q, i) {
    const typeButton = (type, label) => el('button', { type: 'button', 'aria-pressed': String(q.type === type), onclick: () => q.type !== type && update(i, M.changeType(quiz.questions[i], type)) }, label);

    const textHost = el('div', {});
    pendingEditors.push(() =>
      makeEditor(textHost, q.text, {
        toolbar: QUESTION_TOOLBAR,
        placeholder: 'Type the question',
        onChange: (html) => {
          quiz.questions[i].text = html;
          markDirty();
          refreshHeader(i);
        },
      })
    );

    return el(
      'div',
      { class: 'q-body' },
      el(
        'div',
        { class: 'q-row' },
        el('div', {}, el('span', { class: 'field-label' }, 'Question type'), el('div', { class: 'seg' }, typeButton('mcq', 'Multiple choice'), typeButton('tf', 'True / False'))),
        numberField('Time limit (seconds)', q.timeLimitSec, { min: M.LIMITS.timeLimitSec.min, max: M.LIMITS.timeLimitSec.max, fallback: M.LIMITS.timeLimitSec.default, onValue: (v) => { quiz.questions[i].timeLimitSec = v; markDirty(); refreshHeader(i); } }),
        numberField('Weight (points)', q.weight, { min: M.LIMITS.weight.min, max: M.LIMITS.weight.max, fallback: M.LIMITS.weight.default, onValue: (v) => { quiz.questions[i].weight = v; markDirty(); refreshHeader(i); } })
      ),
      el('div', {}, el('span', { class: 'field-label' }, 'Question'), textHost),
      answersSection(q, i)
    );
  }

  function renderQuestions() {
    pendingEditors = [];
    cards = quiz.questions.map((q, i) => el('article', { class: `q-card${i === openIndex ? ' open' : ''}` }, buildHeader(q, i), i === openIndex ? questionBody(q, i) : null));
    $('questions').replaceChildren(...cards);
    pendingEditors.forEach((create) => create()); // now that the cards are in the page
    $('weight-total').textContent = `Total weight: ${M.totalWeight(quiz)}`;
    $('add-question').disabled = quiz.questions.length >= M.LIMITS.questions;
  }

  function moveQuestion(from, to) {
    if (to < 0 || to >= quiz.questions.length) return;
    quiz.questions = M.moveItem(quiz.questions, from, to);
    followOpen(from, to);
    markDirty();
    renderQuestions();
  }

  function duplicateQuestion(i) {
    quiz.questions.splice(i + 1, 0, M.duplicateQuestion(quiz.questions[i]));
    markDirty();
    openQuestion(i + 1);
  }

  function deleteQuestion(i) {
    const q = quiz.questions[i];
    if (!M.htmlIsEmpty(q.text) && !confirm(`Delete question ${i + 1}?`)) return;
    quiz.questions.splice(i, 1);
    if (i < openIndex) openIndex -= 1;
    openIndex = Math.min(openIndex, quiz.questions.length - 1);
    markDirty();
    renderQuestions();
  }

  // ---------- quiz settings: title, language, background

  function renderBackground() {
    $('bg-preview').style.backgroundImage = quiz.background ? `url("/backgrounds/${quiz.background}")` : '';
    $('bg-note').textContent = quiz.background ? 'Custom image' : 'Default background';
    $('bg-reset').disabled = !quiz.background;
  }

  function fillSettings() {
    $('title').value = quiz.title || '';
    $('language').value = quiz.language || 'en';
    $('page-title').textContent = savedName ? 'Edit quiz' : 'New quiz';
    renderBackground();
  }

  async function uploadBackground(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return showErrors(['Choose a JPG, PNG or WebP image.']);
    if (file.size > MAX_IMAGE_BYTES) return showErrors(['The image is too large. The maximum size is 5 MB.']);
    const form = new FormData();
    form.append('file', file);
    try {
      const result = await api('POST', '/api/admin/backgrounds', form);
      quiz.background = result.file;
      markDirty();
      renderBackground();
      clearErrors();
    } catch (err) {
      showErrors([err.message]);
    }
  }

  // ---------- saving

  async function saveQuiz() {
    // A new quiz is created. If the title is taken, the admin may replace the existing quiz.
    if (!savedName) {
      try {
        return await api('POST', BASE, quiz);
      } catch (err) {
        const clash = err.status === 409 && err.code === 'exists';
        if (clash && confirm(`A quiz called “${quiz.title}” already exists. Replace it with this one?`)) {
          return api('PUT', `${BASE}/${enc(quiz.title)}`, quiz);
        }
        throw err;
      }
    }
    return api('PUT', `${BASE}/${enc(savedName)}`, quiz);
  }

  async function save({ preview = false } = {}) {
    clearErrors();
    // Opened right now, while the click still counts, and pointed at the quiz once it is saved.
    const previewWindow = preview ? window.open('', 'quiz-preview') : null;
    $('save').disabled = $('save-preview').disabled = true;
    try {
      const saved = await saveQuiz();
      quiz = saved;
      savedName = saved.title;
      history.replaceState(null, '', `?name=${enc(saved.title)}`);
      fillSettings();
      renderQuestions();
      markSaved();
      if (preview) {
        const url = `/preview/?quiz=${enc(saved.title)}`;
        if (previewWindow) previewWindow.location.href = url;
        else window.open(url, '_blank');
      }
    } catch (err) {
      if (previewWindow) previewWindow.close();
      if (err.details && err.details.length) showErrors(err.details, err.message);
      else showErrors([err.message]);
    } finally {
      $('save').disabled = $('save-preview').disabled = false;
    }
  }

  // ---------- start

  function bindEvents() {
    $('title').addEventListener('input', (e) => {
      quiz.title = e.target.value;
      markDirty();
    });
    $('language').addEventListener('change', (e) => {
      quiz.language = e.target.value;
      markDirty();
      renderQuestions(); // editors switch direction, True/False shows the new words
    });
    $('bg-upload').addEventListener('click', () => $('bg-file').click());
    $('bg-file').addEventListener('change', (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) uploadBackground(file);
    });
    $('bg-reset').addEventListener('click', () => {
      quiz.background = null;
      markDirty();
      renderBackground();
    });
    $('add-question').addEventListener('click', () => {
      quiz.questions.push(M.newQuestion());
      markDirty();
      openQuestion(quiz.questions.length - 1);
    });
    $('save').addEventListener('click', () => save());
    $('save-preview').addEventListener('click', () => save({ preview: true }));
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
      }
    });
    window.addEventListener('beforeunload', (e) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  async function init() {
    if (typeof Quill === 'undefined') {
      document.querySelector('main').prepend(
        el('div', { class: 'card errors', role: 'alert' }, 'The text editor (Quill) is missing. Stop the app, run "npm install" in the quiz-app folder, then start it again.')
      );
      return;
    }
    renderHeader('quizzes');
    bindEvents();
    const name = new URLSearchParams(location.search).get('name');
    if (name) {
      try {
        quiz = await api('GET', `${BASE}/${enc(name)}`);
        savedName = quiz.title;
      } catch (err) {
        showErrors([err.message], 'This quiz could not be opened.');
        $('save').disabled = $('save-preview').disabled = $('add-question').disabled = true;
        return;
      }
    }
    fillSettings();
    renderQuestions();
  }

  init();
})();
