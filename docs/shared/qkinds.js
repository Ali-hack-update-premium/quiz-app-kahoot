// The kinds of questions that are not "pick a button": typed text, a number, putting things in order, matching, filling blanks.
// Shared by the player page, the admin session screen and the preview, so all three look and work the same.
//
//   const w = QKinds.build(question, { t, onChange });   w.el  w.getValue()  w.isComplete()  w.setValue(v)  w.disable()
//   QKinds.solution(question, detail, { t, mine })       the right answer (and the player's, when mine is true) as a node
//
// A question comes either from the server's state (kind data under question.data) or flat from the preview.
(function () {
  'use strict';

  const INPUT_TYPES = ['text', 'number', 'order', 'match', 'fill'];
  const isInput = (type) => INPUT_TYPES.includes(type);
  const dataOf = (q) => q.data || q;

  function h(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  const imageNode = (q, t) => {
    if (!q.image) return null;
    const img = h('img', 'qv-image');
    img.src = q.image;
    img.alt = t('pictureOf');
    img.decoding = 'async';
    return img;
  };

  // The question video. The screens are redrawn on every update from the server, so the same <video> element is
  // handed out again for the same file: it keeps its place and keeps playing instead of restarting.
  // autoplay: start by itself (muted when the browser demands it); controls stay available either way.
  let videoCache = null;
  const videoNode = (q, t, { autoplay = true } = {}) => {
    if (!q.video) return null;
    if (videoCache && videoCache.src === q.video) {
      const v = videoCache.el;
      if (!v.paused) setTimeout(() => { if (v.isConnected && v.paused && !v.ended) v.play().catch(() => {}); }, 0); // moving it pauses it
      return v;
    }
    if (videoCache) videoCache.el.pause();
    const v = h('video', 'qv-video');
    v.controls = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.setAttribute('aria-label', t('videoOf'));
    v.src = q.video;
    if (autoplay) {
      v.muted = true; // phones and browsers only start silent videos by themselves; the sound is one tap away
      v.autoplay = true;
    }
    videoCache = { src: q.video, el: v };
    return v;
  };

  // The label inside an answer button: an optional picture and the text.
  function labelNode(a, isTf, t) {
    const label = h('span', 'qv-label');
    if (a.image) {
      const img = h('img', 'qv-answer-image');
      img.src = a.image;
      img.alt = '';
      label.append(img);
    }
    const text = isTf ? t(a.id) : a.text;
    if (text) label.append(h('span', 'qv-label-text', text));
    if (a.image) label.classList.add('has-image');
    return label;
  }

  // The question text; blanks show as a line while the question is not yet answerable.
  const questionText = (q) => (q.type === 'fill' ? q.text.replace(/\[\[\d{1,2}\]\]/g, '_____') : q.text);

  // ---------- input widgets

  function decimalsOf(step) {
    const s = String(step);
    return s.includes('.') ? s.split('.')[1].length : 0;
  }

  function buildText(q, { t, onChange }) {
    const input = h('input', 'qv-input');
    input.type = 'text';
    input.maxLength = 200;
    input.autocomplete = 'off';
    input.autocapitalize = 'off';
    input.spellcheck = false;
    input.dir = 'auto';
    input.placeholder = t('typeAnswer');
    input.setAttribute('aria-label', t('typeAnswer'));
    input.enterKeyHint = 'send';
    input.addEventListener('input', onChange);
    return {
      el: input,
      getValue: () => input.value.trim(),
      isComplete: () => input.value.trim() !== '',
      setValue: (v) => (input.value = v == null ? '' : String(v)),
      disable: () => (input.disabled = true),
      focus: () => input.focus(),
    };
  }

  function buildNumber(q, { t, onChange }) {
    const { min, max, step } = dataOf(q).number;
    const decimals = decimalsOf(step);
    const snap = (v) => {
      const n = Math.min(max, Math.max(min, Math.round((v - min) / step) * step + min));
      return Number(n.toFixed(decimals));
    };
    const wrap = h('div', 'qv-number');
    const value = h('output', 'qv-number-value');
    const range = h('input', 'qv-range');
    range.type = 'range';
    range.min = String(min);
    range.max = String(max);
    range.step = String(step);
    range.setAttribute('aria-label', t('yourNumber'));
    const typed = h('input', 'qv-input qv-number-input');
    typed.type = 'number';
    typed.min = String(min);
    typed.max = String(max);
    typed.step = String(step);
    typed.inputMode = 'decimal';
    typed.setAttribute('aria-label', t('yourNumber'));
    const ends = h('div', 'qv-range-ends');
    ends.append(h('span', '', String(min)), h('span', '', String(max)));
    let current = snap((min + max) / 2);
    const set = (v, from) => {
      current = v;
      value.textContent = String(v);
      if (from !== 'range') range.value = String(v);
      if (from !== 'typed') typed.value = String(v);
    };
    set(current);
    range.addEventListener('input', () => {
      set(Number(range.value), 'range');
      onChange();
    });
    typed.addEventListener('input', () => {
      const n = Number(typed.value.replace(',', '.'));
      if (typed.value !== '' && Number.isFinite(n)) {
        current = Math.min(max, Math.max(min, n));
        value.textContent = String(current);
        range.value = String(current);
      }
      onChange();
    });
    wrap.append(value, range, ends, typed);
    return {
      el: wrap,
      getValue: () => current,
      isComplete: () => typed.value !== '' && Number.isFinite(Number(typed.value.replace(',', '.'))),
      setValue: (v) => v != null && set(Number(v)),
      disable: () => {
        range.disabled = true;
        typed.disabled = true;
      },
    };
  }

  function buildOrder(q, { t, onChange }) {
    let items = dataOf(q).items.map((i) => ({ ...i }));
    const list = h('ol', 'qv-order');
    let locked = false;
    function render(focusId, focusDir) {
      list.replaceChildren(
        ...items.map((item, k) => {
          const li = h('li', 'qv-order-item');
          li.dataset.id = item.id;
          const up = h('button', 'qv-order-btn', '▲');
          up.type = 'button';
          up.setAttribute('aria-label', `${t('moveUp')}: ${item.text}`);
          up.disabled = locked || k === 0;
          up.dataset.dir = 'up';
          const down = h('button', 'qv-order-btn', '▼');
          down.type = 'button';
          down.setAttribute('aria-label', `${t('moveDown')}: ${item.text}`);
          down.disabled = locked || k === items.length - 1;
          down.dataset.dir = 'down';
          const move = (to) => {
            const copy = items.slice();
            const [x] = copy.splice(k, 1);
            copy.splice(to, 0, x);
            items = copy;
            render(item.id, to < k ? 'up' : 'down');
            onChange();
          };
          up.addEventListener('click', () => move(k - 1));
          down.addEventListener('click', () => move(k + 1));
          li.append(h('span', 'qv-order-num', String(k + 1)), h('span', 'qv-order-text', item.text), up, down);
          return li;
        })
      );
      if (focusId) {
        const li = list.querySelector(`[data-id="${CSS.escape(focusId)}"]`);
        const btn = li && (li.querySelector(`[data-dir="${focusDir}"]:not(:disabled)`) || li.querySelector('button:not(:disabled)'));
        if (btn) btn.focus();
      }
    }
    render();
    return {
      el: list,
      getValue: () => items.map((i) => i.id),
      isComplete: () => true,
      setValue: (ids) => {
        if (!Array.isArray(ids)) return;
        const byId = new Map(items.map((i) => [i.id, i]));
        const next = ids.map((id) => byId.get(id)).filter(Boolean);
        if (next.length === items.length) items = next;
        render();
      },
      disable: () => {
        locked = true;
        render();
      },
    };
  }

  function buildMatch(q, { t, onChange }) {
    const { left, right } = dataOf(q);
    const wrap = h('div', 'qv-match');
    const selects = left.map((l) => {
      const row = h('div', 'qv-match-row');
      const select = h('select', 'qv-select');
      select.dataset.id = l.id;
      select.setAttribute('aria-label', l.text);
      const none = h('option', '', t('choose'));
      none.value = '';
      select.append(none, ...right.map((r) => Object.assign(h('option', '', r.text), { value: r.id })));
      select.addEventListener('change', onChange);
      row.append(h('span', 'qv-match-left', l.text), h('span', 'qv-match-arrow', '→'), select);
      wrap.append(row);
      return select;
    });
    return {
      el: wrap,
      getValue: () => Object.fromEntries(selects.filter((s) => s.value).map((s) => [s.dataset.id, s.value])),
      isComplete: () => selects.some((s) => s.value),
      setValue: (map) => selects.forEach((s) => (s.value = (map && map[s.dataset.id]) || '')),
      disable: () => selects.forEach((s) => (s.disabled = true)),
    };
  }

  function buildFill(q, { t, onChange }) {
    const d = dataOf(q);
    const box = h('p', 'qv-question qv-fill');
    const fields = [];
    d.parts.forEach((part, i) => {
      box.append(document.createTextNode(part));
      if (i >= d.blankCount) return;
      let field;
      if (d.bank) {
        field = h('select', 'qv-select qv-blank');
        const none = h('option', '', t('choose'));
        none.value = '';
        field.append(none, ...d.bank.map((w) => Object.assign(h('option', '', w), { value: w })));
        field.addEventListener('change', onChange);
      } else {
        field = h('input', 'qv-input qv-blank');
        field.type = 'text';
        field.maxLength = 200;
        field.autocomplete = 'off';
        field.autocapitalize = 'off';
        field.spellcheck = false;
        field.dir = 'auto';
        field.addEventListener('input', onChange);
      }
      field.setAttribute('aria-label', t('blankN', { n: i + 1 }));
      fields.push(field);
      box.append(field);
    });
    return {
      el: box,
      replacesQuestion: true,
      getValue: () => fields.map((f) => f.value.trim()),
      isComplete: () => fields.some((f) => f.value.trim() !== ''),
      setValue: (list) => fields.forEach((f, k) => (f.value = Array.isArray(list) && list[k] ? list[k] : '')),
      disable: () => fields.forEach((f) => (f.disabled = true)),
      focus: () => fields[0] && fields[0].focus(),
    };
  }

  function build(q, options) {
    const opts = { onChange: () => {}, ...options };
    if (q.type === 'text') return buildText(q, opts);
    if (q.type === 'number') return buildNumber(q, opts);
    if (q.type === 'order') return buildOrder(q, opts);
    if (q.type === 'match') return buildMatch(q, opts);
    if (q.type === 'fill') return buildFill(q, opts);
    return null;
  }

  // ---------- the right answer

  // The same shape the server sends in reveal.detail, built from a question that carries its solution (the preview).
  function detailOf(q) {
    const d = dataOf(q);
    if (q.type === 'text') return { yours: null, accepted: d.accepted || [] };
    if (q.type === 'number') return { yours: null, correct: d.number.correct, tolerance: d.number.tolerance };
    if (q.type === 'order') return { yours: null, correct: d.items.map((i) => i.text) };
    if (q.type === 'match') return { rows: d.left.map((l, k) => ({ left: l.text, yours: null, correct: d.right[k].text })) };
    if (q.type === 'fill') return { blanks: (d.blanks || []).map((b) => ({ yours: null, accepted: b.accepted })) };
    return null;
  }

  const verdict = (ok) => (ok ? 'ok' : 'bad');
  const mark = (ok) => h('span', `qv-verdict ${verdict(ok)}`, ok ? '✓' : '✗');

  // detail: reveal.detail (the player's answer is in it) or detailOf(q) (just the solution). mine: show the player's answer.
  function solution(q, detail, { t, mine = false }) {
    const d = detail || detailOf(q);
    if (!d) return null;
    const box = h('div', 'qv-solution');
    const row = (label, valueNode, state) => {
      const r = h('div', `qv-sol-row${state ? ` ${state}` : ''}`);
      r.append(h('span', 'qv-sol-label', label));
      r.append(typeof valueNode === 'string' ? h('span', 'qv-sol-value', valueNode) : valueNode);
      box.append(r);
    };
    const yoursRow = (text, ok) => {
      if (!mine) return;
      const none = text === null || text === undefined || text === '';
      row(t('reportYourAnswer'), none ? t('resultNone') : String(text), none ? 'none' : verdict(ok));
    };

    if (q.type === 'text') {
      row(t('acceptedAnswers'), d.accepted.join('  ·  '), 'ok');
      yoursRow(d.yours, d.ok);
    } else if (q.type === 'number') {
      row(t('correctNumber'), d.tolerance ? `${d.correct}  (${t('toleranceNote', { n: d.tolerance })})` : String(d.correct), 'ok');
      yoursRow(d.yours, d.ok);
    } else if (q.type === 'order') {
      const ol = h('ol', 'qv-sol-list');
      d.correct.forEach((text) => ol.append(h('li', '', text)));
      row(t('correctOrder'), ol, 'ok');
      if (mine) {
        if (d.yours) {
          const mineList = h('ol', 'qv-sol-list');
          d.yours.forEach((text, k) => {
            const li = h('li', d.ok[k] ? 'ok' : 'bad');
            li.append(mark(d.ok[k]), document.createTextNode(` ${text}`));
            mineList.append(li);
          });
          row(t('reportYourOrder'), mineList);
        } else yoursRow(null);
      }
    } else if (q.type === 'match') {
      const table = h('div', 'qv-sol-pairs');
      d.rows.forEach((r) => {
        const line = h('div', `qv-sol-pair${mine ? ` ${r.yours === null ? 'none' : verdict(r.ok)}` : ''}`);
        line.append(h('span', 'qv-pair-left', r.left), h('span', 'qv-match-arrow', '→'), h('span', 'qv-pair-right', r.correct));
        if (mine && !r.ok) line.append(h('span', 'qv-pair-yours', `${t('reportYourAnswer')}: ${r.yours === null ? '—' : r.yours}`));
        else if (mine) line.append(mark(true));
        table.append(line);
      });
      row(t('correctPairs'), table, 'ok');
    } else if (q.type === 'fill') {
      const table = h('div', 'qv-sol-pairs');
      d.blanks.forEach((b, k) => {
        const line = h('div', `qv-sol-pair${mine ? ` ${b.yours === null ? 'none' : verdict(b.ok)}` : ''}`);
        line.append(h('span', 'qv-pair-left', t('blankN', { n: k + 1 })), h('span', 'qv-match-arrow', '→'), h('span', 'qv-pair-right', b.accepted.join('  /  ')));
        if (mine && !b.ok) line.append(h('span', 'qv-pair-yours', `${t('reportYourAnswer')}: ${b.yours === null ? '—' : b.yours}`));
        else if (mine) line.append(mark(true));
        table.append(line);
      });
      row(t('correctBlanks'), table, 'ok');
    }
    return box;
  }

  window.QKinds = { isInput, dataOf, imageNode, videoNode, labelNode, questionText, build, solution, detailOf };
})();
