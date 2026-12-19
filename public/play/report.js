// Builds the take-home report (questions, the player's answers, the right answers, score, logo) and turns it into a PDF.
// The report is drawn as a normal page in the player's language (so Arabic letters and right-to-left layout come out right),
// then each part is photographed with html2canvas and placed on A4 pages with jsPDF. Both libraries come from this server.
(function () {
  'use strict';

  const I = window.I18n;

  function h(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function formatDate(iso, lang) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    try {
      return d.toLocaleString(lang === 'ar' ? 'ar' : lang, { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return d.toLocaleString();
    }
  }

  // Returns { sheet, blocks }: the blocks are the pieces that never get cut by a page break.
  function build(report, { brand = {} } = {}) {
    const lang = I.LANGUAGES.includes(report.quiz.language) ? report.quiz.language : 'en';
    const t = (key, vars) => I.t(lang, key, vars);
    const sheet = h('div', 'rp');
    sheet.setAttribute('dir', I.dirOf(lang));
    sheet.setAttribute('lang', lang);

    const head = h('header', 'rp-head');
    const brandRow = h('div', 'rp-brand');
    if (brand.logo) {
      const logo = h('img', 'rp-logo');
      logo.alt = '';
      logo.crossOrigin = 'anonymous';
      logo.dataset.src = brand.logo;
      brandRow.append(logo);
    }
    if (brand.appName) brandRow.append(h('span', 'rp-app', brand.appName));
    head.append(brandRow, h('h1', 'rp-title', t('reportTitle')));

    const p = report.player;
    const facts = h('dl', 'rp-facts');
    const fact = (label, value, cls) => {
      const box = h('div', `rp-fact${cls ? ` ${cls}` : ''}`);
      box.append(h('dt', '', label), h('dd', '', value));
      return box;
    };
    facts.append(
      fact(t('reportQuiz'), report.quiz.title),
      fact(t('reportPlayer'), p.name),
      fact(t('reportDate'), formatDate(report.endedAt, lang)),
      fact(t('reportRank'), t('rankOf', { rank: p.rank, total: p.playerCount })),
      fact(t('reportScore'), `${p.percent}%  ·  ${t('pointsOf', { n: p.points, max: p.maxPoints })}`, 'rp-score')
    );
    head.append(facts);
    const legend = h('div', 'rp-legend');
    legend.append(h('span', '', `✓ ${t('legendRight')}`), h('span', '', `✗ ${t('legendPicked')}`));
    head.append(legend);

    const blocks = [head];
    report.questions.forEach((q) => {
      const block = h('section', 'rp-q');
      const qhead = h('div', 'rp-qhead');
      qhead.append(h('div', 'rp-qtext', `${q.number}. ${q.text}`));
      const kind = q.points >= q.weight ? 'full' : q.points > 0 ? 'part' : 'none';
      qhead.append(h('div', `rp-qpoints ${kind}`, t('pointsOf', { n: q.points, max: q.weight })));
      block.append(qhead);
      if (!q.played) block.append(h('p', 'rp-note', t('notPlayed')));
      else if (!q.answered) block.append(h('p', 'rp-note', t('notAnswered')));
      const list = h('ul', 'rp-answers');
      q.answers.forEach((a) => {
        const row = h('li', `rp-a${a.correct ? ' right' : a.selected ? ' wrongpick' : ''}`);
        const label = q.type === 'tf' ? t(a.id) : a.text;
        row.append(h('span', 'rp-mark', a.correct ? '✓' : a.selected ? '✗' : '○'), h('span', 'rp-text', label));
        const tags = h('span', 'rp-tags');
        if (a.selected) tags.append(h('span', 'rp-tag pick', t('legendPicked')));
        if (a.correct) tags.append(h('span', 'rp-tag ok', t('legendRight')));
        if (tags.childNodes.length) row.append(tags);
        list.append(row);
      });
      block.append(list);
      sheet.append(block);
      blocks.push(block);
    });
    sheet.prepend(head);
    return { sheet, blocks, lang };
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`could not load ${src}`));
      document.head.append(s);
    });
  }
  function loadStyle(href) {
    return new Promise((resolve) => {
      if (document.querySelector(`link[href="${href}"]`)) return resolve();
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = href;
      l.onload = l.onerror = resolve;
      document.head.append(l);
    });
  }
  async function loadLibraries() {
    await loadStyle('/play/report.css');
    if (!window.html2canvas) await loadScript('/vendor/pdf/html2canvas.js');
    if (!window.jspdf) await loadScript('/vendor/pdf/jspdf.js');
  }

  async function waitForImages(root) {
    await Promise.all(
      [...root.querySelectorAll('img[data-src]')].map(
        (img) =>
          new Promise((resolve) => {
            img.onload = resolve;
            img.onerror = () => {
              img.remove(); // no logo file: the report simply has no logo
              resolve();
            };
            img.src = img.dataset.src;
          })
      )
    );
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
  }

  // Returns a jsPDF document.
  async function createPdf(report, { brand = {} } = {}) {
    await loadLibraries();
    const { sheet, blocks } = build(report, { brand });
    const host = h('div', 'report-host');
    host.append(sheet);
    document.body.append(host);
    try {
      await waitForImages(sheet);
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
      const pageW = 210;
      const pageH = 297;
      const margin = 12;
      const topBottom = 12;
      const usableH = pageH - topBottom * 2;
      let y = topBottom;
      let first = true;
      for (const block of blocks) {
        const canvas = await window.html2canvas(block, { scale: 2, backgroundColor: 'white', logging: false, useCORS: true });
        const mmPerPx = (pageW - margin * 2) / canvas.width;
        const heightMm = canvas.height * mmPerPx;
        const place = (cnv, mm) => {
          doc.addImage(cnv.toDataURL('image/jpeg', 0.92), 'JPEG', margin, y, pageW - margin * 2, mm, undefined, 'FAST');
          y += mm;
        };
        if (heightMm <= usableH) {
          if (!first && y + heightMm > pageH - topBottom) {
            doc.addPage();
            y = topBottom;
          }
          place(canvas, heightMm);
        } else {
          // a block taller than a page (a huge question): cut it into page-sized slices
          const slicePx = Math.floor(usableH / mmPerPx);
          for (let sy = 0; sy < canvas.height; sy += slicePx) {
            if (!first || sy > 0) {
              doc.addPage();
              y = topBottom;
            }
            const part = document.createElement('canvas');
            part.width = canvas.width;
            part.height = Math.min(slicePx, canvas.height - sy);
            part.getContext('2d').drawImage(canvas, 0, sy, canvas.width, part.height, 0, 0, canvas.width, part.height);
            place(part, part.height * mmPerPx);
          }
        }
        first = false;
      }
      const pages = doc.getNumberOfPages();
      doc.setFontSize(9);
      doc.setTextColor(110);
      for (let i = 1; i <= pages; i++) {
        doc.setPage(i);
        doc.text(`${i} / ${pages}`, pageW / 2, pageH - 5, { align: 'center' });
      }
      doc.setProperties({ title: `${report.quiz.title} - ${report.player.name}` });
      return doc;
    } finally {
      host.remove();
    }
  }

  function fileName(report) {
    const clean = (s) => String(s).replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 60) || 'quiz';
    return `${clean(report.quiz.title)}_${clean(report.player.name)}.pdf`;
  }

  async function download(report, options) {
    const doc = await createPdf(report, options);
    doc.save(fileName(report));
  }

  window.PlayReport = { build, createPdf, download, fileName };
})();
