// Player avatars: a grey "shadow profile" (head and shoulders) with a hat the player designs:
// a hat shape, a pattern and up to two colors. Everything is drawn as inline SVG, no image files needed.
// Only values from the lists below ever end up in the SVG, so a hostile avatar sent by someone else is harmless.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Avatar = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const HATS = ['none', 'cap', 'party', 'top', 'beanie', 'crown'];
  const PATTERNS = ['plain', 'stripes', 'dots', 'checks'];
  const COLORS = ['#e21b3c', '#1368ce', '#d89e00', '#26890c', '#8e44ad', '#ff7a00', '#e84393', '#111827', '#ffffff'];
  const DEFAULT = { hat: 'cap', pattern: 'plain', hatColor: COLORS[0], hatColor2: COLORS[8] };
  const HEX = /^#[0-9a-fA-F]{6}$/;

  function normalize(input) {
    const a = input && typeof input === 'object' ? input : {};
    return {
      hat: HATS.includes(a.hat) ? a.hat : 'none',
      pattern: PATTERNS.includes(a.pattern) ? a.pattern : 'plain',
      hatColor: typeof a.hatColor === 'string' && HEX.test(a.hatColor) ? a.hatColor.toLowerCase() : DEFAULT.hatColor,
      hatColor2: typeof a.hatColor2 === 'string' && HEX.test(a.hatColor2) ? a.hatColor2.toLowerCase() : DEFAULT.hatColor2,
    };
  }

  let counter = 0;

  // The paint used to fill the hat: the first color, with the pattern drawn in the second color.
  function paint(id, pattern, c1, c2) {
    if (pattern === 'stripes') {
      return {
        defs: `<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="${c1}"/><rect width="4" height="8" fill="${c2}"/></pattern>`,
        fill: `url(#${id})`,
      };
    }
    if (pattern === 'dots') {
      return {
        defs: `<pattern id="${id}" width="9" height="9" patternUnits="userSpaceOnUse"><rect width="9" height="9" fill="${c1}"/><circle cx="4.5" cy="4.5" r="2" fill="${c2}"/></pattern>`,
        fill: `url(#${id})`,
      };
    }
    if (pattern === 'checks') {
      return {
        defs: `<pattern id="${id}" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="${c1}"/><rect width="5" height="5" fill="${c2}"/><rect x="5" y="5" width="5" height="5" fill="${c2}"/></pattern>`,
        fill: `url(#${id})`,
      };
    }
    return { defs: '', fill: c1 };
  }

  function hatShapes(hat, fill, c2) {
    const stroke = 'stroke="#00000055" stroke-width="1.2" stroke-linejoin="round"';
    switch (hat) {
      case 'cap':
        return `<path d="M30 47 C30 28 70 28 70 47 Z" fill="${fill}" ${stroke}/><path d="M66 45 L90 47 Q92 52 86 52 L64 50 Z" fill="${c2}" ${stroke}/>`;
      case 'party':
        return `<path d="M38 46 L50 8 L62 46 Z" fill="${fill}" ${stroke}/><circle cx="50" cy="8" r="5" fill="${c2}" ${stroke}/>`;
      case 'top':
        return `<rect x="35" y="14" width="30" height="31" rx="2" fill="${fill}" ${stroke}/><rect x="35" y="35" width="30" height="6" fill="${c2}"/><rect x="24" y="43" width="52" height="6" rx="3" fill="${fill}" ${stroke}/>`;
      case 'beanie':
        return `<path d="M32 46 C30 22 70 22 68 46 Z" fill="${fill}" ${stroke}/><rect x="30" y="43" width="40" height="8" rx="4" fill="${c2}" ${stroke}/><circle cx="50" cy="20" r="5" fill="${c2}" ${stroke}/>`;
      case 'crown':
        return `<path d="M32 46 L30 22 L41 33 L50 18 L59 33 L70 22 L68 46 Z" fill="${fill}" ${stroke}/><rect x="32" y="42" width="36" height="5" fill="${c2}"/>`;
      default:
        return '';
    }
  }

  // Returns an <svg> string. The grey shape uses currentColor, so it follows the theme.
  function svg(avatar, { size = 64, label = '' } = {}) {
    const a = normalize(avatar);
    const id = `av${++counter}`;
    const p = paint(id, a.pattern, a.hatColor, a.hatColor2);
    const px = Math.max(16, Math.min(512, Math.round(Number(size)) || 64));
    const aria = label ? `role="img" aria-label="${String(label).replace(/[^\p{L}\p{N} _.-]/gu, '')}"` : 'aria-hidden="true"';
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${px}" height="${px}" ${aria}>` +
      (p.defs ? `<defs>${p.defs}</defs>` : '') +
      `<g fill="currentColor" opacity="0.4"><circle cx="50" cy="58" r="19"/><path d="M12 100 C12 78 30 74 50 74 C70 74 88 78 88 100 Z"/></g>` +
      hatShapes(a.hat, p.fill, a.hatColor2) +
      '</svg>'
    );
  }

  return { HATS, PATTERNS, COLORS, DEFAULT, normalize, svg };
});
