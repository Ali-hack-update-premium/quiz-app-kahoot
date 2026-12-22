// Text layout for the PDF: word wrapping, right-to-left lines, Arabic shaping and mixed fonts.
// PDFKit shapes Arabic letters (through fontkit) but does not reorder mixed left-to-right and right-to-left text,
// so lines are ordered here with the Unicode bidi algorithm (bidi-js) and each piece is drawn with the right font.
const path = require('path');
const fontkit = require('fontkit');
const bidiFactory = require('bidi-js');

const bidi = bidiFactory();
const FONT_DIR = path.join(__dirname, '..', '..', 'node_modules', '@fontsource');
const FILES = {
  lat: 'inter/files/inter-latin-400-normal.woff',
  latB: 'inter/files/inter-latin-700-normal.woff',
  ext: 'inter/files/inter-latin-ext-400-normal.woff',
  extB: 'inter/files/inter-latin-ext-700-normal.woff',
  ar: 'noto-naskh-arabic/files/noto-naskh-arabic-arabic-400-normal.woff',
  arB: 'noto-naskh-arabic/files/noto-naskh-arabic-arabic-700-normal.woff',
};

// Where the font files come from. On the server: the @fontsource folder. In the browser (cloud version) the page loads
// the files first and hands them over with setFontSource({ data: { lat: Uint8Array, ... } }).
let source = { data: null };
function setFontSource(s) {
  source = s;
  for (const k of Object.keys(opened)) delete opened[k];
}
const opened = {};
function coverage(name) {
  if (!opened[name]) opened[name] = source.data ? fontkit.create(source.data[name]) : fontkit.openSync(path.join(FONT_DIR, FILES[name]));
  return opened[name];
}

const isArabicScript = (cp) => (cp >= 0x600 && cp <= 0x6ff) || (cp >= 0x750 && cp <= 0x77f) || (cp >= 0x8a0 && cp <= 0x8ff) || (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff) || cp === 0x200c || cp === 0x200d;
const isArabicDigit = (cp) => (cp >= 0x660 && cp <= 0x669) || (cp >= 0x6f0 && cp <= 0x6f9);

function registerFonts(doc) {
  for (const name of Object.keys(FILES)) doc.registerFont(name, source.data ? source.data[name] : path.join(FONT_DIR, FILES[name]));
}

// Which font draws this character? Returns { font, kind } where kind is 'ar', 'space', 'lat' or 'lost' (no font has it: shown as ?).
function pick(ch, bold) {
  const cp = ch.codePointAt(0);
  if (ch === ' ' || ch === '\t') return { font: bold ? 'latB' : 'lat', kind: 'space', ch: ' ' };
  if (isArabicScript(cp) && coverage(bold ? 'arB' : 'ar').hasGlyphForCodePoint(cp)) return { font: bold ? 'arB' : 'ar', kind: 'ar', ch, digit: isArabicDigit(cp) };
  for (const f of bold ? ['latB', 'extB'] : ['lat', 'ext']) if (coverage(f).hasGlyphForCodePoint(cp)) return { font: f, kind: 'lat', ch };
  return { font: bold ? 'latB' : 'lat', kind: 'lat', ch: '?', lost: true };
}

// Characters that mirror in right-to-left text: ( ) [ ] < > « »
function mirrorChar(ch) {
  return bidi.getMirroredCharacter(ch) || ch;
}

function cleanText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .normalize('NFC');
}

// A "piece" is a bit of text drawn with one font in one go.
function piecesOfRun(text, level, bold) {
  const chars = Array.from(text).map((c) => pick(c, bold));
  const rtl = level % 2 === 1;
  // group neighbours that need the same font and treatment
  const groups = [];
  for (const c of chars) {
    const last = groups[groups.length - 1];
    const joinable = last && last.font === c.font && last.kind === c.kind && c.kind !== 'space' && !(c.digit || last.digit);
    if (joinable) last.text += c.ch;
    else groups.push({ font: c.font, kind: c.kind, text: c.ch, digit: c.digit });
  }
  groups.forEach((g, n) => {
    g.order = n;
    g.logical = g.text;
  });
  // inside a right-to-left run the groups follow each other from right to left
  if (rtl) {
    groups.reverse();
    for (const g of groups) if (g.kind === 'lat') g.text = Array.from(g.text).reverse().map(mirrorChar).join('');
  }
  return groups;
}

class Layout {
  constructor(doc) {
    this.doc = doc;
    registerFonts(doc);
  }

  width(font, size, text) {
    this.doc.font(font).fontSize(size);
    return this.doc.widthOfString(text, { lineBreak: false });
  }

  // The runs of one line in the order they appear on the page (left to right).
  visualRuns(lineText, baseRtl, bold) {
    if (!lineText) return [];
    const { levels } = bidi.getEmbeddingLevels(lineText, baseRtl ? 'rtl' : 'ltr');
    // levels are per UTF-16 unit; text is split by code point
    const runs = [];
    let i = 0;
    for (const ch of lineText) {
      const level = levels[i];
      i += ch.length;
      const last = runs[runs.length - 1];
      if (last && last.level === level) last.text += ch;
      else runs.push({ level, text: ch, index: runs.length });
    }
    // reorder the runs (rule L2): from the highest level down to the lowest odd one, reverse every stretch at or above it
    const max = Math.max(...runs.map((r) => r.level));
    const minOdd = Math.min(...runs.map((r) => r.level).filter((l) => l % 2 === 1), Infinity);
    for (let lvl = max; lvl >= minOdd && lvl > 0; lvl--) {
      for (let a = 0; a < runs.length; ) {
        if (runs[a].level < lvl) {
          a++;
          continue;
        }
        let b = a;
        while (b + 1 < runs.length && runs[b + 1].level >= lvl) b++;
        const part = runs.slice(a, b + 1).reverse();
        runs.splice(a, b - a + 1, ...part);
        a = b + 1;
      }
    }
    return runs.flatMap((r) => piecesOfRun(r.text, r.level, bold).map((p) => ({ ...p, level: r.level, run: r.index })));
  }

  // Cuts text into lines that fit `maxWidth`. Returns [{ text, width, pieces }] in logical order.
  wrap(text, { size, bold = false, maxWidth, rtl = false }) {
    const out = [];
    for (const paragraph of cleanText(text).split('\n')) {
      const words = paragraph.split(/ +/).filter(Boolean);
      let line = [];
      const measure = (s) => this.#measure(s, size, bold, rtl);
      const push = () => {
        const textLine = line.join(' ');
        out.push({ text: textLine });
        line = [];
      };
      if (!words.length) out.push({ text: '' });
      for (const word of words) {
        // a single word wider than the line is cut into pieces
        let rest = word;
        while (measure(rest) > maxWidth) {
          let cut = Array.from(rest);
          while (cut.length > 1 && measure(cut.join('')) > maxWidth) cut.pop();
          if (line.length) push();
          out.push({ text: cut.join('') });
          rest = Array.from(rest).slice(cut.length).join('');
        }
        if (!rest) continue;
        if (line.length && measure([...line, rest].join(' ')) > maxWidth) push();
        line.push(rest);
      }
      if (line.length) push();
    }
    return out.map((l) => ({ ...l, ...this.#layoutLine(l.text, size, bold, rtl) }));
  }

  #measure(text, size, bold, rtl) {
    return this.#layoutLine(text, size, bold, rtl).width;
  }

  #layoutLine(text, size, bold, rtl) {
    const pieces = this.visualRuns(text, rtl, bold);
    let width = 0;
    for (const p of pieces) {
      p.width = this.width(p.font, size, p.text);
      width += p.width;
    }
    return { pieces, width };
  }

  // Draws one wrapped line. `x` is the left edge of the line box, `boxWidth` its width; right-to-left lines hug the right edge.
  drawLine(line, { x, baseline, size, boxWidth, rtl, color }) {
    const doc = this.doc;
    let cx = rtl ? x + boxWidth - line.width : x;
    doc.fillColor(color || '#000000');
    // positions follow the visual order, but the text is written to the file in reading order (so copy and search work)
    const placed = line.pieces.map((p) => {
      const at = cx;
      cx += p.width;
      return { p, at };
    });
    placed.sort((a, b) => a.p.run - b.p.run || a.p.order - b.p.order);
    for (const { p, at } of placed) {
      doc.font(p.font).fontSize(size);
      const top = baseline - (doc._font.ascender / 1000) * size; // every font sits on the same baseline
      if (!p.text.trim() && p.kind !== 'space') continue;
      const needsActual = p.level % 2 === 1 && p.logical.trim();
      if (needsActual) doc.markContent('Span', { actual: p.logical });
      if (p.kind === 'ar' && p.digit) {
        let dx = at;
        for (const ch of Array.from(p.text)) {
          doc.text(ch, dx, top, { lineBreak: false });
          dx += doc.widthOfString(ch);
        }
      } else doc.text(p.text, at, top, { lineBreak: false });
      if (needsActual) doc.endMarkedContent();
    }
  }
}

module.exports = { Layout, cleanText, setFontSource, FONT_FILES: FILES };
