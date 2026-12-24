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
  const MAX_VIDEO_BYTES = 40 * 1024 * 1024;

  const QUESTION_TOOLBAR = [['bold', 'italic', 'underline', 'strike'], [{ list: 'ordered' }, { list: 'bullet' }], [{ color: [] }, { background: [] }], [{ direction: 'rtl' }, { align: [] }], ['clean']];
  const ANSWER_TOOLBAR = [['bold', 'italic', 'underline'], [{ direction: 'rtl' }], ['clean']];

  let quiz = M.newQuiz();
  let savedName = null; // the title the quiz has on disk; null until it was saved once
  let openIndex = 0; // which question card is expanded (-1: none)
  let dirty = false;
  let pendingEditors = []; // editors are created after their card is in the page
  let quillOf = {}; // the question text editor of each open card (for the "Insert blank" button)
  let blankRedraws = {}; // redraws the blanks list of a fill-in question when the text gets or loses a blank
  let cards = [];

  // ---------- small helpers

  function markDirty() {
    dirty = true;
    const status = $('status');
    status.textContent = 'تغييرات غير محفوظة';
    status.classList.add('unsaved');
  }

  function markSaved() {
    dirty = false;
    const status = $('status');
    status.textContent = `حُفظ في ${window.DateTime.time(new Date())}`;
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
    $('errors-title').textContent = title || 'يرجى تصحيح ما يلي:';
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
      el('span', { class: 'badge' }, M.TYPE_LABELS[q.type] || q.type),
      el('span', { class: 'q-summary' }, htmlToText(q.text) || 'سؤال جديد'),
      problems.length ? el('span', { class: 'badge bad', title: problems.join('\n') }, 'غير مكتمل') : null,
      el('span', { class: 'q-meta' }, q.type === 'info' ? 'بدون نقاط' : M.UNSCORED.includes(q.type) ? `${q.timeLimitSec} ث · بدون نقاط` : `${q.timeLimitSec} ث · ${q.weight * 1000} نقطة`),
      el(
        'span',
        { class: 'q-tools' },
        tool('↑', 'تحريك لأعلى', () => moveQuestion(i, i - 1), i === 0),
        tool('↓', 'تحريك لأسفل', () => moveQuestion(i, i + 1), i === last),
        tool('⧉', 'نسخ السؤال', () => duplicateQuestion(i), quiz.questions.length >= M.LIMITS.questions),
        tool('✕', 'حذف السؤال', () => deleteQuestion(i), quiz.questions.length <= 1)
      )
    );
  }

  function refreshHeader(i) {
    const card = cards[i];
    if (!card) return;
    card.querySelector('.q-head').replaceWith(buildHeader(quiz.questions[i], i));
    $('weight-total').textContent = `مجموع النقاط: ${M.totalWeight(quiz) * 1000}`;
  }

  function update(i, q, { rerender = true } = {}) {
    quiz.questions[i] = q;
    markDirty();
    if (rerender) renderQuestions();
    else refreshHeader(i);
  }

  function numberField(label, value, { min, max, fallback, onValue, displayScale = 1 }) {
    const input = el('input', { type: 'number', min: String(min * displayScale), max: String(max * displayScale), step: String(displayScale), value: String(value * displayScale) });
    input.addEventListener('input', () => onValue(input.value === '' ? NaN : Number(input.value) / displayScale));
    input.addEventListener('change', () => {
      const fixed = M.clampInt(Number(input.value) / displayScale, min, max, fallback);
      input.value = String(fixed * displayScale);
      onValue(fixed);
    });
    return el('label', { class: 'field' }, label, input);
  }

  // ---------- pictures

  async function uploadPicture(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return void showErrors(['اختر صورة JPG أو PNG أو WebP.']);
    if (file.size > MAX_IMAGE_BYTES) return void showErrors(['الصورة كبيرة جدًا. الحد الأقصى 5 ميغابايت.']);
    const form = new FormData();
    form.append('file', file);
    try {
      const result = await api('POST', '/api/admin/backgrounds', form);
      clearErrors();
      return result.file;
    } catch (err) {
      showErrors([err.message]);
      return undefined;
    }
  }

  async function uploadVideo(file) {
    if (!/^video\/(mp4|webm)$/.test(file.type)) return void showErrors(['اختر فيديو MP4 أو WebM.']);
    if (file.size > MAX_VIDEO_BYTES) return void showErrors(['الفيديو كبير جدًا. الحد الأقصى 40 ميغابايت.']);
    const form = new FormData();
    form.append('file', file);
    try {
      const result = await api('POST', '/api/admin/videos', form);
      clearErrors();
      return result.file;
    } catch (err) {
      showErrors([err.message]);
      return undefined;
    }
  }

  // Like pictureField, for the question video: a small player, Add / Change / Remove buttons.
  function videoField(file, onSet) {
    const input = el('input', { type: 'file', accept: 'video/mp4,video/webm', hidden: true });
    const status = el('span', { class: 'muted', role: 'status' });
    input.addEventListener('change', async () => {
      const chosen = input.files[0];
      input.value = '';
      if (!chosen) return;
      status.textContent = 'جارٍ الرفع…';
      const name = await uploadVideo(chosen);
      status.textContent = '';
      if (name) onSet(name);
    });
    return el(
      'div',
      { class: 'picture-field video-field' },
      file ? el('video', { class: 'video-thumb', src: `${window.QUIZ_WORKER}/backgrounds/${file}`, controls: true, preload: 'metadata', muted: true }) : null,
      el('button', { class: 'btn secondary small', type: 'button', onclick: () => input.click() }, file ? 'تغيير الفيديو' : '+ فيديو للسؤال (MP4 أو WebM، حتى 40 ميغابايت)'),
      file ? el('button', { class: 'btn secondary small', type: 'button', 'aria-label': 'إزالة الفيديو', onclick: () => onSet(null) }, '✕') : null,
      status,
      input
    );
  }

  // A small picture with Add / Change / Remove buttons. onSet gets the new file name, or null for "no picture".
  function pictureField(label, file, onSet, { small = false } = {}) {
    const input = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
    input.addEventListener('change', async () => {
      const chosen = input.files[0];
      input.value = '';
      if (!chosen) return;
      const name = await uploadPicture(chosen);
      if (name) onSet(name);
    });
    return el(
      'div',
      { class: `picture-field${small ? ' small' : ''}` },
      file ? el('img', { class: 'picture-thumb', src: `${window.QUIZ_WORKER}/backgrounds/${file}`, alt: '' }) : null,
      el('button', { class: 'btn secondary small', type: 'button', onclick: () => input.click() }, file ? `تغيير ${label}` : `+ ${label}`),
      file ? el('button', { class: 'btn secondary small', type: 'button', 'aria-label': `إزالة ${label}`, onclick: () => onSet(null) }, '✕') : null,
      input
    );
  }

  // ---------- small editors for the kinds of questions

  function plainInput(value, { placeholder, label, maxlength = 120, onInput, dir }) {
    const input = el('input', { type: 'text', value: value || '', placeholder, maxlength: String(maxlength), 'aria-label': label, autocomplete: 'off', dir: dir || I18n.dirOf(quiz.language), lang: quiz.language });
    input.addEventListener('input', () => onInput(input.value));
    return input;
  }

  // A list of short texts (accepted answers), at least `min`, at most `max`.
  function listEditor(values, { label, placeholder, min = 1, max, onChange }) {
    const host = el('div', { class: 'list-editor' });
    const draw = (list) => {
      host.replaceChildren(
        ...list.map((v, k) =>
          el(
            'div',
            { class: 'list-row' },
            plainInput(v, { placeholder, label: `${label} ${k + 1}`, onInput: (text) => { list[k] = text; onChange(list.slice()); } }),
            el('button', { class: 'btn secondary small', type: 'button', 'aria-label': `إزالة ${label} ${k + 1}`, disabled: list.length <= min, onclick: () => { list.splice(k, 1); onChange(list.slice()); draw(list); } }, '✕')
          )
        ),
        el('div', {}, el('button', { class: 'btn secondary small', type: 'button', disabled: list.length >= max, onclick: () => { list.push(''); onChange(list.slice()); draw(list); } }, '+ إضافة إجابة مقبولة أخرى'))
      );
    };
    draw((values && values.length ? values : ['']).slice());
    return host;
  }

  const set = (i, patch, opts) => update(i, { ...quiz.questions[i], ...patch }, opts);

  // ---------- the part of a question card that depends on its kind

  function answersSection(q, i) {
    if (q.type === 'tf') {
      const lang = quiz.language;
      const choose = (id) => update(i, M.setTfCorrect(q, id));
      const pressed = (id) => String(q.answers.find((a) => a.id === id).correct);
      return el(
        'div',
        {},
        el('span', { class: 'field-label' }, 'الإجابة الصحيحة (يرى اللاعبون هاتين الكلمتين بلغة الاختبار)'),
        el(
          'div',
          { class: 'tf-choice' },
          el('button', { type: 'button', 'aria-pressed': pressed('true'), onclick: () => choose('true') }, I18n.t(lang, 'true')),
          el('button', { type: 'button', 'aria-pressed': pressed('false'), onclick: () => choose('false') }, I18n.t(lang, 'false'))
        )
      );
    }

    if (q.type === 'text') {
      return el(
        'div',
        { class: 'answers' },
        el('span', { class: 'field-label' }, 'الإجابات المقبولة (لا يُفرَّق بين الحروف الكبيرة والصغيرة، وتُتجاهل المسافات الزائدة والتشكيل)'),
        listEditor(q.accepted, { label: 'إجابة مقبولة', placeholder: 'مثال: باريس', max: M.LIMITS.accepted, onChange: (list) => { quiz.questions[i].accepted = list; markDirty(); refreshHeader(i); } })
      );
    }

    if (q.type === 'number') {
      const field = (key, label, hint) =>
        el('label', { class: 'field' }, label, (() => {
          const input = el('input', { type: 'number', step: 'any', value: String(q.number[key]), 'aria-label': label, title: hint });
          input.addEventListener('input', () => {
            quiz.questions[i].number[key] = input.value === '' ? NaN : Number(input.value);
            markDirty();
            refreshHeader(i);
          });
          return input;
        })());
      return el(
        'div',
        {},
        el('span', { class: 'field-label' }, 'يحرّك اللاعبون شريط تمرير (أو يكتبون رقمًا). الدرجة كاملة ضمن هامش التسامح، وتقل النقاط حتى ثلاثة أضعاف الهامش.'),
        el('div', { class: 'q-row' }, field('min', 'أصغر رقم'), field('max', 'أكبر رقم'), field('step', 'الخطوة'), field('correct', 'الرقم الصحيح'), field('tolerance', 'هامش التسامح (± يُحتسب صحيحًا)'))
      );
    }

    if (q.type === 'order') {
      const move = (k, to) => update(i, { ...q, items: M.moveItem(q.items, k, to) });
      return el(
        'div',
        { class: 'answers' },
        el('span', { class: 'field-label' }, 'العناصر بالترتيب الصحيح، من الأول إلى الأخير. يراها اللاعبون مبعثرة.'),
        q.items.map((item, k) =>
          el(
            'div',
            { class: 'list-row' },
            el('span', { class: 'row-num' }, String(k + 1)),
            plainInput(item.text, { placeholder: `العنصر ${k + 1}`, label: `العنصر ${k + 1}`, onInput: (text) => { quiz.questions[i].items[k].text = text; markDirty(); refreshHeader(i); } }),
            el('button', { class: 'btn secondary small', type: 'button', 'aria-label': `نقل العنصر ${k + 1} لأعلى`, disabled: k === 0, onclick: () => move(k, k - 1) }, '↑'),
            el('button', { class: 'btn secondary small', type: 'button', 'aria-label': `نقل العنصر ${k + 1} لأسفل`, disabled: k === q.items.length - 1, onclick: () => move(k, k + 1) }, '↓'),
            el('button', { class: 'btn secondary small', type: 'button', 'aria-label': `إزالة العنصر ${k + 1}`, disabled: q.items.length <= M.LIMITS.items.min, onclick: () => update(i, { ...q, items: q.items.filter((_, n) => n !== k) }) }, '✕')
          )
        ),
        el('div', {}, el('button', { class: 'btn secondary small', type: 'button', disabled: q.items.length >= M.LIMITS.items.max, onclick: () => update(i, { ...q, items: [...q.items, { id: `i_${Math.random().toString(36).slice(2, 10)}`, text: '' }] }) }, '+ إضافة عنصر'))
      );
    }

    if (q.type === 'match') {
      return el(
        'div',
        { class: 'answers' },
        el('span', { class: 'field-label' }, 'أزواج مترابطة. يرى اللاعبون الطرف الأول ويختارون ما يطابقه من قائمة مبعثرة.'),
        q.pairs.map((pair, k) =>
          el(
            'div',
            { class: 'list-row pair-row' },
            plainInput(pair.left, { placeholder: 'الطرف الأول', label: `الزوج ${k + 1} الطرف الأول`, onInput: (text) => { quiz.questions[i].pairs[k].left = text; markDirty(); refreshHeader(i); } }),
            el('span', { class: 'row-num' }, '↔'),
            plainInput(pair.right, { placeholder: 'الطرف الثاني', label: `الزوج ${k + 1} الطرف الثاني`, onInput: (text) => { quiz.questions[i].pairs[k].right = text; markDirty(); refreshHeader(i); } }),
            el('button', { class: 'btn secondary small', type: 'button', 'aria-label': `إزالة الزوج ${k + 1}`, disabled: q.pairs.length <= M.LIMITS.items.min, onclick: () => update(i, { ...q, pairs: q.pairs.filter((_, n) => n !== k) }) }, '✕')
          )
        ),
        el('div', {}, el('button', { class: 'btn secondary small', type: 'button', disabled: q.pairs.length >= M.LIMITS.items.max, onclick: () => update(i, { ...q, pairs: [...q.pairs, { id: `i_${Math.random().toString(36).slice(2, 10)}`, left: '', right: '' }] }) }, '+ إضافة زوج'))
      );
    }

    if (q.type === 'fill') return blanksSection(q, i);
    if (q.type === 'info') return el('p', { class: 'muted' }, 'شريحة المعلومات ليس فيها إجابات ولا نقاط. تبقى على الشاشة حتى تضغط «التالي».');

    // multiple choice and poll
    const poll = q.type === 'poll';
    return el(
      'div',
      { class: 'answers' },
      el('span', { class: 'field-label' }, poll ? 'الخيارات (يصوّت اللاعبون؛ لا يوجد خيار صحيح ولا أحد يحصل على نقاط)' : 'الإجابات: علّم كل إجابة صحيحة (علّم أكثر من واحدة ليصبح السؤال «اختر كل ما ينطبق»)'),
      q.answers.map((a, j) => {
        const host = el('div', {});
        pendingEditors.push(() =>
          makeEditor(host, a.text, {
            toolbar: ANSWER_TOOLBAR,
            placeholder: `${poll ? 'خيار' : 'إجابة'} ${j + 1}`,
            onChange: (html) => {
              quiz.questions[i].answers[j].text = html;
              markDirty();
              refreshHeader(i);
            },
          })
        );
        const row = el(
          'div',
          { class: `answer-row${a.correct ? ' correct' : ''}${poll ? ' poll' : ''}` },
          poll
            ? el('span', { class: 'row-num' }, String(j + 1))
            : el('input', {
                type: 'checkbox',
                checked: a.correct,
                'aria-label': `الإجابة ${j + 1} صحيحة`,
                onchange: (e) => {
                  row.classList.toggle('correct', e.target.checked);
                  update(i, M.toggleCorrect(quiz.questions[i], a.id), { rerender: false });
                },
              }),
          el('div', { class: 'answer-main' }, host, pictureField('صورة', a.image || null, (file) => { quiz.questions[i].answers[j].image = file || undefined; markDirty(); renderQuestions(); }, { small: true })),
          el('button', { class: 'btn secondary small', type: 'button', 'aria-label': `إزالة الإجابة ${j + 1}`, title: 'إزالة', disabled: q.answers.length <= M.LIMITS.answers.min, onclick: () => update(i, M.removeAnswer(quiz.questions[i], a.id)) }, '✕')
        );
        return row;
      }),
      el('div', {}, el('button', { class: 'btn secondary small', type: 'button', disabled: q.answers.length >= M.LIMITS.answers.max, onclick: () => update(i, M.addAnswer(quiz.questions[i])) }, poll ? '+ إضافة خيار' : '+ إضافة إجابة'))
    );
  }

  // Fill in the blanks: the text carries [[1]], [[2]] ... and each blank has its own accepted answers.
  function blanksSection(q, i) {
    const host = el('div', { class: 'blanks' });
    const draw = () => {
      const cur = quiz.questions[i];
      host.replaceChildren(
        ...cur.blanks.map((b, k) =>
          el(
            'div',
            { class: 'blank-box' },
            el('span', { class: 'field-label' }, `الفراغ ${k + 1}: الإجابات المقبولة`),
            listEditor(b.accepted, { label: `إجابة الفراغ ${k + 1}`, placeholder: 'إجابة مقبولة', max: M.LIMITS.accepted, onChange: (list) => { quiz.questions[i].blanks[k].accepted = list; markDirty(); refreshHeader(i); } })
          )
        ),
        el(
          'label',
          { class: 'check-row' },
          el('input', { type: 'checkbox', checked: Boolean(cur.wordBank), onchange: (e) => { quiz.questions[i].wordBank = e.target.checked; markDirty(); } }),
          'يختار اللاعبون من قائمة كلمات بدلًا من الكتابة (أول إجابة مقبولة لكل فراغ)'
        )
      );
    };
    blankRedraws[i] = draw;
    draw();
    return el('div', {}, el('span', { class: 'field-label' }, 'اكتب الجملة أعلاه واضغط «إدراج فراغ» حيث تنقص الكلمة. تُرقَّم الفراغات [[1]]، [[2]] ...'), host);
  }

  function questionBody(q, i) {
    const unscored = M.UNSCORED.includes(q.type);
    const typeSelect = el(
      'select',
      { 'aria-label': 'نوع السؤال', onchange: (e) => update(i, M.changeType(quiz.questions[i], e.target.value)) },
      M.TYPES.map(([value, label]) => el('option', { value, selected: q.type === value }, label))
    );

    const textHost = el('div', {});
    pendingEditors.push(() => {
      quillOf[i] = makeEditor(textHost, q.text, {
        toolbar: QUESTION_TOOLBAR,
        placeholder: q.type === 'info' ? 'اكتب النص المراد عرضه' : 'اكتب السؤال',
        onChange: (html) => {
          const cur = quiz.questions[i];
          cur.text = html;
          if (cur.type === 'fill') {
            const synced = M.syncBlanks(cur);
            const changed = synced.blanks.length !== cur.blanks.length;
            quiz.questions[i] = synced;
            if (changed && blankRedraws[i]) blankRedraws[i]();
          }
          markDirty();
          refreshHeader(i);
        },
      });
    });

    const insertBlank = q.type === 'fill'
      ? el('button', {
          class: 'btn secondary small',
          type: 'button',
          disabled: M.nextBlankNumber(q) > M.LIMITS.blanks,
          onclick: () => {
            const quill = quillOf[i];
            const n = M.nextBlankNumber(quiz.questions[i]);
            if (!quill || n > M.LIMITS.blanks) return;
            const at = quill.getSelection(true);
            quill.insertText(at ? at.index : quill.getLength() - 1, `[[${n}]]`, 'user');
            quill.focus();
          },
        }, 'إدراج فراغ')
      : null;

    return el(
      'div',
      { class: 'q-body' },
      el(
        'div',
        { class: 'q-row' },
        el('label', { class: 'field' }, 'نوع السؤال', typeSelect),
        q.type === 'info' ? null : numberField('الحد الزمني (بالثواني)', q.timeLimitSec, { min: M.LIMITS.timeLimitSec.min, max: M.LIMITS.timeLimitSec.max, fallback: M.LIMITS.timeLimitSec.default, onValue: (v) => { quiz.questions[i].timeLimitSec = v; markDirty(); refreshHeader(i); } }),
        unscored ? el('p', { class: 'muted field' }, q.type === 'poll' ? 'الاستطلاع لا تُحتسب فيه نقاط.' : 'بدون نقاط.') : numberField('النقاط (×1000)', q.weight, { min: M.LIMITS.weight.min, max: M.LIMITS.weight.max, fallback: M.LIMITS.weight.default, displayScale: 1000, onValue: (v) => { quiz.questions[i].weight = v; markDirty(); refreshHeader(i); } })
      ),
      el('div', {}, el('span', { class: 'field-label' }, q.type === 'info' ? 'النص' : 'السؤال'), textHost, insertBlank),
      pictureField('صورة للسؤال', q.image || null, (file) => { quiz.questions[i].image = file; markDirty(); renderQuestions(); }),
      videoField(q.video || null, (file) => { if (file) quiz.questions[i].video = file; else delete quiz.questions[i].video; markDirty(); renderQuestions(); }),
      answersSection(q, i)
    );
  }

  function renderQuestions() {
    pendingEditors = [];
    quillOf = {};
    blankRedraws = {};
    cards = quiz.questions.map((q, i) => el('article', { class: `q-card${i === openIndex ? ' open' : ''}` }, buildHeader(q, i), i === openIndex ? questionBody(q, i) : null));
    $('questions').replaceChildren(...cards);
    pendingEditors.forEach((create) => create()); // now that the cards are in the page
    $('weight-total').textContent = `مجموع النقاط: ${M.totalWeight(quiz) * 1000}`;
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
    if (!M.htmlIsEmpty(q.text) && !confirm(`هل تريد حذف السؤال ${i + 1}؟`)) return;
    quiz.questions.splice(i, 1);
    if (i < openIndex) openIndex -= 1;
    openIndex = Math.min(openIndex, quiz.questions.length - 1);
    markDirty();
    renderQuestions();
  }

  // ---------- quiz settings: title, language, background

  function renderBackground() {
    $('bg-preview').style.backgroundImage = quiz.background ? `url("${window.QUIZ_WORKER}/backgrounds/${quiz.background}")` : '';
    $('bg-note').textContent = quiz.background ? 'صورة مخصصة' : 'الخلفية الافتراضية';
    $('bg-reset').disabled = !quiz.background;
  }

  function renderTimeNote() {
    const n = Number(quiz.timeWeight) || 0;
    $('time-weight-note').textContent = n
      ? `${n}٪ من وزن كل سؤال يعتمد على السرعة: الإجابة الفورية تحتفظ به كاملًا، والإجابة في الثانية الأخيرة تحتفظ بـ ${100 - n}٪. والباقي للإجابة الصحيحة.`
      : 'متوقف: تُحتسب الإجابة الصحيحة أو الخاطئة فقط، لا السرعة.';
  }

  function fillSettings() {
    $('title').value = quiz.title || '';
    $('language').value = quiz.language || 'ar';
    $('time-weight').value = String(quiz.timeWeight || 0);
    renderTimeNote();
    $('page-title').textContent = savedName ? 'تعديل الاختبار' : 'اختبار جديد';
    renderBackground();
  }

  async function uploadBackground(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return showErrors(['اختر صورة JPG أو PNG أو WebP.']);
    if (file.size > MAX_IMAGE_BYTES) return showErrors(['الصورة كبيرة جدًا. الحد الأقصى 5 ميغابايت.']);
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
        if (clash && confirm(`يوجد اختبار باسم «${quiz.title}» بالفعل. هل تريد استبداله بهذا؟`)) {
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
        const url = `/quiz-app-kahoot/preview/?quiz=${enc(saved.title)}`;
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
    $('time-weight').addEventListener('input', (e) => {
      const n = Math.round(Number(e.target.value));
      quiz.timeWeight = Number.isFinite(n) ? Math.min(50, Math.max(0, n)) : 0;
      renderTimeNote();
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
        el('div', { class: 'card errors', role: 'alert' }, 'محرّر النصوص (Quill) غير موجود. أوقف التطبيق، ونفّذ "npm install" في مجلد التطبيق، ثم شغّله مرة أخرى.')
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
        showErrors([err.message], 'تعذّر فتح هذا الاختبار.');
        $('save').disabled = $('save-preview').disabled = $('add-question').disabled = true;
        return;
      }
    }
    fillSettings();
    renderQuestions();
  }

  init();
})();
