// Rich text for questions and answers.
// The admin edits with Quill, which produces HTML. We never trust that HTML: it is cleaned before it is
// saved, and players only ever see the plain-text version (formatting removed).
const sanitizeHtml = require('sanitize-html');

const COLOR_VALUE = [/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i, /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)$/i];

const RICH_OPTIONS = {
  allowedTags: ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'sub', 'sup', 'ol', 'ul', 'li', 'blockquote', 'h1', 'h2', 'h3', 'span', 'a'],
  allowedAttributes: { a: ['href', 'rel', 'target'], span: ['style'], '*': ['class'] }, // rel and target are forced by transformTags below
  allowedClasses: { '*': ['ql-align-*', 'ql-direction-*', 'ql-indent-*'] },
  allowedStyles: { span: { color: COLOR_VALUE, 'background-color': COLOR_VALUE } },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
  transformTags: { a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }, true) },
};

function sanitizeRich(html) {
  if (typeof html !== 'string') return '';
  return sanitizeHtml(html, RICH_OPTIONS);
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// One pass, so "&amp;lt;" correctly becomes "&lt;" and not "<".
function decodeEntities(text) {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name.toLowerCase()) ? NAMED_ENTITIES[name.toLowerCase()] : whole;
    const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

// What players see: no formatting, paragraphs and list items on separate lines.
function toPlainText(html) {
  if (typeof html !== 'string') return '';
  const withBreaks = html.replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/\s*(?:p|div|li|h[1-6]|blockquote|ol|ul)\s*>/gi, '\n');
  const stripped = sanitizeHtml(withBreaks, { allowedTags: [], allowedAttributes: {} });
  return decodeEntities(stripped)
    .replace(/\u00a0/g, ' ') // the parser already turns &nbsp; into a real no-break space character
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isEmptyRich(html) {
  return toPlainText(html) === '';
}

module.exports = { sanitizeRich, toPlainText, isEmptyRich, decodeEntities };
