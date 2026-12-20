const { root } = require('../support/env');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const B = require('../server/branding');

const norm = (raw) => B.normalizeBranding(raw);

test('an empty file gives the full default branding with no warnings', () => {
  const { branding, warnings } = norm({});
  assert.deepEqual(branding, B.DEFAULTS);
  assert.deepEqual(warnings, []);
});

test('the branding.json shipped with the project is valid and complete', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'branding.json'), 'utf8'));
  const { branding, warnings } = norm(raw);
  assert.deepEqual(warnings, []);
  assert.deepEqual(branding, B.DEFAULTS);
});

test('the bundled font files exist on disk', () => {
  for (const f of B.DEFAULTS.fontFaces) {
    const file = path.join(__dirname, '..', 'node_modules', '@fontsource', f.src.replace(/^\/fonts\//, ''));
    assert.ok(fs.existsSync(file), `${f.src} is missing (run npm install)`);
  }
});

test('missing, null or wrongly typed input falls back to the defaults without throwing', () => {
  for (const raw of [undefined, null, [], 'text', 42]) {
    assert.doesNotThrow(() => norm(raw));
    assert.deepEqual(norm(raw).branding, B.DEFAULTS);
  }
  assert.equal(norm([]).warnings.length, 1);
});

test('partial files keep every other default', () => {
  const { branding } = norm({ appName: 'Mathe Quiz', colors: { light: { accent: '#ff0000' } } });
  assert.equal(branding.appName, 'Mathe Quiz');
  assert.equal(branding.colors.light.accent, '#ff0000');
  assert.equal(branding.colors.light.bg, B.DEFAULTS.colors.light.bg);
  assert.deepEqual(branding.colors.dark, B.DEFAULTS.colors.dark);
});

test('unknown keys are ignored', () => {
  const { branding, warnings } = norm({ appName: 'X', secret: 'nope', colors: { light: { hotpink: '#f0f' } } });
  assert.equal('secret' in branding, false);
  assert.equal('hotpink' in branding.colors.light, false);
  assert.deepEqual(warnings, []);
});

test('accepts the usual color notations', () => {
  const light = {};
  for (const [i, c] of ['#abc', '#aabbcc', '#aabbccdd', 'rgb(10, 20, 30)', 'rgba(0,0,0,.5)', 'hsl(220 50% 40%)', 'hsl(220, 50%, 40%)', 'white', 'transparent'].entries()) {
    light.accent = c;
    assert.equal(norm({ colors: { light } }).branding.colors.light.accent, c, `${i}: ${c}`);
  }
});

test('invalid values fall back to the default and add a warning each', () => {
  const { branding, warnings } = norm({
    appName: '',
    logo: '../../etc/passwd',
    theme: 'neon',
    radius: '14',
    colors: { light: { accent: 'not a color!' }, dark: { bg: '#12345' } },
    answerColors: ['#fff'],
  });
  assert.equal(branding.appName, B.DEFAULTS.appName);
  assert.equal(branding.logo, B.DEFAULTS.logo);
  assert.equal(branding.theme, 'light');
  assert.equal(branding.radius, B.DEFAULTS.radius);
  assert.equal(branding.colors.light.accent, B.DEFAULTS.colors.light.accent);
  assert.equal(branding.colors.dark.bg, B.DEFAULTS.colors.dark.bg);
  assert.deepEqual(branding.answerColors, B.DEFAULTS.answerColors);
  assert.equal(warnings.length, 7);
  assert.ok(warnings.every((w) => w.startsWith('branding.json:')));
});

test('values that try to break out of the stylesheet are rejected', () => {
  const evil = ['red; } body { display: none', 'red}', 'url(http://evil.example/x.png)', 'expression(alert(1))', '#fff;--x:1', 'rgb(0,0,0); background: red'];
  for (const c of evil) {
    assert.equal(norm({ colors: { light: { accent: c } } }).branding.colors.light.accent, B.DEFAULTS.colors.light.accent, c);
  }
  for (const r of ['1px; x:y', '14px}', 'calc(1px)']) assert.equal(norm({ radius: r }).branding.radius, B.DEFAULTS.radius, r);
  for (const f of ['Arial; } body{display:none', 'Arial, "', "Arial, '", 'a'.repeat(300), 'url(x)']) {
    assert.equal(norm({ fonts: { latin: f } }).branding.fonts.latin, B.DEFAULTS.fonts.latin, f);
  }
  for (const p of ['https://evil.example/a.png', '//evil.example/a.png', '/a/../b.png', '/a"b.png', 'logo.png', '/x.png);}body{x:y']) {
    assert.equal(norm({ logo: p }).branding.logo, B.DEFAULTS.logo, p);
  }
});

test('the generated stylesheet contains none of the hostile text', () => {
  const css = B.buildThemeCss(
    norm({
      colors: { light: { accent: 'red; } body { display: none' } },
      fonts: { latin: 'Arial; } body{display:none' },
      defaultBackground: '/x.png"); } body { display:none; }',
      radius: '1px; } * { display:none',
    }).branding
  );
  assert.ok(!css.includes('display:none') && !css.includes('display: none'));
  assert.ok(!css.includes('body {'));
});

test('logo, favicon and background can be switched off with null', () => {
  const { branding, warnings } = norm({ logo: null, favicon: null, defaultBackground: null });
  assert.equal(branding.logo, null);
  assert.equal(branding.defaultBackground, null);
  assert.deepEqual(warnings, []);
  assert.match(B.buildThemeCss(branding), /--default-background: none;/);
});

test('appName and tagline are trimmed, stripped of control characters and length limited', () => {
  assert.equal(norm({ appName: '  Quiz\u0000 Night \n' }).branding.appName, 'Quiz Night');
  assert.equal(norm({ appName: 'x'.repeat(61) }).branding.appName, 'Korani Quiz');
  assert.equal(norm({ tagline: '' }).warnings.length, 0);
  assert.equal(norm({ tagline: 'y'.repeat(121) }).warnings.length, 1);
});

test('accepts Arabic and German text for names', () => {
  assert.equal(norm({ appName: 'مسابقة المعرفة' }).branding.appName, 'مسابقة المعرفة');
  assert.equal(norm({ appName: 'Größe & Wissen' }).branding.appName, 'Größe & Wissen');
});

test('answerColors needs 2 to 8 valid colors', () => {
  assert.equal(norm({ answerColors: ['#111', '#222'] }).warnings.length, 0);
  assert.equal(norm({ answerColors: ['#111', '#222', '#333', '#444', '#555', '#666', '#777', '#888'] }).warnings.length, 0);
  for (const bad of [['#111'], ['#111', 'nope!'], new Array(9).fill('#111'), 'red', {}]) {
    assert.deepEqual(norm({ answerColors: bad }).branding.answerColors, B.DEFAULTS.answerColors);
  }
});

test('fontFaces keeps valid entries and drops invalid ones with a warning', () => {
  const { branding, warnings } = norm({
    fontFaces: [
      { family: 'Cairo', src: '/assets/fonts/cairo.woff2', weight: '400 700' },
      { family: 'Bad', src: '/assets/fonts/bad.exe' },
      { family: 'Evil"; }', src: '/assets/fonts/x.woff2' },
      { family: 'Ok', src: 'https://evil.example/x.woff2' },
    ],
  });
  assert.deepEqual(branding.fontFaces, [{ family: 'Cairo', src: '/assets/fonts/cairo.woff2', weight: '400 700', style: 'normal' }]);
  assert.equal(warnings.length, 3);
  assert.equal(norm({ fontFaces: 'nope' }).warnings.length, 1);
});

test('stylesheet: auto theme has light colors by default and dark ones in a media query', () => {
  const css = B.buildThemeCss(norm({ theme: 'auto', colors: { light: { accent: '#ff0000' }, dark: { accent: '#00ff00' } } }).branding);
  assert.match(css, /color-scheme: light dark;/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.ok(css.indexOf('--accent: #ff0000') < css.indexOf('@media'));
  assert.ok(css.indexOf('--accent: #00ff00') > css.indexOf('@media'));
});

test('stylesheet: a fixed theme ignores the other scheme and has no media query', () => {
  const light = B.buildThemeCss(norm({ theme: 'light' }).branding);
  const dark = B.buildThemeCss(norm({ theme: 'dark' }).branding);
  assert.ok(!light.includes('@media') && !dark.includes('@media'));
  assert.ok(light.includes(`--bg: ${B.DEFAULTS.colors.light.bg}`) && !light.includes(B.DEFAULTS.colors.dark.bg));
  assert.ok(dark.includes(`--bg: ${B.DEFAULTS.colors.dark.bg}`) && !dark.includes(B.DEFAULTS.colors.light.bg));
});

test('stylesheet defines every variable the pages use', () => {
  const css = B.buildThemeCss(norm({}).branding);
  for (const v of ['--bg', '--card', '--text', '--muted', '--border', '--accent', '--accent-text', '--error', '--success', '--overlay', '--font', '--font-latin', '--font-arabic', '--radius', '--default-background', '--answer-1', '--answer-4']) {
    assert.ok(css.includes(`${v}:`), v);
  }
  assert.match(css, /--default-background: url\("\/assets\/default-bg\.jpg"\);/);
});

test('stylesheet: custom font files become @font-face rules', () => {
  const css = B.buildThemeCss(norm({ fontFaces: [{ family: 'Cairo', src: '/assets/fonts/cairo.woff2', weight: 'bold' }] }).branding);
  assert.match(css, /@font-face \{\s*font-family: "Cairo";\s*src: url\("\/assets\/fonts\/cairo\.woff2"\) format\("woff2"\);\s*font-weight: bold;/);
});

test('the public branding contains only what players may see', () => {
  const pub = B.publicBranding(norm({ appName: 'Hello' }).branding);
  assert.deepEqual(Object.keys(pub).sort(), ['answerColors', 'appName', 'defaultBackground', 'favicon', 'fonts', 'logo', 'tagline', 'theme']);
  assert.equal(pub.appName, 'Hello');
});

// ---- The file store

function tempFile(name) {
  return path.join(root, `${name}-${Math.random().toString(36).slice(2)}.json`);
}
let tick = 0;
function writeAndBump(file, content) {
  fs.writeFileSync(file, content);
  const t = new Date(Date.now() + 5000 * ++tick); // guarantee a different modification time
  fs.utimesSync(file, t, t);
}

test('store: a missing file means defaults and no warnings', () => {
  const warnings = [];
  const store = B.createBrandingStore(tempFile('missing'), (w) => warnings.push(w));
  assert.deepEqual(store.get().branding, B.DEFAULTS);
  assert.deepEqual(warnings, []);
});

test('store: reads the file and reloads it when it changes', () => {
  const file = tempFile('reload');
  const store = B.createBrandingStore(file);
  writeAndBump(file, JSON.stringify({ appName: 'First' }));
  const first = store.get();
  assert.equal(first.branding.appName, 'First');
  assert.equal(store.get(), first); // unchanged file: same cached object

  writeAndBump(file, JSON.stringify({ appName: 'Second', colors: { light: { accent: '#123456' } } }));
  const second = store.get();
  assert.equal(second.branding.appName, 'Second');
  assert.match(second.css, /--accent: #123456/);
  assert.notEqual(second.etag, first.etag);
});

test('store: the same stylesheet always has the same etag', () => {
  const a = B.createBrandingStore(tempFile('a')).get();
  const b = B.createBrandingStore(tempFile('b')).get();
  assert.equal(a.etag, b.etag);
});

test('store: warnings are reported once per load, not on every request', () => {
  const file = tempFile('warn');
  const warnings = [];
  const store = B.createBrandingStore(file, (w) => warnings.push(w));
  writeAndBump(file, JSON.stringify({ radius: 'huge' }));
  store.get();
  store.get();
  store.get();
  assert.equal(warnings.length, 1);
});

test('store: a broken edit keeps the last good settings, warns once, and recovers when fixed', () => {
  const file = tempFile('broken');
  const warnings = [];
  const store = B.createBrandingStore(file, (w) => warnings.push(w));
  writeAndBump(file, JSON.stringify({ appName: 'Good' }));
  assert.equal(store.get().branding.appName, 'Good');

  writeAndBump(file, '{ "appName": "Oops", ');
  assert.equal(store.get().branding.appName, 'Good');
  assert.equal(store.get().branding.appName, 'Good');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /not valid JSON.*keeping the previous settings/);

  writeAndBump(file, JSON.stringify({ appName: 'Fixed' }));
  assert.equal(store.get().branding.appName, 'Fixed');
});

test('store: a broken file on first read falls back to the defaults', () => {
  const file = tempFile('broken-first');
  const warnings = [];
  writeAndBump(file, 'not json at all');
  const store = B.createBrandingStore(file, (w) => warnings.push(w));
  assert.deepEqual(store.get().branding, B.DEFAULTS);
  assert.match(warnings[0], /using the defaults/);
});
