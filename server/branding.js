// Reads branding.json (the single place that controls the app's name, logo, background, colors, fonts)
// and turns it into CSS variables. Every value is validated, so a typo or a hostile value in the file
// can never break the page styles: it falls back to the default and a warning is logged.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_PATH = process.env.QUIZ_BRANDING_PATH || path.join(__dirname, '..', 'branding.json');

const COLOR_KEYS = ['bg', 'card', 'text', 'muted', 'border', 'accent', 'accentText', 'gold', 'error', 'success', 'overlay'];

const DEFAULTS = {
  appName: 'اختبار قرآني',
  tagline: 'العب. تعلّم. اربح!',
  logo: '/assets/logo.png',
  favicon: '/assets/favicon.png',
  defaultBackground: '/assets/default-bg.jpg',
  theme: 'light',
  fonts: {
    latin: '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    arabic: '"Noto Naskh Arabic", "Segoe UI", Tahoma, Arial, sans-serif',
  },
  // Fonts served by this app (the @fontsource packages), so no phone needs the internet to show Latin or Arabic text.
  fontFaces: [
    { family: 'Inter', src: '/fonts/inter/files/inter-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { family: 'Inter', src: '/fonts/inter/files/inter-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { family: 'Inter', src: '/fonts/inter/files/inter-latin-700-normal.woff2', weight: '700', style: 'normal' },
    { family: 'Inter', src: '/fonts/inter/files/inter-latin-800-normal.woff2', weight: '800', style: 'normal' },
    { family: 'Noto Naskh Arabic', src: '/fonts/noto-naskh-arabic/files/noto-naskh-arabic-arabic-400-normal.woff2', weight: '400', style: 'normal' },
    { family: 'Noto Naskh Arabic', src: '/fonts/noto-naskh-arabic/files/noto-naskh-arabic-arabic-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  radius: '18px',
  colors: {
    light: {
      bg: '#f4f0ff',
      card: '#ffffff',
      text: '#1d1145',
      muted: '#655c87',
      border: '#ddd5f3',
      accent: '#46178f',
      accentText: '#ffffff',
      gold: '#ffcc00',
      error: '#e21b3c',
      success: '#26890c',
      overlay: 'rgba(26, 11, 59, 0.55)',
    },
    dark: {
      bg: '#190a38',
      card: '#2a1259',
      text: '#f7f3ff',
      muted: '#b3a5dd',
      border: '#4a2e8a',
      accent: '#ffcc00',
      accentText: '#2a1259',
      gold: '#ffcc00',
      error: '#ff6b81',
      success: '#7ed957',
      overlay: 'rgba(8, 3, 24, 0.55)',
    },
  },
  answerColors: ['#e21b3c', '#1368ce', '#d89e00', '#26890c'],
};

// ---- Validators: each returns the cleaned value, or null when the value is not acceptable.
const COLOR_PATTERNS = [
  /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
  /^(?:rgb|rgba|hsl|hsla)\(\s*[0-9a-z.%,\s/-]+\)$/i,
  /^[a-z]{3,20}$/i, // keywords such as "white" or "transparent"
];

const check = {
  text: (max, allowEmpty = false) => (x) => {
    if (typeof x !== 'string') return null;
    const s = x.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (s.length > max || (!allowEmpty && s.length === 0)) return null;
    return s;
  },
  path: (x) =>
    typeof x === 'string' && x.length <= 200 && /^\/[A-Za-z0-9_\-./]*$/.test(x) && !x.includes('..') && !x.includes('//') ? x : null,
  color: (x) => (typeof x === 'string' && COLOR_PATTERNS.some((re) => re.test(x.trim())) ? x.trim() : null),
  length: (x) => (typeof x === 'string' && /^\d{1,3}(?:\.\d{1,2})?(?:px|rem|em)$/.test(x.trim()) ? x.trim() : null),
  font: (x) => {
    if (typeof x !== 'string' || x.length > 200 || !/^[\p{L}\p{N}\s,"'.\-]+$/u.test(x)) return null;
    // An unbalanced quote would swallow the rest of the stylesheet.
    if ((x.match(/"/g) || []).length % 2 || (x.match(/'/g) || []).length % 2) return null;
    return x.trim();
  },
  theme: (x) => (['auto', 'light', 'dark'].includes(x) ? x : null),
  answerColors: (x) => {
    if (!Array.isArray(x) || x.length < 2 || x.length > 8) return null;
    const cleaned = x.map(check.color);
    return cleaned.includes(null) ? null : cleaned;
  },
};

const FONT_FORMATS = { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' };

function cleanFontFace(f) {
  if (!f || typeof f !== 'object') return null;
  const family = typeof f.family === 'string' && /^[\p{L}\p{N} \-]{1,50}$/u.test(f.family) ? f.family : null;
  const src = check.path(f.src);
  const ext = src && src.split('.').pop().toLowerCase();
  const weight = f.weight === undefined ? 'normal' : /^(?:normal|bold|[1-9]00(?: [1-9]00)?)$/.test(String(f.weight)) ? String(f.weight) : null;
  const style = f.style === undefined ? 'normal' : ['normal', 'italic'].includes(f.style) ? f.style : null;
  if (!family || !src || !FONT_FORMATS[ext] || !weight || !style) return null;
  return { family, src, weight, style };
}

// Turns whatever was in the file into a complete, safe branding object plus a list of warnings.
function normalizeBranding(raw) {
  const warnings = [];
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  if (raw !== undefined && raw !== null && input !== raw) warnings.push('branding.json: the file must contain a JSON object; using the defaults');

  const pick = (label, value, fallback, validate, { nullable = false } = {}) => {
    if (value === undefined) return fallback;
    if (value === null && nullable) return null;
    const cleaned = validate(value);
    if (cleaned === null || cleaned === undefined) {
      warnings.push(`branding.json: "${label}" is not valid; using the default`);
      return fallback;
    }
    return cleaned;
  };
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});

  const fontsIn = obj(input.fonts);
  const colorsIn = obj(input.colors);

  const out = {
    appName: pick('appName', input.appName, DEFAULTS.appName, check.text(60)),
    tagline: pick('tagline', input.tagline, DEFAULTS.tagline, check.text(120, true)),
    logo: pick('logo', input.logo, DEFAULTS.logo, check.path, { nullable: true }),
    favicon: pick('favicon', input.favicon, DEFAULTS.favicon, check.path, { nullable: true }),
    defaultBackground: pick('defaultBackground', input.defaultBackground, DEFAULTS.defaultBackground, check.path, { nullable: true }),
    theme: pick('theme', input.theme, DEFAULTS.theme, check.theme),
    radius: pick('radius', input.radius, DEFAULTS.radius, check.length),
    fonts: {
      latin: pick('fonts.latin', fontsIn.latin, DEFAULTS.fonts.latin, check.font),
      arabic: pick('fonts.arabic', fontsIn.arabic, DEFAULTS.fonts.arabic, check.font),
    },
    fontFaces: [],
    colors: { light: {}, dark: {} },
    answerColors: pick('answerColors', input.answerColors, DEFAULTS.answerColors, check.answerColors),
  };

  if (input.fontFaces === undefined) {
    out.fontFaces = DEFAULTS.fontFaces.map((f) => ({ ...f })); // not mentioned: use the bundled fonts. An empty list means "no font files".
  } else {
    if (!Array.isArray(input.fontFaces)) {
      warnings.push('branding.json: "fontFaces" must be a list; ignoring it');
    } else {
      input.fontFaces.slice(0, 8).forEach((f, i) => {
        const cleaned = cleanFontFace(f);
        if (cleaned) out.fontFaces.push(cleaned);
        else warnings.push(`branding.json: "fontFaces[${i}]" is not valid (needs family, src to a .woff2/.woff/.ttf/.otf file, optional weight and style); ignoring it`);
      });
    }
  }

  for (const scheme of ['light', 'dark']) {
    const given = obj(colorsIn[scheme]);
    for (const key of COLOR_KEYS) {
      out.colors[scheme][key] = pick(`colors.${scheme}.${key}`, given[key], DEFAULTS.colors[scheme][key], check.color);
    }
  }
  return { branding: out, warnings };
}

// ---- CSS generation
const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const colorVars = (colors) => COLOR_KEYS.map((k) => `  --${kebab(k)}: ${colors[k]};`).join('\n');

function buildThemeCss(b) {
  let css = '/* Generated from branding.json. Change that file instead of editing this. */\n';
  for (const f of b.fontFaces) {
    const format = FONT_FORMATS[f.src.split('.').pop().toLowerCase()];
    css += `@font-face {\n  font-family: "${f.family}";\n  src: url("${f.src}") format("${format}");\n  font-weight: ${f.weight};\n  font-style: ${f.style};\n  font-display: swap;\n}\n`;
  }
  const answerVars = b.answerColors.map((c, i) => `  --answer-${i + 1}: ${c};`).join('\n');
  const shared =
    `  --font-latin: ${b.fonts.latin};\n  --font-arabic: ${b.fonts.arabic};\n  --font: var(--font-latin);\n` +
    `  --radius: ${b.radius};\n  --default-background: ${b.defaultBackground ? `url("${b.defaultBackground}")` : 'none'};\n${answerVars}`;

  if (b.theme === 'light') {
    css += `:root {\n  color-scheme: light;\n${shared}\n${colorVars(b.colors.light)}\n}\n`;
  } else if (b.theme === 'dark') {
    css += `:root {\n  color-scheme: dark;\n${shared}\n${colorVars(b.colors.dark)}\n}\n`;
  } else {
    css += `:root {\n  color-scheme: light dark;\n${shared}\n${colorVars(b.colors.light)}\n}\n`;
    css += `@media (prefers-color-scheme: dark) {\n  :root {\n${colorVars(b.colors.dark).replace(/^/gm, '  ')}\n  }\n}\n`;
  }
  return css;
}

// What browsers (including players) may read from /api/branding.
function publicBranding(b) {
  return {
    appName: b.appName,
    tagline: b.tagline,
    logo: b.logo,
    favicon: b.favicon,
    defaultBackground: b.defaultBackground,
    theme: b.theme,
    answerColors: b.answerColors,
    fonts: b.fonts,
  };
}

function build(raw, onWarn) {
  const { branding, warnings } = normalizeBranding(raw);
  warnings.forEach(onWarn);
  const css = buildThemeCss(branding);
  return {
    branding,
    css,
    etag: crypto.createHash('sha1').update(css).digest('hex').slice(0, 16),
    publicData: publicBranding(branding),
  };
}

// Reads the file lazily and again whenever it changes on disk, so edits show up after a page refresh.
// A broken edit keeps the last good settings and logs one warning.
function createBrandingStore(filePath = DEFAULT_PATH, onWarn = () => {}) {
  let current = null;
  let stamp = null;

  function get() {
    let stat = null;
    try {
      stat = fs.statSync(filePath);
    } catch {
      /* no file: use the defaults */
    }
    const key = stat ? `${stat.mtimeMs}:${stat.size}` : 'missing';
    if (current && key === stamp) return current;
    stamp = key;

    let raw = {};
    if (stat) {
      try {
        raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      } catch (err) {
        onWarn(`branding.json is not valid JSON (${err.message}); ${current ? 'keeping the previous settings' : 'using the defaults'}`);
        if (!current) current = build({}, () => {});
        return current;
      }
    }
    current = build(raw, onWarn);
    return current;
  }
  return { get, filePath };
}

module.exports = { DEFAULTS, COLOR_KEYS, normalizeBranding, buildThemeCss, publicBranding, createBrandingStore };
