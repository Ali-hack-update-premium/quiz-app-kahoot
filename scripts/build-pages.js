// Builds the GitHub Pages site (the folder docs/) from public/:   npm run build:pages
//   - every root-absolute address (/admin/..., /shared/...) gets the site's base path (default /quiz-app)
//   - socket.io is replaced by cloud.js (the same window.io, built on HTTP requests to the Worker)
//   - theme.css and branding.json are made once from branding.json (the Node server makes them on the fly)
//   - the PDF code is bundled so the player's phone makes the PDF itself
// Settings: cloud/settings.local.json (git-ignored) or the environment: PAGES_BASE, WORKER_URL, POLL_MS.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const { createBrandingStore } = require('../server/branding');
const { FONT_FILES } = require('../server/report/text');
const { DEFAULTS } = require('../cloud/build');

const root = path.join(__dirname, '..');
let local = {};
try { local = JSON.parse(fs.readFileSync(path.join(root, 'cloud', 'settings.local.json'), 'utf8')); } catch { /* none */ }
const pagesUrl = process.env.PAGES_URL || local.PAGES_URL || DEFAULTS.PAGES_URL;
const BASE = (process.env.PAGES_BASE !== undefined ? process.env.PAGES_BASE : new URL(pagesUrl).pathname).replace(/\/+$/, '');
const WORKER = (process.env.WORKER_URL || local.WORKER_URL || DEFAULTS.WORKER_URL).replace(/\/+$/, '');
const POLL_MS = Number(process.env.POLL_MS || local.POLL_MS || DEFAULTS.POLL_MS);
const out = process.env.PAGES_OUT || path.join(root, 'docs');

const ROOT_RE = /(["'`(])\/(admin|preview|play|shared|assets|fonts|theme\.css|branding\.json)(?=[/."'`)?])/g;
const rebase = (text) => text.replace(ROOT_RE, `$1${BASE}/$2`);

function copyDir(from, to, filter = () => true) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (!filter(a)) continue;
    if (e.isDirectory()) copyDir(a, b, filter);
    else fs.copyFileSync(a, b);
  }
}
function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

async function main() {
  fs.rmSync(out, { recursive: true, force: true });
  copyDir(path.join(root, 'public'), out);

  // the text editor (admin only)
  copyDir(path.join(root, 'node_modules', 'quill', 'dist'), path.join(out, 'admin', 'vendor', 'quill'), (f) => !f.endsWith('.map'));

  // theme and branding, made once
  const b = createBrandingStore().get();
  const theme = rebase(b.css.replace(/url\((["']?)\/(fonts|assets)\//g, (m, q, d) => `url(${q}/${d}/`));
  fs.writeFileSync(path.join(out, 'theme.css'), theme);
  const publicData = JSON.parse(rebase(JSON.stringify(b.publicData).replace(/"\/(assets|fonts)\//g, `"/$1/`)));
  publicData.accent = b.branding.colors && b.branding.colors.light && b.branding.colors.light.accent;
  fs.writeFileSync(path.join(out, 'branding.json'), JSON.stringify(publicData, null, 2));

  // fonts: the woff2 files the theme names, and the woff files the PDF reads
  const fontSrc = path.join(root, 'node_modules', '@fontsource');
  const wanted = new Set(Object.values(FONT_FILES));
  for (const m of b.css.matchAll(/\/fonts\/([^)"']+)/g)) wanted.add(m[1]);
  for (const f of wanted) {
    const from = path.join(fontSrc, f);
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(path.dirname(path.join(out, 'fonts', f)), { recursive: true });
    fs.copyFileSync(from, path.join(out, 'fonts', f));
  }

  // pages and scripts
  const cfg = `<script>window.QUIZ_CLOUD=${JSON.stringify({ worker: WORKER, base: BASE, pollMs: POLL_MS })};</script>\n  <script src="${BASE}/shared/cloud.js"></script>`;
  fs.copyFileSync(path.join(root, 'cloud', 'client', 'cloud.js'), path.join(out, 'shared', 'cloud.js'));
  for (const file of walk(out)) {
    if (file.includes(`${path.sep}vendor${path.sep}`) || !/\.(html|js|css)$/.test(file)) continue;
    let text = fs.readFileSync(file, 'utf8');
    if (file.endsWith('cloud.js')) continue;
    if (file.endsWith('.js')) {
      text = text
        .replace(/`\/backgrounds\//g, '`${window.QUIZ_WORKER}/backgrounds/')
        .replace(/url\("\/backgrounds\//g, 'url("${window.QUIZ_WORKER}/backgrounds/')
        .replace(/`(\/api\/admin\/sessions\/\$\{[^`]*\}\/qr\.svg`)/g, '`${window.QUIZ_WORKER}$1');
    }
    text = rebase(text);
    if (file.endsWith('.html')) {
      text = text.replace(/\s*<script src="[^"]*socket\.io\/socket\.io\.js"><\/script>/g, '');
      text = text.replace('</head>', `  ${cfg}\n${file.endsWith(path.join('play', 'index.html')) ? `  <script defer src="${BASE}/shared/pdf.js"></script>\n` : ''}</head>`);
    }
    fs.writeFileSync(file, text);
  }

  // the PDF code for the browser
  await esbuild.build({
    entryPoints: [path.join(root, 'cloud', 'client', 'pdf-entry.js')],
    bundle: true, format: 'iife', platform: 'browser', target: 'es2020', minify: true, legalComments: 'none',
    outfile: path.join(out, 'shared', 'pdf.js'),
    alias: {
      fs: path.join(root, 'cloud', 'shims', 'stub.js'),
      path: path.join(root, 'cloud', 'shims', 'stub.js'),
    },
    define: { __dirname: '"/"', __filename: '"/x.js"', 'import.meta.url': '"https://pdfkit.invalid/"', global: 'globalThis', 'process.env.NODE_ENV': '"production"', 'process.browser': 'true' },
    logLevel: 'warning',
  });

  // landing page and housekeeping
  const landing = fs.readFileSync(path.join(root, 'cloud', 'client', 'index.html'), 'utf8').replace(/__BASE__/g, BASE);
  fs.writeFileSync(path.join(out, 'index.html'), landing);
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  console.log(`Built ${path.relative(root, out) || out}/  (base "${BASE}", Worker ${WORKER})`);
}

module.exports = { main };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
