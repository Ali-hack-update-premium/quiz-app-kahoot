// Builds the single Worker file: cloud/dist/worker.js
//   node cloud/build.js                -> keys from cloud/settings.local.json (git-ignored) or placeholders
// The settings block is the first thing in the file, so you can also edit the values by hand before uploading.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const DEFAULTS = {
  SUPABASE_URL: 'https://YOUR-PROJECT.supabase.co',
  SUPABASE_KEY: 'PUT-THE-SECRET-KEY-HERE', // sb_secret_... (or the service_role key)
  ADMIN_PASSWORD: 'change-me',
  SECRET: 'any-long-random-text',
  PAGES_URL: 'https://ali-hack-update-premium.github.io/quiz-app-kahoot',
  WORKER_URL: 'https://throbbing-mud-2fb5.most2be.workers.dev',
  SESSION_HOURS: 12,
  POLL_MS: 2000,
  MAX_PLAYERS: 150,
};

function settingsBlock(extra = {}) {
  let local = {};
  const f = path.join(__dirname, 'settings.local.json');
  if (fs.existsSync(f)) local = JSON.parse(fs.readFileSync(f, 'utf8'));
  const s = { ...DEFAULTS, ...local, ...extra };
  delete s.SUPABASE_PUBLISHABLE_KEY;
  const lines = Object.entries(s).map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`);
  const shim = "if (typeof process === 'undefined') globalThis.process = { env: {}, argv: [], platform: 'linux', versions: {}, cwd: () => '/', stdout: { isTTY: false }, stderr: { isTTY: false }, emitWarning() {}, nextTick: (f, ...a) => queueMicrotask(() => f(...a)) };\n";
  return `// ===================== SETTINGS: edit these values, then upload this file =====================\nconst QUIZ_SETTINGS = {\n${lines.join('\n')}\n};\n// ===============================================================================================\n` + shim;
}

async function build({ outfile = path.join(__dirname, 'dist', 'worker.js'), settings = {} } = {}) {
  fs.mkdirSync(path.dirname(outfile), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(__dirname, 'src', 'entry.js')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    conditions: ['worker', 'browser'],
    target: 'es2022',
    outfile,
    banner: { js: settingsBlock(settings) },
    alias: {
      events: path.join(__dirname, 'shims', 'events.js'),
      crypto: path.join(__dirname, 'shims', 'crypto.js'),
      fs: path.join(__dirname, 'shims', 'stub.js'),
      path: path.join(__dirname, 'shims', 'stub.js'),
      url: path.join(__dirname, 'shims', 'stub.js'),
      'source-map-js': path.join(__dirname, 'shims', 'stub.js'),
      qrcode: path.join(root, 'node_modules', 'qrcode', 'lib', 'browser.js'),
    },
    logLevel: 'warning',
    legalComments: 'none',
  });
  return outfile;
}

module.exports = { build, DEFAULTS };
if (require.main === module) build().then((f) => console.log('Built', f, `(${Math.round(fs.statSync(f).size / 1024)} KB)`)).catch((e) => { console.error(e.message); process.exit(1); });
