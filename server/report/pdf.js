// Builds the player's take-home PDF, with real text (selectable, searchable) in Arabic.
// The same layout also prints a quiz with its correct answers and no player (report.answerKey, see answerkey.js).
const fs = require('fs');
const path = require('path');
const PDFKit = require('pdfkit');
const PDFDocument = PDFKit.default || PDFKit; // (the browser build is an ES module)
const I18n = require('../../public/shared/i18n');
const DateTime = require('../../public/shared/datetime');
const { Layout, cleanText } = require('./text');

const PAGE = { w: 595.28, h: 841.89 };
const M = 40; // page margin
const W = PAGE.w - M * 2;
const COLORS = { text: '#111111', muted: '#666666', line: '#d0d0d0', green: '#1a7f37', greenBg: '#e9f7ee', red: '#cf222e', redBg: '#fdebec', orange: '#b25e00', soft: '#f3f3f6' };

const formatDate = (iso) => DateTime.format(iso); // dd/mm/yyyy - hh:mm, in the server's time zone

// The logo file from branding (PNG or JPEG in public/assets). Anything else, or a missing file, means no logo.
function readLogo(brand) {
  if (brand && brand.logoBytes) return brand.logoBytes; // the browser version fetched it already
  if (typeof window !== 'undefined') return null;
  const logo = brand && typeof brand.logo === 'string' ? brand.logo : '';
  if (!logo.startsWith('/assets/')) return null;
  const root = path.resolve(__dirname, '..', '..', 'public', 'assets');
  const file = path.resolve(root, logo.slice('/assets/'.length));
  if (!file.startsWith(root + path.sep) || !/\.(png|jpe?g)$/i.test(file)) return null;
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

function fileName(report) {
  const clean = (s) => String(s).replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/^[. ]+/, '').trim().slice(0, 60) || 'اختبار';
  return `${clean(report.quiz.title)}_${report.answerKey ? 'الإجابات' : clean(report.player.name)}.pdf`;
}

// report: what session.playerReport() or answerKey() returns. brand: { appName, logo, accent }.
// Returns a Promise of a Buffer.
function buildPdf(report, brand = {}) {
  const key = Boolean(report.answerKey);
  const lang = 'ar';
  const rtl = true;
  const t = (key, vars) => I18n.t('ar', key, vars);
  const displayPoints = (value) => Math.round((Number(value) || 0) * 1000);
  const accent = /^#[0-9a-f]{6}$/i.test(brand.accent || '') ? brand.accent : '#5b4bdb';

  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, autoFirstPage: true, info: { Title: cleanText(`${report.quiz.title} - ${key ? I18n.t(lang, 'answerKeyTitle') : report.player.name}`), Author: cleanText(brand.appName || 'اختبار'), Language: lang } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const L = new Layout(doc);
  const bottom = PAGE.h - M - 14;
  let y = M;

  const ensure = (height) => {
    if (y + height > bottom) {
      doc.addPage();
      y = M;
    }
  };
  // Paragraph of wrapped lines; returns its height. Draws only when `draw` is set.
  const para = (text, { size, bold, width = W, x = M, color = COLORS.text, align }) => {
    const lines = L.wrap(text, { size, bold, maxWidth: width, rtl });
    const lh = size * 1.4;
    return { lines, lh, height: lines.length * lh, draw: (top) => lines.forEach((ln, i) => L.drawLine(ln, { x, baseline: top + i * lh + size * 1.05, size, boxWidth: width, rtl: align === undefined ? rtl : align === 'rtl', color })) };
  };
  const place = (text, opts) => {
    const p = para(text, opts);
    ensure(p.height);
    p.draw(y);
    y += p.height;
  };

  // ---- header
  const logo = readLogo(brand);
  let headH = 0;
  if (logo) {
    try {
      const img = doc.openImage(logo);
      const h = 36;
      const w = Math.min((img.width / img.height) * h, 160);
      doc.image(logo, rtl ? M + W - w : M, y, { height: h, width: w });
      headH = h;
    } catch {
      /* unreadable logo: no logo */
    }
  }
  if (brand.appName) {
    const nameW = L.wrap(brand.appName, { size: 14, bold: true, maxWidth: 220, rtl })[0];
    const reserved = headH ? 170 : 0;
    const x = rtl ? M + W - reserved - 220 : M + reserved;
    L.drawLine(nameW, { x, baseline: y + (headH || 18) / 2 + 6, size: 14, boxWidth: 220, rtl, color: COLORS.text });
    headH = Math.max(headH, 20);
  }
  y += headH ? headH + 12 : 0;
  place(t(key ? 'answerKeyTitle' : 'reportTitle'), { size: 22, bold: true, color: COLORS.text });
  y += 4;
  doc.save().rect(M, y, W, 3).fill(accent).restore();
  y += 14;

  // facts: two columns
  const p = report.player;
  const scoredQuestions = report.questions.filter((q) => q.type !== 'poll' && q.type !== 'info');
  const facts = key
    ? [
        [t('reportQuiz'), report.quiz.title],
        [t('answerKeyQuestions'), String(report.questions.filter((q) => q.type !== 'info').length)],
        [t('answerKeyPoints'), String(displayPoints(scoredQuestions.reduce((sum, q) => sum + q.weight, 0)))],
      ]
    : [
        [t('reportQuiz'), report.quiz.title],
        [t('reportPlayer'), p.name],
        [t('reportDate'), formatDate(report.endedAt)],
        [t('reportRank'), t('rankOf', { rank: p.rank, total: p.playerCount })],
      ];
  const colW = (W - 20) / 2;
  for (let i = 0; i < facts.length; i += 2) {
    const cells = [facts[i], facts[i + 1]].filter(Boolean).map(([label, value]) => ({ label: para(label, { size: 9, color: COLORS.muted, width: colW }), value: para(value, { size: 12, bold: true, width: colW }) }));
    const h = Math.max(...cells.map((c) => c.label.height + c.value.height)) + 8;
    ensure(h);
    cells.forEach((c, k) => {
      const col = rtl ? 1 - k : k; // the first fact sits at the start side
      const x = M + col * (colW + 20);
      c.label.lines.forEach((ln, n) => L.drawLine(ln, { x, baseline: y + n * c.label.lh + 9 * 1.05, size: 9, boxWidth: colW, rtl, color: COLORS.muted }));
      const vy = y + c.label.height;
      c.value.lines.forEach((ln, n) => L.drawLine(ln, { x, baseline: vy + n * c.value.lh + 12 * 1.05, size: 12, boxWidth: colW, rtl, color: COLORS.text }));
    });
    y += h;
  }
  // score box
  if (!key) {
    const scoreText = `${p.percent}%   ·   ${t('pointsOf', { n: displayPoints(p.points), max: displayPoints(p.maxPoints) })}`;
    const sc = para(`${t('reportScore')}: ${scoreText}`, { size: 16, bold: true, width: W - 24 });
    ensure(sc.height + 20);
    doc.save().roundedRect(M, y, W, sc.height + 16, 6).fillAndStroke(COLORS.soft, COLORS.line).restore();
    sc.draw(y + 8);
    y += sc.height + 16 + 10;
  }
  // legend
  {
    const items = [
      { kind: 'ok', color: COLORS.green, line: L.wrap(t('legendRight'), { size: 9, maxWidth: 200, rtl })[0] },
      ...(key ? [] : [{ kind: 'no', color: COLORS.red, line: L.wrap(t('legendPicked'), { size: 9, maxWidth: 200, rtl })[0] }]),
    ];
    ensure(16);
    let cx = rtl ? M + W : M;
    for (const it of items) {
      const total = 12 + 5 + it.line.width;
      const left = rtl ? cx - total : cx;
      drawMark(doc, rtl ? left + total - 9 : left, y + 1, 9, it.kind, it.color);
      L.drawLine(it.line, { x: rtl ? left : left + 14, baseline: y + 8.5, size: 9, boxWidth: it.line.width, rtl: false, color: COLORS.muted });
      cx = rtl ? left - 18 : left + total + 18;
    }
    y += 14;
  }
  y += 8;

  // ---- questions
  const markSize = 14;
  const pad = 6;
  const gap = 8;
  for (const q of report.questions) {
    const numW = 24;
    const head = para(q.text, { size: 12, bold: true, width: W - 90 - numW, x: 0 });
    const kind = key ? COLORS.muted : q.points >= q.weight ? COLORS.green : q.points > 0 ? COLORS.orange : COLORS.red;
    const scored = q.type !== 'poll' && q.type !== 'info';
    const pts = L.wrap(q.type === 'info' ? ' ' : scored ? (key ? t('pointsShort', { n: displayPoints(q.weight) }) : t('pointsOf', { n: displayPoints(q.points), max: displayPoints(q.weight) })) : t('reportPoll'), { size: 10, bold: true, maxWidth: 140, rtl })[0];
    const status = q.type === 'info' ? t('reportInfoSlide') : key ? '' : !q.played ? t('notPlayed') : !q.answered ? t('notAnswered') : '';
    const note = [q.hasVideo ? t('reportVideoQuestion') : '', status].filter(Boolean).join('  ·  ');
    const rows = answerRows(q, t, key).map(({ a, label }) => {
      const tags = a.plain ? '' : [a.selected ? t('legendPicked') : null, a.correct ? t('legendRight') : null].filter(Boolean).join('  ·  ');
      const tagLine = tags ? L.wrap(tags, { size: 8, bold: true, maxWidth: 150, rtl })[0] : null;
      const tagW = tagLine ? Math.min(tagLine.width, 150) : 0;
      const textW = W - pad * 2 - markSize - gap - (tagW ? tagW + gap : 0);
      return { a, text: para(label, { size: 11, width: textW, x: 0 }), tagLine, tagW, textW };
    });
    const first = rows[0] ? rows[0].text.lh + pad * 2 : 0;
    ensure(head.lh * Math.min(head.lines.length, 3) + (note ? 16 : 0) + first + 12);
    if (y > M) y += 6;
    // heading lines then points pill at the end side
    const headTop = y;
    for (let i = 0; i < head.lines.length; i++) {
      ensure(head.lh);
      L.drawLine(head.lines[i], { x: rtl ? M + 90 : M + numW, baseline: y + head.lh * 0.78, size: 12, boxWidth: W - 90 - numW, rtl, color: COLORS.text });
      if (i === 0 && y === headTop) {
        const nl = L.wrap(`${q.number}.`, { size: 12, bold: true, maxWidth: numW, rtl: false })[0];
        L.drawLine(nl, { x: rtl ? M + W - nl.width : M, baseline: y + head.lh * 0.78, size: 12, boxWidth: numW, rtl: false, color: COLORS.text });
        const px = rtl ? M : M + W - pts.width;
        L.drawLine(pts, { x: px, baseline: y + 10 * 1.0 + 2, size: 10, boxWidth: pts.width, rtl: false, color: kind });
      }
      y += head.lh;
    }
    if (note) place(note, { size: 9, color: COLORS.muted });
    y += 3;

    for (const r of rows) {
      const lines = r.text.lines;
      const lh = r.text.lh;
      let from = 0;
      while (from < lines.length) {
        const room = Math.max(1, Math.floor((bottom - y - pad * 2) / lh));
        if (room < 1 || y + lh + pad * 2 > bottom) {
          doc.addPage();
          y = M;
          continue;
        }
        const chunk = lines.slice(from, from + Math.min(room, lines.length - from));
        const h = chunk.length * lh + pad * 2;
        const style = r.a.correct ? { fill: COLORS.greenBg, stroke: COLORS.green, mark: COLORS.green } : r.a.neutral && r.a.selected ? { fill: COLORS.soft, stroke: accent, mark: accent } : r.a.selected ? { fill: COLORS.redBg, stroke: COLORS.red, mark: COLORS.red } : { fill: '#ffffff', stroke: COLORS.line, mark: COLORS.muted };
        doc.save().roundedRect(M, y, W, h, 4).lineWidth(0.8).fillAndStroke(style.fill, style.stroke).restore();
        // mark at the start side
        const mx = rtl ? M + W - pad - markSize : M + pad;
        if (from === 0) drawMark(doc, mx, y + pad + (lh - 10) / 2, 10, r.a.correct || (r.a.neutral && r.a.selected) ? 'ok' : r.a.selected ? 'no' : 'none', style.mark);
        // answer text
        const tx = rtl ? M + pad + (r.tagW ? r.tagW + gap : 0) : M + pad + markSize + gap;
        chunk.forEach((ln, i) => L.drawLine(ln, { x: tx, baseline: y + pad + i * lh + 11 * 1.05, size: 11, boxWidth: r.textW, rtl, color: COLORS.text }));
        // tags at the end side
        if (r.tagLine && from === 0) {
          const gx = rtl ? M + pad : M + W - pad - r.tagW;
          L.drawLine(r.tagLine, { x: gx, baseline: y + pad + 11 * 0.98, size: 8, boxWidth: r.tagW, rtl: false, color: style.mark });
        }
        y += h + 4;
        from += chunk.length;
        if (from < lines.length) {
          doc.addPage();
          y = M;
        }
      }
    }
    y += 4;
  }

  // ---- page numbers
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.font('lat').fontSize(9).fillColor(COLORS.muted);
    const label = `${i + 1} / ${range.count}`;
    doc.text(label, M, PAGE.h - M + 6, { width: W, align: 'center', lineBreak: false });
  }
  doc.end();
  return done;
}

// The lines under a question: one per answer for choice questions, otherwise built from the question's detail.
// Each is { a: { correct, selected, neutral }, label }.
function answerRows(q, t, key = false) {
  const right = (label) => ({ a: { correct: true, plain: true }, label });
  const verdict = (ok, given, label) => ({ a: { plain: true, ...(given ? (ok ? { correct: true } : { selected: true }) : {}) }, label });
  const none = t('reportNoAnswer');
  const d = q.detail;
  if (q.type === 'tf' || q.type === 'mcq' || q.type === 'poll') {
    return q.answers.map((x) => ({ a: { correct: Boolean(x.correct), selected: Boolean(x.selected), neutral: q.type === 'poll' }, label: q.type === 'tf' ? t(x.id) : x.text || '(صورة)' }));
  }
  if (!d) return [];
  if (key) {
    // only the solution: nobody has answered
    if (q.type === 'match') return d.rows.map((r) => right(`${r.left}  –  ${r.correct}`));
    if (q.type === 'fill') return d.blanks.map((b, k) => right(`${t('blankN', { n: k + 1 })}: ${b.accepted.join(' / ')}`));
    if (q.type === 'order') return d.correct.map((x, k) => right(`${k + 1}. ${x}`));
  }
  if (q.type === 'text') return [...(key ? [] : [verdict(d.ok, d.yours !== null, `${t('reportYourAnswer')}: ${d.yours === null ? none : d.yours}`)]), right(`${t('acceptedAnswers')}: ${d.accepted.join(' / ')}`)];
  if (q.type === 'number') {
    return [...(key ? [] : [verdict(d.ok, d.yours !== null, `${t('reportYourAnswer')}: ${d.yours === null ? none : d.yours}`)]), right(`${t('correctNumber')}: ${d.correct}${d.tolerance ? `  (${t('toleranceNote', { n: d.tolerance })})` : ''}`)];
  }
  if (q.type === 'order') {
    const allOk = d.yours !== null && d.ok.every(Boolean);
    return [verdict(allOk, d.yours !== null, `${t('reportYourOrder')}: ${d.yours === null ? none : d.yours.map((x, k) => `${k + 1}. ${x}`).join('   ')}`), right(`${t('correctOrder')}: ${d.correct.map((x, k) => `${k + 1}. ${x}`).join('   ')}`)];
  }
  if (q.type === 'match') {
    return d.rows.map((r) => (r.ok ? right(`${r.left}  –  ${r.correct}`) : verdict(false, r.yours !== null, `${r.left}  –  ${r.yours === null ? none : r.yours}   (${t('reportCorrect')}: ${r.correct})`)));
  }
  if (q.type === 'fill') {
    return d.blanks.map((b, k) => (b.ok ? right(`${t('blankN', { n: k + 1 })}: ${b.yours}`) : verdict(false, b.yours !== null, `${t('blankN', { n: k + 1 })}: ${b.yours === null ? none : b.yours}   (${t('reportCorrect')}: ${b.accepted.join(' / ')})`)));
  }
  return [];
}

// Check, cross or empty circle, drawn as lines so no font needs these symbols.
function drawMark(doc, x, y, s, kind, color) {
  doc.save().lineWidth(1.6).strokeColor(color).lineCap('round').lineJoin('round');
  if (kind === 'ok') doc.moveTo(x, y + s * 0.55).lineTo(x + s * 0.38, y + s * 0.92).lineTo(x + s, y + s * 0.1).stroke();
  else if (kind === 'no') doc.moveTo(x + 1, y + 1).lineTo(x + s - 1, y + s - 1).moveTo(x + s - 1, y + 1).lineTo(x + 1, y + s - 1).stroke();
  else doc.lineWidth(1).circle(x + s / 2, y + s / 2, s / 2 - 1).stroke();
  doc.restore();
}

module.exports = { buildPdf, fileName };
